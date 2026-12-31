import { Aircraft } from '../aircraft/Aircraft';
import type { EnemyAI } from '../enemy/EnemyAI';
import { FlightController } from '../flight/FlightController';
import type { EmitEvent, GameEvent } from '../shared/events';
import { RAIDERS, TEAMS, type Team } from '../shared/Faction';
import { addScaled, headingOf, subtract, vec3, type Vec3 } from '../shared/math';
import type { WorldManager } from '../world/WorldManager';
import type { MissionDefinition, Objective, SquadronOrder } from './MissionDefinition';
import type { PlayerModel } from '../aircraft/AircraftSpec';
import { rungAt, type Ladder } from './ladder';
import { PilotRoster, type PilotRecord } from './PilotRoster';
import { Rivalry, type RivalryStatus } from './rivalry';

export type MissionPhase = 'active' | 'completed' | 'failed';

export interface TeamScore {
  readonly team: Team;
  readonly points: number;
}

export interface MissionStatus {
  readonly phase: MissionPhase;
  readonly kind: Objective['kind'];
  readonly objective: number;
  readonly objectiveCount: number;
  readonly label: string;
  readonly done: number;
  readonly total: number;
  /** Extra line such as the current wave. Empty when there is nothing to add. */
  readonly note: string;
  readonly spares: number | null;
  readonly elapsed: number;
  readonly pilots: readonly PilotRecord[];
  /** Score of both teams. Empty unless this is a team battle. */
  readonly teams: readonly TeamScore[];
  /** Null unless this is a tournament. */
  readonly ladder: Ladder | null;
  /** Null while the pilots fly without it. */
  readonly rivalry: RivalryStatus | null;
  /** Places the current objective wants pilots to go to. */
  readonly markers: readonly Vec3[];
}

/** In a dogfight or team battle, for the pilot and the team. */
export const KILL_POINTS = 1;
export const CRASH_POINTS = -1;
/** For a revenge, and for shooting down somebody on a run. */
const BONUS_POINTS = 1;
/** After the first pilot is home, the others get this long to follow. */
const LANDING_GRACE = 20;
/** The next wave comes early when the sky is already clear. */
const EARLY_WAVE = 4;

/** Runs one mission: places the opposition, tracks objectives and decides when it is won or lost. */
export class MissionManager {
  readonly roster: PilotRoster;
  /** Kept apart from the pilots' records: a team keeps the points of a pilot who leaves. */
  private readonly teamPoints = new Map<Team, number>();
  private phase: MissionPhase = 'active';
  private objectiveIndex = -1;
  private elapsed = 0;
  private groupOf = new Map<string, string>();
  private nextAircraft = 1;

  // Progress of the current objective.
  private groupSize = 0;
  private wavesLaunched = 0;
  private nextWaveIn = 0;
  private home = new Set<string>();
  private graceLeft = LANDING_GRACE;
  private rivalry: Rivalry | null = null;

  constructor(
    readonly definition: MissionDefinition,
    private readonly world: WorldManager,
    private readonly ai: EnemyAI,
    private readonly emit: EmitEvent,
  ) {
    this.roster = new PilotRoster(definition.spares);
    if (definition.mode === 'teams') for (const team of TEAMS) this.teamPoints.set(team, 0);
    this.setRivalry(definition.rivalry ?? false);
  }

  /** Can change in the middle of a battle. What has happened before is forgotten then. */
  setRivalry(on: boolean): void {
    if (this.definition.mode === 'coop' || on === (this.rivalry !== null)) return;
    // In a tournament a point is an aircraft mastered, so honour has to be enough.
    this.rivalry = on ? new Rivalry(this.definition.ladder ? 0 : BONUS_POINTS, (id) => this.ai.controls(id), this.emit) : null;
  }

  /** Call once, after the first pilots have been enlisted: the opposition scales with them. */
  start(): void {
    for (const order of this.definition.garrison) this.launch(order);
    this.beginObjective(0);
  }

  observe(event: GameEvent): void {
    if (this.phase !== 'active') return;
    if (event.type === 'aircraftDestroyed') {
      this.roster.reportLoss(event.id);
      const killer = event.by === event.id ? null : event.by;
      if (killer !== null) this.roster.creditKill(killer);
      this.score(event.id, killer);
    } else if (event.type === 'structureDestroyed' && event.by !== null) {
      this.roster.creditStructure(event.by);
    } else if (event.type === 'gunFired' && this.roster.has(event.by)) this.rivalry?.shot(event.by);
    else if (event.type === 'aircraftHit' && this.roster.has(event.by)) this.rivalry?.hit(event.by);
  }

  private score(victim: string, killer: string | null): void {
    const objective = this.current;
    // The first one at the limit has won, even if somebody else gets there in the same moment.
    if (objective?.kind !== 'duel' || this.isAchieved(objective)) return;
    // Whoever is shot down has already given a point to the enemy. Only crashing costs one of their own.
    if (killer === null) {
      // In a tournament nobody falls back to an aircraft they have already mastered.
      const { ladder } = this.definition;
      if (!ladder || rungAt(ladder, this.roster.pointsOf(victim)).kills > 0) this.addPoints(victim, CRASH_POINTS);
      this.rivalry?.crashed(victim);
    } else {
      this.addPoints(killer, KILL_POINTS);
      if (this.roster.has(killer)) this.addPoints(killer, this.rivalry?.shotDown(victim, killer) ?? 0);
      else this.rivalry?.lost(victim);
    }
  }

  private addPoints(id: string, points: number): void {
    this.roster.addPoints(id, points);
    const team = this.roster.teamOf(id);
    if (team) this.teamPoints.set(team, (this.teamPoints.get(team) ?? 0) + points);
  }

  step(dt: number): void {
    if (this.phase !== 'active') return;
    this.elapsed += dt;
    const objective = this.current;
    if (!objective) return;

    if (objective.kind === 'defend') this.stepWaves(objective, dt);
    if (objective.kind === 'returnToBase') this.stepLanding(dt);

    if (this.roster.allGrounded || this.isLost(objective)) this.end('failed');
    else if (this.isAchieved(objective)) this.completeObjective(objective);
  }

  status(): MissionStatus {
    const objective = this.current;
    const progress = objective ? this.progressOf(objective) : { done: 1, total: 1 };
    return {
      phase: this.phase,
      kind: objective?.kind ?? 'returnToBase',
      objective: Math.min(this.objectiveIndex, this.definition.objectives.length - 1),
      objectiveCount: this.definition.objectives.length,
      label: objective?.label ?? '',
      ...progress,
      note: objective ? this.noteFor(objective) : '',
      spares: this.roster.spares,
      elapsed: this.elapsed,
      pilots: this.roster.pilots,
      teams: [...this.teamPoints].map(([team, points]) => ({ team, points })),
      ladder: this.definition.ladder ?? null,
      rivalry: this.rivalry?.status(this.roster.pilots.map(({ id }) => id), this.phase !== 'active') ?? null,
      markers: objective && this.phase === 'active' ? this.markersFor(objective) : [],
    };
  }

  /** What a pilot has to fly now. Null unless this is a tournament. */
  aircraftFor(id: string): PlayerModel | null {
    const { ladder } = this.definition;
    return ladder ? rungAt(ladder, this.roster.pointsOf(id)).model : null;
  }

  private get current(): Objective | undefined {
    return this.definition.objectives[this.objectiveIndex];
  }

  private beginObjective(index: number): void {
    this.objectiveIndex = index;
    this.groupSize = 0;
    this.wavesLaunched = 0;
    this.home.clear();
    this.graceLeft = LANDING_GRACE;
    const objective = this.current;
    if (!objective) return;

    if (objective.kind === 'eliminate') {
      for (const order of objective.squadrons) {
        const launched = this.launch(order);
        if (order.group === objective.group) this.groupSize += launched;
      }
    } else if (objective.kind === 'destroy') {
      for (const order of objective.reinforcements ?? []) this.launch(order);
    } else if (objective.kind === 'defend') {
      this.nextWaveIn = objective.waves[0]?.delay ?? 0;
    }
    this.emit({ type: 'objectiveStarted', label: objective.label });
  }

  private completeObjective(objective: Objective): void {
    this.emit({ type: 'objectiveCompleted', label: objective.label });
    if (this.objectiveIndex + 1 < this.definition.objectives.length) {
      this.beginObjective(this.objectiveIndex + 1);
    } else {
      this.end('completed');
    }
  }

  private end(outcome: 'completed' | 'failed'): void {
    this.phase = outcome;
    this.emit({ type: 'missionEnded', outcome });
  }

  private isAchieved(objective: Objective): boolean {
    if (objective.kind === 'returnToBase') {
      const flying = this.roster.pilots.filter((p) => this.world.findAircraft(p.id)?.alive);
      if (this.home.size === 0) return false;
      return this.graceLeft <= 0 || flying.every((p) => this.home.has(p.id));
    }
    if (objective.kind === 'duel') {
      return Math.max(...this.scores) >= objective.points || (this.elapsed >= objective.seconds && this.leaders === 1);
    }
    const { done, total } = this.progressOf(objective);
    return done >= total;
  }

  private get scores(): number[] {
    return this.teamPoints.size > 0 ? [...this.teamPoints.values()] : this.roster.pilots.map((p) => p.points);
  }

  /** How many share the best score. */
  private get leaders(): number {
    const { scores } = this;
    const best = Math.max(...scores);
    return scores.filter((points) => points === best).length;
  }

  private isLost(objective: Objective): boolean {
    if (objective.kind !== 'defend') return false;
    const standing = this.world.structuresIn(objective.protect).filter((s) => s.standing).length;
    return standing < objective.minimumStanding;
  }

  private progressOf(objective: Objective): { done: number; total: number } {
    switch (objective.kind) {
      case 'eliminate':
        return { done: this.groupSize - this.flyingIn(objective.group).length, total: this.groupSize };
      case 'destroy': {
        const targets = this.world.structuresIn(objective.group);
        return { done: targets.filter((t) => !t.standing).length, total: targets.length };
      }
      case 'defend': {
        const waves = objective.waves.length;
        const clear = this.wavesLaunched > 0 && this.flyingIn(objective.group).length === 0;
        return { done: clear ? this.wavesLaunched : Math.max(0, this.wavesLaunched - 1), total: waves };
      }
      case 'returnToBase':
        return { done: this.home.size, total: Math.max(1, this.roster.size) };
      case 'duel': {
        const best = Math.max(0, ...this.scores);
        // Endless would not survive the trip to the guests.
        return { done: best, total: Number.isFinite(objective.points) ? objective.points : 0 };
      }
    }
  }

  private noteFor(objective: Objective): string {
    if (objective.kind === 'duel') return timeLeft(objective.seconds - this.elapsed);
    if (objective.kind !== 'defend') return '';
    const standing = this.world.structuresIn(objective.protect).filter((s) => s.standing).length;
    const all = this.world.structuresIn(objective.protect).length;
    return `${standing} of ${all} ${objective.protect} standing`;
  }

  private markersFor(objective: Objective): Vec3[] {
    switch (objective.kind) {
      case 'eliminate':
      case 'defend':
        return this.flyingIn(objective.group).map((a) => a.position);
      case 'destroy':
        return this.world
          .structuresIn(objective.group)
          .filter((s) => s.standing)
          .map((s) => s.position);
      case 'returnToBase':
        return [this.world.runway];
      case 'duel':
        return [];
    }
  }

  private stepWaves(objective: Extract<Objective, { kind: 'defend' }>, dt: number): void {
    const wave = objective.waves[this.wavesLaunched];
    if (!wave) return;
    if (this.wavesLaunched > 0 && this.flyingIn(objective.group).length === 0) {
      this.nextWaveIn = Math.min(this.nextWaveIn, EARLY_WAVE);
    }
    this.nextWaveIn -= dt;
    if (this.nextWaveIn > 0) return;
    for (const order of wave.squadrons) this.launch(order);
    this.wavesLaunched += 1;
    this.nextWaveIn = objective.waves[this.wavesLaunched]?.delay ?? 0;
    this.emit({
      type: 'reinforcements',
      text: `Wave ${this.wavesLaunched} of ${objective.waves.length} inbound`,
    });
  }

  private stepLanding(dt: number): void {
    for (const pilot of this.roster.pilots) {
      const aircraft = this.world.findAircraft(pilot.id);
      if (aircraft?.alive && this.world.isOverBase(aircraft.position)) this.home.add(pilot.id);
    }
    if (this.home.size > 0) this.graceLeft -= dt;
  }

  private flyingIn(group: string): Aircraft[] {
    return [...this.world.aircraft].filter((a) => a.alive && this.groupOf.get(a.id) === group);
  }

  /** Puts a squadron in the air in a loose line abreast. Returns how many aircraft it has. */
  private launch(order: SquadronOrder): number {
    const count = order.count + order.extraPerPilot * Math.max(0, this.roster.size - 1);
    const destination = order.route[0] ?? this.world.runway;
    const { yaw } = headingOf(subtract({ ...destination, y: order.start.y }, order.start));
    const side = vec3(Math.cos(yaw), 0, -Math.sin(yaw));
    for (let i = 0; i < count; i++) {
      const id = `ai-${this.nextAircraft++}`;
      const offset = (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * 55;
      const position = addScaled(addScaled(order.start, side, offset), vec3(0, 1, 0), (i % 3) * 14);
      const aircraft = new Aircraft(
        { id, callsign: '', faction: order.faction ?? RAIDERS, model: order.model },
        FlightController.launch(position, yaw, 62),
      );
      this.world.addAircraft(aircraft);
      this.groupOf.set(id, order.group);
      this.ai.assign(id, {
        skill: order.skill,
        route: order.route,
        ...(order.strikeGroup ? { strikeGroup: order.strikeGroup } : {}),
      });
    }
    return count;
  }
}

const timeLeft = (seconds: number): string => {
  if (!Number.isFinite(seconds)) return '';
  if (seconds <= 0) return 'Time is up: the next point decides';
  const whole = Math.ceil(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')} left`;
};

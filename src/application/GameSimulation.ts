import { Aircraft } from '../domain/aircraft/Aircraft';
import type { PlayerModel } from '../domain/aircraft/AircraftSpec';
import type { CollisionWorld } from '../domain/combat/CollisionWorld';
import { DamageResolver } from '../domain/combat/DamageResolver';
import { ProjectileSystem } from '../domain/combat/ProjectileSystem';
import { AIM_ASSIST, WeaponSystem } from '../domain/combat/WeaponSystem';
import { EnemyAI } from '../domain/enemy/EnemyAI';
import { TailGunner } from '../domain/combat/TailGunner';
import { TurretAI } from '../domain/enemy/TurretAI';
import { NEUTRAL_INPUT, type ControlInput } from '../domain/flight/ControlInput';
import type { FlightState } from '../domain/flight/FlightController';
import type { MissionDefinition, Rival } from '../domain/mission/MissionDefinition';
import { MissionManager } from '../domain/mission/MissionManager';
import { KillRewards } from '../domain/mission/rewards';
import { computerPilots } from '../domain/mission/teams';
import { placeStructures } from '../domain/mission/placeStructures';
import type { GameEvent } from '../domain/shared/events';
import { GUARD, TEAMS, type Faction, type Team } from '../domain/shared/Faction';
import { vec3 } from '../domain/shared/math';
import { createRandom } from '../domain/shared/random';
import { keepInAirspace } from '../domain/world/airspace';
import type { Terrain } from '../domain/world/Terrain';
import { WorldManager } from '../domain/world/WorldManager';

export const TICK_RATE = 60;
export const TICK = 1 / TICK_RATE;

const SERVICE_PER_SECOND = 0.4;
/** In a dogfight, eighths of the circle around the arena. The first four pilots are as far apart as possible. */
const ARENA_SLOTS = [0, 2, 4, 6, 1, 3, 5, 7];
/** Radians between the places where a team appears, on its own side of the map. */
const TEAM_SPREAD = 0.2;
/** Places of a team, from the middle outwards. All eight are only taken if everybody flies on one side. */
const TEAM_SLOTS = [-0.5, 0.5, -1.5, 1.5, -2.5, 2.5, -3.5, 3.5];
/** Where AI pilots look for a fight: around the middle of the map. */
const ARENA_ROUTE = [vec3(0, 420, -500), vec3(500, 420, 0), vec3(0, 420, 500), vec3(-500, 420, 0)];

export interface Pilot {
  readonly id: string;
  readonly callsign: string;
  readonly model: PlayerModel;
  /** Side in team battles, gold if left out. */
  readonly team?: Team | undefined;
  /** Pressed the button in the lobby. The host decides about the start and always counts as ready. */
  readonly ready?: boolean | undefined;
  /** Under which other browsers remember this player. Empty or left out for those who are nobody's rival. */
  readonly key?: string | undefined;
  /** Flies from another machine. */
  readonly remote?: boolean;
}

/**
 * The authoritative battle. Advances all systems by one fixed step, in one fixed order. Runs in the
 * browser of a solo player or of the host, and headless in tests.
 */
export class GameSimulation {
  readonly world: WorldManager;
  readonly projectiles: ProjectileSystem;
  readonly mission: MissionManager;
  readonly ai: EnemyAI;
  private readonly weapons: WeaponSystem;
  private readonly damage: DamageResolver;
  private readonly turrets: TurretAI;
  private readonly gunners: TailGunner;
  private readonly lastInputs = new Map<string, ControlInput>();
  /** Ticks of service so far, for every aircraft over the base that needs any. */
  private readonly servicing = new Map<string, number>();
  private readonly remotePilots = new Set<string>();
  /** Other aircraft that pilots have asked for and not got yet. */
  private readonly wishes = new Map<string, PlayerModel>();
  private pending: GameEvent[] = [];
  private readonly rewards = new KillRewards();
  /** Who has shot somebody down in this step. */
  private winners: string[] = [];
  private readonly launches = new Map<Faction, number>();
  private started = false;
  private ticks = 0;

  constructor(
    definition: MissionDefinition,
    terrain: Terrain,
    private readonly collision: CollisionWorld,
    seed: number,
  ) {
    const random = createRandom(seed);
    const emit = (event: GameEvent): void => {
      this.pending.push(event);
      this.mission.observe(event);
      if (event.type === 'aircraftHit') this.ai.noticeHit(event.id);
      else if (event.type === 'aircraftDestroyed') {
        this.rewards.lost(event.id);
        if (event.by !== null && event.by !== event.id) this.winners.push(event.by);
      } else if (event.type === 'rocketFired' && event.at !== null) this.ai.noticeRocket(event.at);
    };
    this.world = new WorldManager(terrain, definition.timeOfDay === 'storm');
    this.projectiles = new ProjectileSystem(collision, this.world);
    this.weapons = new WeaponSystem(this.world, this.projectiles, random, emit);
    this.damage = new DamageResolver(this.world, emit);
    this.turrets = new TurretAI(this.world, this.projectiles, random, emit);
    this.gunners = new TailGunner(this.world, this.projectiles, random, emit);
    this.ai = new EnemyAI(this.world, random);
    this.mission = new MissionManager(definition, this.world, this.ai, emit);

    placeStructures(definition, this.world);
    for (const structure of this.world.structures) {
      collision.placeStructure(structure.id, structure.spec.hull, structure.position, structure.placement.yaw);
    }
    collision.refresh();
  }

  get tick(): number {
    return this.ticks;
  }

  addPilot(pilot: Pilot): void {
    const { mode } = this.mission.definition;
    // Friends take the places of AI pilots.
    const rival = mode === 'versus' && this.mission.roster.pilots.find(({ id }) => this.ai.controls(id));
    if (rival) this.discharge(rival.id);
    if (pilot.remote) this.remotePilots.add(pilot.id);
    this.enlist(pilot, mode === 'teams' ? (pilot.team ?? 'gold') : null);
    this.pending.push({ type: 'playerLaunched', id: pilot.id });
    if (this.started) this.balanceTeams();
  }

  private enlist({ id, callsign, model: chosen }: Pilot, team: Team | null): void {
    const model = this.mission.aircraftFor(id) ?? chosen;
    const faction = team ?? (this.mission.definition.mode === 'versus' ? id : GUARD);
    this.mission.roster.enlist(id, callsign, team);
    this.world.addAircraft(new Aircraft({ id, callsign, faction, model }, this.launchState(faction)));
  }

  private enlistRival({ callsign, model, skill }: Rival, id: string, team: Team | null): void {
    this.enlist({ id, callsign, model }, team);
    this.ai.assign(id, { skill, route: ARENA_ROUTE });
  }

  /** Somebody who starts a dogfight alone gets AI opponents. */
  private inviteRivals(): void {
    const { rivals, mode } = this.mission.definition;
    if (mode !== 'versus' || !rivals || this.mission.roster.size !== 1) return;
    rivals.forEach((rival, i) => this.enlistRival(rival, `rival-${i + 1}`, null));
  }

  /** AI pilots come and go until every team has as many as planned. */
  private balanceTeams(): void {
    const { rivals = [], mode, bots = 'equal' } = this.mission.definition;
    if (mode !== 'teams') return;
    const { roster } = this.mission;
    const membersOf = (team: Team, hired: boolean): string[] =>
      roster.pilots.filter((pilot) => pilot.team === team && this.ai.controls(pilot.id) === hired).map(({ id }) => id);
    const wanted = computerPilots({ gold: membersOf('gold', false).length, blue: membersOf('blue', false).length }, bots);
    // First everybody who has to go, because the other team may need them.
    for (const team of TEAMS) {
      for (const id of membersOf(team, true).slice(wanted[team])) this.discharge(id);
    }
    for (const team of TEAMS) {
      for (let missing = wanted[team] - membersOf(team, true).length; missing > 0; missing--) {
        const free = rivals.findIndex((_, i) => !roster.has(`rival-${i + 1}`));
        const rival = rivals[free];
        if (rival) this.enlistRival(rival, `rival-${free + 1}`, team);
      }
    }
  }

  /** The pilot gets it with the next launch, or at once over the base. */
  changeAircraft(id: string, model: PlayerModel): void {
    // A tournament decides that itself.
    if (this.mission.definition.ladder) return;
    if (this.world.findAircraft(id)?.spec.model === model) this.wishes.delete(id);
    else this.wishes.set(id, model);
  }

  /** Puts a pilot into the aircraft that was asked for. The damage stays the same. */
  private fulfilWish(id: string): boolean {
    const model = this.wishes.get(id);
    const old = this.world.findAircraft(id);
    if (!model || !old) return false;
    this.wishes.delete(id);
    const next = this.replaceAircraft(old, model);
    next.takeDamage(next.spec.maxHealth * (1 - old.loadout.health / old.spec.maxHealth));
    return true;
  }

  /** Another aircraft at the same place, as good as new. */
  private replaceAircraft({ id, callsign, faction, flight }: Aircraft, model: PlayerModel): Aircraft {
    const next = new Aircraft({ id, callsign, faction, model }, flight);
    this.collision.remove(id);
    this.world.addAircraft(next);
    return next;
  }

  /** In a tournament, whoever has enough kills goes on in the next aircraft at once. */
  private promotePilots(): void {
    for (const { id } of this.mission.roster.pilots) {
      const model = this.mission.aircraftFor(id);
      const aircraft = this.world.findAircraft(id);
      if (!model || !aircraft?.alive || aircraft.spec.model === model) continue;
      this.replaceAircraft(aircraft, model);
      this.pending.push({ type: 'aircraftChanged', id });
    }
  }

  /** Computer pilots get nothing: it is hard enough to hit them. */
  private rewardWinners(): void {
    for (const id of this.winners) {
      const aircraft = this.world.findAircraft(id);
      if (!this.mission.definition.rewards || !aircraft || !this.mission.roster.has(id) || this.ai.controls(id)) continue;
      const reward = this.rewards.grant(aircraft);
      if (reward) this.pending.push({ type: 'killRewarded', id, ...reward });
    }
    this.winners = [];
  }

  removePilot(id: string): void {
    this.discharge(id);
    if (this.started) this.balanceTeams();
  }

  private discharge(id: string): void {
    this.mission.roster.discharge(id);
    this.remotePilots.delete(id);
    this.removeAircraft(id);
  }

  step(inputs: ReadonlyMap<string, ControlInput>): void {
    if (!this.started) {
      this.started = true;
      this.inviteRivals();
      this.balanceTeams();
      this.mission.start();
    }
    this.ticks += 1;

    for (const aircraft of this.world.aircraft) {
      if (!aircraft.alive) continue;
      const human = !this.ai.controls(aircraft.id);
      const wanted = human ? (inputs.get(aircraft.id) ?? NEUTRAL_INPUT) : this.ai.decide(aircraft, TICK);
      // Raiders may come from and leave to beyond the horizon. Pilots who fight for a score may not.
      const confined = human || this.mission.roster.has(aircraft.id);
      const input = confined ? keepInAirspace(aircraft.flight, wanted) : wanted;
      this.lastInputs.set(aircraft.id, input);
      aircraft.fly(input, TICK);
      this.collision.placeAircraft(aircraft.id, aircraft.spec.hull, aircraft.position, aircraft.flight.attitude);
    }
    this.collision.refresh();
    this.world.stepWeather(TICK);

    for (const aircraft of this.world.aircraft) {
      if (!aircraft.alive) continue;
      const input = this.lastInputs.get(aircraft.id) ?? NEUTRAL_INPUT;
      this.weapons.update(aircraft, input, this.aimAssistFor(aircraft.id), TICK);
    }
    this.damage.step(TICK);
    this.turrets.step(TICK);
    this.gunners.step(TICK);
    for (const impact of this.projectiles.step(TICK)) this.damage.resolveImpact(impact);
    this.resolveContacts();
    this.clearWrecks();
    this.serviceAtBase();

    this.mission.step(TICK);
    if (this.mission.definition.ladder) this.promotePilots();
    this.rewardWinners();
    for (const id of this.mission.roster.step(TICK)) this.relaunch(id);
  }

  /** Events since the last call, oldest first. */
  drainEvents(): GameEvent[] {
    const events = this.pending;
    this.pending = [];
    return events;
  }

  private aimAssistFor(id: string): number {
    if (this.ai.controls(id)) return AIM_ASSIST.none;
    return this.remotePilots.has(id) ? AIM_ASSIST.remote : AIM_ASSIST.local;
  }

  private resolveContacts(): void {
    for (const aircraft of this.world.aircraft) {
      if (!aircraft.alive) continue;
      for (const contact of this.collision.contactsOf(aircraft.id)) {
        const other = contact.id === null ? undefined : this.world.findAircraft(contact.id);
        // Wingmen may touch in the crowd above the runway without punishment.
        if (other && other.faction === aircraft.faction) continue;
        this.damage.resolveContact(aircraft, contact);
        if (!aircraft.alive) break;
      }
    }
  }

  private clearWrecks(): void {
    for (const aircraft of [...this.world.aircraft]) {
      if (!aircraft.alive) this.collision.remove(aircraft.id);
      const gone = !aircraft.alive || this.ai.hasLeft(aircraft);
      const returns = this.mission.roster.has(aircraft.id);
      if (gone && !returns && this.ai.controls(aircraft.id)) this.removeAircraft(aircraft.id);
    }
    for (const structure of this.world.structures) {
      if (!structure.standing) this.collision.remove(structure.id);
    }
  }

  private removeAircraft(id: string): void {
    this.ai.dismiss(id);
    this.world.removeAircraft(id);
    this.collision.remove(id);
    this.lastInputs.delete(id);
    this.servicing.delete(id);
    this.wishes.delete(id);
  }

  private serviceAtBase(): void {
    for (const { id } of this.mission.roster.pilots) {
      const before = this.world.findAircraft(id);
      if (!before?.alive) continue;
      if (this.world.isOverBase(before.position) && this.fulfilWish(id)) this.pending.push({ type: 'aircraftChanged', id });
      const aircraft = this.world.findAircraft(id) ?? before;
      if (this.world.isOverBase(aircraft.position) && !aircraft.fullyServiced) {
        this.servicing.set(id, (this.servicing.get(id) ?? 0) + 1);
        aircraft.service(SERVICE_PER_SECOND * TICK);
      } else {
        // Replacing a single round is not worth a message.
        const worthTelling = (this.servicing.get(id) ?? 0) * TICK > 0.25;
        this.servicing.delete(id);
        if (worthTelling && aircraft.fullyServiced) this.pending.push({ type: 'resupplied', id });
      }
    }
  }

  private relaunch(id: string): void {
    this.fulfilWish(id);
    const old = this.world.findAircraft(id);
    const model = this.mission.aircraftFor(id);
    // Shot down in the moment of the deciding kill: the reward is waiting here.
    if (old && model && old.spec.model !== model) {
      this.replaceAircraft(old, model);
      this.pending.push({ type: 'aircraftChanged', id });
    }
    const aircraft = this.world.findAircraft(id);
    if (this.mission.definition.mode === 'coop') aircraft?.relaunch(this.launchState(aircraft.faction));
    else aircraft?.relaunch(this.world.safeArenaLaunch(aircraft.faction));
    this.pending.push({ type: 'playerLaunched', id });
  }

  private launchState(faction: Faction): FlightState {
    const { mode } = this.mission.definition;
    // Teams start apart, everybody else shares the same places.
    const queue = mode === 'teams' ? faction : '';
    const launched = this.launches.get(queue) ?? 0;
    this.launches.set(queue, launched + 1);
    if (mode === 'coop') return this.world.runwayLaunch(launched % ARENA_SLOTS.length);
    if (mode === 'versus') return this.world.arenaLaunch((ARENA_SLOTS[launched % ARENA_SLOTS.length]! / ARENA_SLOTS.length) * Math.PI * 2);
    const side = faction === 'blue' ? Math.PI : 0;
    return this.world.arenaLaunch(side + TEAM_SLOTS[launched % TEAM_SLOTS.length]! * TEAM_SPREAD);
  }
}

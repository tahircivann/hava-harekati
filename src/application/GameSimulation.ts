import { Aircraft } from '../domain/aircraft/Aircraft';
import type { PlayerModel } from '../domain/aircraft/AircraftSpec';
import type { CollisionWorld } from '../domain/combat/CollisionWorld';
import { DamageResolver } from '../domain/combat/DamageResolver';
import { ProjectileSystem } from '../domain/combat/ProjectileSystem';
import { AIM_ASSIST, WeaponSystem } from '../domain/combat/WeaponSystem';
import { EnemyAI } from '../domain/enemy/EnemyAI';
import { TurretAI } from '../domain/enemy/TurretAI';
import { NEUTRAL_INPUT, type ControlInput } from '../domain/flight/ControlInput';
import type { FlightState } from '../domain/flight/FlightController';
import type { MissionDefinition, Rival } from '../domain/mission/MissionDefinition';
import { MissionManager } from '../domain/mission/MissionManager';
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
const LAUNCH_SLOTS = 4;
/** Computer pilots fill a team up to this size, or to the size of the other team if that has more players. */
export const TEAM_SIZE = 2;
/** Radians between the places where a team appears, on its own side of the map. */
const TEAM_SPREAD = 0.2;
/** Where AI pilots look for a fight: around the middle of the map. */
const ARENA_ROUTE = [vec3(0, 420, -500), vec3(500, 420, 0), vec3(0, 420, 500), vec3(-500, 420, 0)];

export interface Pilot {
  readonly id: string;
  readonly callsign: string;
  readonly model: PlayerModel;
  /** Side in team battles, gold if left out. */
  readonly team?: Team | undefined;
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
  private readonly lastInputs = new Map<string, ControlInput>();
  /** Ticks of service so far, for every aircraft over the base that needs any. */
  private readonly servicing = new Map<string, number>();
  private readonly remotePilots = new Set<string>();
  private pending: GameEvent[] = [];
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
    };
    this.world = new WorldManager(terrain);
    this.projectiles = new ProjectileSystem(collision, this.world);
    this.weapons = new WeaponSystem(this.world, this.projectiles, random, emit);
    this.damage = new DamageResolver(this.world, emit);
    this.turrets = new TurretAI(this.world, this.projectiles, random, emit);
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

  private enlist({ id, callsign, model }: Pilot, team: Team | null): void {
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

  /** AI pilots come and go until both teams have the same number of aircraft. */
  private balanceTeams(): void {
    const { rivals = [], mode } = this.mission.definition;
    if (mode !== 'teams') return;
    const { roster } = this.mission;
    const crews = TEAMS.map((team) => {
      const members = roster.pilots.filter((pilot) => pilot.team === team);
      const hired = members.filter(({ id }) => this.ai.controls(id));
      return { team, hired, players: members.length - hired.length };
    });
    const size = Math.max(TEAM_SIZE, ...crews.map(({ players }) => players));
    // First everybody who has to go, because the other team may need them.
    for (const { hired, players } of crews) {
      for (const { id } of hired.slice(size - players)) this.discharge(id);
    }
    for (const { team, hired, players } of crews) {
      for (let missing = size - players - hired.length; missing > 0; missing--) {
        const free = rivals.findIndex((_, i) => !roster.has(`rival-${i + 1}`));
        const rival = rivals[free];
        if (rival) this.enlistRival(rival, `rival-${free + 1}`, team);
      }
    }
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

    for (const aircraft of this.world.aircraft) {
      if (!aircraft.alive) continue;
      const input = this.lastInputs.get(aircraft.id) ?? NEUTRAL_INPUT;
      this.weapons.update(aircraft, input, this.aimAssistFor(aircraft.id), TICK);
    }
    this.turrets.step(TICK);
    for (const impact of this.projectiles.step(TICK)) this.damage.resolveImpact(impact);
    this.resolveContacts();
    this.clearWrecks();
    this.serviceAtBase();

    this.mission.step(TICK);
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
  }

  private serviceAtBase(): void {
    for (const { id } of this.mission.roster.pilots) {
      const aircraft = this.world.findAircraft(id);
      if (!aircraft?.alive) continue;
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
    const aircraft = this.world.findAircraft(id);
    aircraft?.relaunch(this.launchState(aircraft.faction));
    this.pending.push({ type: 'playerLaunched', id });
  }

  private launchState(faction: Faction): FlightState {
    const { mode } = this.mission.definition;
    // Teams start apart, everybody else shares the same places.
    const queue = mode === 'teams' ? faction : '';
    const launched = this.launches.get(queue) ?? 0;
    this.launches.set(queue, launched + 1);
    const slot = launched % LAUNCH_SLOTS;
    if (mode === 'coop') return this.world.runwayLaunch(slot);
    if (mode === 'versus') return this.world.arenaLaunch((slot / LAUNCH_SLOTS) * Math.PI * 2);
    const side = faction === 'blue' ? Math.PI : 0;
    return this.world.arenaLaunch(side + (slot - (LAUNCH_SLOTS - 1) / 2) * TEAM_SPREAD);
  }
}

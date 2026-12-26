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
import type { MissionDefinition } from '../domain/mission/MissionDefinition';
import { factionForPilot, MissionManager } from '../domain/mission/MissionManager';
import { placeStructures } from '../domain/mission/placeStructures';
import type { GameEvent } from '../domain/shared/events';
import { vec3 } from '../domain/shared/math';
import { createRandom } from '../domain/shared/random';
import { keepInAirspace } from '../domain/world/airspace';
import type { Terrain } from '../domain/world/Terrain';
import { WorldManager } from '../domain/world/WorldManager';

export const TICK_RATE = 60;
export const TICK = 1 / TICK_RATE;

const SERVICE_PER_SECOND = 0.4;
const ARENA_SLOTS = 4;
/** Where AI pilots look for a fight: around the middle of the map. */
const ARENA_ROUTE = [vec3(0, 420, -500), vec3(500, 420, 0), vec3(0, 420, 500), vec3(-500, 420, 0)];

export interface Pilot {
  readonly id: string;
  readonly callsign: string;
  readonly model: PlayerModel;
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
  private launches = 0;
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
    // Friends take the places of AI pilots.
    const rival = this.mission.roster.pilots.find(({ id }) => this.ai.controls(id));
    if (rival) this.removePilot(rival.id);
    const faction = factionForPilot(this.mission.definition, pilot.id);
    if (pilot.remote) this.remotePilots.add(pilot.id);
    this.mission.roster.enlist(pilot.id, pilot.callsign);
    const { id, callsign, model } = pilot;
    this.world.addAircraft(new Aircraft({ id, callsign, faction, model }, this.launchState()));
    this.pending.push({ type: 'playerLaunched', id: pilot.id });
  }

  /** Somebody who starts a dogfight alone gets AI opponents. */
  private inviteRivals(): void {
    const { rivals, mode } = this.mission.definition;
    if (mode !== 'versus' || !rivals || this.mission.roster.size !== 1) return;
    rivals.forEach(({ callsign, model, skill }, i) => {
      const id = `rival-${i + 1}`;
      this.mission.roster.enlist(id, callsign);
      this.world.addAircraft(new Aircraft({ id, callsign, faction: id, model }, this.launchState()));
      this.ai.assign(id, { skill, route: ARENA_ROUTE });
    });
  }

  removePilot(id: string): void {
    this.mission.roster.discharge(id);
    this.remotePilots.delete(id);
    this.removeAircraft(id);
  }

  step(inputs: ReadonlyMap<string, ControlInput>): void {
    if (!this.started) {
      this.started = true;
      this.inviteRivals();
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
    this.world.findAircraft(id)?.relaunch(this.launchState());
    this.pending.push({ type: 'playerLaunched', id });
  }

  private launchState(): FlightState {
    const slot = this.launches++;
    return this.mission.definition.mode === 'versus'
      ? this.world.arenaLaunch(slot % ARENA_SLOTS, ARENA_SLOTS)
      : this.world.runwayLaunch(slot % ARENA_SLOTS);
  }
}

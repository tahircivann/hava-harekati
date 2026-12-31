import { Aircraft } from '../domain/aircraft/Aircraft';
import type { CollisionWorld } from '../domain/combat/CollisionWorld';
import { ProjectileSystem } from '../domain/combat/ProjectileSystem';
import { AIM_ASSIST, WeaponSystem } from '../domain/combat/WeaponSystem';
import type { ControlInput } from '../domain/flight/ControlInput';
import type { FlightState } from '../domain/flight/FlightController';
import type { MissionDefinition } from '../domain/mission/MissionDefinition';
import type { MissionStatus } from '../domain/mission/MissionManager';
import { placeStructures } from '../domain/mission/placeStructures';
import type { GameEvent } from '../domain/shared/events';
import { add, damp, length, lerpAttitude, lerpVec, scale, subtract, ZERO, type Vec3 } from '../domain/shared/math';
import { createRandom } from '../domain/shared/random';
import { keepInAirspace } from '../domain/world/airspace';
import type { Terrain } from '../domain/world/Terrain';
import { WorldManager } from '../domain/world/WorldManager';
import { buildFrame, type Frame } from './Frame';
import { MAX_CATCH_UP, type GameSession, type Link } from './GameSession';
import { TICK } from './GameSimulation';
import { packInput, unpackInput, type AircraftState, type PackedInput, type Snapshot } from './protocol';

/** Others are shown this many ticks in the past, so there is always a next snapshot to blend to. */
const INTERPOLATION_TICKS = 7;
const TICKS_PER_SEND = 2;
/** Larger corrections are relaunches, not prediction errors, and are not smoothed. */
const SNAP_DISTANCE = 80;
/** Rounds the local counter may differ from the host while the trigger is held. */
const AMMO_TOLERANCE = 30;

/**
 * Plays a mission that another machine simulates. The own aircraft is predicted locally and
 * corrected by the host, so steering never waits for the network. Everything else is shown as the
 * host reported it a moment ago.
 */
export class GuestSession implements GameSession {
  private readonly world: WorldManager;
  private readonly projectiles: ProjectileSystem;
  private readonly weapons: WeaponSystem;
  private snapshots: Snapshot[] = [];
  private playhead = 0;
  private events: GameEvent[] = [];
  private mission: MissionStatus | null = null;

  private accumulator = 0;
  private ticks = 0;
  private sequence = 0;
  private unacknowledged: { sequence: number; input: ControlInput }[] = [];
  private outgoing: PackedInput[] = [];
  private previousOwn: FlightState | null = null;
  private triggerReleasedFor = 10;
  /** Offset between what was shown and what the host says, faded out over a moment. */
  private correction: Vec3 = ZERO;
  private silence = 0;

  constructor(
    readonly definition: MissionDefinition,
    terrain: Terrain,
    private readonly collision: CollisionWorld,
    readonly pilotId: string,
    private readonly sendInputs: (sequence: number, inputs: readonly PackedInput[]) => void,
  ) {
    this.world = new WorldManager(terrain);
    this.projectiles = new ProjectileSystem(collision, this.world);
    this.weapons = new WeaponSystem(this.world, this.projectiles, createRandom(1), (event) => {
      this.events.push(event);
    });
    placeStructures(definition, this.world);
    for (const structure of this.world.structures) {
      collision.placeStructure(structure.id, structure.spec.hull, structure.position, structure.placement.yaw);
    }
  }

  get link(): Link {
    // Inputs without an answer, one per tick.
    return { delay: this.unacknowledged.length * TICK, silence: this.silence };
  }

  receive(snapshot: Snapshot): void {
    this.silence = 0;
    if (this.snapshots.length === 0) this.playhead = snapshot.tick - INTERPOLATION_TICKS;
    this.snapshots.push(snapshot);
    this.mission = snapshot.mission ?? this.mission;

    for (const [id, health] of snapshot.structures) {
      this.world.findStructure(id)?.synchronize(health);
      if (health <= 0) this.collision.remove(id);
    }
    const own = snapshot.aircraft.find((a) => a.id === this.pilotId);
    if (own) this.reconcile(own, snapshot.acknowledged);
  }

  advance(seconds: number, input: ControlInput): void {
    const elapsed = Math.min(seconds, MAX_CATCH_UP);
    this.accumulator += elapsed;
    this.silence += seconds;
    this.correction = scale(this.correction, damp(1, 0, 7, elapsed));
    while (this.accumulator >= TICK) {
      this.accumulator -= TICK;
      this.step(input);
    }
  }

  frame(): Frame {
    const alpha = this.accumulator / TICK;
    return buildFrame(this.world, this.projectiles, this.mission ?? WAITING, this.pilotId, (aircraft) => {
      const { position, attitude } = aircraft.flight;
      if (aircraft.id !== this.pilotId || !this.previousOwn) return { position, attitude };
      return {
        position: add(lerpVec(this.previousOwn.position, position, alpha), this.correction),
        attitude: lerpAttitude(this.previousOwn.attitude, attitude, alpha),
      };
    });
  }

  drainEvents(): GameEvent[] {
    const events = this.events;
    this.events = [];
    return events;
  }

  dispose(): void {
    this.collision.dispose();
  }

  private step(rawInput: ControlInput): void {
    this.ticks += 1;
    // Predict with exactly what the host will receive after packing.
    const packed = packInput(rawInput);
    const input = unpackInput(packed);
    this.sequence += 1;
    this.unacknowledged.push({ sequence: this.sequence, input });
    this.outgoing.push(packed);
    if (this.ticks % TICKS_PER_SEND === 0) {
      this.sendInputs(this.sequence, this.outgoing);
      this.outgoing = [];
    }

    this.showOthers();

    const own = this.world.findAircraft(this.pilotId);
    this.triggerReleasedFor = input.fire ? 0 : this.triggerReleasedFor + TICK;
    if (own?.alive) {
      this.previousOwn = own.flight;
      this.predict(own, input);
      // Rockets and smoke come from the host. Only the seeker works here, for the marker on the screen.
      const predicted = { ...input, bomb: false, smoke: false };
      this.weapons.update(own, predicted, AIM_ASSIST.local, TICK);
    }
    for (const aircraft of this.world.aircraft) {
      if (!aircraft.alive) this.collision.remove(aircraft.id);
      else this.collision.placeAircraft(aircraft.id, aircraft.spec.hull, aircraft.position, aircraft.flight.attitude);
    }
    this.collision.refresh();
    for (const { projectile, hit } of this.projectiles.step(TICK)) {
      // What it damages is for the host to say; bomb blasts arrive as events.
      if (projectile.kind === 'bullet') {
        this.events.push({ type: 'bulletImpact', position: hit.point, surface: hit.surface });
      }
    }
  }

  /** Whoever hits a mountain stays there until the host says what happened, instead of flying on inside it. */
  private predict(own: Aircraft, input: ControlInput): void {
    const { x, y, z } = own.position;
    if (y > this.world.terrain.surfaceAt(x, z)) own.fly(keepInAirspace(own.flight, input), TICK);
  }

  /** Rewinds the own aircraft to the host's state and replays the inputs the host has not seen yet. */
  private reconcile(state: AircraftState, acknowledged: number): void {
    this.unacknowledged = this.unacknowledged.filter((entry) => entry.sequence > acknowledged);
    const before = this.world.findAircraft(this.pilotId);
    const own = this.asReported(state);
    const shown = (before ?? own).position;
    const wasAlive = (before ?? own).alive;
    const local = own.loadout;
    const trusted =
      this.triggerReleasedFor < 0.5 && wasAlive && own === before && Math.abs(local.ammo - state.loadout.ammo) < AMMO_TOLERANCE;
    own.synchronize(state.flight, {
      ...state.loadout,
      ammo: trusted ? local.ammo : state.loadout.ammo,
    });
    for (const { input } of this.unacknowledged) {
      this.predict(own, input);
    }

    const error = subtract(shown, own.position);
    const relaunched = !wasAlive || length(error) > SNAP_DISTANCE;
    this.correction = relaunched ? ZERO : add(this.correction, error);
    // Shift the blend start as well, otherwise the correction would count twice.
    this.previousOwn =
      relaunched || !this.previousOwn
        ? null
        : { ...this.previousOwn, position: subtract(this.previousOwn.position, error) };
  }

  /** The aircraft with this id, replaced if the pilot has changed to another model. */
  private asReported(state: AircraftState): Aircraft {
    const known = this.world.findAircraft(state.id);
    if (known?.spec.model === state.model) return known;
    this.collision.remove(state.id);
    const aircraft = new Aircraft(state, state.flight);
    this.world.addAircraft(aircraft);
    return aircraft;
  }

  /** Moves all other aircraft to where they were at the playhead and releases events due by then. */
  private showOthers(): void {
    const latest = this.snapshots.at(-1);
    if (!latest) return;
    const wanted = latest.tick - INTERPOLATION_TICKS;
    this.playhead += 1;
    // Follow the host's clock gently; jump only after a long stall.
    if (Math.abs(wanted - this.playhead) > 40) this.playhead = wanted;
    else this.playhead += (wanted - this.playhead) * 0.05;

    while (this.snapshots.length > 1 && this.snapshots[1]!.tick <= this.playhead) {
      this.play(this.snapshots.shift()!.events);
    }
    const from = this.snapshots[0]!;
    const to = this.snapshots[1] ?? from;
    if (from.tick <= this.playhead && from.events.length > 0) {
      this.play(from.events);
      this.snapshots[0] = { ...from, events: [] };
    }
    const span = to.tick - from.tick;
    const t = span > 0 ? Math.min(1, Math.max(0, (this.playhead - from.tick) / span)) : 1;

    const present = new Set([this.pilotId]);
    for (const next of to.aircraft) {
      if (next.id === this.pilotId) continue;
      present.add(next.id);
      const before = from.aircraft.find((a) => a.id === next.id) ?? next;
      const aircraft = this.asReported(next);
      const jumped = length(subtract(next.flight.position, before.flight.position)) > SNAP_DISTANCE;
      aircraft.synchronize(
        jumped
          ? next.flight
          : {
              ...next.flight,
              position: lerpVec(before.flight.position, next.flight.position, t),
              attitude: lerpAttitude(before.flight.attitude, next.flight.attitude, t),
            },
        next.loadout,
      );
    }
    this.projectiles.showRockets(
      to.rockets.map((next) => {
        const before = from.rockets.find(({ id }) => id === next.id) ?? next;
        return { ...next, position: lerpVec(before.position, next.position, t) };
      }),
    );
    for (const { id } of [...this.world.aircraft]) {
      if (present.has(id)) continue;
      this.world.removeAircraft(id);
      this.collision.remove(id);
    }
  }

  private play(events: readonly GameEvent[]): void {
    for (const event of events) {
      if (event.type === 'gunFired' || event.type === 'bombReleased') {
        // The own shots were already fired by the local prediction.
        if (event.by === this.pilotId) continue;
        const faction = this.world.factionOf(event.by) ?? event.by;
        if (event.type === 'gunFired') {
          this.projectiles.addBullet(event.by, faction, event.origin, event.velocity, 0);
        } else {
          this.projectiles.addBomb(event.by, faction, event.origin, event.velocity);
        }
      }
      this.events.push(event);
    }
  }
}

const WAITING: MissionStatus = {
  phase: 'active',
  kind: 'eliminate',
  objective: 0,
  objectiveCount: 1,
  label: '',
  done: 0,
  total: 1,
  note: '',
  spares: null,
  elapsed: 0,
  pilots: [],
  teams: [],
  ladder: null,
  rivalry: null,
  markers: [],
};

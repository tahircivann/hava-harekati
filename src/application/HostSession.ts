import type { PlayerModel } from '../domain/aircraft/AircraftSpec';
import type { CollisionWorld } from '../domain/combat/CollisionWorld';
import { NEUTRAL_INPUT, type ControlInput } from '../domain/flight/ControlInput';
import type { MissionDefinition } from '../domain/mission/MissionDefinition';
import type { GameEvent } from '../domain/shared/events';
import { lerpAttitude, lerpVec } from '../domain/shared/math';
import type { Terrain } from '../domain/world/Terrain';
import { buildFrame, type Frame, type Pose } from './Frame';
import { MAX_CATCH_UP, type GameSession } from './GameSession';
import { GameSimulation, TICK, type Pilot } from './GameSimulation';
import { describeAircraft, unpackInput, type GuestMessage, type Snapshot } from './protocol';

const TICKS_PER_SNAPSHOT = 3;
/** The scores go out this often, and at once when something has happened. */
const TICKS_PER_STATUS = 12;
/** Events that never change a score. */
const CHATTER: ReadonlySet<GameEvent['type']> = new Set(['gunFired', 'aircraftHit', 'structureHit']);
/** Inputs waiting beyond this are skipped, so a guest who lagged does not stay behind forever. */
const MAX_WAITING_INPUTS = 10;

interface Guest {
  waiting: { sequence: number; input: ControlInput }[];
  received: number;
  applied: number;
  current: ControlInput;
}

/**
 * Runs the authoritative simulation. This is the solo game as well: a host without guests.
 */
export class HostSession implements GameSession {
  readonly pilotId: string;
  private readonly simulation: GameSimulation;
  private readonly guests = new Map<string, Guest>();
  private readonly previousPoses = new Map<string, Pose>();
  private accumulator = 0;
  private localEvents: GameEvent[] = [];
  private guestEvents: GameEvent[] = [];

  constructor(
    readonly definition: MissionDefinition,
    terrain: Terrain,
    private readonly collision: CollisionWorld,
    seed: number,
    /** Null to watch AI pilots only. */
    pilot: Pilot | null,
    private readonly sendSnapshot: (guestId: string, snapshot: Snapshot) => void = () => {},
  ) {
    this.pilotId = pilot?.id ?? '';
    this.simulation = new GameSimulation(definition, terrain, collision, seed);
    if (pilot) this.simulation.addPilot(pilot);
  }

  addGuest(pilot: Pilot): void {
    this.guests.set(pilot.id, { waiting: [], received: 0, applied: 0, current: NEUTRAL_INPUT });
    this.simulation.addPilot({ ...pilot, remote: true });
  }

  changeAircraft(pilotId: string, model: PlayerModel): void {
    this.simulation.changeAircraft(pilotId, model);
  }

  /** For everybody in this battle, from now on. */
  setRivalry(on: boolean): void {
    this.simulation.mission.setRivalry(on);
  }

  removeGuest(id: string): void {
    if (this.guests.delete(id)) this.simulation.removePilot(id);
  }

  receiveInput(guestId: string, message: Extract<GuestMessage, { type: 'input' }>): void {
    const guest = this.guests.get(guestId);
    if (!guest) return;
    message.inputs.forEach((packed, i) => {
      const sequence = message.sequence - (message.inputs.length - 1 - i);
      if (sequence <= guest.received) return;
      guest.received = sequence;
      guest.waiting.push({ sequence, input: unpackInput(packed) });
    });
    if (guest.waiting.length > MAX_WAITING_INPUTS) guest.waiting.splice(0, guest.waiting.length - 2);
  }

  advance(seconds: number, input: ControlInput): void {
    this.accumulator += Math.min(seconds, MAX_CATCH_UP);
    while (this.accumulator >= TICK) {
      this.accumulator -= TICK;
      this.step(input);
    }
  }

  frame(): Frame {
    const alpha = this.accumulator / TICK;
    const { world, projectiles, mission } = this.simulation;
    return buildFrame(world, projectiles, mission.status(), this.pilotId, (aircraft) => {
      const { position, attitude } = aircraft.flight;
      const previous = this.previousPoses.get(aircraft.id);
      if (!previous) return { position, attitude };
      return {
        position: lerpVec(previous.position, position, alpha),
        attitude: lerpAttitude(previous.attitude, attitude, alpha),
      };
    });
  }

  drainEvents(): GameEvent[] {
    const events = this.localEvents;
    this.localEvents = [];
    return events;
  }

  dispose(): void {
    this.collision.dispose();
  }

  private step(input: ControlInput): void {
    const { simulation } = this;
    this.previousPoses.clear();
    for (const { id, flight } of simulation.world.aircraft) this.previousPoses.set(id, flight);

    const inputs = new Map([[this.pilotId, input]]);
    for (const [id, guest] of this.guests) {
      // A guest whose input is late keeps doing what they did last.
      const next = guest.waiting.shift();
      if (next) {
        guest.current = next.input;
        guest.applied = next.sequence;
      }
      inputs.set(id, guest.current);
    }
    simulation.step(inputs);

    for (const event of simulation.drainEvents()) {
      this.localEvents.push(event);
      // A new aircraft starts at the runway: blending from the wreck would streak across the map.
      if (event.type === 'playerLaunched') this.previousPoses.delete(event.id);
      // Guests simulate bullets themselves and see their own impacts.
      if (this.guests.size > 0 && event.type !== 'bulletImpact') this.guestEvents.push(event);
    }
    if (simulation.tick % TICKS_PER_SNAPSHOT === 0 && this.guests.size > 0) this.publish();
  }

  private publish(): void {
    const { world, mission, tick } = this.simulation;
    const status = mission.status();
    // Places to fly to move with the enemy, so they have to be fresh.
    const news = tick % TICKS_PER_STATUS === 0 || status.markers.length > 0 || this.guestEvents.some(({ type }) => !CHATTER.has(type));
    const shared = {
      type: 'snapshot',
      tick,
      aircraft: [...world.aircraft].map(describeAircraft),
      rockets: this.simulation.projectiles.rockets,
      structures: [...world.structures].map((s) => [s.id, s.health] as const),
      mission: news ? status : null,
      events: this.guestEvents,
    } as const;
    this.guestEvents = [];
    for (const [id, guest] of this.guests) {
      this.sendSnapshot(id, { ...shared, acknowledged: guest.applied });
    }
  }
}

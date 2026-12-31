import type { Aircraft } from '../domain/aircraft/Aircraft';
import type { PlayerModel } from '../domain/aircraft/AircraftSpec';
import type { CollisionWorld } from '../domain/combat/CollisionWorld';
import { NEUTRAL_INPUT, type ControlInput } from '../domain/flight/ControlInput';
import type { MissionDefinition } from '../domain/mission/MissionDefinition';
import type { MissionStatus } from '../domain/mission/MissionManager';
import type { GameEvent } from '../domain/shared/events';
import { lerpAttitude, lerpVec } from '../domain/shared/math';
import type { Terrain } from '../domain/world/Terrain';
import { buildFrame, type Frame, type Pose } from './Frame';
import { MAX_CATCH_UP, type GameSession } from './GameSession';
import { GameSimulation, TICK, type Pilot } from './GameSimulation';
import { unpackInput, type GuestMessage, type News, type Snapshot } from './protocol';
import { isPassing, NameBook, type AircraftState, type Name } from './shorthand';

const TICKS_PER_SNAPSHOT = 3;
/** The scores go out this often, and at once when something has happened. */
const TICKS_PER_STATUS = 60;
/** Inputs waiting beyond this are skipped, so a guest who lagged does not stay behind forever. */
const MAX_WAITING_INPUTS = 24;
/** An uneven connection needs a few inputs in reserve. If more than one was left over for so many ticks, one is skipped. */
const RESERVE_TICKS = 40;

interface Guest {
  waiting: { readonly sequence: number; input: ControlInput }[];
  received: number;
  applied: number;
  current: ControlInput;
  /** Fewest inputs left over lately, and since how many ticks. */
  spare: number;
  spareFor: number;
}

/** Where the messages for the guests go. */
export interface GuestLine {
  snapshot(guestId: string, snapshot: Snapshot): void;
  news(news: News): void;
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
  private readonly names = new NameBook();
  /** Somebody has just come in and knows nothing yet. */
  private newcomers = false;
  /** Health of the buildings as the guests know it. */
  private toldStructures = '';

  constructor(
    readonly definition: MissionDefinition,
    terrain: Terrain,
    private readonly collision: CollisionWorld,
    seed: number,
    /** Null to watch AI pilots only. */
    pilot: Pilot | null,
    private readonly line: GuestLine = { snapshot: () => {}, news: () => {} },
  ) {
    this.pilotId = pilot?.id ?? '';
    this.simulation = new GameSimulation(definition, terrain, collision, seed);
    if (pilot) this.simulation.addPilot(pilot);
  }

  addGuest(pilot: Pilot): void {
    this.guests.set(pilot.id, { waiting: [], received: 0, applied: 0, current: NEUTRAL_INPUT, spare: Infinity, spareFor: 0 });
    this.newcomers = true;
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
    if (guest.waiting.length > MAX_WAITING_INPUTS) guest.waiting.splice(0, guest.waiting.length - 4);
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
      this.keepReserveSmall(guest);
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

  /** After a hitch inputs pile up, and every one of them is a delay. One less at a time goes unnoticed. */
  private keepReserveSmall(guest: Guest): void {
    guest.spare = Math.min(guest.spare, guest.waiting.length);
    guest.spareFor += 1;
    if (guest.spareFor < RESERVE_TICKS) return;
    const [skipped, next] = guest.waiting;
    if (guest.spare > 1 && skipped && next) {
      guest.waiting.shift();
      // The button may have been pressed for this one moment only.
      const { bomb, smoke } = next.input;
      next.input = { ...next.input, bomb: bomb || skipped.input.bomb, smoke: smoke || skipped.input.smoke };
    }
    guest.spare = Infinity;
    guest.spareFor = 0;
  }

  private publish(): void {
    const { world, projectiles, tick } = this.simulation;
    const fresh = this.names.enter(world.aircraft);
    const status = this.simulation.mission.status();
    const events = this.guestEvents;
    this.guestEvents = [];
    this.tellNews(fresh, status, events.filter((event) => !isPassing(event)));
    const scene = { aircraft: [...world.aircraft].map(describeAircraft), rockets: projectiles.rockets, markers: status.markers, events: events.filter(isPassing) };
    for (const [id, guest] of this.guests) {
      this.line.snapshot(id, { type: 'snapshot', tick, acknowledged: guest.applied, ...this.names.pack(scene, id) });
    }
  }

  private tellNews(fresh: Name[], mission: MissionStatus, events: readonly GameEvent[]): void {
    const { world, tick } = this.simulation;
    const structures = [...world.structures].map((s) => [s.id, s.health] as const);
    const health = JSON.stringify(structures);
    const damaged = health !== this.toldStructures;
    const names = this.newcomers ? this.names.all : fresh;
    const due = this.newcomers || events.length > 0 || Math.floor(tick / TICKS_PER_STATUS) !== Math.floor((tick - TICKS_PER_SNAPSHOT) / TICKS_PER_STATUS);
    if (!due && !damaged && names.length === 0) return;
    this.line.news({
      type: 'news',
      tick,
      names: names.length > 0 ? names : null,
      mission: due ? mission : null,
      structures: damaged || this.newcomers ? structures : null,
      events,
    });
    this.newcomers = false;
    this.toldStructures = health;
  }
}

const describeAircraft = ({ id, callsign, faction, spec, flight, loadout }: Aircraft): AircraftState => ({ id, callsign, faction, model: spec.model, flight, loadout });

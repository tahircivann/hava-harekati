import type { AircraftModel } from '../domain/aircraft/AircraftSpec';
import { sanitizeInput, type ControlInput } from '../domain/flight/ControlInput';
import type { FlightState } from '../domain/flight/FlightController';
import type { MissionStatus } from '../domain/mission/MissionManager';
import type { Aircraft, Loadout } from '../domain/aircraft/Aircraft';
import type { GameEvent } from '../domain/shared/events';
import type { Faction } from '../domain/shared/Faction';
import type { Pilot } from './GameSimulation';

/** Raise whenever messages or game rules change, so old and new builds do not meet in one room. */
export const PROTOCOL_VERSION = 1;

export interface AircraftState {
  readonly id: string;
  readonly callsign: string;
  readonly faction: Faction;
  readonly model: AircraftModel;
  readonly flight: FlightState;
  readonly loadout: Loadout;
}

export interface Snapshot {
  readonly type: 'snapshot';
  readonly tick: number;
  /** Last input of the receiving guest that is part of this state. */
  readonly acknowledged: number;
  readonly aircraft: readonly AircraftState[];
  readonly structures: readonly (readonly [id: string, health: number])[];
  readonly mission: MissionStatus;
  readonly events: readonly GameEvent[];
}

export type HostMessage =
  | { readonly type: 'welcome'; readonly pilotId: string }
  | { readonly type: 'refused'; readonly reason: string }
  | { readonly type: 'roster'; readonly pilots: readonly Pilot[] }
  | { readonly type: 'start'; readonly missionId: string }
  | { readonly type: 'lobby' }
  | Snapshot;

/** Steering in hundredths, throttle, and boost / fire / bomb as bits. */
export type PackedInput = readonly [steerX: number, steerY: number, throttle: number, buttons: number];

export type GuestMessage =
  | { readonly type: 'hello'; readonly version: number; readonly callsign: string }
  /** `inputs` are consecutive; the last one has the sequence number `sequence`. */
  | { readonly type: 'input'; readonly sequence: number; readonly inputs: readonly PackedInput[] };

export const describeAircraft = (aircraft: Aircraft): AircraftState => ({
  id: aircraft.id,
  callsign: aircraft.callsign,
  faction: aircraft.faction,
  model: aircraft.spec.model,
  flight: aircraft.flight,
  loadout: aircraft.loadout,
});

export const packInput = (input: ControlInput): PackedInput => [
  Math.round(input.steerX * 100),
  Math.round(input.steerY * 100),
  Math.sign(input.throttle),
  (input.boost ? 1 : 0) | (input.fire ? 2 : 0) | (input.bomb ? 4 : 0),
];

export const unpackInput = (packed: PackedInput): ControlInput =>
  sanitizeInput({
    steerX: packed[0] / 100,
    steerY: packed[1] / 100,
    throttle: packed[2],
    boost: (packed[3] & 1) !== 0,
    fire: (packed[3] & 2) !== 0,
    bomb: (packed[3] & 4) !== 0,
  });

/** Text for the wire. Three decimals are millimetres and milliradians, more would be wasted. */
export const encode = (message: HostMessage | GuestMessage): string =>
  JSON.stringify(message, (_key, value: unknown) =>
    typeof value === 'number' && !Number.isInteger(value) ? Math.round(value * 1000) / 1000 : value,
  );

const MAX_CALLSIGN = 14;
const MAX_INPUTS = 30;

const parse = (text: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export const cleanCallsign = (raw: unknown): string => {
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, MAX_CALLSIGN) : '';
  return name || 'Pilot';
};

/** Checks everything a guest sends: the host must survive broken or hostile clients. */
export const decodeGuestMessage = (text: string): GuestMessage | null => {
  const raw = parse(text);
  if (raw?.type === 'hello') {
    return { type: 'hello', version: Number(raw.version), callsign: cleanCallsign(raw.callsign) };
  }
  if (raw?.type === 'input' && Number.isSafeInteger(raw.sequence) && Array.isArray(raw.inputs)) {
    const inputs = raw.inputs
      .slice(-MAX_INPUTS)
      .filter((i): i is PackedInput => Array.isArray(i) && i.length === 4 && i.every(Number.isFinite));
    return { type: 'input', sequence: raw.sequence as number, inputs };
  }
  return null;
};

const HOST_MESSAGE_TYPES = new Set(['welcome', 'refused', 'roster', 'start', 'lobby', 'snapshot']);

/** Guests trust the host they chose to join and only check that the message is one of ours. */
export const decodeHostMessage = (text: string): HostMessage | null => {
  const raw = parse(text);
  return raw && HOST_MESSAGE_TYPES.has(String(raw.type)) ? (raw as unknown as HostMessage) : null;
};

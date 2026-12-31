import { toPlayerModel, type AircraftModel, type PlayerModel } from '../domain/aircraft/AircraftSpec';
import { sanitizeInput, type ControlInput } from '../domain/flight/ControlInput';
import type { FlightState } from '../domain/flight/FlightController';
import type { BattleRules } from '../domain/mission/missions';
import type { TimeOfDay } from '../domain/mission/MissionDefinition';
import type { MissionStatus } from '../domain/mission/MissionManager';
import type { Aircraft, Loadout } from '../domain/aircraft/Aircraft';
import type { GameEvent } from '../domain/shared/events';
import type { RocketState } from '../domain/combat/ProjectileSystem';
import type { Faction } from '../domain/shared/Faction';
import type { Pilot } from './GameSimulation';

/** Raise whenever messages or game rules change, so old and new builds do not meet in one room. */
export const PROTOCOL_VERSION = 24;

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
  readonly rockets: readonly RocketState[];
  readonly structures: readonly (readonly [id: string, health: number])[];
  /** Null while nothing but the clock has changed: it is large, and guests keep the last one. */
  readonly mission: MissionStatus | null;
  readonly events: readonly GameEvent[];
}

export type HostMessage =
  | { readonly type: 'welcome'; readonly pilotId: string }
  | { readonly type: 'refused'; readonly reason: string }
  | { readonly type: 'roster'; readonly pilots: readonly Pilot[]; readonly rivalry: boolean }
  | {
      readonly type: 'start';
      readonly missionId: string;
      readonly timeOfDay: TimeOfDay;
      /** Null when the mission is no battle between players. */
      readonly rules: BattleRules | null;
    }
  | { readonly type: 'lobby' }
  /** Who holds the talk button right now. */
  | { readonly type: 'talking'; readonly pilotIds: readonly string[] }
  | Snapshot;

/** Aim point in half milliradians or null, steering in hundredths, throttle, roll and rudder as signs, and everything else as bits. */
export type PackedInput = readonly [
  steerX: number,
  steerY: number,
  throttle: number,
  roll: number,
  rudder: number,
  buttons: number,
  aimYaw: number | null,
  aimPitch: number | null,
];

export type GuestMessage =
  | { readonly type: 'hello'; readonly version: number; readonly callsign: string; readonly model: PlayerModel; readonly key: string }
  /** Another aircraft, for the next launch or the next visit to the base. */
  | { readonly type: 'choose'; readonly model: PlayerModel }
  /** Whether the next mission may start. */
  | { readonly type: 'ready'; readonly ready: boolean }
  | { readonly type: 'talk'; readonly on: boolean }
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

const AIM_STEPS = 2000;

export const packInput = (input: ControlInput): PackedInput => [
  Math.round(input.steerX * 100),
  Math.round(input.steerY * 100),
  Math.sign(input.throttle),
  Math.sign(input.roll),
  Math.sign(input.rudder),
  (input.boost ? 1 : 0) |
    (input.fire ? 2 : 0) |
    (input.bomb ? 4 : 0) |
    (input.airbrake ? 8 : 0) |
    (input.flaps ? 16 : 0) |
    (input.smoke ? 32 : 0),
  input.aim && Math.round(input.aim.yaw * AIM_STEPS),
  input.aim && Math.round(input.aim.pitch * AIM_STEPS),
];

export const unpackInput = (packed: PackedInput): ControlInput =>
  sanitizeInput({
    aim: packed[6] === null || packed[7] === null ? null : { yaw: packed[6] / AIM_STEPS, pitch: packed[7] / AIM_STEPS },
    steerX: packed[0] / 100,
    steerY: packed[1] / 100,
    throttle: packed[2],
    roll: packed[3],
    rudder: packed[4],
    boost: (packed[5] & 1) !== 0,
    fire: (packed[5] & 2) !== 0,
    bomb: (packed[5] & 4) !== 0,
    airbrake: (packed[5] & 8) !== 0,
    flaps: (packed[5] & 16) !== 0,
    smoke: (packed[5] & 32) !== 0,
  });

/** An aircraft without the names of its fields. They would be most of what a host has to send. */
type PackedAircraft = readonly [
  id: string,
  callsign: string,
  /** Empty when the pilot flies for themselves: then it is the id. */
  faction: string,
  model: AircraftModel,
  flight: readonly (number | boolean)[],
  loadout: readonly number[],
];

const packAircraft = ({ id, callsign, faction, model, flight: f, loadout: l }: AircraftState): PackedAircraft => [
  id,
  callsign,
  faction === id ? '' : faction,
  model,
  [f.position.x, f.position.y, f.position.z, f.attitude.yaw, f.attitude.pitch, f.attitude.bank, f.speed, f.load, f.rollRate, f.swing, f.throttle, f.boostCharge, f.boosting, f.flaps, f.braking],
  [l.health, l.ammo, l.bombs, l.rockets, l.smoke, l.smokeTime],
];

const unpackAircraft = ([id, callsign, faction, model, flight, loadout]: PackedAircraft): AircraftState => {
  const [x, y, z, yaw, pitch, bank, speed, load, rollRate, swing, throttle, boostCharge, boosting, flaps, braking] = flight as readonly number[] as FlightNumbers;
  const [health, ammo, bombs, rockets, smoke, smokeTime] = loadout as LoadoutNumbers;
  return {
    id,
    callsign,
    faction: faction || id,
    model,
    flight: { position: { x, y, z }, attitude: { yaw, pitch, bank }, speed, load, rollRate, swing, throttle, boostCharge, boosting: Boolean(boosting), flaps, braking: Boolean(braking) },
    loadout: { health, ammo, bombs, rockets, smoke, smokeTime },
  };
};
type N = number;
type FlightNumbers = readonly [N, N, N, N, N, N, N, N, N, N, N, N, N, N, N];
type LoadoutNumbers = readonly [N, N, N, N, N, N];

/** Text for the wire. Three decimals are millimetres and milliradians, more would be wasted. */
export const encode = (message: HostMessage | GuestMessage): string =>
  JSON.stringify(message.type === 'snapshot' ? { ...message, aircraft: message.aircraft.map(packAircraft) } : message, (_key, value: unknown) =>
    typeof value === 'number' && !Number.isInteger(value) ? Math.round(value * 1000) / 1000 : value,
  );

export const NO_NAME = 'Pilot';
const MAX_CALLSIGN = 14;
const MAX_KEY = 24;
const MAX_INPUTS = 30;

const parse = (text: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** Falls back to "Pilot" when nothing usable is left. */
export const cleanCallsign = (raw: unknown): string => {
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, MAX_CALLSIGN) : '';
  return name || NO_NAME;
};

/** Checks everything a guest sends: the host must survive broken or hostile clients. */
const isPackedInput = (value: unknown): value is PackedInput =>
  Array.isArray(value) &&
  value.length === 8 &&
  value.slice(0, 6).every(Number.isFinite) &&
  value.slice(6).every((v) => v === null || Number.isFinite(v));

export const decodeGuestMessage = (text: string): GuestMessage | null => {
  const raw = parse(text);
  if (raw?.type === 'hello') {
    const { version, callsign, model, key } = raw;
    return { type: 'hello', version: Number(version), callsign: cleanCallsign(callsign), model: toPlayerModel(model), key: typeof key === 'string' ? key.slice(0, MAX_KEY) : '' };
  }
  if (raw?.type === 'choose') return { type: 'choose', model: toPlayerModel(raw.model) };
  if (raw?.type === 'talk') return { type: 'talk', on: raw.on === true };
  if (raw?.type === 'ready') return { type: 'ready', ready: raw.ready === true };
  if (raw?.type === 'input' && Number.isSafeInteger(raw.sequence) && Array.isArray(raw.inputs)) {
    const inputs = raw.inputs
      .slice(-MAX_INPUTS)
      .filter(isPackedInput);
    return { type: 'input', sequence: raw.sequence as number, inputs };
  }
  return null;
};

const HOST_MESSAGE_TYPES = new Set(['welcome', 'refused', 'roster', 'start', 'lobby', 'talking', 'snapshot']);

/** Guests trust the host they chose to join and only check that the message is one of ours. */
export const decodeHostMessage = (text: string): HostMessage | null => {
  const raw = parse(text);
  if (!raw || !HOST_MESSAGE_TYPES.has(String(raw.type))) return null;
  if (raw.type === 'snapshot') return { ...(raw as unknown as Snapshot), aircraft: (raw.aircraft as PackedAircraft[]).map(unpackAircraft) };
  return raw as unknown as HostMessage;
};

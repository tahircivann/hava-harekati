import { clamp, wrapAngle } from '../shared/math';

/** A direction in the world, in radians. */
export interface AimPoint {
  readonly yaw: number;
  readonly pitch: number;
}

/** What a pilot asks for during one simulation step. Produced by players, AI and the network alike. */
export interface ControlInput {
  /** Where the nose should go. While set, the aircraft flies there and ignores `steerX` and `steerY`. */
  readonly aim: AimPoint | null;
  /** -1 hard left .. 1 hard right */
  readonly steerX: number;
  /** -1 nose down .. 1 nose up */
  readonly steerY: number;
  /** -1 close throttle .. 1 open throttle */
  readonly throttle: number;
  /** -1 roll left .. 1 roll right. Held, the aircraft keeps rolling; released, it levels itself unless `manual`. */
  readonly roll: number;
  /** -1 left .. 1 right. Swings the nose sideways with the wings nearly level. */
  readonly rudder: number;
  readonly airbrake: boolean;
  /** Flaps down: more lift when slow, more drag. Fast air pushes them back up. */
  readonly flaps: boolean;
  readonly boost: boolean;
  readonly fire: boolean;
  /** Fires a rocket, or drops a bomb from aircraft that carry those. */
  readonly bomb: boolean;
  readonly smoke: boolean;
  /** Nothing levels the aircraft: it stays in the bank the pilot leaves it in. */
  readonly manual: boolean;
}

export const NEUTRAL_INPUT: ControlInput = {
  aim: null,
  steerX: 0,
  steerY: 0,
  throttle: 0,
  roll: 0,
  rudder: 0,
  airbrake: false,
  flaps: false,
  boost: false,
  fire: false,
  bomb: false,
  smoke: false,
  manual: false,
};

const axis = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, -1, 1) : 0);

const aimPoint = (v: unknown): AimPoint | null => {
  const { yaw, pitch } = (v ?? {}) as Partial<Record<keyof AimPoint, unknown>>;
  if (typeof yaw !== 'number' || typeof pitch !== 'number' || !Number.isFinite(yaw + pitch)) return null;
  return { yaw: wrapAngle(yaw), pitch: clamp(pitch, -Math.PI / 2, Math.PI / 2) };
};

/** Input that arrives from another machine is never trusted to be in range. */
export const sanitizeInput = (raw: Partial<Record<keyof ControlInput, unknown>>): ControlInput => ({
  aim: aimPoint(raw.aim),
  steerX: axis(raw.steerX),
  steerY: axis(raw.steerY),
  throttle: axis(raw.throttle),
  roll: axis(raw.roll),
  rudder: axis(raw.rudder),
  airbrake: raw.airbrake === true,
  flaps: raw.flaps === true,
  boost: raw.boost === true,
  fire: raw.fire === true,
  bomb: raw.bomb === true,
  smoke: raw.smoke === true,
  manual: raw.manual === true,
});

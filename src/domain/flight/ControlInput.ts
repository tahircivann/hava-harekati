import { clamp } from '../shared/math';

/** What a pilot asks for during one simulation step. Produced by players, AI and the network alike. */
export interface ControlInput {
  /** -1 hard left .. 1 hard right */
  readonly steerX: number;
  /** -1 nose down .. 1 nose up */
  readonly steerY: number;
  /** -1 close throttle .. 1 open throttle */
  readonly throttle: number;
  readonly boost: boolean;
  readonly fire: boolean;
  readonly bomb: boolean;
}

export const NEUTRAL_INPUT: ControlInput = {
  steerX: 0,
  steerY: 0,
  throttle: 0,
  boost: false,
  fire: false,
  bomb: false,
};

const axis = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, -1, 1) : 0);

/** Input that arrives from another machine is never trusted to be in range. */
export const sanitizeInput = (raw: Partial<Record<keyof ControlInput, unknown>>): ControlInput => ({
  steerX: axis(raw.steerX),
  steerY: axis(raw.steerY),
  throttle: axis(raw.throttle),
  boost: raw.boost === true,
  fire: raw.fire === true,
  bomb: raw.bomb === true,
});

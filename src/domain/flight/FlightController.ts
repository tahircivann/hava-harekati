import {
  addScaled,
  approach,
  clamp,
  damp,
  forwardOf,
  lerp,
  wrapAngle,
  type Attitude,
  type Vec3,
} from '../shared/math';
import type { ControlInput } from './ControlInput';

/** Handling of one aircraft type. Speeds in m/s, angles in radians. */
export interface FlightProfile {
  readonly minSpeed: number;
  readonly maxSpeed: number;
  readonly boostSpeed: number;
  readonly acceleration: number;
  readonly turnRate: number;
  readonly pitchRate: number;
  /** How quickly the airframe follows the stick. Higher is snappier. */
  readonly response: number;
}

export interface FlightState {
  readonly position: Vec3;
  readonly attitude: Attitude;
  readonly yawRate: number;
  readonly pitchRate: number;
  readonly speed: number;
  /** 0..1 */
  readonly throttle: number;
  /** 0..1 */
  readonly boostCharge: number;
  readonly boosting: boolean;
}

export const MAX_PITCH = 1.25;
const MAX_BANK = 1.2;
/** Speed lost in a vertical climb and gained in a vertical dive, m/s. */
const CLIMB_COST = 30;
const THROTTLE_RATE = 0.7;
const BOOST_SECONDS = 4;
const BOOST_RECHARGE_SECONDS = 9;
/** Charge needed to light the boost again after it has run out. */
const BOOST_RELIGHT = 0.25;

/**
 * Arcade flight model: the stick commands turn rates, the airframe banks to match, and climbing
 * costs speed. A pure function of its inputs, so a client can predict its own aircraft and
 * replay inputs against the host's state.
 */
export class FlightController {
  constructor(private readonly profile: FlightProfile) {}

  static launch(position: Vec3, yaw: number, speed: number): FlightState {
    return {
      position,
      attitude: { yaw, pitch: 0, bank: 0 },
      yawRate: 0,
      pitchRate: 0,
      speed,
      throttle: 0.7,
      boostCharge: 1,
      boosting: false,
    };
  }

  step(state: FlightState, input: ControlInput, dt: number): FlightState {
    const p = this.profile;

    const throttle = clamp(state.throttle + input.throttle * THROTTLE_RATE * dt, 0, 1);
    const boosting = input.boost && state.boostCharge > (state.boosting ? 0 : BOOST_RELIGHT);
    const boostCharge = clamp(
      state.boostCharge + (boosting ? -dt / BOOST_SECONDS : dt / BOOST_RECHARGE_SECONDS),
      0,
      1,
    );

    const levelSpeed = boosting ? p.boostSpeed : lerp(p.minSpeed, p.maxSpeed, throttle);
    const targetSpeed = levelSpeed - Math.sin(state.attitude.pitch) * CLIMB_COST;
    const push = p.acceleration * (boosting ? 2.2 : 1) * dt;
    const speed = clamp(approach(state.speed, targetSpeed, push), p.minSpeed * 0.8, p.boostSpeed * 1.2);

    // Slower aircraft turn tighter.
    const speedFraction = clamp((speed - p.minSpeed) / (p.boostSpeed - p.minSpeed), 0, 1);
    const agility = lerp(1.15, 0.75, speedFraction);
    const yawRate = damp(state.yawRate, -input.steerX * p.turnRate * agility, p.response, dt);
    const pitchRate = damp(state.pitchRate, input.steerY * p.pitchRate * agility, p.response, dt);

    const pitch = clamp(state.attitude.pitch + pitchRate * dt, -MAX_PITCH, MAX_PITCH);
    // Keeps the turn feeling equally tight when the nose is far above or below the horizon.
    const steepness = Math.min(1.8, 1 / Math.cos(pitch));
    const attitude: Attitude = {
      yaw: wrapAngle(state.attitude.yaw + yawRate * steepness * dt),
      pitch,
      bank: damp(state.attitude.bank, (yawRate / p.turnRate) * MAX_BANK, 6, dt),
    };

    return {
      position: addScaled(state.position, forwardOf(attitude), speed * dt),
      attitude,
      yawRate,
      pitchRate: Math.abs(pitch) >= MAX_PITCH ? 0 : pitchRate,
      speed,
      throttle,
      boostCharge,
      boosting,
    };
  }
}

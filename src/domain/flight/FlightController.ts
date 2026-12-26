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
  /** Bank the pilot adds by rolling, on top of the bank of the turn. */
  readonly roll: number;
  /** 0 up .. 1 fully down */
  readonly flaps: number;
  readonly braking: boolean;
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
const ROLL_RATE = 3.4;
/** Turn that comes from holding the wings at an angle, as a share of the full turn rate. */
const ROLL_TURN = 0.45;
const RUDDER_TURN = 0.3;
const FLAP_SECONDS = 0.8;
const FLAP_TURN = 0.25;
const FLAP_DRAG = 0.24;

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
      roll: 0,
      flaps: 0,
      braking: false,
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

    const flaps = approach(state.flaps, input.flaps ? 1 : 0, dt / FLAP_SECONDS);
    const braking = input.airbrake && !boosting;
    const enginePull = boosting ? p.boostSpeed : lerp(p.minSpeed, p.maxSpeed, throttle);
    const levelSpeed = braking ? p.minSpeed * 0.85 : Math.max(p.minSpeed, enginePull * (1 - flaps * FLAP_DRAG));
    const targetSpeed = levelSpeed - Math.sin(state.attitude.pitch) * CLIMB_COST;
    const push = p.acceleration * (boosting || braking ? 2.2 : 1) * dt;
    const speed = clamp(approach(state.speed, targetSpeed, push), p.minSpeed * 0.8, p.boostSpeed * 1.2);

    // Slower aircraft turn tighter.
    const speedFraction = clamp((speed - p.minSpeed) / (p.boostSpeed - p.minSpeed), 0, 1);
    const agility = lerp(1.15, 0.75, speedFraction) * (1 + flaps * FLAP_TURN);
    const rolling = Math.abs(input.roll) > 0.05;
    const roll = rolling
      ? wrapAngle(state.roll - input.roll * ROLL_RATE * dt)
      : damp(state.roll, 0, 3.2, dt);
    const turn = clamp(input.steerX - Math.sin(roll) * ROLL_TURN, -1, 1);
    const yawRate = damp(state.yawRate, -turn * p.turnRate * agility, p.response, dt);
    const pitchRate = damp(state.pitchRate, input.steerY * p.pitchRate * agility, p.response, dt);

    const pitch = clamp(state.attitude.pitch + pitchRate * dt, -MAX_PITCH, MAX_PITCH);
    // Keeps the turn feeling equally tight when the nose is far above or below the horizon.
    const steepness = Math.min(1.8, 1 / Math.cos(pitch));
    const attitude: Attitude = {
      yaw: wrapAngle(state.attitude.yaw + (yawRate - input.rudder * RUDDER_TURN) * steepness * dt),
      pitch,
      bank: wrapAngle(damp(wrapAngle(state.attitude.bank - state.roll), (yawRate / p.turnRate) * MAX_BANK, 6, dt) + roll),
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
      roll,
      flaps,
      braking,
    };
  }
}

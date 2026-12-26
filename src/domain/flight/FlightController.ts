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
  /** Turn rate at full bank. */
  readonly turnRate: number;
  readonly pitchRate: number;
  /** Fastest roll, radians per second. */
  readonly rollRate: number;
  /** How quickly the airframe picks up a new rate. Lower feels heavier. */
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
  readonly rollRate: number;
  /** Sideways swing from the rudder, radians per second. */
  readonly swing: number;
  /** 0 up .. 1 fully down */
  readonly flaps: number;
  readonly braking: boolean;
}

export const MAX_PITCH = 1.25;
const MAX_BANK = 1.2;
/** Speed lost in a vertical climb and gained in a vertical dive, m/s. */
const CLIMB_COST = 30;
const THROTTLE_RATE = 0.5;
const BOOST_SECONDS = 4;
const BOOST_RECHARGE_SECONDS = 9;
/** Charge needed to light the boost again after it has run out. */
const BOOST_RELIGHT = 0.25;
/** How eagerly the wings go to the angle the stick asks for. */
const BANK_GAIN = 4.5;
const RUDDER_TURN = 0.16;
/** Speed a full-rate turn costs, m/s. */
const TURN_COST = 12;
const FLAP_SECONDS = 0.8;
const FLAP_TURN = 0.25;
const FLAP_DRAG = 0.24;

/**
 * Forgiving flight model with weight: the stick sets how far the wings bank, the bank makes the
 * aircraft turn, and climbing and hard turns cost speed. A pure function of its inputs, so a client can predict its own aircraft and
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
      rollRate: 0,
      swing: 0,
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
    const load = Math.min(1, Math.hypot(state.yawRate / p.turnRate, state.pitchRate / p.pitchRate));
    const targetSpeed = levelSpeed - Math.sin(state.attitude.pitch) * CLIMB_COST - load * load * TURN_COST;
    const push = p.acceleration * (boosting || braking ? 2.2 : 1) * dt;
    const speed = clamp(approach(state.speed, targetSpeed, push), p.minSpeed * 0.8, p.boostSpeed * 1.2);

    // Slower aircraft turn tighter.
    const speedFraction = clamp((speed - p.minSpeed) / (p.boostSpeed - p.minSpeed), 0, 1);
    const agility = lerp(1.15, 0.75, speedFraction) * (1 + flaps * FLAP_TURN);
    const { bank } = state.attitude;
    // Rolling by hand goes on as long as the key is held. Otherwise the stick sets the bank.
    const wantedRoll =
      Math.abs(input.roll) > 0.05
        ? -input.roll * p.rollRate
        : clamp(wrapAngle(-input.steerX * MAX_BANK - bank) * BANK_GAIN, -p.rollRate, p.rollRate);
    const rollRate = damp(state.rollRate, wantedRoll, p.response * 2.8, dt);
    const wantedTurn = (Math.sin(bank) / Math.sin(MAX_BANK)) * p.turnRate * agility;
    const yawRate = damp(state.yawRate, wantedTurn, p.response * 3, dt);
    const swing = damp(state.swing, -input.rudder * RUDDER_TURN, p.response * 0.7, dt);
    const pitchRate = damp(state.pitchRate, input.steerY * p.pitchRate * agility, p.response, dt);

    const pitch = clamp(state.attitude.pitch + pitchRate * dt, -MAX_PITCH, MAX_PITCH);
    // Keeps the turn feeling equally tight when the nose is far above or below the horizon.
    const steepness = Math.min(1.8, 1 / Math.cos(pitch));
    const attitude: Attitude = {
      yaw: wrapAngle(state.attitude.yaw + (yawRate + swing) * steepness * dt),
      pitch,
      bank: wrapAngle(bank + rollRate * dt),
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
      rollRate,
      swing,
      flaps,
      braking,
    };
  }
}

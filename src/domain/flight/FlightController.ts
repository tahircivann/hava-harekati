import {
  add,
  addScaled,
  approach,
  attitudeOf,
  clamp,
  damp,
  dot,
  forwardOf,
  lerp,
  normalize,
  rotateByAttitude,
  scale,
  smoothstep,
  subtract,
  vec3,
  wrapAngle,
  type Attitude,
  type Vec3,
} from '../shared/math';
import type { AimPoint, ControlInput } from './ControlInput';

/** Handling of one aircraft type. Speeds in m/s, angles in radians. */
export interface FlightProfile {
  /** Level flight at full throttle, and with boost. */
  readonly maxSpeed: number;
  readonly boostSpeed: number;
  /** How long a full charge lasts. */
  readonly boostSeconds: number;
  /** Push of the engine at full throttle, m/s². */
  readonly acceleration: number;
  /** Hardest pull the airframe takes, in g. */
  readonly maxLoad: number;
  /** Slowest speed at which the wings can still deliver `maxLoad`. Aircraft turn best here. */
  readonly cornerSpeed: number;
  /** Fastest roll, radians per second. */
  readonly rollRate: number;
  /** How quickly the airframe follows the controls. Lower feels heavier. */
  readonly response: number;
}

export interface FlightState {
  readonly position: Vec3;
  readonly attitude: Attitude;
  readonly speed: number;
  /** Lift of the wings in g. 1 holds level flight. */
  readonly load: number;
  /** Positive drops the left wing, radians per second. */
  readonly rollRate: number;
  /** Sideways swing from the rudder, positive to the right, radians per second. */
  readonly swing: number;
  /** 0..1 */
  readonly throttle: number;
  /** 0..1 */
  readonly boostCharge: number;
  readonly boosting: boolean;
  /** 0 up .. 1 fully down */
  readonly flaps: number;
  readonly braking: boolean;
}

/** What the pilot's hands do: lift in g, roll and swing in radians per second. */
interface Handling {
  readonly load: number;
  readonly roll: number;
  readonly swing: number;
}

const GRAVITY = 9.81;
const UP = vec3(0, 1, 0);
const SLOWEST = 22;
const THROTTLE_RATE = 0.7;
/** The engine never stops pulling altogether. */
const IDLE = 0.12;
const BOOST_RECHARGE_SECONDS = 10;
/** Charge needed to light the boost again after it has run out. */
const BOOST_RELIGHT = 0.25;
const FLAP_SECONDS = 1.2;
/** The air pushes the flaps back up from the first speed on, and fully at the second. In corner speeds. */
const FLAP_SPEEDS = [1.15, 1.45] as const;
const FLAP_LIFT = 0.35;
const FLAP_DRAG = 0.45;
const BRAKE_DRAG = 2.6;
/** Share of the maximum load an aircraft can hold at corner speed without losing speed. */
const SUSTAINED = 0.62;
/** Pushing is weaker than pulling. */
const PUSH = 0.4;
/** How eagerly the wings go to the wanted angle. */
const BANK_GAIN = 4.5;
const MAX_BANK = 1.31;
/** In g. */
const TRIM = 0.25;
/** Swing at full rudder. */
export const RUDDER_TURN = 0.32;
/** The outer wing runs faster and lifts, so the rudder drops the inner one a little, radians. */
const RUDDER_LEAN = 0.2;
/** Flying sideways costs speed. */
const SLIP_DRAG = 0.6;
/** How much rudder the mouse and the AI use for fine aiming. */
const AIM_SWING = 0.14;
/** How eagerly the nose goes to the aim point. */
const AIM_GAIN = 3.3;
/** Below about this angle to the aim point, small errors no longer call for a steep bank. */
const AIM_FINE = 0.08;
/** Without levelling, the wings stop rolling between these angles to the aim point, radians. */
const HOLDS_BANK = [0.06, 0.2] as const;
/** Up to this angle the aircraft pushes the nose down instead of rolling over. */
const AIM_PUSH_RANGE = 0.7;

/** What the wings can deliver at this speed, in g. Below 1 the nose drops: a stall. */
export const liftLimit = (profile: FlightProfile, { speed, flaps }: Pick<FlightState, 'speed' | 'flaps'>): number =>
  profile.maxLoad * Math.min(1, (speed / profile.cornerSpeed) ** 2 * (1 + flaps * FLAP_LIFT));

/** 0..1, how far the flaps can go down against the air. */
export const flapRoom = (profile: FlightProfile, speed: number): number =>
  1 - smoothstep(FLAP_SPEEDS[0], FLAP_SPEEDS[1], speed / profile.cornerSpeed);

/**
 * Flight model of a fighter with propeller. The wings pull along the aircraft's own "up", gravity
 * pulls down, and the flight path bends accordingly: that is how it turns, loops and stalls. Speed
 * comes from thrust, drag and height. A pure function of its inputs, so a client can predict its
 * own aircraft and replay inputs against the host's state.
 */
export class FlightController {
  private readonly drag: number;
  private readonly inducedDrag: number;

  constructor(private readonly profile: FlightProfile) {
    const { acceleration, maxSpeed, cornerSpeed, maxLoad } = profile;
    this.drag = acceleration / maxSpeed ** 2;
    const spare = acceleration * (1 - (cornerSpeed / maxSpeed) ** 2);
    this.inducedDrag = (spare * cornerSpeed ** 2) / (SUSTAINED * maxLoad) ** 2;
  }

  static launch(position: Vec3, yaw: number, speed: number, pitch = 0): FlightState {
    return {
      position,
      attitude: { yaw, pitch, bank: 0 },
      speed,
      load: 1,
      rollRate: 0,
      swing: 0,
      throttle: 0.85,
      boostCharge: 1,
      boosting: false,
      flaps: 0,
      braking: false,
    };
  }

  step(state: FlightState, input: ControlInput, dt: number): FlightState {
    const p = this.profile;
    const throttle = clamp(state.throttle + input.throttle * THROTTLE_RATE * dt, 0, 1);
    const boosting = input.boost && state.boostCharge > (state.boosting ? 0 : BOOST_RELIGHT);
    const boostCharge = clamp(state.boostCharge + (boosting ? -dt / this.profile.boostSeconds : dt / BOOST_RECHARGE_SECONDS), 0, 1);
    const flaps = approach(state.flaps, input.flaps ? flapRoom(p, state.speed) : 0, dt / FLAP_SECONDS);
    const braking = input.airbrake && !boosting;

    const forward = forwardOf(state.attitude);
    const right = rotateByAttitude(state.attitude, vec3(1, 0, 0));
    const up = rotateByAttitude(state.attitude, UP);
    const lift = liftLimit(p, state);
    const maxRoll = p.rollRate * clamp(state.speed / 62, 0.4, 1);

    const wanted = input.aim
      ? flyTo(input.aim, input, state, { forward, right, up }, lift, maxRoll)
      : input.manual
        ? flyByHand(input, state, lift, maxRoll)
        : flyByStick(input, state, lift, maxRoll);
    const wantedRoll = Math.abs(input.roll) > 0.05 ? -input.roll * maxRoll : wanted.roll;
    const wantedSwing = clamp(wanted.swing + input.rudder * RUDDER_TURN, -RUDDER_TURN, RUDDER_TURN);

    const load = clamp(damp(state.load, wanted.load, p.response, dt), -PUSH * lift, lift);
    const rollRate = damp(state.rollRate, wantedRoll, p.response * 2.2, dt);
    const swing = damp(state.swing, wantedSwing, p.response * 1.5, dt);

    // The flight path bends towards the sum of lift and gravity.
    const weight = subtract(scale(forward, forward.y), UP);
    const pull = add(scale(up, load), weight);
    const bend = addScaled(scale(pull, GRAVITY / state.speed), right, swing);
    const nose = normalize(addScaled(forward, bend, dt));
    const attitude = attitudeOf(nose, addScaled(up, right, -Math.tan(rollRate * dt)));

    const { speed } = state;
    const thrust = p.acceleration * (boosting ? (p.boostSpeed / p.maxSpeed) ** 2 : lerp(IDLE, 1, throttle));
    const roughness = 1 + flaps * FLAP_DRAG + (braking ? BRAKE_DRAG : 0) + SLIP_DRAG * (swing / RUDDER_TURN) ** 2;
    const drag = this.drag * roughness * speed ** 2 + (this.inducedDrag * load ** 2) / speed ** 2;
    const change = thrust - drag - GRAVITY * forward.y;

    return {
      position: addScaled(state.position, nose, speed * dt),
      attitude,
      speed: Math.max(SLOWEST, speed + change * dt),
      load,
      rollRate,
      swing,
      throttle,
      boostCharge,
      boosting,
      flaps,
      braking,
    };
  }
}

/** Keys and touch: sideways sets the bank and the aircraft holds its height in the turn, back pulls. */
const flyByStick = (input: ControlInput, { attitude }: FlightState, lift: number, maxRoll: number): Handling => {
  const { steerX, steerY, rudder } = input;
  const { bank, pitch } = attitude;
  const level = Math.cos(pitch);
  const wantedBank = -steerX * (MAX_BANK + 0.12 * Math.max(0, steerY)) - rudder * RUDDER_LEAN;
  // Half way through a loop the wings stay as they are until the pilot stops pulling.
  const looping = Math.abs(bank) > 1.75 && steerY > 0.3 && Math.abs(steerX) < 0.2;
  const toBank = looping ? 0 : clamp(wrapAngle(wantedBank - bank) * BANK_GAIN, -maxRoll, maxRoll);
  // Near the vertical there is no horizon to hold, so the stick rolls directly.
  const roll = lerp(-steerX * maxRoll, toBank, smoothstep(0.2, 0.45, level));

  const upright = Math.max(0, Math.cos(bank));
  const byHand = Math.abs(input.roll) > 0.05;
  // Trimmed for level flight: left alone, the nose slowly comes back to the horizon.
  const trim = clamp(-pitch * 0.5, -TRIM, TRIM) * upright;
  const holding = Math.min(lift, level * (byHand ? upright : upright / Math.max(0.14, upright) ** 2) + trim);
  const load = steerY >= 0 ? lerp(holding, lift, steerY) : lerp(holding, -PUSH * lift, -steerY);
  return { load, roll, swing: 0 };
};

/** The same without help: sideways rolls for as long as it is held, and the aircraft keeps the bank it is left in. */
const flyByHand = ({ steerX, steerY, roll }: ControlInput, { attitude }: FlightState, lift: number, maxRoll: number): Handling => {
  const upright = Math.max(0, Math.cos(attitude.bank));
  const rolling = Math.abs(steerX) > 0.05 || Math.abs(roll) > 0.05;
  // In a bank the wings pull enough to hold the height, up to 60 degrees. Beyond that the nose sinks.
  const holding = Math.min(lift, Math.cos(attitude.pitch) * (rolling ? upright : upright / Math.max(0.5, upright) ** 2));
  return { load: steerY >= 0 ? lerp(holding, lift, steerY) : lerp(holding, -PUSH * lift, -steerY), roll: -steerX * maxRoll, swing: 0 };
};

interface Axes {
  readonly forward: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
}

/**
 * Mouse and AI: flies the way a trained pilot would to bring the nose to a point. Works out which
 * way the wings have to pull, rolls there and pulls. Close to the point the rudder does the rest.
 */
const flyTo = (aim: AimPoint, { rudder, manual }: ControlInput, { speed }: FlightState, { forward, right, up }: Axes, lift: number, maxRoll: number): Handling => {
  const target = forwardOf({ ...aim, bank: 0 });
  const across = subtract(target, scale(forward, dot(target, forward)));
  const off = Math.acos(clamp(dot(target, forward), -1, 1));
  const way = Math.hypot(across.x, across.y, across.z) > 1e-6 ? normalize(across) : up;

  const turn = Math.min(AIM_GAIN * off * (off / (off + AIM_FINE)), (lift * GRAVITY) / speed);
  const skyward = subtract(UP, scale(forward, forward.y));
  const pull = addScaled(skyward, way, (turn * speed) / GRAVITY);

  let along = pull;
  const steepness = Math.hypot(skyward.x, skyward.y, skyward.z);
  if (off < AIM_PUSH_RANGE && steepness > 0.15) {
    const zenith = scale(skyward, 1 / steepness);
    const height = dot(pull, zenith);
    // Lower targets close by: push the nose down with the wings nearly level.
    if (height < 0.4) along = addScaled(pull, zenith, 0.4 - height);
  }
  const bankError = wrapAngle(Math.atan2(-dot(along, right), dot(along, up)) - rudder * RUDDER_LEAN);
  if (manual) {
    // The wings turn the nose around and then stay as they are. Wings and rudder together hold it there.
    return {
      load: clamp(dot(pull, up), -PUSH * lift, lift),
      roll: clamp(bankError * BANK_GAIN, -maxRoll, maxRoll) * smoothstep(HOLDS_BANK[0], HOLDS_BANK[1], off),
      swing: clamp((dot(pull, right) * GRAVITY) / speed, -RUDDER_TURN, RUDDER_TURN),
    };
  }
  const fine = 1 - smoothstep(0.15, 0.4, off);
  return {
    load: clamp(dot(pull, up), -PUSH * lift, lift),
    roll: clamp(bankError * BANK_GAIN, -maxRoll, maxRoll),
    swing: clamp(dot(target, right) * 2.1, -AIM_SWING, AIM_SWING) * fine,
  };
};

import {
  addScaled,
  approach,
  clamp,
  damp,
  forwardOf,
  length,
  lerpVec,
  scale,
  smoothstep,
  wrapAngle,
  type Attitude,
  type Vec3,
} from '../../domain/shared/math';

/** Burning dive with a slow roll, flat spin like a falling leaf, or a corkscrew after losing a wing. */
export const FALL_KINDS = ['dive', 'spin', 'wing'] as const;
export type FallKind = (typeof FALL_KINDS)[number];

export interface Fall {
  readonly kind: FallKind;
  /** 1 turns to the right and loses the right wing, -1 the left one. */
  readonly side: 1 | -1;
  readonly position: Vec3;
  readonly velocity: Vec3;
  readonly attitude: Attitude;
  readonly age: number;
}

/** Stronger than on earth, or nobody would wait for the end. */
const GRAVITY = 15;
/** Speed at which the air holds the wreck back as much as gravity pulls it, m/s. */
const TERMINAL: Readonly<Record<FallKind, number>> = { dive: 170, spin: 50, wing: 88 };
const LONGEST_STEP = 1 / 60;

/** Without an engine or a pilot: only weight, air and whatever is left of the wings. */
export const stepFall = (fall: Fall, dt: number): Fall => {
  let next = fall;
  for (let left = dt; left > 1e-9; left -= LONGEST_STEP) next = stepOnce(next, Math.min(left, LONGEST_STEP));
  return next;
};

const stepOnce = (fall: Fall, dt: number): Fall => {
  const { kind, side } = fall;
  const age = fall.age + dt;
  const speed = length(fall.velocity);
  // The aircraft does not hit a wall when it is lost, so drag and turning come in gradually.
  const onset = smoothstep(0, 1.1, age);
  let velocity = addScaled(fall.velocity, fall.velocity, (-onset * GRAVITY * speed * dt) / TERMINAL[kind] ** 2);
  velocity = { ...velocity, y: velocity.y - GRAVITY * dt };
  let { yaw, pitch, bank } = fall.attitude;

  if (kind === 'dive') {
    // Climbing without an engine ends soon.
    pitch = approach(pitch, -1.15, (0.42 + 0.7 * Math.max(0, Math.sin(pitch))) * onset * dt);
    bank = wrapAngle(bank - side * 0.95 * onset * dt);
    // What is left of the wings turns the path to where the nose points.
    velocity = lerpVec(velocity, scale(forwardOf({ yaw, pitch, bank }), length(velocity)), 1 - Math.exp(-0.9 * dt));
  } else if (kind === 'spin') {
    yaw = wrapAngle(yaw - side * 2.9 * smoothstep(0, 1.6, age) * dt);
    pitch = damp(pitch, -0.32 + 0.13 * Math.sin(age * 2.6), 1.5 * onset, dt);
    bank += wrapAngle(-side * 0.24 + 0.12 * Math.sin(age * 3.4) - bank) * (1 - Math.exp(-1.6 * onset * dt));
    const still = Math.exp(-0.55 * onset * dt);
    velocity = { x: velocity.x * still, y: velocity.y, z: velocity.z * still };
  } else {
    // The wing that is left lifts its side: the wreck rolls to the other one and winds down.
    const roll = side * 5.2 * smoothstep(0, 0.9, age);
    bank = wrapAngle(bank - roll * dt);
    pitch = clamp(approach(pitch, -1.05, 0.62 * onset * dt) + 0.55 * Math.cos(bank) * onset * dt, -1.35, 1.35);
    yaw = wrapAngle(yaw + 0.9 * Math.sin(bank) * onset * dt);
    velocity = lerpVec(velocity, scale(forwardOf({ yaw, pitch, bank }), length(velocity)), 1 - Math.exp(-0.7 * onset * dt));
  }
  return { kind, side, position: addScaled(fall.position, velocity, dt), velocity, attitude: { yaw, pitch, bank }, age };
};

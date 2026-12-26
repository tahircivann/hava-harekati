/** Immutable 3D vector. Metres, Y up, -Z is "north". */
export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Orientation of an aircraft in radians, applied in yaw, pitch, bank order.
 * Positive yaw turns left, positive pitch raises the nose, positive bank drops the left wing.
 */
export interface Attitude {
  readonly yaw: number;
  readonly pitch: number;
  readonly bank: number;
}

export const vec3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
export const ZERO: Vec3 = vec3(0, 0, 0);

export const add = (a: Vec3, b: Vec3): Vec3 => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
export const subtract = (a: Vec3, b: Vec3): Vec3 => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec3, s: number): Vec3 => vec3(a.x * s, a.y * s, a.z * s);
export const addScaled = (a: Vec3, b: Vec3, s: number): Vec3 =>
  vec3(a.x + b.x * s, a.y + b.y * s, a.z + b.z * s);
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const length = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const distance = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const horizontalDistance = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.z - b.z);
export const lerpVec = (a: Vec3, b: Vec3, t: number): Vec3 =>
  vec3(lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t));
export const normalize = (a: Vec3): Vec3 => {
  const l = length(a);
  return l > 1e-9 ? scale(a, 1 / l) : ZERO;
};

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (edge0: number, edge1: number, v: number): number => {
  const t = clamp((v - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Frame-rate independent exponential approach. */
export const damp = (current: number, target: number, rate: number, dt: number): number =>
  target + (current - target) * Math.exp(-rate * dt);

/** Moves towards the target by at most `maxStep`. */
export const approach = (current: number, target: number, maxStep: number): number =>
  current + clamp(target - current, -maxStep, maxStep);

export const wrapAngle = (a: number): number => {
  const wrapped = (a + Math.PI) % (Math.PI * 2);
  return (wrapped < 0 ? wrapped + Math.PI * 2 : wrapped) - Math.PI;
};

export const lerpAngle = (a: number, b: number, t: number): number => a + wrapAngle(b - a) * t;

/** Between two orientations that are close together. Safe when the nose points straight up. */
export const lerpAttitude = (a: Attitude, b: Attitude, t: number): Attitude =>
  attitudeOf(
    lerpVec(forwardOf(a), forwardOf(b), t),
    lerpVec(rotateByAttitude(a, vec3(0, 1, 0)), rotateByAttitude(b, vec3(0, 1, 0)), t),
  );

/** Direction the nose points at. */
export const forwardOf = (a: Attitude): Vec3 => {
  const c = Math.cos(a.pitch);
  return vec3(-Math.sin(a.yaw) * c, Math.sin(a.pitch), -Math.cos(a.yaw) * c);
};

/** Yaw and pitch of a direction, the inverse of `forwardOf`. */
export const headingOf = (d: Vec3): { yaw: number; pitch: number } => ({
  yaw: Math.atan2(-d.x, -d.z),
  pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)),
});

/** Rotates a point from the airframe (x right, y up, -z forward) into world axes. */
export const rotateByAttitude = (a: Attitude, v: Vec3): Vec3 => {
  const cb = Math.cos(a.bank);
  const sb = Math.sin(a.bank);
  const x1 = v.x * cb - v.y * sb;
  const y1 = v.x * sb + v.y * cb;
  const cp = Math.cos(a.pitch);
  const sp = Math.sin(a.pitch);
  const y2 = y1 * cp - v.z * sp;
  const z2 = y1 * sp + v.z * cp;
  const cy = Math.cos(a.yaw);
  const sy = Math.sin(a.yaw);
  return vec3(x1 * cy + z2 * sy, y2, -x1 * sy + z2 * cy);
};

/** Orientation with the nose along `forward` and the canopy towards `up`, which need not be at a right angle. */
export const attitudeOf = (forward: Vec3, up: Vec3): Attitude => {
  const { yaw, pitch } = headingOf(forward);
  const right = vec3(Math.cos(yaw), 0, -Math.sin(yaw));
  const zenith = rotateByAttitude({ yaw, pitch, bank: 0 }, vec3(0, 1, 0));
  return { yaw, pitch, bank: Math.atan2(-dot(up, right), dot(up, zenith)) };
};

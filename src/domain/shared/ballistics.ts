import { addScaled, dot, subtract, type Vec3 } from './math';

/** Arcade gravity on bombs. Bullets fly straight. */
export const BOMB_GRAVITY = 22;

/**
 * Where to aim so that a shot leaving `origin` meets a target moving at constant velocity.
 * Returns null when the shot can never catch it.
 */
export const interceptPoint = (
  origin: Vec3,
  shotSpeed: number,
  target: Vec3,
  targetVelocity: Vec3,
): { point: Vec3; time: number } | null => {
  const toTarget = subtract(target, origin);
  const a = dot(targetVelocity, targetVelocity) - shotSpeed * shotSpeed;
  const b = 2 * dot(toTarget, targetVelocity);
  const c = dot(toTarget, toTarget);
  let time: number;
  if (Math.abs(a) < 1e-6) {
    time = b < 0 ? -c / b : -1;
  } else {
    const discriminant = b * b - 4 * a * c;
    if (discriminant < 0) return null;
    const root = Math.sqrt(discriminant);
    const candidates = [(-b - root) / (2 * a), (-b + root) / (2 * a)].filter((t) => t > 0);
    time = candidates.length > 0 ? Math.min(...candidates) : -1;
  }
  return time > 0 ? { point: addScaled(target, targetVelocity, time), time } : null;
};

/** Where a bomb released now reaches the surface given by `heightAt`. */
export const predictBombImpact = (
  position: Vec3,
  velocity: Vec3,
  heightAt: (x: number, z: number) => number,
): Vec3 => {
  const step = 0.1;
  let p = position;
  let v = velocity;
  for (let t = 0; t < 20; t += step) {
    v = { ...v, y: v.y - BOMB_GRAVITY * step };
    p = addScaled(p, v, step);
    const ground = Math.max(0, heightAt(p.x, p.z));
    if (p.y <= ground) return { ...p, y: ground };
  }
  return p;
};

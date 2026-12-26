import { clamp } from '../shared/math';

export type Point = readonly [x: number, z: number];

const distanceToSegment = (x: number, z: number, [ax, az]: Point, [bx, bz]: Point): number => {
  const dx = bx - ax;
  const dz = bz - az;
  const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
};

/** Distance to an open line. Positive to the right of its direction as seen on a map with north up. */
export const signedDistanceToPath = (x: number, z: number, path: readonly Point[]): number => {
  let nearest = Infinity;
  let side = 1;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const d = distanceToSegment(x, z, a, b);
    if (d >= nearest) continue;
    nearest = d;
    side = Math.sign((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0])) || 1;
  }
  return nearest * side;
};

/** Distance to the edge of a closed outline, positive inside. */
export const depthInside = (x: number, z: number, outline: readonly Point[]): number => {
  let nearest = Infinity;
  let inside = false;
  outline.forEach((b, i) => {
    const a = outline.at(i - 1)!;
    nearest = Math.min(nearest, distanceToSegment(x, z, a, b));
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  });
  return inside ? nearest : -nearest;
};

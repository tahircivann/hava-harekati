import type { Vec3 } from '../shared/math';

/** In a storm a closed layer of cloud lies over the whole map, in metres. It rains below it, and above it the sun shines. */
export const CLOUD_BASE = 700;
export const CLOUD_TOP = 850;

/** How far one can see inside it. */
export const SIGHT_IN_CLOUD = 120;

/** Seconds inside until the aircraft carries so much ice that radar finds it, and seconds outside until it is gone. */
export const ICING_SECONDS = 7;
export const THAW_SECONDS = 4;

export const isInCloud = ({ y }: Vec3): boolean => y > CLOUD_BASE && y < CLOUD_TOP;

/** Metres of the straight way between two places that lead through the cloud. */
export const cloudBetween = (from: Vec3, to: Vec3): number => {
  const [low, high] = [Math.min(from.y, to.y), Math.max(from.y, to.y)];
  const inside = Math.min(high, CLOUD_TOP) - Math.max(low, CLOUD_BASE);
  if (inside < 0) return 0;
  const range = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  // Level flight inside the layer.
  return high - low < 1e-3 ? range : (range * inside) / (high - low);
};

import { lerp } from '../shared/math';
import { createRandom } from '../shared/random';

/** Several octaves of smooth noise, roughly in [-1, 1]. */
export type Noise = (x: number, y: number, octaves: number) => number;

/** Smooth 2D gradient noise in roughly [-1, 1]. */
const createGradientNoise = (seed: number): ((x: number, y: number) => number) => {
  const random = createRandom(seed);
  const permutation = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [permutation[i], permutation[j]] = [permutation[j]!, permutation[i]!];
  }
  const gradient = (ix: number, iy: number, dx: number, dy: number): number => {
    const h = permutation[(permutation[ix & 255]! + iy) & 255]!;
    const angle = (h / 256) * Math.PI * 2;
    return Math.cos(angle) * dx + Math.sin(angle) * dy;
  };
  const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  return (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const u = fade(fx);
    const top = lerp(gradient(ix, iy, fx, fy), gradient(ix + 1, iy, fx - 1, fy), u);
    const bottom = lerp(gradient(ix, iy + 1, fx, fy - 1), gradient(ix + 1, iy + 1, fx - 1, fy - 1), u);
    return lerp(top, bottom, fade(fy)) * 1.5;
  };
};

export const createNoise = (seed: number): Noise => {
  const noise = createGradientNoise(seed);
  return (x, y, octaves) => {
    let sum = 0;
    let amplitude = 0.5;
    let frequency = 1;
    for (let i = 0; i < octaves; i++) {
      sum += noise(x * frequency, y * frequency) * amplitude;
      amplitude *= 0.5;
      frequency *= 2.03;
    }
    return sum;
  };
};

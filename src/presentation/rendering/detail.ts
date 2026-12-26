import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat } from 'three';
import { lerp } from '../../domain/shared/math';
import { createRandom } from '../../domain/shared/random';

const SIZE = 256;

/** Value noise that repeats without a seam. */
const createLayer = (seed: number): Float32Array => {
  const layer = new Float32Array(SIZE * SIZE);
  const random = createRandom(seed);
  let amplitude = 0.5;
  for (let cells = 4; cells <= 64; cells *= 2) {
    const grid = Float32Array.from({ length: cells * cells }, () => random());
    const at = (x: number, y: number): number => grid[(y % cells) * cells + (x % cells)]!;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const gx = (x / SIZE) * cells;
        const gy = (y / SIZE) * cells;
        const ix = Math.floor(gx);
        const iy = Math.floor(gy);
        const u = (gx - ix) ** 2 * (3 - 2 * (gx - ix));
        const v = (gy - iy) ** 2 * (3 - 2 * (gy - iy));
        const value = lerp(lerp(at(ix, iy), at(ix + 1, iy), u), lerp(at(ix, iy + 1), at(ix + 1, iy + 1), u), v);
        layer[y * SIZE + x]! += value * amplitude;
      }
    }
    amplitude *= 0.5;
  }
  return layer;
};

/**
 * One small repeating texture that gives land and water their fine structure: two independent noise
 * layers in red and green, and the slope of the first one in blue and alpha. Reading it is much
 * cheaper than computing noise per pixel, and its mipmaps keep the distance calm.
 */
export const createDetailTexture = (): DataTexture => {
  const a = createLayer(31);
  const b = createLayer(58);
  const wrap = (i: number): number => (i + SIZE) % SIZE;
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const dx = a[y * SIZE + wrap(x - 1)]! - a[y * SIZE + wrap(x + 1)]!;
      const dy = a[wrap(y - 1) * SIZE + x]! - a[wrap(y + 1) * SIZE + x]!;
      data[i * 4] = a[i]! * 255;
      data[i * 4 + 1] = b[i]! * 255;
      data[i * 4 + 2] = Math.min(255, Math.max(0, 127.5 + dx * 900));
      data[i * 4 + 3] = Math.min(255, Math.max(0, 127.5 + dy * 900));
    }
  }
  const texture = new DataTexture(data, SIZE, SIZE, RGBAFormat);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
};

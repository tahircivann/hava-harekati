import { clamp, lerp, smoothstep } from '../shared/math';
import { createRandom } from '../shared/random';
import { ISLANDS, MAP_SIZE, RUNWAY, SITES, type Island } from './bayMap';

const SEA_FLOOR = -46;
/** No grid point is closer to sea level than this. */
const SHORE_STEP = 2;

const SITE_RADIUS = 34;
const SITE_BLEND = 60;

/**
 * Land that lies almost level with the sea flickers, because the depth buffer cannot tell the two
 * surfaces apart from far away. This makes every beach cross the water line at a clear angle.
 */
const clearOfSeaLevel = (height: number): number =>
  Math.abs(height) >= SHORE_STEP * 2 ? height : (height < 0 ? -1 : 1) * (SHORE_STEP + Math.abs(height) / 2);

/** Smooth 2D gradient noise in roughly [-1, 1]. */
const createNoise = (seed: number): ((x: number, y: number) => number) => {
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

/**
 * Height grid of the bay. The renderer, the collision world and the AI all read this one grid, so
 * what you see is what you crash into.
 */
export class Terrain {
  readonly size = MAP_SIZE;
  readonly segments: number;
  /** (segments + 1)² heights, row by row along z, then x. Sea level is 0. */
  readonly heights: Float32Array;

  constructor(seed = 7, segments = 320) {
    this.segments = segments;
    this.heights = new Float32Array((segments + 1) ** 2);
    const shape = createShape(seed);
    const cell = this.size / segments;
    for (let row = 0; row <= segments; row++) {
      for (let column = 0; column <= segments; column++) {
        this.heights[row * (segments + 1) + column] = clearOfSeaLevel(
          shape(column * cell - this.size / 2, row * cell - this.size / 2),
        );
      }
    }
  }

  /** Height of the triangulated surface, matching the mesh exactly. */
  heightAt(x: number, z: number): number {
    const cell = this.size / this.segments;
    const gx = (x + this.size / 2) / cell;
    const gz = (z + this.size / 2) / cell;
    if (gx < 0 || gz < 0 || gx >= this.segments || gz >= this.segments) return SEA_FLOOR;
    const column = Math.floor(gx);
    const row = Math.floor(gz);
    const fx = gx - column;
    const fz = gz - row;
    const h00 = this.sample(row, column);
    const h10 = this.sample(row, column + 1);
    const h01 = this.sample(row + 1, column);
    const h11 = this.sample(row + 1, column + 1);
    // Each cell is split along the diagonal from (row, column + 1) to (row + 1, column), as in Rapier.
    return fx + fz < 1
      ? h00 + (h10 - h00) * fx + (h01 - h00) * fz
      : h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  }

  /** Height of land or sea, whichever is on top. */
  surfaceAt(x: number, z: number): number {
    return Math.max(0, this.heightAt(x, z));
  }

  private sample(row: number, column: number): number {
    return this.heights[row * (this.segments + 1) + column] ?? SEA_FLOOR;
  }
}

const createShape = (seed: number): ((x: number, z: number) => number) => {
  const noise = createNoise(seed);
  const fbm = (x: number, z: number, octaves: number): number => {
    let sum = 0;
    let amplitude = 0.5;
    let frequency = 1;
    for (let i = 0; i < octaves; i++) {
      sum += noise(x * frequency, z * frequency) * amplitude;
      amplitude *= 0.5;
      frequency *= 2.03;
    }
    return sum;
  };

  const islandHeight = (island: Island, x: number, z: number): number => {
    const reach = Math.hypot(x - island.x, z - island.z) / island.radius;
    if (reach > 1.7) return SEA_FLOOR;
    const wobble = fbm(x / 420 + island.x, z / 420, 4) * 0.55;
    const inland = 1 - reach + wobble * 0.6;
    const ridges = 1 - Math.abs(fbm(x / 330, z / 330 + island.z, 5)) * 2.1;
    const plain = lerp(SEA_FLOOR, 0, smoothstep(-0.45, 0, inland)) + 20 * smoothstep(0, 0.16, inland);
    const mountain = island.peak * smoothstep(0.18, 0.95, inland) * clamp(ridges, 0.2, 1);
    return plain + mountain + fbm(x / 90, z / 90, 3) * 7 * smoothstep(0.05, 0.3, inland);
  };

  const natural = (x: number, z: number): number => {
    let height = SEA_FLOOR;
    for (const island of ISLANDS) height = Math.max(height, islandHeight(island, x, z));
    return height;
  };

  const pads = Object.values(SITES).map((site) => ({
    ...site,
    height: Math.max(9, natural(site.x, site.z)),
  }));
  const runwayX = -Math.sin(RUNWAY.yaw);
  const runwayZ = -Math.cos(RUNWAY.yaw);

  return (x, z) => {
    let height = natural(x, z);
    for (const pad of pads) {
      const d = Math.hypot(x - pad.x, z - pad.z);
      if (d < SITE_RADIUS + SITE_BLEND) {
        height = lerp(pad.height, height, smoothstep(SITE_RADIUS, SITE_RADIUS + SITE_BLEND, d));
      }
    }
    const along = clamp((x - RUNWAY.x) * runwayX + (z - RUNWAY.z) * runwayZ, -320, 320);
    const d = Math.hypot(x - RUNWAY.x - runwayX * along, z - RUNWAY.z - runwayZ * along);
    return lerp(RUNWAY.height, height, smoothstep(190, 380, d));
  };
};

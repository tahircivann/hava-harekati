import { clamp, lerp, smoothstep } from '../shared/math';
import { buildCity, landmarkBlocks, placeLandmarks, type Block, type Building, type PlacedLandmark } from './city';
import { BALLOON_HEIGHT, BALLOON_RADIUS, balloonBlocks, flyBalloons, type Balloon } from './balloons';
import { BAY } from './maps/bay';
import { MAP_SIZE, SEA_FLOOR, type WorldMap } from './maps/WorldMap';
import { createNoise } from './noise';
import { raiseSpires, spireBlocks, type Spire } from './spires';

const NOISE_SEED = 7;
/** No grid point is closer to sea level than this. */
const SHORE_STEP = 2;

/** Pilots stay this far away from walls. */
const ROOF_MARGIN = 45;
/** And this far below the basket of a balloon. */
const BASKET_MARGIN = 25;

const SITE_RADIUS = 34;
const SITE_BLEND = 60;

/**
 * Land that lies almost level with the sea flickers, because the depth buffer cannot tell the two
 * surfaces apart from far away. This makes every beach cross the water line at a clear angle.
 */
const clearOfSeaLevel = (height: number): number =>
  Math.abs(height) >= SHORE_STEP * 2 ? height : (height < 0 ? -1 : 1) * (SHORE_STEP + Math.abs(height) / 2);

/**
 * Ground and buildings of a map. The renderer, the collision world and the AI all read this one
 * object, so what you see is what you crash into.
 */
export class Terrain {
  readonly size = MAP_SIZE;
  readonly segments: number;
  /** (segments + 1)² heights, row by row along z, then x. Sea level is 0. */
  readonly heights: Float32Array;
  readonly buildings: readonly Building[];
  readonly landmarks: readonly PlacedLandmark[];
  readonly spires: readonly Spire[];
  readonly balloons: readonly Balloon[];
  /** Everything solid but the ground itself. */
  readonly blocks: readonly Block[];
  /** Like `heights`, but with the roofs of whatever stands near each point. */
  private readonly roofs: Float32Array;
  /** The balloons above each point that has some. One can fly below them. */
  private readonly aloft = new Map<number, Balloon[]>();

  constructor(
    readonly map: WorldMap = BAY,
    segments = 320,
  ) {
    this.segments = segments;
    this.heights = new Float32Array((segments + 1) ** 2);
    const shape = createShape(map);
    const cell = this.size / segments;
    for (let row = 0; row <= segments; row++) {
      for (let column = 0; column <= segments; column++) {
        this.heights[row * (segments + 1) + column] = clearOfSeaLevel(
          shape(column * cell - this.size / 2, row * cell - this.size / 2),
        );
      }
    }
    const heightAt = (x: number, z: number): number => this.heightAt(x, z);
    this.landmarks = placeLandmarks(map, heightAt);
    this.spires = raiseSpires(map, heightAt);
    const standing = [...this.landmarks.flatMap(landmarkBlocks), ...this.spires.flatMap(spireBlocks)];
    this.buildings = buildCity(map, standing, heightAt);
    this.balloons = flyBalloons(map, this.spires, heightAt);
    const grounded = [...this.buildings, ...standing];
    this.blocks = [...grounded, ...this.balloons.flatMap(balloonBlocks)];
    this.roofs = this.heights.slice();
    for (const block of grounded) this.eachPointNear(block, (i) => (this.roofs[i] = Math.max(this.roofs[i]!, block.y + block.height)));
    for (const balloon of this.balloons) {
      const width = BALLOON_RADIUS * balloon.size * 2;
      this.eachPointNear({ ...balloon, width, depth: width }, (i) => this.aloft.set(i, [...(this.aloft.get(i) ?? []), balloon]));
    }
  }

  /** Height of the triangulated surface, matching the mesh exactly. */
  heightAt(x: number, z: number): number {
    const cell = this.size / this.segments;
    // Beyond the edge the ground goes on as it was at the edge.
    const last = this.segments - 1e-6;
    const gx = clamp((x + this.size / 2) / cell, 0, last);
    const gz = clamp((z + this.size / 2) / cell, 0, last);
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

  /**
   * Height that is safe from buildings and balloons as well, with some room around them. For whoever is at the
   * height `from`, balloons that hang above that do not count.
   */
  skylineAt(x: number, z: number, from = Infinity): number {
    const cell = this.size / this.segments;
    const column = clamp(Math.round((x + this.size / 2) / cell), 0, this.segments);
    const row = clamp(Math.round((z + this.size / 2) / cell), 0, this.segments);
    const i = row * (this.segments + 1) + column;
    let highest = Math.max(this.surfaceAt(x, z), this.roofs[i]!);
    for (const { y, size } of this.aloft.get(i) ?? []) if (from > y - BASKET_MARGIN) highest = Math.max(highest, y + BALLOON_HEIGHT * size);
    return highest;
  }

  /** Visits the points of the grid on a block and close to it. */
  private eachPointNear({ x, z, yaw, width, depth }: Pick<Block, 'x' | 'z' | 'yaw' | 'width' | 'depth'>, visit: (index: number) => void): void {
    const cell = this.size / this.segments;
    const [c, s] = [Math.abs(Math.cos(yaw)), Math.abs(Math.sin(yaw))];
    const reachX = (c * width + s * depth) / 2 + ROOF_MARGIN;
    const reachZ = (s * width + c * depth) / 2 + ROOF_MARGIN;
    const index = (metres: number): number => clamp(Math.round((metres + this.size / 2) / cell), 0, this.segments);
    for (let row = index(z - reachZ); row <= index(z + reachZ); row++) {
      for (let column = index(x - reachX); column <= index(x + reachX); column++) {
        const dx = column * cell - this.size / 2 - x;
        const dz = row * cell - this.size / 2 - z;
        const u = Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw));
        const v = Math.abs(dx * Math.sin(yaw) + dz * Math.cos(yaw));
        if (u > width / 2 + ROOF_MARGIN || v > depth / 2 + ROOF_MARGIN) continue;
        visit(row * (this.segments + 1) + column);
      }
    }
  }

  private sample(row: number, column: number): number {
    return this.heights[row * (this.segments + 1) + column] ?? SEA_FLOOR;
  }
}

/** Relief of a map with level ground for its buildings and its runway. */
const createShape = (map: WorldMap): ((x: number, z: number) => number) => {
  const natural = map.createRelief(createNoise(NOISE_SEED));
  const { runway } = map;
  const pads = Object.values(map.sites).map((site) => ({
    ...site,
    height: Math.max(9, natural(site.x, site.z)),
  }));
  const runwayX = -Math.sin(runway.yaw);
  const runwayZ = -Math.cos(runway.yaw);

  return (x, z) => {
    let height = natural(x, z);
    for (const pad of pads) {
      const d = Math.hypot(x - pad.x, z - pad.z);
      if (d < SITE_RADIUS + SITE_BLEND) {
        height = lerp(pad.height, height, smoothstep(SITE_RADIUS, SITE_RADIUS + SITE_BLEND, d));
      }
    }
    const along = clamp((x - runway.x) * runwayX + (z - runway.z) * runwayZ, -320, 320);
    const d = Math.hypot(x - runway.x - runwayX * along, z - runway.z - runwayZ * along);
    return lerp(runway.height, height, smoothstep(190, 380, d));
  };
};

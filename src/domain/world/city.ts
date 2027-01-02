import { clamp } from '../shared/math';
import { between, createRandom } from '../shared/random';
import { LANDMARK_BOXES, type Landmark } from './landmarks';
import type { Runway, WorldMap } from './maps/WorldMap';

/** 'old': tiled roofs, close together. 'block': flat roofs. 'tower': glass high-rises. 'stone': cubes of a cave village. */
export type BuildingStyle = 'old' | 'block' | 'tower' | 'stone';

/** A round quarter whose buildings are generated. Where quarters overlap, the first one wins. */
export interface District {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly style: BuildingStyle;
  /** Distance from one building to the next. */
  readonly spacing: number;
  readonly heights: readonly [min: number, max: number];
  /** Share of the plots that are built on. */
  readonly density: number;
  /** Direction of the streets. */
  readonly yaw: number;
}

/** A solid box that stands on the ground. `y` is its lower edge. */
export interface Block {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

export interface Building extends Block {
  readonly style: BuildingStyle;
}

export interface PlacedLandmark extends Landmark {
  readonly y: number;
}

const LOWEST_GROUND = 5;
const STEEPEST = 14;
const FOUNDATION = 6;
/** Kept free around the runway, and further out along the line of take-off and landing. */
const RUNWAY_CLEARANCE = 290;
const APPROACH_LENGTH = 1300;
const APPROACH_WIDTH = 130;

export const placeLandmarks = (map: WorldMap, heightAt: (x: number, z: number) => number): PlacedLandmark[] =>
  map.landmarks.map((landmark) => ({ ...landmark, y: landmark.base ?? Math.max(0, heightAt(landmark.x, landmark.z)) }));

export const landmarkBlocks = (landmark: PlacedLandmark): Block[] =>
  LANDMARK_BOXES[landmark.kind].map(({ x = 0, y = 0, z = 0, size: [width, height, depth] }) => {
    const { yaw } = landmark;
    // Down into the ground, so that nothing floats on a slope. Bridges and upper storeys stay where they are.
    const below = y === 0 && landmark.base === undefined ? FOUNDATION : 0;
    return {
      x: landmark.x + Math.cos(yaw) * x + Math.sin(yaw) * z,
      y: landmark.y + y - below,
      z: landmark.z - Math.sin(yaw) * x + Math.cos(yaw) * z,
      yaw,
      width,
      height: height + below,
      depth,
    };
  });

/** True around the runway and along the way in and out, where nothing may be built. */
export const nearRunway = (runway: Runway, x: number, z: number): boolean => {
  const [ax, az] = [-Math.sin(runway.yaw), -Math.cos(runway.yaw)];
  const along = (x - runway.x) * ax + (z - runway.z) * az;
  const across = Math.abs((x - runway.x) * az - (z - runway.z) * ax);
  const beyond = Math.hypot(along - clamp(along, -320, 320), across);
  return beyond < RUNWAY_CLEARANCE || (Math.abs(along) < APPROACH_LENGTH && across < APPROACH_WIDTH);
};

/** Fills the districts of a map with buildings. Deterministic, so all players get the same city. */
export const buildCity = (
  map: WorldMap,
  /** What stands there already. */
  blocks: readonly Block[],
  heightAt: (x: number, z: number) => number,
): Building[] => {
  const buildings: Building[] = [];
  const random = createRandom(2024);
  const free = createOccupancy();
  const nearBlock = (x: number, z: number, room: number): boolean =>
    blocks.some((block) => {
      const dx = x - block.x;
      const dz = z - block.z;
      const u = Math.abs(dx * Math.cos(block.yaw) - dz * Math.sin(block.yaw));
      const v = Math.abs(dx * Math.sin(block.yaw) + dz * Math.cos(block.yaw));
      return u < block.width / 2 + room && v < block.depth / 2 + room;
    });

  for (const district of map.districts) {
    const { spacing, radius, yaw, style } = district;
    const steps = Math.ceil(radius / spacing);
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    for (let i = -steps; i <= steps; i++) {
      for (let j = -steps; j <= steps; j++) {
        // Drawn before any test, so that one changed plot does not reshuffle the whole city.
        const [r1, r2, r3, r4, r5, r6] = Array.from({ length: 6 }, random) as [number, number, number, number, number, number];
        const u = (i + (r1 - 0.5) * 0.16) * spacing;
        const v = (j + (r2 - 0.5) * 0.16) * spacing;
        if (Math.hypot(u, v) > radius * (0.86 + r3 * 0.14) || r4 > district.density) continue;
        const x = district.x + c * u + s * v;
        const z = district.z - s * u + c * v;
        const share = style === 'tower' ? 0.36 : 0.66;
        const width = spacing * (share + (r5 - 0.5) * 0.2);
        const depth = spacing * (share + (r6 - 0.5) * 0.2);
        const reach = Math.max(width, depth) / 2;
        if (Math.abs(x) + reach > 3960 || Math.abs(z) + reach > 3960) continue;
        const corners = [-1, 1].flatMap((p) => [-1, 1].map((q) => heightAt(x + p * reach, z + q * reach)));
        const ground = [heightAt(x, z), ...corners];
        const lowest = Math.min(...ground);
        if (lowest < LOWEST_GROUND || Math.max(...ground) - lowest > STEEPEST) continue;
        if (nearRunway(map.runway, x, z) || nearBlock(x, z, reach + 12) || !free(x, z, reach + 4)) continue;
        // Most are low, a few stand out.
        const height = between(() => r3 * r5, ...district.heights);
        buildings.push({ x, z, y: lowest - 1, yaw, width, depth, height: height + Math.max(...ground) - lowest + 1, style });
      }
    }
  }
  return buildings;
};

/** Remembers what has been placed. Returns false when the circle would touch an earlier one. */
const createOccupancy = (): ((x: number, z: number, reach: number) => boolean) => {
  const CELL = 100;
  const cells = new Map<string, { x: number; z: number; reach: number }[]>();
  return (x, z, reach) => {
    const column = Math.floor(x / CELL);
    const row = Math.floor(z / CELL);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const near = cells.get(`${column + i}/${row + j}`) ?? [];
        if (near.some((o) => Math.hypot(o.x - x, o.z - z) < (o.reach + reach) * 0.98)) return false;
      }
    }
    const key = `${column}/${row}`;
    cells.set(key, [...(cells.get(key) ?? []), { x, z, reach }]);
    return true;
  };
};

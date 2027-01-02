import { between, createRandom } from '../shared/random';
import { nearRunway, type Block } from './city';
import type { WorldMap } from './maps/WorldMap';

/** 'cap': a dark slab on a cone. 'needle': slender and pointed. 'cone': broad, without a slab. 'cluster': three in one. */
export const SPIRE_KINDS = ['cap', 'needle', 'cone', 'cluster'] as const;
export type SpireKind = (typeof SPIRE_KINDS)[number];

/** A round area with rock towers, which rain and wind have left standing. */
export interface SpireField {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly count: number;
  readonly heights: readonly [min: number, max: number];
  /** Most of them are of this kind. */
  readonly kind: SpireKind;
}

export interface Spire {
  readonly x: number;
  /** Height of its foot, a little below the ground. */
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly height: number;
  /** At the foot. */
  readonly radius: number;
  readonly kind: SpireKind;
}

/** Radius at the foot as a share of the height. */
const GIRTH: Readonly<Record<SpireKind, readonly [number, number]>> = { cap: [0.19, 0.26], needle: [0.13, 0.17], cone: [0.28, 0.38], cluster: [0.3, 0.38] };
/** Free way between two of them, wide enough for every aircraft. */
const GAP = 34;
const FOOT = 5;
/** Largest difference of height under a tower, as a share of its own. */
const STEEPEST = 0.35;
const SITE_CLEARANCE = 70;

/** Outline of a single tower: height and radius as shares of its own, from the foot to the top. */
export type Outline = readonly (readonly [height: number, radius: number])[];

/** One tower of a formation. Place and size as shares of the whole. */
export interface SpirePart {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
  readonly outline: Outline;
}

const CAPPED: Outline = [[0, 1], [0.08, 0.9], [0.3, 0.69], [0.55, 0.48], [0.76, 0.32], [0.83, 0.28], [0.845, 0.5], [0.91, 0.53], [0.97, 0.36], [1, 0]];
const SLENDER: Outline = [[0, 1], [0.1, 0.86], [0.32, 0.72], [0.55, 0.6], [0.75, 0.42], [0.9, 0.2], [1, 0]];
const BROAD: Outline = [[0, 1], [0.1, 0.85], [0.35, 0.58], [0.6, 0.36], [0.82, 0.17], [1, 0]];

/** What is drawn and what is hit both come from here. */
export const SPIRE_SHAPES: Readonly<Record<SpireKind, readonly SpirePart[]>> = {
  cap: [{ x: 0, z: 0, radius: 1, height: 1, outline: CAPPED }],
  needle: [{ x: 0, z: 0, radius: 1, height: 1, outline: SLENDER }],
  cone: [{ x: 0, z: 0, radius: 1, height: 1, outline: BROAD }],
  cluster: [
    { x: 0.1, z: 0, radius: 0.6, height: 1, outline: CAPPED },
    { x: -0.42, z: 0.3, radius: 0.5, height: 0.72, outline: CAPPED },
    { x: -0.12, z: -0.5, radius: 0.46, height: 0.6, outline: SLENDER },
  ],
};

const SLICES = [0, 0.16, 0.34, 0.58, 0.84, 1] as const;
/** Half width of a solid box as a share of the radius there. Its corners then touch the rock. */
const SQUARE = 0.76;

const radiusAt = (outline: Outline, height: number): number => {
  const above = Math.max(1, outline.findIndex(([h]) => h >= height));
  const [[h0, r0], [h1, r1]] = [outline[above - 1]!, outline[above]!];
  return r0 + ((r1 - r0) * (height - h0)) / (h1 - h0);
};

/** Solid boxes, a little inside of what is drawn, so that nobody crashes into air. */
export const spireBlocks = ({ x, y, z, yaw, height, radius, kind }: Spire): Block[] =>
  SPIRE_SHAPES[kind].flatMap((part) =>
    SLICES.slice(1).map((to, i) => {
      const from = SLICES[i]!;
      const width = radiusAt(part.outline, (from + to) / 2) * part.radius * radius * SQUARE * 2;
      return {
        x: x + (Math.cos(yaw) * part.x + Math.sin(yaw) * part.z) * radius,
        y: y + height * part.height * from,
        z: z + (-Math.sin(yaw) * part.x + Math.cos(yaw) * part.z) * radius,
        yaw,
        width,
        height: height * part.height * (to - from),
        depth: width,
      };
    }),
  );

/** Deterministic, so all players get the same ones. */
export const raiseSpires = (map: WorldMap, heightAt: (x: number, z: number) => number): Spire[] => {
  const spires: Spire[] = [];
  const random = createRandom(1453);
  const sites = Object.values(map.sites);
  for (const field of map.spires ?? []) {
    let standing = 0;
    for (let tries = 0; tries < field.count * 30 && standing < field.count; tries++) {
      const [angle, reach, tall, girth, turn, odd] = Array.from({ length: 6 }, random) as [number, number, number, number, number, number];
      const x = field.x + Math.sin(angle * Math.PI * 2) * Math.sqrt(reach) * field.radius;
      const z = field.z + Math.cos(angle * Math.PI * 2) * Math.sqrt(reach) * field.radius;
      const kind = odd < 0.62 ? field.kind : SPIRE_KINDS[Math.floor(odd * 97) % SPIRE_KINDS.length]!;
      const height = between(() => tall, ...field.heights);
      const radius = height * between(() => girth, ...GIRTH[kind]);
      if (nearRunway(map.runway, x, z) || sites.some((site) => Math.hypot(site.x - x, site.z - z) < SITE_CLEARANCE)) continue;
      if (spires.some((other) => Math.hypot(other.x - x, other.z - z) < other.radius + radius + GAP)) continue;
      const ground = [heightAt(x, z), ...[-1, 1].flatMap((i) => [heightAt(x + i * radius, z), heightAt(x, z + i * radius)])];
      const lowest = Math.min(...ground);
      const uneven = Math.max(...ground) - lowest;
      if (lowest < 5 || uneven > height * STEEPEST) continue;
      spires.push({ x, y: lowest - FOOT, z, yaw: turn * Math.PI * 2, height: height + uneven * 0.5 + FOOT, radius, kind });
      standing += 1;
    }
  }
  return spires;
};

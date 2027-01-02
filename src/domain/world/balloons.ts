import { between, createRandom } from '../shared/random';
import { nearRunway, type Block } from './city';
import type { WorldMap } from './maps/WorldMap';
import type { Spire } from './spires';

/** Hot-air balloons above one part of the map. */
export interface BalloonFlock {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly count: number;
}

/** They stand still in the calm morning air, and everybody finds them in the same place. */
export interface Balloon {
  readonly x: number;
  /** Lower edge of the basket. */
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  /** 1 is a balloon of `BALLOON_HEIGHT` metres. */
  readonly size: number;
}

export const BALLOON_HEIGHT = 38;
export const BALLOON_RADIUS = 13;
/** Outline of the envelope of a balloon of size 1: height above the basket's floor and radius, m. */
export const ENVELOPE = [[9.5, 2.4], [14, 6.6], [19, 10.6], [25, 13], [30, 12], [34, 8.6], [36.8, 4.2], [38, 0]] as const;
/** Where the baskets hang, m: at the height at which battles are fought, and below the clouds of a storm. */
const LOWEST = 300;
const HIGHEST = 610;
/** Least height above the ground or a rock tower. */
const CLEAR = 60;
/** From one balloon to the next, so that there is a wide way between them. */
const ROOM = 150;
/** Around the middle of a balloon. Cliffs are steep. */
const AROUND = [-28, 0, 28] as const;

/** From the basket to the top, a little inside of what is drawn. */
const SOLID: readonly (readonly [from: number, to: number, half: number])[] = [
  [0, 3, 1.5],
  [11, 18, 6.5],
  [18, 33, 10.5],
  [33, 37, 7],
];

export const balloonBlocks = ({ x, y, z, yaw, size }: Balloon): Block[] =>
  SOLID.map(([from, to, half]) => ({ x, y: y + from * size, z, yaw, width: half * 2 * size, height: (to - from) * size, depth: half * 2 * size }));

export const flyBalloons = (map: WorldMap, spires: readonly Spire[], heightAt: (x: number, z: number) => number): Balloon[] => {
  const balloons: Balloon[] = [];
  const random = createRandom(1071);
  for (const flock of map.balloons ?? []) {
    let flying = 0;
    for (let tries = 0; tries < flock.count * 30 && flying < flock.count; tries++) {
      const [angle, reach, lift, large, turn] = Array.from({ length: 5 }, random) as [number, number, number, number, number];
      const x = flock.x + Math.sin(angle * Math.PI * 2) * Math.sqrt(reach) * flock.radius;
      const z = flock.z + Math.cos(angle * Math.PI * 2) * Math.sqrt(reach) * flock.radius;
      if (nearRunway(map.runway, x, z)) continue;
      const size = between(() => large, 0.85, 1.15);
      const below = spires.filter((spire) => Math.hypot(spire.x - x, spire.z - z) < spire.radius + BALLOON_RADIUS * size + 12);
      const ground = AROUND.flatMap((dx) => AROUND.map((dz) => heightAt(x + dx, z + dz)));
      const lowest = Math.max(...ground, ...below.map((spire) => spire.y + spire.height)) + CLEAR;
      if (lowest > HIGHEST) continue;
      const y = between(() => lift, Math.max(LOWEST, lowest), HIGHEST);
      if (balloons.some((other) => Math.hypot(other.x - x, other.y - y, other.z - z) < ROOM)) continue;
      balloons.push({ x, y, z, yaw: turn * Math.PI * 2, size });
      flying += 1;
    }
  }
  return balloons;
};

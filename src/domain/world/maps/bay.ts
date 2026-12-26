import { clamp, lerp, smoothstep } from '../../shared/math';
import type { Noise } from '../noise';
import { SEA_FLOOR, type WorldMap } from './WorldMap';

interface Island {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly peak: number;
}

const ISLANDS: readonly Island[] = [
  { x: -1950, z: 1800, radius: 1050, peak: 150 }, // Kestrel Island, home
  { x: 1750, z: -1650, radius: 1250, peak: 330 }, // Gannet Island, held by the raiders
  { x: -150, z: 250, radius: 420, peak: 190 },
  { x: 620, z: -240, radius: 260, peak: 130 },
  { x: -1500, z: -1500, radius: 620, peak: 240 },
  { x: -2250, z: -900, radius: 280, peak: 110 },
  { x: 2100, z: 1500, radius: 700, peak: 210 },
  { x: 1250, z: 2150, radius: 330, peak: 120 },
  { x: -300, z: -2500, radius: 380, peak: 150 },
];

const islandHeight = (noise: Noise, island: Island, x: number, z: number): number => {
  const reach = Math.hypot(x - island.x, z - island.z) / island.radius;
  if (reach > 1.7) return SEA_FLOOR;
  const wobble = noise(x / 420 + island.x, z / 420, 4) * 0.55;
  const inland = 1 - reach + wobble * 0.6;
  const ridges = 1 - Math.abs(noise(x / 330, z / 330 + island.z, 5)) * 2.1;
  const plain = lerp(SEA_FLOOR, 0, smoothstep(-0.45, 0, inland)) + 20 * smoothstep(0, 0.16, inland);
  const mountain = island.peak * smoothstep(0.18, 0.95, inland) * clamp(ridges, 0.2, 1);
  return plain + mountain + noise(x / 90, z / 90, 3) * 7 * smoothstep(0.05, 0.3, inland);
};

/** The invented bay of the campaign. */
export const BAY: WorldMap = {
  id: 'bay',
  name: 'Island bay',
  runway: { x: -1750, z: 1650, yaw: -0.84, height: 16, halfLength: 260, halfWidth: 18 },
  sites: {
    hangarWest: { x: -1890, z: 1600 },
    hangarMid: { x: -1815, z: 1520 },
    hangarEast: { x: -1740, z: 1440 },
    tower: { x: -1610, z: 1650 },

    fuelNorth: { x: 1480, z: -2150 },
    fuelEast: { x: 2330, z: -1480 },
    fuelSouth: { x: 1700, z: -960 },
    fuelWest: { x: 1040, z: -1500 },
    radar: { x: 1330, z: -1130 },
    flakSouth: { x: 1520, z: -1010 },
    flakEast: { x: 2230, z: -1260 },
    flakWest: { x: 1090, z: -1700 },
  },
  anchorages: [
    { x: 1320, z: 20, yaw: 1.2 },
    { x: 1740, z: 160, yaw: 1.5 },
    { x: 2180, z: 60, yaw: 1.9 },
  ],
  createRelief: (noise) => (x, z) =>
    ISLANDS.reduce((height, island) => Math.max(height, islandHeight(noise, island, x, z)), SEA_FLOOR),
  districts: [],
  landmarks: [],
};

import { smoothstep } from '../../shared/math';
import { depthInside, type Point } from '../shapes';
import { airfieldAround, SEA_FLOOR, type Runway, type WorldMap } from './WorldMap';

/**
 * The middle of Istanbul, simplified. Shores and landmarks are close to their real places, 1 unit
 * is 1 metre, and the origin lies in the Bosphorus off Kabataş. Çamlıca Hill is moved west to fit,
 * and the airfield in Üsküdar is invented.
 */
const BEYOGLU_AND_BESIKTAS: readonly Point[] = [
  [-1932, 830], [-1428, 333], [-588, -388], [42, -943], [672, -1276], [2268, -1887], [3024, -2886], [3560, -4100],
  [3700, -9000], [-9000, -9000], [-9000, -4400], [-4788, -1650], [-4200, -850], [-2940, 60], [-2604, 560],
];
const HISTORIC_PENINSULA: readonly Point[] = [
  [-2268, 1330], [-1848, 1420], [-1092, 1610], [-1000, 2050], [-1176, 2664], [-2940, 2997], [-3948, 3108],
  [-9000, 4600], [-9000, -3700], [-4788, -1150], [-4284, -250], [-3444, 640], [-3024, 1010],
];
const ASIA: readonly Point[] = [
  [5600, -9000], [4900, -3774], [4452, -2220], [3528, -1498], [2520, -721], [1260, 277], [588, 888], [798, 1998],
  [1428, 3663], [1932, 4329], [2500, 9000], [9000, 9000], [9000, -9000],
];

/** x, z, radius, height */
const HILLS: readonly (readonly [number, number, number, number])[] = [
  [-3024, 1500, 520, 28],
  [-1750, 2350, 480, 20],
  [-1700, -500, 800, 38],
  [-500, -2600, 1500, 55],
  [1900, -2900, 900, 60],
  [-3600, -2300, 900, 45],
  [3500, 100, 850, 135],
  [2700, -2, 700, 30],
];

const RUNWAY: Runway = { x: 2050, z: 1850, yaw: 1.06, height: 32, halfLength: 260, halfWidth: 18 };

export const ISTANBUL: WorldMap = {
  id: 'istanbul',
  name: 'Istanbul',
  runway: RUNWAY,
  sites: airfieldAround(RUNWAY),
  anchorages: [],
  createRelief: (noise) => (x, z) => {
    const inland =
      Math.max(...[BEYOGLU_AND_BESIKTAS, HISTORIC_PENINSULA, ASIA].map((shore) => depthInside(x, z, shore))) +
      noise(x / 260, z / 260, 3) * 34;
    if (inland < 0) return Math.max(SEA_FLOOR, inland * 0.3 - 2);
    const hills = HILLS.reduce((sum, [hx, hz, radius, height]) => {
      const reach = Math.hypot(x - hx, z - hz) / radius;
      return sum + height * Math.exp(-2 * reach * reach);
    }, 0);
    const rise = smoothstep(20, 520, inland);
    return 3 + 8 * smoothstep(0, 32, inland) + (22 + hills + noise(x / 420, z / 420, 4) * 26) * rise;
  },
  districts: [
    { x: -500, z: -3250, radius: 620, style: 'tower', spacing: 125, heights: [70, 210], density: 0.5, yaw: 0.3 },
    { x: -2700, z: 2000, radius: 1450, style: 'old', spacing: 70, heights: [11, 24], density: 0.86, yaw: 0.25 },
    { x: -1850, z: 50, radius: 900, style: 'old', spacing: 68, heights: [14, 30], density: 0.92, yaw: 0.7 },
    { x: 1750, z: 350, radius: 950, style: 'old', spacing: 74, heights: [10, 22], density: 0.75, yaw: -0.7 },
    { x: -1000, z: -2100, radius: 1750, style: 'block', spacing: 98, heights: [18, 46], density: 0.82, yaw: 0.35 },
    { x: -3300, z: -1700, radius: 1000, style: 'block', spacing: 98, heights: [16, 36], density: 0.7, yaw: -0.2 },
    { x: 1500, z: -2700, radius: 1150, style: 'block', spacing: 104, heights: [14, 34], density: 0.55, yaw: 0.5 },
    { x: 2300, z: 3500, radius: 950, style: 'block', spacing: 92, heights: [16, 44], density: 0.85, yaw: 0.1 },
    { x: 3100, z: -500, radius: 900, style: 'old', spacing: 88, heights: [9, 18], density: 0.45, yaw: -0.6 },
    { x: 3500, z: 1900, radius: 900, style: 'block', spacing: 98, heights: [16, 42], density: 0.7, yaw: 0.2 },
  ],
  landmarks: [
    { kind: 'hagiaSophia', x: -1640, z: 2280, yaw: 0.55 },
    { kind: 'blueMosque', x: -1840, z: 2590, yaw: 0.55 },
    { kind: 'suleymaniye', x: -3024, z: 1500, yaw: 0.5 },
    { kind: 'smallMosque', x: -2330, z: 1490, yaw: 0.4 },
    { kind: 'smallMosque', x: 2175, z: -1960, yaw: -0.4 },
    { kind: 'smallMosque', x: 1320, z: 400, yaw: -0.8 },
    { kind: 'smallMosque', x: -1500, z: 180, yaw: 0.7 },
    { kind: 'smallMosque', x: 3050, z: 560, yaw: 0.3 },
    { kind: 'galataTower', x: -2130, z: 420, yaw: 0 },
    { kind: 'maidensTower', x: 330, z: 1010, yaw: 0.3, base: 0 },
    { kind: 'waterfrontPalace', x: 10, z: -1035, yaw: -0.55 },
    { kind: 'bosphorusBridge', x: 2906, z: -1676, yaw: -0.602, base: 0 },
    { kind: 'girderBridge', x: -2110, z: 1080, yaw: 1.25, base: 0 },
    { kind: 'girderBridge', x: -2840, z: 760, yaw: 0.85, base: 0 },
    { kind: 'camlicaTower', x: 3500, z: 100, yaw: 0 },
  ],
};

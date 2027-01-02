import { clamp, lerp, smoothstep } from '../../shared/math';
import type { Noise } from '../noise';
import { createValleys, type Bend } from '../valleys';
import { airfieldAround, type Runway, type WorldMap } from './WorldMap';

/**
 * A high plain of volcanic ash after Cappadocia, freely arranged for dogfights. Rain has cut pale
 * valleys with steep, folded walls into it and left rock towers standing in them. All valleys meet
 * in a wide bowl, and those to the north lead down to the red river.
 */
const VALLEYS: readonly (readonly Bend[])[] = [
  // From the airfield in the south-west to the bowl of Göreme.
  [[-4100, 2820, 330, 70], [-3000, 2050, 330, 62], [-2000, 1350, 250, 58], [-1100, 700, 190, 54], [0, 0, 420, 50]],
  // The Rose Valley to the east.
  [[0, 0, 420, 50], [760, -260, 140, 58], [1500, -120, 170, 62], [2200, -700, 150, 72], [3000, -900, 190, 84], [4100, -1100, 220, 100]],
  // The valley of needles to the north.
  [[0, 0, 420, 50], [-250, -800, 130, 44], [-700, -1500, 165, 34], [-600, -2350, 260, 20]],
  // The Pigeon Valley to the south, past the castle.
  [[0, 0, 420, 50], [250, 850, 115, 62], [100, 1600, 130, 76], [600, 2500, 150, 90], [500, 3700, 200, 105]],
  // A narrow gorge in the west: a good place to lose somebody.
  [[-2000, 1350, 120, 58], [-2300, 400, 46, 42], [-2050, -500, 42, 34], [-2500, -1400, 50, 26], [-2300, -2300, 200, 18]],
  // Side valleys, so that there is always another way out.
  [[1500, -120, 100, 62], [1280, -1000, 58, 48], [1700, -1700, 66, 34], [1400, -2400, 200, 18]],
  [[100, 1600, 90, 76], [900, 1250, 56, 92], [1500, 700, 56, 86], [1500, -120, 100, 62]],
  [[-1100, 700, 100, 54], [-1050, 1500, 52, 84], [-520, 2150, 56, 92], [350, 2100, 80, 86]],
  // Meadows on both sides of the river.
  [[-4200, -2500, 330, 22], [-2300, -2300, 320, 18], [-600, -2400, 350, 18], [1400, -2400, 330, 18], [4200, -2700, 330, 22]],
];
const RIVER: readonly (readonly Bend[])[] = [[[-4200, -2500, 62, -14], [-2300, -2340, 58, -14], [-600, -2440, 66, -14], [1400, -2380, 58, -14], [4200, -2700, 62, -14]]];

/** The rock castle of Uçhisar: x, z, radius, height above the plain. */
const CASTLE = { x: 560, z: 1180, radius: 105, height: 150 } as const;
/** A burnt-out volcano with snow on its top, as Mount Erciyes stands above the real place. */
const VOLCANO = { x: 2450, z: 2300, radius: 1400, height: 860 } as const;
/** Towards the edge of the map everything becomes one plain. */
const EDGE = [3450, 3950] as const;

const RUNWAY: Runway = { x: -2850, z: 1945, yaw: -0.96, height: 62, halfLength: 260, halfWidth: 18 };

const { away, floors, survey } = createValleys(VALLEYS);
const river = createValleys(RIVER);

/** Cliffs are steep, and a skirt of fallen stone lies at their foot. */
const cliff = (gap: number): number => {
  const t = clamp(gap / 165, 0, 1);
  return t * t * (3 - 2 * t) * 0.7 + t * 0.3;
};

const crest = (noise: Noise, x: number, z: number, octaves: number): number => clamp(1 - Math.abs(noise(x, z, octaves)) * 2.6, 0, 1);

/** Hard layers stand out as steps. */
const layered = (height: number): number => {
  const layer = 34;
  const level = Math.floor(height / layer);
  return lerp(height, (level + smoothstep(0.55, 1, height / layer - level)) * layer, 0.62);
};

const plainAt = (noise: Noise, x: number, z: number): number =>
  layered(158 + noise(x / 1100, z / 1100, 3) * 80 + smoothstep(0.1, 0.17, noise(x / 620 + 9, z / 620, 3)) * 46) + noise(x / 170, z / 170, 2) * 9;

const groundAt = (noise: Noise, x: number, z: number): number => {
  // Bends the straight pieces into winding valleys, but not where aircraft take off.
  const free = smoothstep(700, 1400, Math.hypot(x - RUNWAY.x, z - RUNWAY.z));
  const wx = x + (noise(x / 430, z / 430 + 40, 2) * 210 + noise(x / 140, z / 140, 1) * 30) * free;
  const wz = z + (noise(x / 430 + 70, z / 430, 2) * 210 + noise(x / 140 + 30, z / 140, 1) * 30) * free;
  const plain = plainAt(noise, x, z);
  let height = plain;
  if (survey(wx, wz) < 320) {
    // Water has folded the cliffs like a curtain.
    const folds = (crest(noise, wx / 118 + 11, wz / 118, 2) - 0.45) * 92;
    for (let v = 0; v < away.length; v++) {
      const gap = away[v]!;
      if (gap < 320) height = Math.min(height, lerp(floors[v]!, plain, cliff(gap <= 0 ? 0 : Math.max(0, gap - folds * smoothstep(0, 70, gap)))));
    }
  }
  const toCastle = Math.hypot(x - CASTLE.x, z - CASTLE.z) / CASTLE.radius + noise(x / 50, z / 50, 2) * 0.35;
  if (toCastle < 1.5) height = Math.max(height, lerp(plain + CASTLE.height, height, smoothstep(0.2, 1.45, toCastle)));
  return height + noise(x / 90, z / 90, 2) * 3;
};

const volcanoAt = (noise: Noise, x: number, z: number): number => {
  const reach = Math.hypot(x - VOLCANO.x, z - VOLCANO.z) / VOLCANO.radius + noise(x / 420, z / 420, 3) * 0.12;
  return reach >= 1 ? 0 : (1 - Math.max(0.05, reach)) ** 1.9 * VOLCANO.height * (1 + (crest(noise, x / 260, z / 260, 3) - 0.5) * 0.16);
};

export const KAPADOKYA: WorldMap = {
  id: 'kapadokya',
  name: 'Cappadocia',
  runway: RUNWAY,
  sites: airfieldAround(RUNWAY),
  anchorages: [],
  // Poplars and vineyards grow only down in the valleys.
  treeLine: 92,
  snowLine: 640,
  tuff: true,
  createRelief: (noise) => (x, z) => {
    const out = smoothstep(EDGE[0], EDGE[1], Math.hypot(x, z));
    const edge = 120 + noise(x / 700, z / 700, 2) * 40;
    const land = (out >= 1 ? edge : lerp(groundAt(noise, x, z), edge, out)) + volcanoAt(noise, x, z);
    // The river goes on beyond the map.
    const bank = river.survey(x, z + noise(x / 500, 3, 2) * 120 * (1 - smoothstep(3300, 3900, Math.abs(x))));
    return bank < 260 ? Math.min(land, lerp(river.floors[0]!, Math.max(land, 18), smoothstep(0, bank < 0 ? 1 : 260, Math.max(0, bank)))) : land;
  },
  spires: [
    { x: 0, z: 0, radius: 430, count: 52, heights: [42, 84], kind: 'cap' },
    { x: -480, z: -1180, radius: 420, count: 62, heights: [62, 118], kind: 'needle' },
    { x: 1150, z: -190, radius: 430, count: 48, heights: [40, 86], kind: 'cone' },
    { x: 2250, z: -700, radius: 420, count: 34, heights: [45, 92], kind: 'cap' },
    { x: 200, z: 1500, radius: 480, count: 40, heights: [40, 80], kind: 'cluster' },
    { x: -1150, z: 760, radius: 420, count: 34, heights: [38, 74], kind: 'cap' },
    { x: -700, z: -2150, radius: 380, count: 26, heights: [40, 90], kind: 'needle' },
    { x: 1500, z: -2150, radius: 420, count: 24, heights: [36, 76], kind: 'cap' },
    { x: 1500, z: 560, radius: 380, count: 26, heights: [36, 70], kind: 'cluster' },
    // Small ones everywhere on the plain.
    { x: 0, z: 0, radius: 3000, count: 130, heights: [18, 40], kind: 'cone' },
  ],
  balloons: [
    { x: 0, z: 0, radius: 620, count: 17 },
    { x: -480, z: -1250, radius: 560, count: 12 },
    { x: 1350, z: -250, radius: 700, count: 15 },
    { x: 350, z: 1350, radius: 560, count: 9 },
    { x: 900, z: -2200, radius: 800, count: 8 },
    { x: -1500, z: -300, radius: 700, count: 7 },
  ],
  districts: [
    { x: 420, z: 1010, radius: 210, style: 'stone', spacing: 30, heights: [8, 17], density: 0.8, yaw: 0.3 },
    { x: 760, z: 1260, radius: 170, style: 'stone', spacing: 30, heights: [8, 15], density: 0.75, yaw: -0.2 },
    { x: -250, z: 260, radius: 190, style: 'stone', spacing: 30, heights: [7, 14], density: 0.7, yaw: 0.7 },
    { x: -1350, z: -2120, radius: 260, style: 'stone', spacing: 32, heights: [7, 15], density: 0.65, yaw: 0.1 },
  ],
  landmarks: [],
};

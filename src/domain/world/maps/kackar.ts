import { clamp, lerp, smoothstep } from '../../shared/math';
import type { Noise } from '../noise';
import { airfieldAround, type Runway, type WorldMap } from './WorldMap';

/** Bend of a valley: how wide its floor is to each side, and how high it lies. Below 0 there is a lake. */
type Bend = readonly [x: number, z: number, halfWidth: number, floor: number];

/**
 * High mountains after the Kaçkar range above the Black Sea, freely arranged for dogfights. Six
 * valleys meet in a bowl with a lake, and high passes connect them. So there is always a wall to
 * put between oneself and a pursuer, and more than one way out.
 */
const VALLEYS: readonly (readonly Bend[])[] = [
  // From the airfield in the south-west across the lake to the long lake in the north-east.
  [[-4100, 3550, 230, 60], [-3100, 2780, 270, 46], [-2300, 2150, 290, 40], [-1500, 1520, 230, 34], [-760, 700, 170, 16], [0, 0, 330, -16]],
  [[0, 0, 330, -16], [650, -640, 150, -10], [1450, -1180, 170, -18], [2350, -1420, 180, -16], [3000, -2000, 150, 20], [4100, -2500, 190, 60]],
  [[0, 0, 330, -16], [-720, -330, 150, 24], [-1500, -900, 160, 48], [-2350, -1080, 175, 60], [-3100, -1600, 160, 80], [-4100, -1500, 200, 80]],
  [[0, 0, 330, -16], [640, 420, 150, 20], [1500, 560, 165, 44], [2200, 1150, 180, 62], [3000, 1500, 170, 80], [4100, 2300, 200, 80]],
  [[0, 0, 330, -16], [130, -820, 145, 26], [-260, -1650, 160, 55], [80, -2450, 170, 66], [-250, -3200, 160, 80], [100, -4100, 200, 80]],
  [[0, 0, 330, -16], [-160, 860, 145, 22], [260, 1700, 165, 46], [-60, 2550, 175, 62], [320, 3250, 160, 80], [200, 4100, 200, 80]],
  // Passes between them.
  [[-1500, 1520, 130, 40], [-1000, 2050, 95, 190], [-420, 2300, 95, 205], [-20, 2350, 130, 62]],
  [[260, 1700, 130, 50], [900, 1500, 90, 215], [1350, 1150, 95, 190], [1600, 640, 130, 48]],
  [[2200, 1150, 130, 66], [2450, 500, 95, 205], [2300, -250, 90, 230], [2350, -900, 95, 130], [2300, -1420, 120, -10]],
  [[1450, -1180, 120, -10], [1150, -1850, 95, 180], [650, -2250, 90, 210], [80, -2450, 130, 70]],
  [[-260, -1650, 130, 58], [-850, -1750, 90, 215], [-1350, -1450, 95, 190], [-1600, -920, 130, 52]],
  [[-2350, -1080, 130, 64], [-2650, -350, 95, 200], [-2350, 450, 90, 225], [-2500, 1250, 95, 170], [-2350, 2100, 130, 44]],
  // Narrow gorges through the great massifs: good places to lose somebody.
  [[-1350, -1450, 60, 200], [-1750, -2300, 42, 290], [-1050, -2850, 40, 310], [-250, -3200, 70, 90]],
  [[1150, -1850, 60, 190], [1600, -2650, 42, 300], [800, -3050, 40, 310], [-250, -3200, 70, 90]],
  [[1350, 1150, 60, 200], [1500, 2150, 42, 300], [1050, 2850, 40, 300], [320, 3250, 70, 90]],
  [[3000, 1500, 70, 90], [3150, 400, 42, 290], [2950, -800, 40, 300], [3000, -2000, 70, 40]],
];

/** Rock towers in and around the lake: x, z, radius, height. */
const TOWERS: readonly (readonly [number, number, number, number])[] = [
  [150, -150, 62, 250], [-215, 40, 55, 200], [90, 240, 58, 225], [1880, -1330, 52, 190], [-60, 2520, 50, 230], [-2330, -1120, 50, 235],
];

/** Beyond this distance from the middle the mountains go down to the foothills. */
const FOOTHILLS = [3650, 4450] as const;

const RUNWAY: Runway = { x: -2650, z: 2425, yaw: -0.905, height: 44, halfLength: 260, halfWidth: 18 };

/** Rises from a valley floor: gently at first, then as a wall. */
const wall = (away: number): number => {
  const t = clamp(away / 470, 0, 1);
  return t * t * (3 - 2 * t) * 0.72 + t * 0.28;
};

/** The valleys as straight pieces, prepared for the hundred thousand points of the ground. */
const PIECES = VALLEYS.map((bends) =>
  bends.slice(1).map(([bx, bz, bWidth, bFloor], i) => {
    const [ax, az, aWidth, aFloor] = bends[i]!;
    const [dx, dz] = [bx - ax, bz - az];
    return { ax, az, dx, dz, square: dx * dx + dz * dz, aWidth, widening: bWidth - aWidth, aFloor, climb: bFloor - aFloor };
  }),
);
/** For the point in question: how far the floor of each valley is away, and how high it lies there. */
const away = new Float64Array(PIECES.length);
const floors = new Float64Array(PIECES.length);

/** Fills `away` and `floors`. Returns the distance to the nearest valley floor. */
const surveyValleys = (x: number, z: number): number => {
  let closest = Infinity;
  for (let v = 0; v < PIECES.length; v++) {
    let nearest = Infinity;
    for (const { ax, az, dx, dz, square, aWidth, widening, aFloor, climb } of PIECES[v]!) {
      const t = clamp(((x - ax) * dx + (z - az) * dz) / square, 0, 1);
      const px = x - ax - dx * t;
      const pz = z - az - dz * t;
      // Not Math.hypot, which is many times slower.
      const gap = Math.sqrt(px * px + pz * pz) - aWidth - widening * t;
      if (gap >= nearest) continue;
      nearest = gap;
      floors[v] = aFloor + climb * t;
    }
    away[v] = nearest;
    closest = Math.min(closest, nearest);
  }
  return closest;
};

/** Sharp crests with broad flanks, 0..1. */
const crest = (noise: Noise, x: number, z: number, octaves: number): number => clamp(1 - Math.abs(noise(x, z, octaves)) * 2.6, 0, 1);

/** Meadows and rock towers on top of the bare shape. */
const groundIn = (noise: Noise, x: number, z: number, bare: number): number => {
  let height = bare;
  for (const [tx, tz, radius, top] of TOWERS) {
    if (Math.abs(x - tx) > radius * 2 || Math.abs(z - tz) > radius * 2) continue;
    const reach = Math.hypot(x - tx, z - tz) / radius + noise(x / 45, z / 45, 2) * 0.35;
    if (reach < 1.7) height = Math.max(height, lerp(top, -30, smoothstep(0.25, 1.65, reach)));
  }
  return height + noise(x / 160, z / 160, 3) * 8 * smoothstep(12, 40, height);
};

const mountainsAt = (noise: Noise, x: number, z: number): number => {
  // Bends the straight pieces into winding valleys, but not where aircraft take off.
  const free = smoothstep(900, 1700, Math.hypot(x - RUNWAY.x, z - RUNWAY.z));
  const wx = x + (noise(x / 620, z / 620 + 40, 3) * 330 + noise(x / 190, z / 190, 1) * 40) * free;
  const wz = z + (noise(x / 620 + 70, z / 620, 3) * 330 + noise(x / 190 + 30, z / 190, 1) * 40) * free;

  const nearest = surveyValleys(wx, wz);
  if (nearest <= 0) return groundIn(noise, x, z, Math.min(...floors.filter((_, v) => away[v]! <= 0)));
  // The farther from the valleys, the higher the mountains.
  const massif =
    400 + 190 * smoothstep(120, 800, nearest) + 300 * crest(noise, wx / 900, wz / 900, 4) + 130 * crest(noise, wx / 330 + 5, wz / 330, 3) + noise(x / 90, z / 90, 2) * 26;
  const gullies = (crest(noise, wx / 260 + 11, wz / 260, 3) - 0.5) * 150;
  let height = massif;
  for (let v = 0; v < away.length; v++) {
    const gap = away[v]!;
    if (gap > 700) continue;
    height = Math.min(height, lerp(floors[v]!, massif, wall(Math.max(0, gap - gullies * smoothstep(0, 160, gap)))));
  }
  return groundIn(noise, x, z, height);
};

export const KACKAR: WorldMap = {
  id: 'kackar',
  name: 'Kaçkar mountains',
  runway: RUNWAY,
  sites: airfieldAround(RUNWAY),
  anchorages: [],
  treeLine: 400,
  snowLine: 560,
  createRelief: (noise) => (x, z) => {
    const foothills = 95 + noise(x / 500, z / 500, 3) * 60;
    const out = smoothstep(FOOTHILLS[0], FOOTHILLS[1], Math.hypot(x, z) + noise(x / 400, z / 400, 2) * 150);
    return out >= 1 ? foothills : lerp(mountainsAt(noise, x, z), foothills, out);
  },
  districts: [],
  landmarks: [],
};

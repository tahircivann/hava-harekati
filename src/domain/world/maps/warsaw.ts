import { smoothstep } from '../../shared/math';
import { signedDistanceToPath, type Point } from '../shapes';
import { airfieldAround, type Runway, type WorldMap } from './WorldMap';

/**
 * The middle of Warsaw, simplified. River, bridges and landmarks are close to their real places,
 * 1 unit is 1 metre, and the origin is on the river bank in Powiśle. The airfield lies on Pole
 * Mokotowskie, moved a little to the south-east. The city really had one there until the 1930s.
 */
const VISTULA: readonly Point[] = [
  [3250, 9000], [3250, 4000], [3020, 2900], [2455, 1665], [1480, 433], [1023, -222], [205, -943], [-300, -1700], [-682, -2442],
  [-1450, -3400], [-1650, -4000], [-1650, -9000],
];
const RIVER_HALF_WIDTH = 215;
const RIVER_BED = -14;

const RUNWAY: Runway = { x: -1350, z: 2650, yaw: -0.95, height: 34, halfLength: 260, halfWidth: 18 };

export const WARSAW: WorldMap = {
  id: 'warsaw',
  name: 'Warsaw',
  runway: RUNWAY,
  sites: airfieldAround(RUNWAY),
  anchorages: [],
  createRelief: (noise) => (x, z) => {
    // Flowing north, so the right bank, Praga, is in the east.
    const across = signedDistanceToPath(x, z, VISTULA);
    const inland = Math.abs(across) - RIVER_HALF_WIDTH + noise(x / 300, z / 300, 3) * 45;
    if (inland < 0) return Math.max(RIVER_BED, inland * 0.22 - 2);
    const bank = 3 + 10 * smoothstep(0, 75, inland);
    // The old city stands on an escarpment above the west bank.
    const escarpment = across < 0 ? 21 * smoothstep(150, 330, inland) : 0;
    return bank + escarpment + noise(x / 380, z / 380, 3) * 5 * smoothstep(100, 500, inland);
  },
  districts: [
    { x: -520, z: -1020, radius: 330, style: 'old', spacing: 50, heights: [13, 24], density: 0.95, yaw: 0.5 },
    { x: -800, z: -1500, radius: 330, style: 'old', spacing: 54, heights: [12, 22], density: 0.85, yaw: 0.5 },
    { x: -1650, z: 850, radius: 720, style: 'tower', spacing: 135, heights: [60, 190], density: 0.5, yaw: 0.35 },
    { x: 2400, z: 1250, radius: 560, style: 'old', spacing: 74, heights: [9, 15], density: 0.65, yaw: 0.7 },
    { x: -900, z: 500, radius: 1500, style: 'block', spacing: 98, heights: [20, 38], density: 0.85, yaw: 0.35 },
    { x: -2950, z: 300, radius: 1100, style: 'block', spacing: 112, heights: [20, 58], density: 0.7, yaw: 0.35 },
    { x: 250, z: 2700, radius: 1150, style: 'block', spacing: 108, heights: [16, 40], density: 0.72, yaw: 0.2 },
    { x: -2100, z: -2000, radius: 1250, style: 'block', spacing: 116, heights: [14, 40], density: 0.62, yaw: 0.6 },
    { x: 1000, z: -1700, radius: 1050, style: 'block', spacing: 102, heights: [16, 36], density: 0.78, yaw: 0.6 },
    { x: 2900, z: -100, radius: 950, style: 'block', spacing: 108, heights: [16, 44], density: 0.65, yaw: 0.55 },
    { x: 2600, z: -2500, radius: 1100, style: 'block', spacing: 120, heights: [14, 46], density: 0.55, yaw: 0.2 },
    { x: -3000, z: 3100, radius: 800, style: 'block', spacing: 116, heights: [14, 40], density: 0.6, yaw: 0.1 },
  ],
  landmarks: [
    { kind: 'palaceOfCulture', x: -955, z: 910, yaw: 0.35 },
    { kind: 'varsoTower', x: -1459, z: 1288, yaw: 0.35 },
    { kind: 'warsawSpire', x: -2476, z: 777, yaw: 0.35 },
    { kind: 'royalCastle', x: -330, z: -760, yaw: 0.6 },
    { kind: 'nationalStadium', x: 1960, z: 55, yaw: 0.65 },
    { kind: 'cableBridge', x: 1023, z: -222, yaw: 0.6, base: 0 },
    { kind: 'girderBridge', x: 1480, z: 433, yaw: 0.67, base: 0 },
    { kind: 'girderBridge', x: 205, z: -943, yaw: 0.8, base: 0 },
    { kind: 'girderBridge', x: -682, z: -2442, yaw: 0.55, base: 0 },
    { kind: 'girderBridge', x: 2560, z: 1850, yaw: 0.55, base: 0 },
  ],
};

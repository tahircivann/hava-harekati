export type LandmarkKind =
  | 'hagiaSophia'
  | 'blueMosque'
  | 'suleymaniye'
  | 'smallMosque'
  | 'galataTower'
  | 'maidensTower'
  | 'waterfrontPalace'
  | 'bosphorusBridge'
  | 'girderBridge'
  | 'camlicaTower'
  | 'palaceOfCulture'
  | 'varsoTower'
  | 'warsawSpire'
  | 'nationalStadium'
  | 'royalCastle'
  | 'cableBridge';

/** Part of a landmark that aircraft and shots hit. Offsets are from its base, x and z before turning. */
export interface HitBox {
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
  /** Full size: width (x), height, depth (z). `y` is the lower edge. */
  readonly size: readonly [number, number, number];
}

export interface Landmark {
  readonly kind: LandmarkKind;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  /** Height of its base. On the ground unless stated otherwise. */
  readonly base?: number;
}

/** Must fit the models in tools/blender/build_models.py. */
export const LANDMARK_BOXES: Readonly<Record<LandmarkKind, readonly HitBox[]>> = {
  hagiaSophia: mosqueBoxes(),
  blueMosque: [
    ...mosqueBoxes(),
    { z: 62, size: [62, 10, 56] },
    { x: -34, z: 90, size: [5, 64, 5] },
    { x: 34, z: 90, size: [5, 64, 5] },
  ],
  suleymaniye: mosqueBoxes(),
  smallMosque: [
    { size: [22, 13, 22] },
    { y: 13, size: [14, 9, 14] },
    { x: -13, z: 9, size: [3, 38, 3] },
    { x: 13, z: 9, size: [3, 38, 3] },
  ],
  galataTower: [{ size: [17, 50, 17] }, { y: 50, size: [9, 12, 9] }],
  maidensTower: [{ size: [40, 12, 32] }, { x: 6, y: 12, size: [9, 18, 9] }],
  waterfrontPalace: [{ size: [220, 17, 34] }, { y: 17, size: [50, 9, 44] }],
  bosphorusBridge: [
    { y: 62, size: [1560, 4, 30] },
    ...[-537, 537].flatMap((x): HitBox[] => [
      { x, z: -14, size: [7, 165, 6] },
      { x, z: 14, size: [7, 165, 6] },
      { x, y: 104, size: [5, 7, 28] },
      { x, y: 156, size: [5, 7, 28] },
    ]),
    ...[-770, -690, -610, 610, 690, 770].map((x): HitBox => ({ x, size: [5, 62, 24] })),
  ],
  girderBridge: [
    { y: 11, size: [600, 4, 20] },
    ...[-240, -160, -80, 0, 80, 160, 240].map((x): HitBox => ({ x, y: -14, size: [5, 25, 18] })),
  ],
  camlicaTower: [{ size: [17, 110, 17] }, { y: 110, size: [27, 55, 27] }, { y: 165, size: [7, 55, 7] }],
  palaceOfCulture: [
    { size: [120, 26, 120] },
    { y: 26, size: [66, 26, 66] },
    { y: 52, size: [42, 88, 42] },
    { y: 140, size: [28, 32, 28] },
    { y: 172, size: [8, 65, 8] },
  ],
  varsoTower: [{ size: [46, 150, 40] }, { x: 5, y: 150, size: [36, 66, 34] }, { x: 14, y: 216, size: [5, 94, 5] }],
  warsawSpire: [{ size: [44, 180, 34] }, { x: -20, y: 180, size: [5, 38, 20] }, { x: 20, y: 180, size: [5, 38, 20] }],
  nationalStadium: [
    { size: [250, 38, 150] },
    { size: [215, 38, 220] },
    { size: [140, 38, 290] },
    { y: 38, size: [8, 42, 8] },
  ],
  royalCastle: [{ size: [96, 24, 80] }, { x: 0, y: 24, z: 36, size: [12, 38, 12] }],
  cableBridge: [
    { y: 11, size: [530, 4, 26] },
    { x: -70, z: -13, y: -12, size: [6, 60, 8] },
    { x: -70, z: 13, y: -12, size: [6, 60, 8] },
    { x: -70, y: 48, size: [6, 42, 14] },
  ],
};

/** Hall, two storeys of domes and four minarets. */
function mosqueBoxes(): HitBox[] {
  return [
    { size: [62, 22, 62] },
    { y: 22, size: [44, 12, 44] },
    { y: 34, size: [28, 18, 28] },
    ...[-34, 34].flatMap((x) => [-34, 34].map((z): HitBox => ({ x, z, size: [5, 72, 5] }))),
  ];
}

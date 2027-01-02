import { clamp } from '../shared/math';

/** Bend of a valley: how wide its floor is to each side, and how high it lies. Below 0 there is water. */
export type Bend = readonly [x: number, z: number, halfWidth: number, floor: number];

/** What `surveyValleys` has found out about the last place. Overwritten by the next call. */
export interface ValleySurvey {
  /** Metres from the floor of each valley. Negative on it. */
  readonly away: Float64Array;
  /** How high the floor lies there. */
  readonly floors: Float64Array;
}

/** Prepared for the hundred thousand points of the ground. The function returns the distance to the nearest floor. */
export const createValleys = (valleys: readonly (readonly Bend[])[]): ValleySurvey & { readonly survey: (x: number, z: number) => number } => {
  const pieces = valleys.map((bends) =>
    bends.slice(1).map(([bx, bz, bWidth, bFloor], i) => {
      const [ax, az, aWidth, aFloor] = bends[i]!;
      const [dx, dz] = [bx - ax, bz - az];
      return { ax, az, dx, dz, square: dx * dx + dz * dz, aWidth, widening: bWidth - aWidth, aFloor, climb: bFloor - aFloor };
    }),
  );
  const away = new Float64Array(pieces.length);
  const floors = new Float64Array(pieces.length);
  const survey = (x: number, z: number): number => {
    let closest = Infinity;
    for (let v = 0; v < pieces.length; v++) {
      let nearest = Infinity;
      for (const { ax, az, dx, dz, square, aWidth, widening, aFloor, climb } of pieces[v]!) {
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
  return { away, floors, survey };
};

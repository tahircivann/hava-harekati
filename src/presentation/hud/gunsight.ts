import type { AircraftFrame, OwnFrame } from '../../application/Frame';
import type { AircraftModel } from '../../domain/aircraft/AircraftSpec';
import { AIM_ASSIST } from '../../domain/combat/WeaponSystem';
import { interceptPoint } from '../../domain/shared/ballistics';
import { addScaled, distance, dot, forwardOf, normalize, subtract, type Vec3 } from '../../domain/shared/math';

/** Jets show everything on a green display. The others have a crosshair and round instruments. */
export const isJet = (model: AircraftModel): boolean => model === 'f16' || model === 'kaan';

/** Farther from the nose than this (radians) nobody is aimed at. */
const ATTENTION = 0.9;
/** Another enemy has to be this much closer to the nose to take over. */
const LOYALTY = 0.7;

export interface Solution {
  readonly target: AircraftFrame;
  readonly range: number;
  /** Where to point the nose so that the rounds meet the target. */
  readonly lead: Vec3;
  /** Where rounds fired now will pass, as seen from the target: on it when they will hit. */
  readonly mark: Vec3;
  /** The guns hit from here. */
  readonly onTarget: boolean;
}

/**
 * Finds the enemy the pilot aims at, and both ways to show how: the place ahead of it to put the crosshair on,
 * or a mark that lags behind the nose, to be laid on the enemy itself.
 */
export const solveGunsight = (own: OwnFrame, enemies: readonly AircraftFrame[], previousId: string | null): Solution | null => {
  const { position, attitude } = own.aircraft;
  const nose = forwardOf(attitude);
  let best: Solution | null = null;
  let least = ATTENTION;
  for (const target of enemies) {
    const range = distance(target.position, position);
    if (range > own.gunRange) continue;
    const lead = interceptPoint(position, own.shotSpeed, target.position, target.velocity);
    if (!lead) continue;
    const ahead = subtract(lead.point, position);
    const angle = Math.acos(Math.min(1, dot(normalize(ahead), nose)));
    const weight = target.id === previousId ? angle * LOYALTY : angle;
    if (weight >= least) continue;
    least = weight;
    const aimed = addScaled(position, nose, distance(lead.point, position));
    best = { target, range, lead: lead.point, mark: addScaled(aimed, target.velocity, -lead.time), onTarget: angle < AIM_ASSIST.local };
  }
  return best;
};

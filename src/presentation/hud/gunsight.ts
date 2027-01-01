import type { AircraftFrame, OwnFrame } from '../../application/Frame';
import type { AircraftModel } from '../../domain/aircraft/AircraftSpec';
import { AIM_ASSIST } from '../../domain/combat/WeaponSystem';
import { interceptPoint } from '../../domain/shared/ballistics';
import { addScaled, distance, dot, forwardOf, normalize, subtract, type Vec3 } from '../../domain/shared/math';

/** What the pilot looks through: the gyro sight of a propeller aircraft, the one of the Bf 109, or the display of a jet. */
export type SightKind = 'gyro' | 'revi' | 'jet';

export const sightOf = (model: AircraftModel): SightKind => (model === 'f16' || model === 'kaan' ? 'jet' : model === 'bf109' ? 'revi' : 'gyro');

/** Farther from the nose than this (radians) nobody is aimed at. */
const ATTENTION = 0.6;
/** Another enemy has to be this much closer to the nose to take over. */
const LOYALTY = 0.7;

export interface Solution {
  readonly target: AircraftFrame;
  readonly range: number;
  /** Where the sight belongs. It lies on the target when the rounds fired now will meet it. */
  readonly mark: Vec3;
  /** The guns hit from here. */
  readonly onTarget: boolean;
}

/**
 * Sets the sight as a gyro gunsight does: it moves it away from the nose by as much as the target will move
 * while the rounds fly. So the pilot lays it on the aircraft itself, and not on the empty air ahead of it.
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
    best = { target, range, mark: addScaled(aimed, target.velocity, -lead.time), onTarget: angle < AIM_ASSIST.local };
  }
  return best;
};

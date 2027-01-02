import type { AircraftFrame, OwnFrame } from '../../application/Frame';
import type { AircraftModel } from '../../domain/aircraft/AircraftSpec';
import { interceptPoint } from '../../domain/shared/ballistics';
import { clamp, distance, dot, forwardOf, normalize, subtract, type Vec3 } from '../../domain/shared/math';

/** Jets show everything on a green display. The others have round instruments. */
export const isJet = (model: AircraftModel): boolean => model === 'f16' || model === 'kaan';

/** Farther from the nose than this (radians) nobody is aimed at. */
const ATTENTION = 0.9;
/** Another enemy has to be this much closer to the nose to take over. */
const LOYALTY = 0.7;

/** px from the middle of an aircraft to its wing tips on a screen of 1440 x 810, and a little more. */
export const wingsAt = (range: number): number => clamp(3900 / range, 9, 40) + 3;

export interface Solution {
  readonly target: AircraftFrame;
  /** Where to point the nose so that the rounds meet the target. */
  readonly lead: Vec3;
}

/** Finds the enemy the pilot aims at, and the place ahead of it to put the crosshair on. */
export const solveGunsight = (own: OwnFrame, enemies: readonly AircraftFrame[], previousId: string | null): Solution | null => {
  const { position, attitude } = own.aircraft;
  const nose = forwardOf(attitude);
  let best: Solution | null = null;
  let least = ATTENTION;
  for (const target of enemies) {
    if (distance(target.position, position) > own.gunRange) continue;
    const lead = interceptPoint(position, own.shotSpeed, target.position, target.velocity);
    if (!lead) continue;
    const angle = Math.acos(Math.min(1, dot(normalize(subtract(lead.point, position)), nose)));
    const weight = target.id === previousId ? angle * LOYALTY : angle;
    if (weight >= least) continue;
    least = weight;
    best = { target, lead: lead.point };
  }
  return best;
};

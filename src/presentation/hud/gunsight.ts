import type { AircraftFrame, OwnFrame } from '../../application/Frame';
import type { AircraftModel } from '../../domain/aircraft/AircraftSpec';
import { AIM_ASSIST } from '../../domain/combat/WeaponSystem';
import { interceptPoint } from '../../domain/shared/ballistics';
import { clamp, distance, dot, forwardOf, normalize, subtract, type Vec3 } from '../../domain/shared/math';

/** Jets show everything on a green display. The others have round instruments. */
export const isJet = (model: AircraftModel): boolean => model === 'f16' || model === 'kaan';

/** Farther from the nose than this (radians) nobody is aimed at. */
const ATTENTION = 0.9;
/** Another enemy has to be this much closer to the nose to take over. */
const LOYALTY = 0.7;
/** The ring begins to close when the nose is this near to the right place (radians). */
const WIDE = 0.15;

export interface Solution {
  readonly target: AircraftFrame;
  /** Where to point the nose so that the rounds meet the target. */
  readonly lead: Vec3;
  /** How far the ring around that place is open, 0 to 1. */
  readonly open: number;
  /** The ring has closed: the guns hit from here. */
  readonly onTarget: boolean;
}

/** Finds the enemy the pilot aims at, the place ahead of it to put the crosshair on, and how near the nose is to that. */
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
    const open = clamp((angle - AIM_ASSIST.local) / (WIDE - AIM_ASSIST.local), 0, 1);
    best = { target, lead: lead.point, open, onTarget: open === 0 };
  }
  return best;
};

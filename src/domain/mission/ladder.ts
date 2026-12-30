import type { PlayerModel } from '../aircraft/AircraftSpec';

/** A tournament: every pilot flies all aircraft one after the other, and needs some kills with each. */
export interface Ladder {
  readonly models: readonly PlayerModel[];
  readonly killsEach: number;
}

export interface Rung {
  readonly model: PlayerModel;
  /** Null in the last aircraft. */
  readonly next: PlayerModel | null;
  /** Kills with this aircraft so far. */
  readonly kills: number;
}

/** Points it takes to win. One point is one kill. */
export const topOf = ({ models, killsEach }: Ladder): number => models.length * killsEach;

export const rungAt = ({ models, killsEach }: Ladder, points: number): Rung => {
  const index = Math.min(Math.floor(points / killsEach), models.length - 1);
  return { model: models[index]!, next: models[index + 1] ?? null, kills: points - index * killsEach };
};

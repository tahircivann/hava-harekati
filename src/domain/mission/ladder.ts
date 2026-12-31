import { PLAYER_MODELS, type PlayerModel } from '../aircraft/AircraftSpec';

/** A tournament: every pilot flies the same aircraft one after the other, and needs some kills with each. */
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

/** All aircraft, first those that have been put in order. The others follow as in the hangar. */
export const inOrder = (order: readonly PlayerModel[]): readonly PlayerModel[] => [...new Set([...order, ...PLAYER_MODELS])];

/** The aircraft of a tournament. There has to be one, so leaving out all of them leaves out none. */
export const lineUp = (order: readonly PlayerModel[], leftOut: readonly PlayerModel[]): readonly PlayerModel[] => {
  const all = inOrder(order);
  const models = all.filter((model) => !leftOut.includes(model));
  return models.length > 0 ? models : all;
};

/** Points it takes to win. One point is one kill. */
export const topOf = ({ models, killsEach }: Ladder): number => models.length * killsEach;

export const rungAt = ({ models, killsEach }: Ladder, points: number): Rung => {
  const index = Math.min(Math.floor(points / killsEach), models.length - 1);
  return { model: models[index]!, next: models[index + 1] ?? null, kills: points - index * killsEach };
};

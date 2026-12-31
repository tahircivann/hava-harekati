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

/** The aircraft of a tournament, in hangar order. There has to be one, so leaving out all of them leaves out none. */
export const modelsWithout = (leftOut: readonly PlayerModel[]): readonly PlayerModel[] => {
  const models = PLAYER_MODELS.filter((model) => !leftOut.includes(model));
  return models.length > 0 ? models : PLAYER_MODELS;
};

/** Points it takes to win. One point is one kill. */
export const topOf = ({ models, killsEach }: Ladder): number => models.length * killsEach;

export const rungAt = ({ models, killsEach }: Ladder, points: number): Rung => {
  const index = Math.min(Math.floor(points / killsEach), models.length - 1);
  return { model: models[index]!, next: models[index + 1] ?? null, kills: points - index * killsEach };
};

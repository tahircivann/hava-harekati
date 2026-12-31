import type { Aircraft, Loadout } from '../aircraft/Aircraft';

/** Share of everything that a kill gives back. */
const SHARE = 0.25;
/** With every kill of this number in one life, everything is as good as new. */
export const FULL_AFTER = 3;

/** What a pilot really got: nothing can be more than full. */
export interface Reward {
  /** Percent of the hull. */
  readonly hull: number;
  readonly rounds: number;
  readonly rockets: number;
  readonly smoke: number;
  /** Kills in this life if that was the reason for a complete refill, otherwise null. */
  readonly streak: number | null;
}

/** Repairs and rearms pilots in the air for shooting others down. */
export class KillRewards {
  private readonly streaks = new Map<string, number>();

  lost(id: string): void {
    this.streaks.delete(id);
  }

  /** Null when the aircraft was full already, or has been lost in the same moment. */
  grant(aircraft: Aircraft): Reward | null {
    if (!aircraft.alive) return null;
    const kills = (this.streaks.get(aircraft.id) ?? 0) + 1;
    this.streaks.set(aircraft.id, kills);
    const full = kills % FULL_AFTER === 0;
    const before = aircraft.loadout;
    if (full) aircraft.service(1);
    else aircraft.reward(SHARE);
    const after = aircraft.loadout;
    const gained = (what: keyof Loadout): number => Math.floor(after[what] + 1e-6) - Math.floor(before[what] + 1e-6);
    const reward = {
      hull: Math.round(((after.health - before.health) / aircraft.spec.maxHealth) * 100),
      rounds: gained('ammo'),
      rockets: gained('rockets'),
      smoke: gained('smoke'),
      streak: full ? kills : null,
    };
    return reward.hull + reward.rounds + reward.rockets + reward.smoke > 0 ? reward : null;
  }
}

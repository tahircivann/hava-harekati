import type { EmitEvent } from '../shared/events';

/** Shot down this often in a row by the same pilot, without getting them once. */
const NEMESIS_AFTER = 3;
/** Kills in one life that everybody hears about. From the first of them on there is a price on the pilot's head. */
export const STREAKS: readonly number[] = [3, 5, 7, 10];
/** Nobody is called a good shot for one lucky burst. */
const SHOTS_TO_JUDGE = 60;
/** One crash can happen to anybody. */
const CRASHES_TO_LAUGH = 2;

export interface Feud {
  readonly nemesis: string;
  readonly victim: string;
}

export interface Streak {
  readonly id: string;
  /** Kills since the last loss. */
  readonly kills: number;
}

export type Honour = 'sharpshooter' | 'avenger' | 'streak' | 'hunter' | 'diver';

export interface Award {
  readonly honour: Honour;
  readonly id: string;
  /** Percent of hits for the sharpshooter, otherwise how often or how many. */
  readonly value: number;
}

export interface RivalryStatus {
  /** Extra points for a revenge and for a pilot with a price on their head. */
  readonly bonus: number;
  readonly feuds: readonly Feud[];
  /** Only those with a price on their head. */
  readonly streaks: readonly Streak[];
  /** Empty until the battle is over. */
  readonly awards: readonly Award[];
}

interface Deeds {
  streak: number;
  longest: number;
  shots: number;
  hits: number;
  revenges: number;
  bounties: number;
  crashes: number;
  /** How often this pilot was shot down in a row, by whom. */
  readonly lossesTo: Map<string, number>;
}

/** What makes a battle personal: who has a score to settle, who is on a run, and who deserves a title. */
export class Rivalry {
  private readonly deeds = new Map<string, Deeds>();

  /** `bonus` are the points for a revenge or a bounty. */
  constructor(
    private readonly bonus: number,
    private readonly isComputer: (id: string) => boolean,
    private readonly emit: EmitEvent,
  ) {}

  shot(id: string): void {
    this.of(id).shots += 1;
  }

  hit(id: string): void {
    this.of(id).hits += 1;
  }

  crashed(id: string): void {
    this.of(id).crashes += 1;
    this.lost(id);
  }

  /** Neither shot down by a pilot nor their own fault. */
  lost(id: string): void {
    this.of(id).streak = 0;
  }

  /** Returns the extra points for the killer. */
  shotDown(victim: string, killer: string): number {
    const winner = this.of(killer);
    const loser = this.of(victim);
    let points = 0;

    if ((winner.lossesTo.get(victim) ?? 0) >= NEMESIS_AFTER) {
      winner.revenges += 1;
      points += this.bonus;
      this.emit({ type: 'revengeTaken', by: killer, on: victim, points: this.bonus });
    }
    winner.lossesTo.delete(victim);
    if (loser.streak >= STREAKS[0]!) {
      winner.bounties += 1;
      points += this.bonus;
      this.emit({ type: 'bountyClaimed', by: killer, on: victim, kills: loser.streak, points: this.bonus });
    }
    loser.streak = 0;

    winner.streak += 1;
    winner.longest = Math.max(winner.longest, winner.streak);
    if (STREAKS.includes(winner.streak)) this.emit({ type: 'streakReached', by: killer, kills: winner.streak });

    const losses = (loser.lossesTo.get(killer) ?? 0) + 1;
    loser.lossesTo.set(killer, losses);
    // Computer pilots do not hold grudges.
    if (losses === NEMESIS_AFTER && !this.isComputer(victim)) this.emit({ type: 'nemesisFound', nemesis: killer, victim });
    return points;
  }

  /** `present` are the pilots who are still in the battle. */
  status(present: readonly string[], over: boolean): RivalryStatus {
    const here = new Set(present);
    const known = [...this.deeds].filter(([id]) => here.has(id));
    return {
      bonus: this.bonus,
      feuds: known
        .filter(([victim]) => !this.isComputer(victim))
        .flatMap(([victim, { lossesTo }]) => [...lossesTo].filter(([id, losses]) => losses >= NEMESIS_AFTER && here.has(id)).map(([nemesis]) => ({ nemesis, victim }))),
      streaks: known.filter(([, { streak }]) => streak >= STREAKS[0]!).map(([id, { streak }]) => ({ id, kills: streak })),
      awards: over ? this.awards(known.filter(([id]) => !this.isComputer(id))) : [],
    };
  }

  private awards(pilots: readonly (readonly [string, Deeds])[]): Award[] {
    const best = (honour: Honour, least: number, valueOf: (deeds: Deeds) => number): Award[] => {
      const [first] = pilots.map(([id, deeds]) => ({ honour, id, value: valueOf(deeds) })).sort((a, b) => b.value - a.value);
      return first && first.value >= least ? [first] : [];
    };
    return [
      ...best('sharpshooter', 1, ({ shots, hits }) => (shots < SHOTS_TO_JUDGE ? 0 : Math.min(100, Math.round((hits / shots) * 100)))),
      ...best('streak', STREAKS[0]!, ({ longest }) => longest),
      ...best('avenger', 1, ({ revenges }) => revenges),
      ...best('hunter', 1, ({ bounties }) => bounties),
      ...best('diver', CRASHES_TO_LAUGH, ({ crashes }) => crashes),
    ];
  }

  private of(id: string): Deeds {
    let deeds = this.deeds.get(id);
    if (!deeds) {
      deeds = { streak: 0, longest: 0, shots: 0, hits: 0, revenges: 0, bounties: 0, crashes: 0, lossesTo: new Map() };
      this.deeds.set(id, deeds);
    }
    return deeds;
  }
}

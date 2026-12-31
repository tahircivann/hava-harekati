import { clamp } from '../domain/shared/math';

/** Fewest and most ticks the others are shown in the past. */
const LEAST_DELAY = 5;
const MOST_DELAY = 16;
/** Arrivals that say how even the connection is: a good second. */
const MEMORY = 24;
/** Ticks the picture runs on by itself when nothing arrives. */
const MOST_AHEAD = 9;
/** Beyond this many ticks catching up would take too long, so it jumps. */
const JUMP = 40;

/**
 * Which moment of the host's battle a guest is shown. It lies so far in the past that the next
 * snapshot is nearly always there: little on an even connection, more on one that stumbles.
 */
export class Playhead {
  /** In ticks of the host. */
  at = 0;
  private now = 0;
  private delay = LEAST_DELAY + 2;
  private newest = -1;
  /** `lead` is how far the host's clock is ahead of the own one, `gap` how old the last word was when this one came. */
  private readonly arrivals: { readonly lead: number; readonly gap: number }[] = [];

  /** For snapshots newer than all before. */
  arrived(tick: number): void {
    const first = this.newest < 0;
    const lead = tick - this.now;
    this.arrivals.push({ lead, gap: first ? 0 : this.now + Math.max(lead, this.lead) - this.newest });
    if (this.arrivals.length > MEMORY) this.arrivals.shift();
    this.newest = tick;
    // The worst one may have been a single accident.
    const [, second = 0] = this.arrivals.map(({ gap }) => gap).sort((a, b) => b - a);
    this.delay = clamp(Math.max(second + 1, this.delay - 0.03), LEAST_DELAY, MOST_DELAY);
    if (first) this.at = tick - this.delay;
  }

  step(): void {
    this.now += 1;
    const wanted = Math.min(this.now + this.lead - this.delay, this.newest + MOST_AHEAD);
    if (Math.abs(wanted - this.at) > JUMP) this.at = wanted;
    // A little faster or slower than real time, which nobody notices.
    else this.at = Math.min(this.at + 1 + clamp((wanted - this.at) * 0.05, -0.4, 0.4), this.newest + MOST_AHEAD);
  }

  private get lead(): number {
    return Math.max(...this.arrivals.map(({ lead }) => lead));
  }
}

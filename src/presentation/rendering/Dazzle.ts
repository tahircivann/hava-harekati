import { clamp } from '../../domain/shared/math';

/** Metres at which a blast of size 1 still dazzles half as much as right in front of the eyes. */
const HALF = 260;
/** Share that is left of a blast behind one's back. */
const BEHIND = 0.3;
/** Seconds in which most of the light is gone. */
const FADE = 0.16;
/** Several blasts at once count as one. Rapid flicker is unpleasant, and dangerous for some people. */
const PAUSE = 0.45;
/** A rocket and the aircraft that it hits blow up at the same moment, and the larger of the two counts. */
const SAME = 0.06;

/** How much brighter the whole picture is for a moment after an explosion, as if it lit up everything. */
export class Dazzle {
  /** Some do not want it. */
  enabled = true;
  private strength = 0;
  private since = PAUSE;

  /** 0..1 */
  get level(): number {
    return this.strength;
  }

  /** `ahead` is 1 for a blast in the middle of the picture and -1 for one behind. */
  flash(size: number, gap: number, ahead: number): void {
    if (!this.enabled || (this.since < PAUSE && this.since > SAME)) return;
    const strength = clamp((size / (1 + (gap / HALF) ** 2)) * (ahead > 0.3 ? 1 : BEHIND), 0, 1);
    if (strength < 0.06) return;
    this.strength = Math.max(this.strength, strength);
    if (this.since > SAME) this.since = 0;
  }

  step(dt: number): void {
    this.since += dt;
    this.strength = this.strength < 0.004 ? 0 : this.strength * Math.exp(-dt / FADE);
  }

  clear(): void {
    this.strength = 0;
    this.since = PAUSE;
  }
}

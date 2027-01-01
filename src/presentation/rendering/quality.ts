import type { Quality } from '../settings';

export interface QualityLevel {
  readonly pixelRatio: number;
  readonly shadows: boolean;
  /** Share of the trees that are drawn. */
  readonly trees: number;
  /** Metres up to which aircraft are drawn with all their parts, and trees with all their leaves. */
  readonly near: number;
  /** Share of the fire, smoke and sparks of an explosion. */
  readonly blast: number;
}

const LEVELS: readonly QualityLevel[] = [
  { pixelRatio: 2, shadows: true, trees: 1, near: 420, blast: 1 },
  { pixelRatio: 1.5, shadows: true, trees: 1, near: 360, blast: 1 },
  { pixelRatio: 1.25, shadows: true, trees: 0.85, near: 300, blast: 0.9 },
  { pixelRatio: 1, shadows: true, trees: 0.7, near: 190, blast: 0.75 },
  { pixelRatio: 0.85, shadows: false, trees: 0.5, near: 130, blast: 0.55 },
  { pixelRatio: 0.65, shadows: false, trees: 0.35, near: 90, blast: 0.45 },
];
const FIXED: Readonly<Record<Exclude<Quality, 'auto'>, number>> = { high: 0, medium: 3, low: 5 };

const WINDOW_SECONDS = 1.5;
const TOO_SLOW = 1 / 46;
const FAST = 1 / 57;
/** Calm windows in a row before trying a higher level. */
const PATIENCE = 5;

/** From this share of the old frame time on, less detail did not help. */
const NO_GAIN = 0.93;
/** Phones that save power stop at 30 frames per second, whatever is drawn. */
const CAPPED = 1 / 28;

/** Picks the level of detail. On "auto" it follows the frame rate, so weak machines stay smooth. */
export class QualityGovernor {
  private index: number;
  private setting: Quality = 'auto';
  private elapsed = 0;
  private frames = 0;
  private calm = 0;
  /** Best level that is not known to be too slow. */
  private best = 0;
  private slowWindows = 0;
  /** Frame time before the last step down. */
  private before = Infinity;
  private settled = false;
  private smooth = false;

  constructor(private readonly weakDevice: boolean) {
    this.index = weakDevice ? 3 : 1;
  }

  get level(): QualityLevel {
    return LEVELS[this.index]!;
  }

  /** False while it is not known yet whether this device can draw the level. */
  get proven(): boolean {
    return this.setting !== 'auto' || this.settled || this.smooth;
  }

  choose(setting: Quality): void {
    if (setting === this.setting) return;
    this.setting = setting;
    this.smooth = false;
    this.best = 0;
    this.calm = 0;
    this.slowWindows = 0;
    this.before = Infinity;
    this.settled = false;
    this.index = setting === 'auto' ? (this.weakDevice ? 3 : 1) : FIXED[setting];
  }

  /** Call once per frame. Returns true when the level changed. */
  observe(seconds: number): boolean {
    if (this.setting !== 'auto' || this.settled) return false;
    this.elapsed += seconds;
    this.frames += 1;
    if (this.elapsed < WINDOW_SECONDS) return false;
    const average = this.elapsed / this.frames;
    this.elapsed = 0;
    this.frames = 0;
    if (average > TOO_SLOW) {
      this.calm = 0;
      this.slowWindows += 1;
      // One slow moment can be a hiccup, such as preparing the scene.
      if (this.slowWindows < 2) return false;
      this.slowWindows = 0;
      if (average < CAPPED && average > this.before * NO_GAIN) {
        this.settled = true;
        this.index -= 1;
        return true;
      }
      if (this.index === LEVELS.length - 1) {
        this.smooth = true;
        return false;
      }
      this.before = average;
      this.index += 1;
      this.best = this.index;
      return true;
    }
    this.slowWindows = 0;
    this.smooth = true;
    this.calm = average < FAST ? this.calm + 1 : 0;
    if (this.calm < PATIENCE || this.index <= this.best) return false;
    this.calm = 0;
    this.index -= 1;
    return true;
  }
}

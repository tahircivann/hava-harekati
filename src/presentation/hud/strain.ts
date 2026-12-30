import { smoothstep } from '../../domain/shared/math';

/** Pull in g at which sight begins to fade, and at which it fades completely. Only a forced turn gets there. */
const ONSET = 5;
const WORST = 8.4;
/** Seconds to fade at the worst pull, and to recover. */
const BUILD_SECONDS = 1.9;
const RECOVER_SECONDS = 1.1;
/** A short pull does not count. */
const TOLERANCE = 0.15;

/** How a hard turn wears on the pilot's sight. */
export class GStrain {
  private level = 0;

  /** 0..1, how far the sight has gone. */
  get dimming(): number {
    return smoothstep(TOLERANCE, 1, this.level);
  }

  /** The harder the pull, the sooner and the darker. */
  step(load: number, dt: number): void {
    const worst = smoothstep(ONSET, WORST, load);
    if (worst > this.level) this.level = Math.min(worst, this.level + ((0.35 + 0.65 * worst) * dt) / BUILD_SECONDS);
    else this.level = Math.max(worst, this.level - dt / RECOVER_SECONDS);
  }

  reset(): void {
    this.level = 0;
  }
}

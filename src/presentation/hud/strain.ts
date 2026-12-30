import { clamp, smoothstep } from '../../domain/shared/math';

/** Below this pull in g nothing happens. */
const ONSET = 6;
/** Seconds at a full g above the onset until it is worst, and until it has passed again. */
const BUILD_SECONDS = 4;
const RECOVER_SECONDS = 1.3;
/** A short pull does not count. */
const TOLERANCE = 0.25;

/** How a hard turn wears on the pilot's sight. */
export class GStrain {
  private level = 0;

  /** 0..1, how dark the edge of the picture is. */
  get dimming(): number {
    return smoothstep(TOLERANCE, 1, this.level);
  }

  step(load: number, dt: number): void {
    const over = clamp(load - ONSET, 0, 1.3);
    this.level = clamp(this.level + (over > 0 ? (over * dt) / BUILD_SECONDS : -dt / RECOVER_SECONDS), 0, 1);
  }

  reset(): void {
    this.level = 0;
  }
}

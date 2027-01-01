import type { Vec3 } from '../../domain/shared/math';
import { between, type Random } from '../../domain/shared/random';
import { CLOUD_BASE } from '../../domain/world/weather';

/** Seconds from one strike to the next. Far apart on purpose: rapid flashing is unpleasant, and dangerous for some people. */
const PAUSE = [5, 13] as const;
/** Metres from the eye. */
const REACH = [900, 3200] as const;
/** Seconds in which most of the light is gone. */
const FADE = 0.28;

export interface Strike {
  /** Where the bolt leaves the cloud, and where it ends. */
  readonly from: Vec3;
  readonly to: Vec3;
}

/** When and where lightning strikes. Only for eyes and ears: it hits nobody, so every player may see another one. */
export class Lightning {
  private wait: number;
  private strength = 0;
  strike: Strike | null = null;

  constructor(
    private readonly random: Random,
    private readonly groundAt: (x: number, z: number) => number,
  ) {
    this.wait = between(random, 2, 6);
  }

  /** 0..1 */
  get level(): number {
    return this.strength;
  }

  /** Returns a new strike in the step in which it happens. */
  step(eye: Vec3, dt: number): Strike | null {
    this.strength = this.strength < 0.004 ? 0 : this.strength * Math.exp(-dt / FADE);
    this.wait -= dt;
    if (this.wait > 0) return null;
    this.wait = between(this.random, ...PAUSE);
    const angle = this.random() * Math.PI * 2;
    const reach = between(this.random, ...REACH);
    const from = { x: eye.x + Math.sin(angle) * reach, y: CLOUD_BASE + 10, z: eye.z + Math.cos(angle) * reach };
    const [x, z] = [from.x + between(this.random, -160, 160), from.z + between(this.random, -160, 160)];
    this.strength = 1;
    this.strike = { from, to: { x, y: Math.min(this.groundAt(x, z), CLOUD_BASE - 60), z } };
    return this.strike;
  }
}

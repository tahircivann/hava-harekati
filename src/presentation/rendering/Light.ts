import { Color } from 'three';
import { lerp } from '../../domain/shared/math';
import type { Atmosphere } from './atmosphere';

const COLOURS = ['zenith', 'horizon', 'sun', 'skyLight', 'groundLight', 'deepWater', 'shallowWater', 'cloudTop', 'cloudBase'] as const;
const NUMBERS = ['sunIntensity', 'ambientIntensity', 'brightness', 'stars', 'glare'] as const;

/** An atmosphere ready to paint with. It can change while one flies, as in a storm. */
export class Light {
  readonly zenith = new Color();
  readonly horizon = new Color();
  readonly sun = new Color();
  readonly skyLight = new Color();
  readonly groundLight = new Color();
  readonly deepWater = new Color();
  readonly shallowWater = new Color();
  readonly cloudTop = new Color();
  readonly cloudBase = new Color();
  sunIntensity = 1;
  ambientIntensity = 1;
  brightness = 1;
  stars = 0;
  /** 0..1, how much one sees of the sun itself. */
  glare = 1;
  /** Metres at which haze begins and hides everything. */
  fogNear = 0;
  fogFar = 1;

  static of(atmosphere: Atmosphere, fogNear: number, fogFar: number): Light {
    const light = new Light();
    for (const name of COLOURS) light[name].set(atmosphere[name]);
    for (const name of NUMBERS) light[name] = atmosphere[name];
    light.fogNear = fogNear;
    light.fogFar = fogFar;
    return light;
  }

  mix(from: Light, to: Light, share: number): this {
    for (const name of COLOURS) this[name].lerpColors(from[name], to[name], share);
    for (const name of [...NUMBERS, 'fogNear', 'fogFar'] as const) this[name] = lerp(from[name], to[name], share);
    return this;
  }
}

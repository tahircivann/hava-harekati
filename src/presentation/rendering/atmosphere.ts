import type { TimeOfDay } from '../../domain/mission/MissionDefinition';

/** Colours of sky, light and water for one time of day. */
export interface Atmosphere {
  readonly zenith: string;
  readonly horizon: string;
  readonly sun: string;
  /** Degrees above the horizon and around it. */
  readonly sunElevation: number;
  readonly sunAzimuth: number;
  readonly sunIntensity: number;
  readonly skyLight: string;
  readonly groundLight: string;
  readonly ambientIntensity: number;
  readonly deepWater: string;
  readonly shallowWater: string;
  readonly cloudTop: string;
  readonly cloudBase: string;
  /** 0..1, how bright unlit things look: smoke, dust and foam. */
  readonly brightness: number;
  /** 0..1 */
  readonly stars: number;
  /** 0..1, how brightly windows and street lamps shine. */
  readonly lamps: number;
}

export const ATMOSPHERES: Readonly<Record<TimeOfDay, Atmosphere>> = {
  dawn: {
    zenith: '#3f7fa8',
    horizon: '#f3cfa4',
    sun: '#ffdca8',
    sunElevation: 17,
    sunAzimuth: -62,
    sunIntensity: 2.7,
    skyLight: '#a9c8dc',
    groundLight: '#94806a',
    ambientIntensity: 2.3,
    deepWater: '#12485c',
    shallowWater: '#4fb3a6',
    cloudTop: '#fff1dc',
    cloudBase: '#c9a08f',
    brightness: 1,
    stars: 0,
    lamps: 0.1,
  },
  noon: {
    zenith: '#2a78bd',
    horizon: '#cfe6ea',
    sun: '#fff4dd',
    sunElevation: 56,
    sunAzimuth: -30,
    sunIntensity: 3.0,
    skyLight: '#c4e2f2',
    groundLight: '#9a9678',
    ambientIntensity: 1.9,
    deepWater: '#0f527a',
    shallowWater: '#46c2b6',
    cloudTop: '#ffffff',
    cloudBase: '#a9bfcc',
    brightness: 1,
    stars: 0,
    lamps: 0,
  },
  dusk: {
    zenith: '#33406e',
    horizon: '#f0a071',
    sun: '#ffb377',
    sunElevation: 11,
    sunAzimuth: 118,
    sunIntensity: 2.6,
    skyLight: '#8f93bf',
    groundLight: '#85697a',
    ambientIntensity: 2.3,
    deepWater: '#1c3a5a',
    shallowWater: '#58939a',
    cloudTop: '#ffd3ae',
    cloudBase: '#7d6384',
    brightness: 1,
    stars: 0,
    lamps: 0.45,
  },
  // A bright moon instead of the sun. Real darkness would hide the enemies.
  night: {
    zenith: '#070f24',
    horizon: '#263c5c',
    sun: '#a9c0e6',
    sunElevation: 38,
    sunAzimuth: -40,
    sunIntensity: 1.5,
    skyLight: '#6d8cc0',
    groundLight: '#2b3448',
    ambientIntensity: 1.3,
    deepWater: '#071a30',
    shallowWater: '#1d5468',
    cloudTop: '#5b6d8e',
    cloudBase: '#26344e',
    brightness: 0.3,
    stars: 1,
    lamps: 1,
  },
};

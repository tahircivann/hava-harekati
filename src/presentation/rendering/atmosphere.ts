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
  },
};

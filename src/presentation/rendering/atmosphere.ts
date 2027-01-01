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
  /** 0..1, how much one sees of the sun itself. */
  readonly glare: number;
  /** 0..1, how brightly windows and street lamps shine. */
  readonly lamps: number;
}

export const ATMOSPHERES: Readonly<Record<TimeOfDay, Atmosphere>> = {
  dawn: {
    zenith: '#5584a3',
    horizon: '#edd3b0',
    sun: '#ffd59a',
    sunElevation: 15,
    sunAzimuth: -62,
    sunIntensity: 3.5,
    skyLight: '#a9c2d4',
    groundLight: '#8d7a64',
    ambientIntensity: 1.6,
    deepWater: '#16465a',
    shallowWater: '#55a59a',
    cloudTop: '#fff1dc',
    cloudBase: '#b99c92',
    brightness: 1,
    stars: 0,
    glare: 1,
    lamps: 0.1,
  },
  noon: {
    zenith: '#2d6dae',
    horizon: '#bcd8ee',
    sun: '#ffedcc',
    sunElevation: 46,
    sunAzimuth: -30,
    sunIntensity: 3.7,
    skyLight: '#bdd5e6',
    groundLight: '#8f8a6e',
    ambientIntensity: 1.45,
    deepWater: '#134a66',
    shallowWater: '#4bada3',
    cloudTop: '#ffffff',
    cloudBase: '#a4b3bd',
    brightness: 1,
    stars: 0,
    glare: 1,
    lamps: 0,
  },
  dusk: {
    zenith: '#465a82',
    horizon: '#efb27e',
    sun: '#ffb066',
    sunElevation: 11,
    sunAzimuth: 118,
    sunIntensity: 3.4,
    skyLight: '#97a4bf',
    groundLight: '#86705f',
    ambientIntensity: 1.6,
    deepWater: '#1d3e52',
    shallowWater: '#5b918e',
    cloudTop: '#ffdcb8',
    cloudBase: '#8b7884',
    brightness: 1,
    stars: 0,
    glare: 1,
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
    glare: 1,
    lamps: 1,
  },
  // As it is below the clouds. Dark, but not so dark that one loses the enemies.
  storm: {
    zenith: '#56616b',
    horizon: '#7d8a93',
    sun: '#a9b6c0',
    sunElevation: 36,
    sunAzimuth: -48,
    sunIntensity: 0.55,
    skyLight: '#a3b3bf',
    groundLight: '#59605c',
    ambientIntensity: 1.9,
    deepWater: '#1b343f',
    shallowWater: '#44706f',
    cloudTop: '#76838d',
    cloudBase: '#3f4951',
    brightness: 0.62,
    stars: 0,
    glare: 0,
    lamps: 0.75,
  },
};

/** The same day above the clouds. Sun and lamps stay where they are. */
export const ABOVE_THE_STORM: Atmosphere = {
  ...ATMOSPHERES.storm,
  zenith: '#1b5fa8',
  horizon: '#bcd6ea',
  sun: '#fff1d6',
  sunIntensity: 3.1,
  skyLight: '#c9e0f0',
  groundLight: '#c3ccd4',
  ambientIntensity: 2,
  cloudTop: '#f4f6f8',
  cloudBase: '#7d98b3',
  brightness: 1,
  glare: 1,
};

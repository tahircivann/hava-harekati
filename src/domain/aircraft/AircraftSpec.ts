import type { FlightProfile } from '../flight/FlightController';
import { vec3, type Vec3 } from '../shared/math';

/** Aircraft that players can choose. */
export type PlayerModel = 'kestrel' | 'swift' | 'heron';
export type AircraftModel = PlayerModel | 'shrike' | 'pelican';

export const PLAYER_MODELS: readonly PlayerModel[] = ['kestrel', 'swift', 'heron'];

/** Choices come from other machines and from storage. Anything unknown becomes the all-rounder. */
export const toPlayerModel = (raw: unknown): PlayerModel => PLAYER_MODELS.find((model) => model === raw) ?? 'kestrel';

export interface GunSpec {
  readonly damage: number;
  readonly roundsPerSecond: number;
  /** Relative to the aircraft, m/s. */
  readonly muzzleSpeed: number;
  /** Radians of random scatter. */
  readonly spread: number;
  readonly muzzles: readonly Vec3[];
}

export interface AircraftSpec {
  readonly model: AircraftModel;
  readonly name: string;
  readonly maxHealth: number;
  readonly maxAmmo: number;
  readonly maxBombs: number;
  readonly gun: GunSpec;
  readonly flight: FlightProfile;
  /** Half extents of the hit box. Generous on purpose: hits should feel fair. */
  readonly hull: Vec3;
}

export const AIRCRAFT_SPECS: Readonly<Record<AircraftModel, AircraftSpec>> = {
  kestrel: {
    model: 'kestrel',
    name: 'Kestrel',
    maxHealth: 100,
    maxAmmo: 600,
    maxBombs: 6,
    gun: {
      damage: 7,
      roundsPerSecond: 14,
      muzzleSpeed: 460,
      spread: 0.0035,
      muzzles: [vec3(-2.2, -0.2, -2.6), vec3(2.2, -0.2, -2.6)],
    },
    flight: {
      minSpeed: 46,
      maxSpeed: 98,
      boostSpeed: 140,
      acceleration: 16,
      turnRate: 0.84,
      pitchRate: 0.78,
      rollRate: 2.8,
      response: 4,
    },
    hull: vec3(5.6, 1.6, 4.6),
  },
  swift: {
    model: 'swift',
    name: 'Swift',
    maxHealth: 72,
    maxAmmo: 480,
    maxBombs: 2,
    gun: {
      damage: 6,
      roundsPerSecond: 17,
      muzzleSpeed: 480,
      spread: 0.0035,
      muzzles: [vec3(-0.45, 0.35, -3.6), vec3(0.45, 0.35, -3.6)],
    },
    flight: {
      minSpeed: 50,
      maxSpeed: 110,
      boostSpeed: 156,
      acceleration: 20,
      turnRate: 0.96,
      pitchRate: 0.9,
      rollRate: 3.4,
      response: 4.8,
    },
    hull: vec3(5, 1.5, 4.6),
  },
  heron: {
    model: 'heron',
    name: 'Heron',
    maxHealth: 165,
    maxAmmo: 720,
    maxBombs: 12,
    gun: {
      damage: 8,
      roundsPerSecond: 13,
      muzzleSpeed: 440,
      spread: 0.0045,
      muzzles: [vec3(-0.5, -0.3, -5), vec3(0.5, -0.3, -5)],
    },
    flight: {
      minSpeed: 42,
      maxSpeed: 86,
      boostSpeed: 118,
      acceleration: 13,
      turnRate: 0.68,
      pitchRate: 0.62,
      rollRate: 2,
      response: 3,
    },
    hull: vec3(7.6, 1.9, 5.6),
  },
  shrike: {
    model: 'shrike',
    name: 'Shrike',
    maxHealth: 56,
    maxAmmo: 9999,
    maxBombs: 0,
    gun: {
      damage: 3,
      roundsPerSecond: 8,
      muzzleSpeed: 420,
      spread: 0.009,
      muzzles: [vec3(-1.6, -0.2, -2.8), vec3(1.6, -0.2, -2.8)],
    },
    flight: {
      minSpeed: 46,
      maxSpeed: 90,
      boostSpeed: 112,
      acceleration: 14,
      turnRate: 0.64,
      pitchRate: 0.64,
      rollRate: 2.6,
      response: 3.4,
    },
    hull: vec3(6, 2.2, 5.2),
  },
  pelican: {
    model: 'pelican',
    name: 'Pelican',
    maxHealth: 150,
    maxAmmo: 0,
    maxBombs: 8,
    gun: { damage: 0, roundsPerSecond: 1, muzzleSpeed: 400, spread: 0, muzzles: [vec3(0, 0, -6)] },
    flight: {
      minSpeed: 40,
      maxSpeed: 62,
      boostSpeed: 66,
      acceleration: 6,
      turnRate: 0.3,
      pitchRate: 0.32,
      rollRate: 0.9,
      response: 2,
    },
    hull: vec3(11, 2.6, 7.5),
  },
};

import type { FlightProfile } from '../flight/FlightController';
import { vec3, type Vec3 } from '../shared/math';

export type AircraftModel = 'kestrel' | 'shrike' | 'pelican';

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
      turnRate: 1.05,
      pitchRate: 1.1,
      response: 5.5,
    },
    hull: vec3(5.6, 1.6, 4.6),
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
      turnRate: 0.78,
      pitchRate: 0.85,
      response: 4,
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
      turnRate: 0.32,
      pitchRate: 0.35,
      response: 2,
    },
    hull: vec3(11, 2.6, 7.5),
  },
};

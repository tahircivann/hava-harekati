import type { FlightProfile } from '../flight/FlightController';
import { vec3, type Vec3 } from '../shared/math';

/** Aircraft that players can choose. */
export type PlayerModel = 'kestrel' | 'swift' | 'heron' | 'f16' | 'spitfire' | 'bf109' | 'kaan';
export type AircraftModel = PlayerModel | 'shrike' | 'pelican';

export const PLAYER_MODELS: readonly PlayerModel[] = ['kestrel', 'swift', 'heron', 'f16', 'spitfire', 'bf109', 'kaan'];

/** Choices come from other machines and from storage. Anything unknown becomes the all-rounder. */
export const toPlayerModel = (raw: unknown): PlayerModel => PLAYER_MODELS.find((model) => model === raw) ?? 'kestrel';

export interface GunSpec {
  readonly damage: number;
  readonly roundsPerSecond: number;
  /** Relative to the aircraft, m/s. */
  readonly muzzleSpeed: number;
  /** Metres at which it can still be aimed well. Rounds fly a little farther. */
  readonly range: number;
  /** Radians of random scatter. */
  readonly spread: number;
  readonly muzzles: readonly Vec3[];
}

/** A second gun that somebody in the back seat aims, at whoever comes up from behind. */
export interface GunnerSpec extends Omit<GunSpec, 'muzzles'> {
  readonly muzzle: Vec3;
}

/** Metres per second. */
export const ROCKET_SPEED = 290;

export interface RocketSpec {
  /** Follows a locked target. Otherwise it flies to where the nose points. */
  readonly homing: boolean;
  /** Metres at which it locks on to a target. 0 without a seeker. */
  readonly reach: number;
  /** How long it flies. */
  readonly seconds: number;
  /** Seconds between two rockets. */
  readonly interval: number;
  readonly damage: number;
  readonly structureDamage: number;
}

/** It catches who flies on at this speed when it locks on at its full reach. With boost one can outrun it from there. */
const CAUGHT_SPEED = 130;
/** One is enough for any aircraft, however tough. */
const homingRocket = (reach: number): RocketSpec => ({ homing: true, reach, seconds: reach / (ROCKET_SPEED - CAUGHT_SPEED), interval: 1, damage: 200, structureDamage: 130 });
/** Fired in quick succession. Hard to hit an aircraft with, so one is enough for the light ones and two for the others. */
export const PLAIN_ROCKET: RocketSpec = { homing: false, reach: 0, seconds: 6, interval: 0.28, damage: 90, structureDamage: 200 };

export interface AircraftSpec {
  readonly model: AircraftModel;
  readonly name: string;
  readonly maxHealth: number;
  readonly maxAmmo: number;
  readonly maxBombs: number;
  /** An aircraft with rockets has no bombs. */
  readonly maxRockets: number;
  readonly rocket: RocketSpec | null;
  /** Seekers need longer to lock on to it, and it carries its rockets inside. */
  readonly stealth?: boolean;
  /** How often it can hide in smoke. */
  readonly maxSmoke: number;
  readonly gun: GunSpec;
  readonly gunner?: GunnerSpec;
  readonly flight: FlightProfile;
  /** Half extents of the hit box. Generous on purpose: hits should feel fair. */
  readonly hull: Vec3;
}

/** Seconds of boost with a full charge. An afterburner lasts longer than a propeller engine at its limit. */
const PROPELLER_BOOST = 5;
const JET_BOOST = 9;

export const AIRCRAFT_SPECS: Readonly<Record<AircraftModel, AircraftSpec>> = {
  kestrel: {
    model: 'kestrel',
    name: 'Kestrel',
    maxHealth: 100,
    maxAmmo: 600,
    maxBombs: 0,
    maxRockets: 8,
    rocket: PLAIN_ROCKET,
    maxSmoke: 3,
    gun: {
      damage: 7,
      roundsPerSecond: 14,
      muzzleSpeed: 460,
      range: 700,
      spread: 0.0035,
      muzzles: [vec3(-2.2, -0.2, -2.6), vec3(2.2, -0.2, -2.6)],
    },
    flight: {
      maxSpeed: 98,
      boostSpeed: 140,
      boostSeconds: PROPELLER_BOOST,
      acceleration: 8,
      maxLoad: 7,
      cornerSpeed: 74,
      rollRate: 2.9,
      response: 4.6,
    },
    hull: vec3(5.6, 1.6, 4.6),
  },
  swift: {
    model: 'swift',
    name: 'Swift',
    maxHealth: 72,
    maxAmmo: 480,
    maxBombs: 0,
    maxRockets: 4,
    rocket: PLAIN_ROCKET,
    maxSmoke: 3,
    gun: {
      damage: 6,
      roundsPerSecond: 17,
      muzzleSpeed: 480,
      range: 600,
      spread: 0.0035,
      muzzles: [vec3(-2.11, -0.32, -2.2), vec3(2.11, -0.32, -2.2)],
    },
    flight: {
      maxSpeed: 110,
      boostSpeed: 156,
      boostSeconds: PROPELLER_BOOST,
      acceleration: 9.5,
      maxLoad: 7.6,
      cornerSpeed: 75,
      rollRate: 3.5,
      response: 5.4,
    },
    hull: vec3(5, 1.5, 4.6),
  },
  heron: {
    model: 'heron',
    name: 'Heron',
    maxHealth: 165,
    maxAmmo: 720,
    maxBombs: 0,
    maxRockets: 16,
    rocket: PLAIN_ROCKET,
    maxSmoke: 3,
    gun: {
      damage: 8,
      roundsPerSecond: 13,
      muzzleSpeed: 440,
      range: 800,
      spread: 0.0045,
      muzzles: [vec3(-0.5, -0.3, -5), vec3(0.5, -0.3, -5)],
    },
    // Weaker than the guns in front: it makes staying behind a Heron costly, not impossible.
    gunner: { damage: 2, roundsPerSecond: 9, muzzleSpeed: 440, range: 400, spread: 0.02, muzzle: vec3(0, 1.3, 2.4) },
    flight: {
      maxSpeed: 88,
      boostSpeed: 120,
      boostSeconds: PROPELLER_BOOST,
      acceleration: 6.8,
      maxLoad: 5.4,
      cornerSpeed: 68,
      rollRate: 2.1,
      response: 3.6,
    },
    hull: vec3(7.6, 1.9, 5.6),
  },
  f16: {
    model: 'f16',
    name: 'F-16',
    maxHealth: 72,
    maxAmmo: 400,
    maxBombs: 0,
    maxRockets: 4,
    rocket: homingRocket(1600),
    maxSmoke: 2,
    gun: {
      damage: 5,
      roundsPerSecond: 18,
      muzzleSpeed: 500,
      range: 700,
      spread: 0.0045,
      muzzles: [vec3(-0.75, 0.35, -2.8)],
    },
    // Fast, but it needs that speed: in a slow turning fight the propeller aircraft win.
    flight: {
      maxSpeed: 122,
      boostSpeed: 172,
      boostSeconds: JET_BOOST,
      acceleration: 10.5,
      maxLoad: 7.4,
      cornerSpeed: 90,
      rollRate: 3.3,
      response: 4.8,
    },
    hull: vec3(4.9, 1.6, 6.4),
  },
  spitfire: {
    model: 'spitfire',
    name: 'Spitfire',
    maxHealth: 86,
    maxAmmo: 300,
    maxBombs: 0,
    maxRockets: 4,
    rocket: PLAIN_ROCKET,
    maxSmoke: 3,
    // Cannon: few rounds, but every one of them hurts.
    gun: {
      damage: 12,
      roundsPerSecond: 10,
      muzzleSpeed: 470,
      range: 850,
      spread: 0.0035,
      muzzles: [vec3(-2.55, -0.4, -2.5), vec3(2.55, -0.4, -2.5)],
    },
    // Its large thin wings turn tightly at low speed, but drag keeps it from running away.
    flight: {
      maxSpeed: 101,
      boostSpeed: 143,
      boostSeconds: PROPELLER_BOOST,
      acceleration: 8.4,
      maxLoad: 8,
      cornerSpeed: 70,
      rollRate: 3.1,
      response: 5.8,
    },
    hull: vec3(5.6, 1.5, 4.8),
  },
  bf109: {
    model: 'bf109',
    name: 'Bf 109',
    maxHealth: 84,
    maxAmmo: 340,
    maxBombs: 0,
    maxRockets: 4,
    rocket: PLAIN_ROCKET,
    maxSmoke: 3,
    // One cannon that fires through the hub of the propeller: it hits exactly where the nose points.
    gun: {
      damage: 11,
      roundsPerSecond: 10,
      muzzleSpeed: 480,
      range: 850,
      spread: 0.002,
      muzzles: [vec3(0, 0, -4.2)],
    },
    // Small wings and a strong engine: it gains speed and height quickly, but needs more room to turn than a Spitfire.
    flight: {
      maxSpeed: 105,
      boostSpeed: 150,
      boostSeconds: PROPELLER_BOOST,
      acceleration: 9.8,
      maxLoad: 7.3,
      cornerSpeed: 74,
      rollRate: 3.2,
      response: 5.2,
    },
    hull: vec3(5, 1.5, 4.6),
  },
  kaan: {
    model: 'kaan',
    name: 'KAAN',
    maxHealth: 82,
    maxAmmo: 340,
    maxBombs: 0,
    maxRockets: 4,
    // Less than the F-16: others already need longer to lock on to it.
    rocket: homingRocket(1450),
    stealth: true,
    maxSmoke: 2,
    gun: {
      damage: 5,
      roundsPerSecond: 18,
      muzzleSpeed: 500,
      range: 700,
      spread: 0.0045,
      muzzles: [vec3(1.35, 0.56, -3.2)],
    },
    // Two engines make it the fastest of all, but it is large: easy to hit, and slower to roll than the F-16.
    flight: {
      maxSpeed: 125,
      boostSpeed: 178,
      boostSeconds: JET_BOOST,
      acceleration: 11,
      maxLoad: 7.3,
      cornerSpeed: 91,
      rollRate: 2.8,
      response: 4.4,
    },
    hull: vec3(6.7, 1.8, 8.6),
  },
  shrike: {
    model: 'shrike',
    name: 'Shrike',
    maxHealth: 56,
    maxAmmo: 9999,
    maxBombs: 0,
    maxRockets: 0,
    rocket: null,
    maxSmoke: 0,
    gun: {
      damage: 3,
      roundsPerSecond: 8,
      muzzleSpeed: 420,
      range: 620,
      spread: 0.009,
      muzzles: [vec3(-1.6, -0.2, -2.8), vec3(1.6, -0.2, -2.8)],
    },
    flight: {
      maxSpeed: 90,
      boostSpeed: 116,
      boostSeconds: PROPELLER_BOOST,
      acceleration: 7,
      maxLoad: 5,
      cornerSpeed: 70,
      rollRate: 2.6,
      response: 3.6,
    },
    hull: vec3(6, 2.2, 5.2),
  },
  pelican: {
    model: 'pelican',
    name: 'Pelican',
    maxHealth: 150,
    maxAmmo: 0,
    maxBombs: 8,
    maxRockets: 0,
    rocket: null,
    maxSmoke: 0,
    gun: { damage: 0, roundsPerSecond: 1, muzzleSpeed: 400, range: 0, spread: 0, muzzles: [vec3(0, 0, -6)] },
    flight: {
      maxSpeed: 62,
      boostSpeed: 68,
      boostSeconds: PROPELLER_BOOST,
      acceleration: 4,
      maxLoad: 2.6,
      cornerSpeed: 50,
      rollRate: 0.9,
      response: 2.2,
    },
    hull: vec3(11, 2.6, 7.5),
  },
};

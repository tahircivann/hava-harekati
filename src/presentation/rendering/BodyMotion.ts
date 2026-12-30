import type { Object3D } from 'three';
import type { AircraftFrame } from '../../application/Frame';
import { AIRCRAFT_SPECS, type AircraftModel } from '../../domain/aircraft/AircraftSpec';
import { liftLimit } from '../../domain/flight/FlightController';
import { clamp, damp, smoothstep, type Vec3 } from '../../domain/shared/math';
import type { Terrain } from '../../domain/world/Terrain';

const DEGREE = Math.PI / 180;

/** The drawn aircraft never leaves its true pose by more than this. */
export const MOTION_LIMITS = { roll: 2.2 * DEGREE, pitch: 1.4 * DEGREE, yaw: 0.7 * DEGREE, shift: 0.35, surge: 0.9 } as const;

/** Response of the Kestrel, the yardstick for heavy and light. */
const AVERAGE_RESPONSE = 4.6;
/** The own aircraft stands right under the crosshair, so slow movements are smaller there and shaking hardly shows. */
const OWN_SLOW = 0.6;
const OWN_FAST = 0.15;

/** Rocking in calm air, and what rough air adds. */
const ROCK = { calm: 0.3 * DEGREE, rough: 1.1 * DEGREE, heave: 0.05, roughHeave: 0.22 } as const;
const BUFFET = 0.42 * DEGREE;
const SHUDDER = 0.38 * DEGREE;
const SHAKE_METRES = 0.06;
/** A damaged aircraft hangs to one side. */
const HANG = 1.2 * DEGREE;
const WOUNDED = 0.4;
/** How far the airframe trails behind a sudden full movement of the controls. */
const ROLL_LAG = 2 * DEGREE;
const PITCH_LAG = 1.4 * DEGREE;
/** What one round and one hit do, as sudden speed. */
const RECOIL = 1.1;
const JOLT = { turn: 16 * DEGREE, push: 1.3 } as const;
/** Metres the own aircraft pulls ahead for each m/s² or so. */
const SURGE = 0.085;

const AIR_FLOOR = 25;
const AIR_CEILING = 420;

/** 0..1, how rough the air is: over the ground, behind hills, and when flying fast. */
export const roughAir = (terrain: Pick<Terrain, 'surfaceAt'>, { x, y, z }: Vec3, speed: number): number => {
  const below = terrain.surfaceAt(x, z);
  const near = 1 - smoothstep(AIR_FLOOR, AIR_CEILING, y - below);
  const relief = Math.abs(terrain.surfaceAt(x + 90, z + 40) - below) + Math.abs(terrain.surfaceAt(x - 40, z - 90) - below);
  return clamp(near * (0.45 + 0.4 * smoothstep(10, 90, relief)) + 0.3 * smoothstep(80, 150, speed), 0, 1);
};

/** Weight on a damped spring. Solved exactly, so that it moves alike at any frame rate. */
export class Spring {
  value = 0;
  velocity = 0;

  constructor(
    private readonly stiffness: number,
    private readonly damping: number,
  ) {}

  step(target: number, dt: number): void {
    const { stiffness: w, damping: z } = this;
    const swing = w * Math.sqrt(1 - z * z);
    const fade = Math.exp(-z * w * dt);
    const [c, s] = [Math.cos(swing * dt) * fade, (Math.sin(swing * dt) * fade) / swing];
    const off = this.value - target;
    const { velocity } = this;
    this.value = target + off * c + (velocity + z * w * off) * s;
    this.velocity = velocity * c - (z * w * velocity + w * w * off) * s;
  }
}

/** Smooth and never repeating to the eye, between -1 and 1. */
const sway = (time: number, seed: number): number =>
  0.5 * Math.sin(time * 0.9 + seed) + 0.3 * Math.sin(time * 1.73 + seed * 2.1) + 0.2 * Math.sin(time * 3.1 + seed * 3.7);
const rattle = (time: number, seed: number): number => 0.6 * Math.sin(time * 52 + seed) + 0.4 * Math.sin(time * 79 + seed * 2.3);

/** Comes closer and closer to the limit but never passes it. */
const within = (value: number, limit: number): number => limit * Math.tanh(value / limit);

/**
 * Makes an aircraft look like a heavy machine in moving air. It only shifts the drawn body a little
 * from the true pose. Guns, crosshair, camera and collisions never see it.
 */
export class BodyMotion {
  /** Offsets along the axes of the airframe, metres. */
  x = 0;
  y = 0;
  z = 0;
  /** Radians, as in `Attitude`. */
  pitch = 0;
  yaw = 0;
  roll = 0;

  /** 1 for a Kestrel, less for heavier types. */
  private readonly agility: number;
  private readonly rollSpring: Spring;
  private readonly pitchSpring: Spring;
  private readonly heave: Spring;
  private readonly recoil: Spring;
  private readonly side: 1 | -1;
  private time: number;
  private air = 0;
  private buffet = 0;
  private wound = 0;
  private ailerons = 0;
  private elevator = 0;
  private pace: number | null = null;
  private surge = 0;
  private jolts = 0;
  private fast = 1;

  constructor(
    private readonly model: AircraftModel,
    /** Any number. Aircraft with different ones do not rock in step. */
    private readonly seed: number,
  ) {
    this.agility = AIRCRAFT_SPECS[model].flight.response / AVERAGE_RESPONSE;
    this.rollSpring = new Spring(9 * this.agility, 0.38);
    this.pitchSpring = new Spring(7.5 * this.agility, 0.42);
    this.heave = new Spring(8 * this.agility, 0.4);
    this.recoil = new Spring(15, 0.75);
    this.side = Math.sin(seed * 7.7) < 0 ? -1 : 1;
    this.time = Math.abs(seed) % 60;
  }

  /** One round left the guns. */
  kick(): void {
    this.recoil.velocity += RECOIL * this.agility;
  }

  /** Something hit the aircraft. */
  jolt(): void {
    const way = Math.sin(this.seed + ++this.jolts * 2.4);
    const force = this.agility * this.fast;
    this.rollSpring.velocity = clamp(this.rollSpring.velocity + Math.sign(way) * JOLT.turn * force, -2 * JOLT.turn, 2 * JOLT.turn);
    this.pitchSpring.velocity = clamp(this.pitchSpring.velocity + way * JOLT.turn * 0.5 * force, -JOLT.turn, JOLT.turn);
    this.heave.velocity = clamp(this.heave.velocity - JOLT.push * force, -2 * JOLT.push, 2 * JOLT.push);
  }

  /** `rough` as from `roughAir`. With `dt` 0 everything stands still. */
  step({ load, speed, surfaces, health }: AircraftFrame, rough: number, own: boolean, dt: number): void {
    if (dt <= 0) return;
    const { agility, seed } = this;
    const slow = own ? OWN_SLOW : 1;
    this.fast = own ? OWN_FAST : 1;
    this.time += dt;
    this.air = damp(this.air, rough, 1.5, dt);
    const strain = Math.abs(load) / liftLimit(AIRCRAFT_SPECS[this.model].flight, { speed, flaps: surfaces.flaps });
    this.buffet = damp(this.buffet, smoothstep(0.82, 1, strain), 7, dt);
    this.wound = damp(this.wound, clamp(1 - health / WOUNDED, 0, 1), 2, dt);

    // The controls of remote aircraft arrive in steps, which must not show.
    this.ailerons = damp(this.ailerons, surfaces.ailerons, 14, dt);
    this.elevator = damp(this.elevator, surfaces.elevator, 14, dt);
    this.rollSpring.step(this.ailerons * ROLL_LAG, dt);
    this.pitchSpring.step(this.elevator * PITCH_LAG, dt);
    this.heave.step(0, dt);
    this.recoil.step(0, dt);

    const beat = this.time * agility;
    const rocking = (ROCK.calm + ROCK.rough * this.air) * agility * slow;
    const heaving = (ROCK.heave + ROCK.roughHeave * this.air) * slow;
    const shaking = (this.buffet * BUFFET + this.wound * SHUDDER) * this.fast;
    const shifting = Math.max(this.buffet, this.wound * 0.8) * SHAKE_METRES * this.fast;
    const hang = this.wound * HANG * this.side * (1 + 0.4 * sway(beat * 0.7, seed + 9)) * slow;

    this.roll = within(sway(beat, seed) * rocking + (this.ailerons * ROLL_LAG - this.rollSpring.value) * slow + rattle(this.time, seed) * shaking + hang, MOTION_LIMITS.roll);
    this.pitch = within(
      sway(beat * 0.8, seed + 4) * rocking * 0.45 - (this.elevator * PITCH_LAG - this.pitchSpring.value) * slow + rattle(this.time, seed + 2) * shaking * 0.6,
      MOTION_LIMITS.pitch,
    );
    this.yaw = within(sway(beat * 0.7, seed + 2) * rocking * 0.35, MOTION_LIMITS.yaw);
    this.x = within(sway(beat * 0.6, seed + 6) * heaving * 0.5, MOTION_LIMITS.shift);
    this.y = within(sway(beat * 0.9, seed + 1) * heaving + this.heave.value + rattle(this.time, seed + 5) * shifting, MOTION_LIMITS.shift);

    // Seen from right behind, an aircraft that gains speed pulls ahead. The camera itself stays
    // where it is, because everything on the crosshair would move along with it.
    this.pace = damp(this.pace ?? speed, speed, 1.1, dt);
    this.surge = damp(this.surge, own ? within((speed - this.pace) * SURGE, MOTION_LIMITS.surge) : 0, 5, dt);
    this.z = within(this.recoil.value, MOTION_LIMITS.shift) - this.surge;
  }

  apply(object: Object3D): void {
    object.translateX(this.x).translateY(this.y).translateZ(this.z);
    object.rotateX(this.pitch).rotateY(this.yaw).rotateZ(this.roll);
  }
}

/** A steady number for an id, so that every machine and every aircraft gets its own rocking. */
export const seedOf = (id: string): number => {
  let seed = 7;
  for (let i = 0; i < id.length; i++) seed = (seed * 31 + id.charCodeAt(i)) % 9973;
  return seed / 100;
};

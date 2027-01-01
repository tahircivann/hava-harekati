import { Color, Vector3, type Object3D } from 'three';
import type { AircraftFrame, Frame, ProjectileFrame } from '../../application/Frame';
import { AIRCRAFT_SPECS } from '../../domain/aircraft/AircraftSpec';
import type { ImpactSurface } from '../../domain/shared/events';
import type { Faction } from '../../domain/shared/Faction';
import { add, addScaled, clamp, distance, dot, forwardOf, rotateByAttitude, scale, smoothstep, subtract, vec3, ZERO, type Vec3 } from '../../domain/shared/math';
import type { Effects } from './Effects';
import { Tracers } from './Tracers';

const MAX_BULLETS = 500;
const MAX_BITS = 220;
const MAX_FLASHES = 20;
const FLASH_STREAKS = 6;

/** Every third one, so that two guns that take turns both have some. */
const TRACER_EVERY = 3;
const TRACER = { length: 26, halfWidth: 0.13, strength: 1.25 };
const PLAIN = { length: 15, halfWidth: 0.085, strength: 0.95 };
/** Bullets live for 1.7 seconds and burn out towards the end. */
const BURN_OUT = { from: 1.3, to: 1.7 };
const STEP = 1 / 60;

const FRIENDLY = new Color('#ffa51a');
const HOSTILE = new Color('#ff2408');
const FLASH = new Color('#ff9320');
const SPARK = new Color('#ff8a20');
const METAL = new Color('#6d747a');
const EARTH = new Color('#7d6443');
const SPRAY = new Color('#eef7f6');

const FLASH_SECONDS = 0.045;

/** What only the renderer knows about a bullet. */
interface Shot {
  readonly from: Vec3;
  readonly look: typeof TRACER;
}

interface Flash {
  readonly by: string;
  /** Place of the gun on the aircraft. Null for guns on the ground. */
  readonly muzzle: Vec3 | null;
  readonly at: Vec3;
  readonly forward: Vec3;
  readonly size: number;
  readonly seed: number;
  age: number;
}

/** Something small that flies off after a hit. */
interface Bit {
  kind: 'flash' | 'spark' | 'flake' | 'spurt';
  readonly at: Vector3;
  readonly velocity: Vector3;
  age: number;
  life: number;
  halfWidth: number;
  colour: Color;
}

/** Everything one sees of guns: tracers, muzzle flashes and what bullets do where they hit. */
export class Gunfire {
  private readonly streaks = new Tracers(MAX_BULLETS + MAX_BITS + MAX_FLASHES * FLASH_STREAKS);
  private shots = new WeakMap<ProjectileFrame, Shot>();
  private fired = 0;
  private flashes: Flash[] = [];
  private bits: Bit[] = [];
  /** Cold things are as dark as the night around them. */
  private readonly metal = new Color();
  private readonly earth = new Color();
  private readonly spray = new Color();
  private readonly head = new Vector3();
  private readonly tail = new Vector3();

  constructor(private readonly effects: Effects) {
    this.streaks.mesh.renderOrder = 5.5;
  }

  get object(): Object3D {
    return this.streaks.mesh;
  }

  setFog(near: number, far: number): void {
    this.streaks.setFog(near, far);
  }

  begin(brightness: number): void {
    this.metal.copy(METAL).multiplyScalar(brightness);
    this.earth.copy(EARTH).multiplyScalar(brightness);
    this.spray.copy(SPRAY).multiplyScalar(brightness);
    this.flashes = [];
    this.bits = [];
  }

  fire(by: string, origin: Vec3, velocity: Vec3, shooter: AircraftFrame | undefined): void {
    this.effects.gunSmoke(origin, shooter ? scale(shooter.velocity, 0.25) : ZERO);
    if (this.flashes.length === MAX_FLASHES) this.flashes.shift();
    this.flashes.push({
      by,
      muzzle: shooter ? muzzleAt(shooter, origin) : null,
      at: origin,
      forward: scale(velocity, 1 / Math.hypot(velocity.x, velocity.y, velocity.z)),
      size: shooter ? 1 : 1.8,
      seed: Math.random(),
      age: 0,
    });
  }

  /** `before` is the last frame, which still has the bullet in it. */
  hit(point: Vec3, surface: ImpactSurface, before: Frame | null): void {
    if (surface === 'water') {
      this.toss('spurt', point, vec3(jitter(1), 17 + jitter(4), jitter(1)), 0, 0.24, this.spray);
      this.effects.spray(point);
      return;
    }
    if (surface === 'ground') {
      this.toss('spurt', point, vec3(jitter(1.8), 18 + jitter(5), jitter(1.8)), 0, 0.34, this.earth);
      this.effects.earth(point);
      return;
    }
    const path = pathOf(point, before);
    const target = surface === 'aircraft' ? nearest(point, before) : undefined;
    const at = target ? ontoMetal(target, point, path) : point;
    const carried = target?.velocity ?? ZERO;

    this.toss('flash', at, carried, 0.09, 0.6, FLASH);
    for (let i = 0; i < 5; i++) {
      const away = addScaled(vec3(jitter(13), jitter(13) + 3, jitter(13)), path, -8 - Math.random() * 26);
      this.toss('spark', at, addScaled(away, carried, 0.8), 0.28 + Math.random() * 0.3, 0.035, SPARK);
    }
    if (target && Math.random() < 0.3) {
      const away = addScaled(vec3(jitter(7), 4 + jitter(6), jitter(7)), carried, 0.55);
      this.toss('flake', at, away, 1.1, 0.13, this.metal);
    }
    this.effects.chips(at, scale(carried, 0.45));
  }

  /** `side` is the faction of the player. */
  draw(frame: Frame, side: Faction, dt: number): void {
    const friends = new Set<string>();
    for (const { id, faction } of frame.aircraft) if (faction === side) friends.add(id);
    let bullets = 0;
    for (const shot of frame.projectiles) {
      if (shot.kind === 'bullet' && bullets++ < MAX_BULLETS) this.drawBullet(shot, !friends.has(shot.ownerId));
    }
    for (const flash of this.flashes) this.drawFlash(flash, frame);
    for (const bit of this.bits) this.drawBit(bit, frame.own?.aircraft.velocity ?? ZERO, dt);
    // Only now, or a flash would never be seen in full on slow machines.
    for (const flash of this.flashes) flash.age += dt;
    if (this.flashes.some(({ age }) => age >= FLASH_SECONDS)) this.flashes = this.flashes.filter(({ age }) => age < FLASH_SECONDS);
    if (this.bits.some(({ age, life }) => age >= life)) this.bits = this.bits.filter(({ age, life }) => age < life);
    this.streaks.commit();
  }

  private drawBullet(bullet: ProjectileFrame, hostile: boolean): void {
    const { position, velocity } = bullet;
    let shot = this.shots.get(bullet);
    if (!shot) {
      shot = { from: addScaled(position, velocity, -STEP), look: this.fired++ % TRACER_EVERY === 0 ? TRACER : PLAIN };
      this.shots.set(bullet, shot);
    }
    const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
    const flown = distance(shot.from, position);
    const { length, halfWidth, strength } = shot.look;
    // The tail never reaches back behind the gun.
    this.tail.copy(velocity).multiplyScalar(-Math.min(length, flown) / speed);
    const burning = 1 - 0.85 * smoothstep(BURN_OUT.from, BURN_OUT.to, flown / speed);
    // Less white in the hostile ones, so that red stays red in front of a pale sky.
    this.streaks.add(this.head.copy(position), this.tail, halfWidth, strength * burning, hostile ? HOSTILE : FRIENDLY, hostile ? 0.5 : 0.8);
  }

  /** A glowing middle, one long flame ahead and a few short ones around it. */
  private drawFlash({ by, muzzle, at, forward, size, seed, age }: Flash, frame: Frame): void {
    const shooter = muzzle && frame.aircraft.find((a) => a.id === by);
    const place = shooter ? add(shooter.position, rotateByAttitude(shooter.attitude, muzzle)) : at;
    const ahead = shooter ? forwardOf(shooter.attitude) : forward;
    const strength = 1 - 0.6 * (age / FLASH_SECONDS);
    this.head.copy(place);
    this.streaks.add(this.head, this.tail.set(0, 0, 0), 0.16 * size, strength, FLASH, 1);
    this.streaks.add(this.head, this.tail.copy(ahead).multiplyScalar((1.2 + seed) * size), 0.13 * size, strength, FLASH, 1);
    const attitude = shooter?.attitude ?? { yaw: Math.atan2(-ahead.x, -ahead.z), pitch: Math.asin(ahead.y), bank: 0 };
    for (let i = 0; i < FLASH_STREAKS - 2; i++) {
      const chance = (seed * 37.7 * (i + 1.3)) % 1;
      const angle = seed * 40 + i * 1.57 + chance;
      const length = (0.45 + chance * 0.75) * size;
      const flame = rotateByAttitude(attitude, vec3(Math.cos(angle) * length, Math.sin(angle) * length, -0.45 * length));
      this.streaks.add(this.head, this.tail.copy(flame), 0.075 * size, strength * 0.9, FLASH, 1);
    }
  }

  /** `along` is how fast the camera moves, because sparks leave their streak in the picture. */
  private drawBit(bit: Bit, along: Vec3, dt: number): void {
    const { kind, at, velocity, age, life, halfWidth, colour } = bit;
    const left = Math.max(0, 1 - age / life);
    if (kind === 'spurt') {
      // Stands on the ground with its broad end and sinks back into it.
      const height = velocity.y * age * left;
      this.tail.set(velocity.x * age, height, velocity.z * age);
      this.streaks.add(at, this.tail, halfWidth * (1 + age * 1.6), 0.95 * Math.min(1, left * 2.5), colour, 0);
      bit.age += dt;
      return;
    }
    if (kind === 'flash') this.streaks.add(at, this.tail.set(0, 0, 0), halfWidth * (1 + (1 - left) * 0.7), 0.4 + 0.6 * left, colour, 1);
    else if (kind === 'spark') this.streaks.add(at, this.tail.copy(along).sub(velocity).multiplyScalar(0.026), halfWidth, left ** 0.7, colour, 0.8);
    else {
      const turn = age * 17 + halfWidth * 900;
      this.tail.set(Math.cos(turn), Math.sin(turn * 0.7), Math.sin(turn)).multiplyScalar(0.55);
      this.streaks.add(at, this.tail, halfWidth, Math.min(1, left * 4), colour, 0);
    }
    bit.age += dt;
    // The flash stays with the aircraft, the rest is stopped by the air and falls.
    if (kind !== 'flash') {
      velocity.multiplyScalar(Math.exp(-(kind === 'flake' ? 1.6 : 2.4) * dt));
      velocity.y -= 24 * dt;
    }
    at.addScaledVector(velocity, dt);
  }

  private toss(kind: Bit['kind'], at: Vec3, velocity: Vec3, life: number, halfWidth: number, colour: Color): void {
    if (this.bits.length === MAX_BITS) return;
    this.bits.push({
      kind,
      at: new Vector3().copy(at),
      velocity: new Vector3().copy(velocity),
      age: 0,
      // A spurt lasts until it has fallen back.
      life: kind === 'spurt' ? velocity.y / 14 : life,
      halfWidth: halfWidth * (0.8 + Math.random() * 0.4),
      colour,
    });
  }
}

const jitter = (reach: number): number => (Math.random() * 2 - 1) * reach;

/** The gun a shot came from. The event only has a place, and the aircraft has moved on when it is drawn. */
const muzzleAt = ({ model, position, attitude }: AircraftFrame, origin: Vec3): Vec3 => {
  const side = dot(subtract(origin, position), rotateByAttitude(attitude, vec3(1, 0, 0)));
  const { muzzles } = AIRCRAFT_SPECS[model].gun;
  return muzzles.reduce((best, muzzle) => (Math.abs(muzzle.x - side) < Math.abs(best.x - side) ? muzzle : best));
};

/**
 * Hit boxes are much larger than an aircraft. This moves a hit along the path of the bullet to the
 * nearest wing or fuselage and back out to its skin, or it would flash in empty air.
 */
const ontoMetal = ({ model, position, attitude }: AircraftFrame, point: Vec3, path: Vec3): Vec3 => {
  const { hull } = AIRCRAFT_SPECS[model];
  const right = rotateByAttitude(attitude, vec3(1, 0, 0));
  const up = rotateByAttitude(attitude, vec3(0, 1, 0));
  const back = rotateByAttitude(attitude, vec3(0, 0, 1));
  const local = (v: Vec3): Vec3 => vec3(dot(v, right), dot(v, up), dot(v, back));

  const gap = subtract(point, position);
  const place = local(addScaled(gap, path, Math.max(0, -dot(gap, path))));
  const way = local(path);
  const reach = Math.abs(place.x) > hull.x * 0.25 ? vec3(hull.x * 0.85, 0.2, 0.9) : vec3(0.6, 0.7, hull.z * 0.8);
  const inside = (['x', 'y', 'z'] as const).map((axis) => {
    const at = clamp(place[axis], -reach[axis], reach[axis]);
    return { at, out: Math.abs(way[axis]) < 0.01 ? Infinity : reach[axis] / Math.abs(way[axis]) + at / way[axis] };
  });
  const [x, y, z] = inside.map(({ at }) => at) as [number, number, number];
  const out = Math.min(...inside.map((side) => side.out)) + 0.15;
  return add(position, rotateByAttitude(attitude, addScaled(vec3(x, y, z), way, -out)));
};

/** Direction of the bullet that ended here. The event does not tell, but the last frame has it on its way. */
const pathOf = (point: Vec3, before: Frame | null): Vec3 => {
  for (const { kind, position, velocity } of before?.projectiles ?? []) {
    if (kind !== 'bullet') continue;
    const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
    const way = scale(velocity, 1 / speed);
    const gap = subtract(point, position);
    const along = dot(gap, way);
    if (along > -0.5 && along < speed * STEP * 1.1 && distance(gap, scale(way, along)) < 0.3) return way;
  }
  return vec3(0, -1, 0);
};

const nearest = (point: Vec3, frame: Frame | null): AircraftFrame | undefined => {
  let best: AircraftFrame | undefined;
  let closest = 14;
  for (const aircraft of frame?.aircraft ?? []) {
    const gap = distance(aircraft.position, point);
    if (!aircraft.alive || gap >= closest) continue;
    closest = gap;
    best = aircraft;
  }
  return best;
};

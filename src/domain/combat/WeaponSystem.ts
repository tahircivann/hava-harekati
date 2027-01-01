import type { Aircraft } from '../aircraft/Aircraft';
import type { RocketSpec } from '../aircraft/AircraftSpec';
import type { ControlInput } from '../flight/ControlInput';
import { GUARD } from '../shared/Faction';
import { interceptPoint } from '../shared/ballistics';
import type { EmitEvent } from '../shared/events';
import {
  add,
  addScaled,
  dot,
  forwardOf,
  length,
  normalize,
  rotateByAttitude,
  scale,
  subtract,
  vec3,
  type Vec3,
} from '../shared/math';
import type { Random } from '../shared/random';
import type { WorldManager } from '../world/WorldManager';
import type { ProjectileSystem } from './ProjectileSystem';

/** The seeker of the rockets needs its target this near the nose (radians), for this long (s). */
export const SEEKER_CONE = 0.2;
const LOCK_SECONDS = 1.1;
/** Times longer for an aircraft that radar hardly sees. */
const STEALTH = 2;
/** Once found, a target may stray this much farther before the seeker lets go of it. */
const SEEKER_PATIENCE = 1.5;
/** Leaves with this much more than the speed of the aircraft. */
const ROCKET_KICK = 45;

/** Shots this close (radians) to the correct lead are pulled onto it. */
export const AIM_ASSIST = {
  none: 0,
  local: 0.045,
  /** Remote pilots aim at what they saw a moment ago, so they get more help. */
  remote: 0.08,
} as const;

/** Turns trigger pulls into projectiles. */
export class WeaponSystem {
  constructor(
    private readonly world: WorldManager,
    private readonly projectiles: ProjectileSystem,
    private readonly random: Random,
    private readonly emit: EmitEvent,
  ) {}

  update(aircraft: Aircraft, input: ControlInput, aimAssist: number, dt: number): void {
    aircraft.cool(dt);
    if (input.fire) this.fireGun(aircraft, aimAssist);
    const { rocket } = aircraft.spec;
    if (rocket?.homing) this.seek(aircraft, rocket.reach, dt);
    if (input.bomb) {
      if (rocket) this.fireRocket(aircraft, rocket);
      else this.releaseBomb(aircraft);
    }
    if (input.smoke && aircraft.laySmoke()) this.emit({ type: 'smokeLaid', by: aircraft.id, position: aircraft.position });
  }

  /** Finds and follows the target closest to the nose. */
  private seek(aircraft: Aircraft, reach: number, dt: number): void {
    if (aircraft.loadout.rockets < 1) {
      aircraft.lock = null;
      return;
    }
    const nose = forwardOf(aircraft.flight.attitude);
    const offNose = (id: string, at: Vec3, inSight: () => boolean): number | null => {
      const patience = aircraft.lock?.targetId === id ? SEEKER_PATIENCE : 1;
      const to = subtract(at, aircraft.position);
      const angle = Math.acos(Math.min(1, dot(normalize(to), nose)));
      const inReach = angle < SEEKER_CONE * patience && length(to) < reach * patience;
      return inReach && inSight() ? angle : null;
    };
    const seen = new Map<string, number>();
    for (const target of this.world.aircraft) {
      if (!target.alive || target.hidden || target.faction === aircraft.faction) continue;
      const angle = offNose(target.id, target.position, () => this.world.canSee(aircraft.position, target));
      if (angle !== null) seen.set(target.id, angle);
    }
    // Aircraft come first. In battles the only buildings belong to the base that everybody shares.
    if (seen.size === 0 && aircraft.faction === GUARD) {
      for (const target of this.world.structures) {
        if (!target.standing || target.faction === GUARD) continue;
        const angle = offNose(target.id, target.middle, () => this.world.hasClearView(aircraft.position, target.middle));
        if (angle !== null) seen.set(target.id, angle);
      }
    }
    const { lock } = aircraft;
    if (lock && seen.has(lock.targetId)) {
      const slower = this.world.findAircraft(lock.targetId)?.spec.stealth ? STEALTH : 1;
      aircraft.lock = { ...lock, progress: Math.min(1, lock.progress + dt / (LOCK_SECONDS * slower)) };
      return;
    }
    const [nearest] = [...seen].sort(([, a], [, b]) => a - b);
    aircraft.lock = nearest ? { targetId: nearest[0], progress: 0 } : null;
  }

  /** Without a lock the rocket flies straight ahead. */
  private fireRocket(aircraft: Aircraft, rocket: RocketSpec): void {
    const number = aircraft.takeRocket();
    if (number === null) return;
    const { attitude, speed } = aircraft.flight;
    const side = number % 2 === 0 ? 1 : -1;
    const outlet = aircraft.spec.stealth ? vec3(side * 0.55, -1.5, -1) : vec3(side * aircraft.spec.hull.x * 0.6, -0.6, -1);
    const origin = add(aircraft.position, rotateByAttitude(attitude, outlet));
    const at = aircraft.lock && aircraft.lock.progress >= 1 ? aircraft.lock.targetId : null;
    this.projectiles.addRocket(aircraft.id, aircraft.faction, origin, scale(forwardOf(attitude), speed + ROCKET_KICK), rocket, at);
    this.emit({ type: 'rocketFired', by: aircraft.id, at, origin });
  }

  private fireGun(aircraft: Aircraft, aimAssist: number): void {
    const muzzle = aircraft.takeRound();
    if (!muzzle) return;
    const { attitude, position, speed } = aircraft.flight;
    const { gun } = aircraft.spec;
    const { muzzleSpeed, damage, spread } = gun;
    const origin = add(position, rotateByAttitude(attitude, muzzle));
    const lead = aimAssist > 0 ? this.assistedAim(aircraft, origin, aimAssist) : null;
    // Wing guns converge on a point ahead of the nose.
    const aim = lead ?? normalize(subtract(addScaled(position, forwardOf(attitude), 420), origin));
    const scatter = vec3(this.scatter(spread), this.scatter(spread), this.scatter(spread));
    const velocity = scale(normalize(add(aim, scatter)), muzzleSpeed + speed);
    this.projectiles.addBullet(aircraft.id, aircraft.faction, origin, velocity, damage, gun);
    this.emit({ type: 'gunFired', by: aircraft.id, origin, velocity });
  }

  private releaseBomb(aircraft: Aircraft): void {
    if (!aircraft.takeBomb()) return;
    const origin = add(aircraft.position, rotateByAttitude(aircraft.flight.attitude, vec3(0, -1.8, 0)));
    this.projectiles.addBomb(aircraft.id, aircraft.faction, origin, aircraft.velocity);
    this.emit({ type: 'bombReleased', by: aircraft.id, origin, velocity: aircraft.velocity });
  }

  /** Direction of the best lead that the pilot is already almost pointing at. */
  private assistedAim(aircraft: Aircraft, origin: Vec3, cone: number): Vec3 | null {
    const nose = forwardOf(aircraft.flight.attitude);
    const { muzzleSpeed, range } = aircraft.spec.gun;
    const shotSpeed = muzzleSpeed + aircraft.flight.speed;
    let best: Vec3 | null = null;
    let bestCosine = Math.cos(cone);
    for (const target of this.world.aircraft) {
      if (!target.alive || target.hidden || target.faction === aircraft.faction) continue;
      if (length(subtract(target.position, origin)) > range) continue;
      const lead = interceptPoint(origin, shotSpeed, target.position, target.velocity);
      if (!lead) continue;
      const direction = normalize(subtract(lead.point, origin));
      const cosine = dot(direction, nose);
      if (cosine > bestCosine) {
        best = direction;
        bestCosine = cosine;
      }
    }
    return best;
  }

  private scatter(spread: number): number {
    return (this.random() * 2 - 1) * spread;
  }
}

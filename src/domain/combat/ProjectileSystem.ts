import { BOMB_GRAVITY, interceptPoint } from '../shared/ballistics';
import { addScaled, distance, dot, length, lerpVec, normalize, scale, subtract, vec3, type Vec3 } from '../shared/math';
import { ROCKET_SPEED, type GunSpec, type RocketSpec } from '../aircraft/AircraftSpec';
import type { Faction } from '../shared/Faction';
import type { WorldManager } from '../world/WorldManager';
import type { CollisionWorld, Hit } from './CollisionWorld';

/** Of the guns on the ground. */
const FLAK_SECONDS = 1.7;
/** Times the range of a gun that its rounds fly before they are gone. */
const SPENT = 1.12;
const BOMB_LIFETIME = 25;
const ROCKET_ACCELERATION = 170;
/** Radians per second. A hard turn at the right moment is still too much for it. */
const ROCKET_TURN = 1.15;
/** Radians per second a rocket strays after it has lost its target. Straight on it might still hit. */
const ROCKET_STRAY = 0.7;
/** Cosine of the widest angle at which the seeker still sees its target. */
const SEEKER_VIEW = Math.cos(1.05);
/** Explodes this close to its target. */
const ROCKET_FUSE = 7;

export interface Projectile {
  readonly id: number;
  readonly kind: 'bullet' | 'bomb' | 'rocket';
  readonly ownerId: string;
  /** Side that fired. Kept here because the shooter may be gone before the shot lands. */
  readonly faction: Faction;
  readonly damage: number;
  position: Vec3;
  velocity: Vec3;
  timeLeft: number;
  /** Rockets: damage to buildings and ships. */
  readonly structureDamage?: number;
  readonly homing?: boolean;
  /** Rockets: what it flies to. Null once it has lost it. */
  targetId?: string | null;
  strays?: boolean;
}

/** A rocket as the host describes it. */
export type RocketState = Pick<Projectile, 'id' | 'ownerId' | 'faction' | 'position' | 'velocity'> & {
  readonly targetId: string | null;
  readonly homing: boolean;
};

export interface Impact {
  readonly projectile: Projectile;
  readonly hit: Hit;
}

/**
 * Moves bullets, bombs and rockets and reports what they ran into. Sweeps the full path, so nothing tunnels,
 * and lets everything pass through friends.
 */
export class ProjectileSystem {
  private projectiles: Projectile[] = [];
  private nextId = 1;
  private rocketsFromHost = false;

  constructor(
    private readonly collision: CollisionWorld,
    private readonly world: WorldManager,
  ) {}

  get active(): readonly Projectile[] {
    return this.projectiles;
  }

  addBullet(ownerId: string, faction: Faction, position: Vec3, velocity: Vec3, damage: number, gun?: Pick<GunSpec, 'range' | 'muzzleSpeed'>): void {
    const timeLeft = gun ? (gun.range * SPENT) / gun.muzzleSpeed : FLAK_SECONDS;
    this.add({ kind: 'bullet', ownerId, faction, position, velocity, damage, timeLeft });
  }

  addBomb(ownerId: string, faction: Faction, position: Vec3, velocity: Vec3): void {
    this.add({ kind: 'bomb', ownerId, faction, position, velocity, damage: 0, timeLeft: BOMB_LIFETIME });
  }

  addRocket(ownerId: string, faction: Faction, position: Vec3, velocity: Vec3, spec: RocketSpec, targetId: string | null = null): void {
    const { homing, damage, structureDamage, seconds } = spec;
    this.add({ kind: 'rocket', ownerId, faction, position, velocity, homing, damage, structureDamage, timeLeft: seconds, targetId });
  }

  get rockets(): RocketState[] {
    return this.projectiles
      .filter(({ kind }) => kind === 'rocket')
      .map(({ id, ownerId, faction, position, velocity, targetId = null, homing = false }) => ({ id, ownerId, faction, position, velocity, targetId, homing }));
  }

  /** Used by network replicas: rockets are where the host says and are not simulated here. */
  showRockets(rockets: readonly RocketState[]): void {
    this.rocketsFromHost = true;
    this.projectiles = this.projectiles.filter(({ kind }) => kind !== 'rocket');
    for (const rocket of rockets) this.projectiles.push({ ...rocket, kind: 'rocket', damage: 0, timeLeft: Infinity });
  }

  step(dt: number): Impact[] {
    const impacts: Impact[] = [];
    this.projectiles = this.projectiles.filter((projectile) => {
      if (projectile.kind === 'rocket') {
        if (this.rocketsFromHost) return true;
        this.guide(projectile, dt);
      }
      if (projectile.kind === 'bomb') {
        projectile.velocity = { ...projectile.velocity, y: projectile.velocity.y - BOMB_GRAVITY * dt };
      }
      const next = addScaled(projectile.position, projectile.velocity, dt);
      const hit = this.collision.castSegment(projectile.position, next, (id) => {
        return id === projectile.ownerId || this.world.factionOf(id) === projectile.faction;
      });
      if (hit) {
        impacts.push({ projectile, hit });
        return false;
      }
      const target = projectile.targetId ? this.world.findAircraft(projectile.targetId) : undefined;
      if (target?.alive && distance(nearestOnPath(projectile.position, next, target.position), target.position) < ROCKET_FUSE) {
        impacts.push({ projectile, hit: { surface: 'aircraft', id: target.id, point: target.position } });
        return false;
      }
      projectile.position = next;
      projectile.timeLeft -= dt;
      if (projectile.timeLeft > 0) return true;
      if (projectile.kind === 'rocket') impacts.push({ projectile, hit: { surface: 'air', id: null, point: next } });
      return false;
    });
    return impacts;
  }

  /** Speeds the rocket up and turns it towards its target, as far as it can see and turn. */
  private guide(rocket: Projectile, dt: number): void {
    const heading = normalize(rocket.velocity);
    const speed = Math.min(ROCKET_SPEED, length(rocket.velocity) + ROCKET_ACCELERATION * dt);
    const wanted = this.courseToTarget(rocket, speed);
    if (!wanted || dot(wanted, heading) < SEEKER_VIEW) {
      rocket.strays ||= rocket.targetId !== null;
      rocket.targetId = null;
      const side = rocket.id % 2 === 0 ? 1 : -1;
      const aside = vec3(-heading.z * side, 0.6, heading.x * side);
      rocket.velocity = scale(rocket.strays ? normalize(addScaled(heading, aside, ROCKET_STRAY * dt)) : heading, speed);
      return;
    }
    const angle = Math.acos(Math.min(1, dot(wanted, heading)));
    const share = angle < 1e-4 ? 1 : Math.min(1, (ROCKET_TURN * dt) / angle);
    rocket.velocity = scale(normalize(lerpVec(heading, wanted, share)), speed);
  }

  private courseToTarget({ targetId, position }: Projectile, speed: number): Vec3 | null {
    if (!targetId) return null;
    const aircraft = this.world.findAircraft(targetId);
    if (aircraft) {
      // Smoke and clouds blind the seeker, and it does not find the target again.
      if (!aircraft.alive || aircraft.hidden) return null;
      const lead = interceptPoint(position, speed, aircraft.position, aircraft.velocity);
      return normalize(subtract(lead?.point ?? aircraft.position, position));
    }
    const structure = this.world.findStructure(targetId);
    return structure?.standing ? normalize(subtract(structure.middle, position)) : null;
  }

  private add(projectile: Omit<Projectile, 'id'>): void {
    this.projectiles.push({ id: this.nextId++, ...projectile });
  }
}

const nearestOnPath = (from: Vec3, to: Vec3, point: Vec3): Vec3 => {
  const path = subtract(to, from);
  const share = dot(subtract(point, from), path) / Math.max(1e-6, dot(path, path));
  return addScaled(from, path, Math.min(1, Math.max(0, share)));
};

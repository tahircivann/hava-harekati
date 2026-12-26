import { BOMB_GRAVITY } from '../shared/ballistics';
import { addScaled, type Vec3 } from '../shared/math';
import type { Faction } from '../shared/Faction';
import type { WorldManager } from '../world/WorldManager';
import type { CollisionWorld, Hit } from './CollisionWorld';

const BULLET_LIFETIME = 1.7;
const BOMB_LIFETIME = 25;

export interface Projectile {
  readonly id: number;
  readonly kind: 'bullet' | 'bomb';
  readonly ownerId: string;
  /** Side that fired. Kept here because the shooter may be gone before the shot lands. */
  readonly faction: Faction;
  readonly damage: number;
  position: Vec3;
  velocity: Vec3;
  timeLeft: number;
}

export interface Impact {
  readonly projectile: Projectile;
  readonly hit: Hit;
}

/**
 * Moves bullets and bombs and reports what they ran into. Sweeps the full path, so nothing tunnels,
 * and lets everything pass through friends.
 */
export class ProjectileSystem {
  private projectiles: Projectile[] = [];
  private nextId = 1;

  constructor(
    private readonly collision: CollisionWorld,
    private readonly world: WorldManager,
  ) {}

  get active(): readonly Projectile[] {
    return this.projectiles;
  }

  addBullet(ownerId: string, faction: Faction, position: Vec3, velocity: Vec3, damage: number): void {
    this.add({ kind: 'bullet', ownerId, faction, position, velocity, damage, timeLeft: BULLET_LIFETIME });
  }

  addBomb(ownerId: string, faction: Faction, position: Vec3, velocity: Vec3): void {
    this.add({ kind: 'bomb', ownerId, faction, position, velocity, damage: 0, timeLeft: BOMB_LIFETIME });
  }

  step(dt: number): Impact[] {
    const impacts: Impact[] = [];
    this.projectiles = this.projectiles.filter((projectile) => {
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
      projectile.position = next;
      projectile.timeLeft -= dt;
      return projectile.timeLeft > 0;
    });
    return impacts;
  }

  private add(projectile: Omit<Projectile, 'id'>): void {
    this.projectiles.push({ id: this.nextId++, ...projectile });
  }
}

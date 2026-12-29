import type { Aircraft } from '../aircraft/Aircraft';
import type { EmitEvent } from '../shared/events';
import type { Faction } from '../shared/Faction';
import { distance, type Vec3 } from '../shared/math';
import type { Structure } from '../world/Structure';
import type { WorldManager } from '../world/WorldManager';
import type { Hit } from './CollisionWorld';
import type { Impact } from './ProjectileSystem';

const BOMB_DAMAGE = 170;
const BLAST_RADIUS = 48;
const COLLISION_DAMAGE = 70;
/** Whoever flies into the ground this soon after a hit was shot down. Otherwise a crash would rob the attacker. */
const BLAME_SECONDS = 10;

/** Decides what an impact does. Nobody can hurt their own faction. */
export class DamageResolver {
  private readonly attackers = new Map<string, { readonly by: string; secondsLeft: number }>();

  constructor(
    private readonly world: WorldManager,
    private readonly emit: EmitEvent,
  ) {}

  step(dt: number): void {
    for (const [id, attacker] of this.attackers) {
      attacker.secondsLeft -= dt;
      if (attacker.secondsLeft <= 0) this.attackers.delete(id);
    }
  }

  resolveImpact({ projectile, hit }: Impact): void {
    const { faction } = projectile;
    if (projectile.kind === 'bomb') {
      this.explode(hit.point, hit.surface === 'water', projectile.ownerId, faction);
      return;
    }
    this.emit({ type: 'bulletImpact', position: hit.point, surface: hit.surface });
    if (hit.id === null) return;
    const aircraft = this.world.findAircraft(hit.id);
    if (aircraft) this.damageAircraft(aircraft, projectile.damage, projectile.ownerId, faction);
    const structure = this.world.findStructure(hit.id);
    if (structure) {
      const damage = projectile.damage * structure.spec.gunVulnerability;
      this.damageStructure(structure, damage, projectile.ownerId, faction);
    }
  }

  /** Flying into something. Ground, water and buildings are fatal, other aircraft hurt both. */
  resolveContact(aircraft: Aircraft, contact: Hit): void {
    const fatal = contact.surface !== 'aircraft';
    const damage = fatal ? Number.POSITIVE_INFINITY : COLLISION_DAMAGE;
    if (aircraft.takeDamage(damage)) {
      this.reportLoss(aircraft, fatal ? (this.attackers.get(aircraft.id)?.by ?? null) : contact.id);
    }
  }

  private explode(position: Vec3, onWater: boolean, by: string, faction: Faction): void {
    this.emit({ type: 'bombExploded', position, onWater });
    for (const structure of this.world.structures) {
      const reach = Math.max(structure.spec.hull.x, structure.spec.hull.z);
      const gap = Math.max(0, distance(position, structure.position) - reach);
      this.damageStructure(structure, blastDamage(gap), by, faction);
    }
    for (const aircraft of this.world.aircraft) {
      this.damageAircraft(aircraft, blastDamage(distance(position, aircraft.position)), by, faction);
    }
  }

  private damageAircraft(aircraft: Aircraft, amount: number, by: string, faction: Faction): void {
    if (aircraft.faction === faction || !aircraft.alive || amount <= 0) return;
    this.attackers.set(aircraft.id, { by, secondsLeft: BLAME_SECONDS });
    this.emit({ type: 'aircraftHit', id: aircraft.id, by });
    if (aircraft.takeDamage(amount)) this.reportLoss(aircraft, by);
  }

  private damageStructure(structure: Structure, amount: number, by: string, faction: Faction): void {
    if (structure.faction === faction || !structure.standing || amount <= 0) return;
    this.emit({ type: 'structureHit', id: structure.id, by });
    if (structure.takeDamage(amount)) {
      this.emit({ type: 'structureDestroyed', id: structure.id, by, position: structure.position });
    }
  }

  private reportLoss(aircraft: Aircraft, by: string | null): void {
    this.attackers.delete(aircraft.id);
    this.emit({ type: 'aircraftDestroyed', id: aircraft.id, by, position: aircraft.position });
  }
}

const blastDamage = (gap: number): number => BOMB_DAMAGE * Math.max(0, 1 - gap / BLAST_RADIUS);

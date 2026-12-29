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
/** Two rockets bring down everything but a Heron. */
const ROCKET_DAMAGE = 60;
const ROCKET_DAMAGE_TO_STRUCTURES = 130;
/** A rocket that hits the ground this close to a building still damages it. */
const ROCKET_SPLASH = 12;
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
    if (projectile.kind === 'rocket') {
      this.burst(hit, projectile.ownerId, faction);
      return;
    }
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

  private burst({ point, surface, id }: Hit, by: string, faction: Faction): void {
    this.emit({ type: 'rocketExploded', position: point, surface });
    const aircraft = id === null ? undefined : this.world.findAircraft(id);
    if (aircraft) this.damageAircraft(aircraft, ROCKET_DAMAGE, by, faction);
    if (aircraft || surface === 'air') return;
    for (const structure of this.world.structures) {
      if (gapTo(structure, point) < ROCKET_SPLASH) this.damageStructure(structure, ROCKET_DAMAGE_TO_STRUCTURES, by, faction);
    }
  }

  private explode(position: Vec3, onWater: boolean, by: string, faction: Faction): void {
    this.emit({ type: 'bombExploded', position, onWater });
    for (const structure of this.world.structures) {
      this.damageStructure(structure, blastDamage(gapTo(structure, position)), by, faction);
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

const gapTo = ({ spec, position }: Structure, from: Vec3): number =>
  Math.max(0, distance(from, position) - Math.max(spec.hull.x, spec.hull.z));

const blastDamage = (gap: number): number => BOMB_DAMAGE * Math.max(0, 1 - gap / BLAST_RADIUS);

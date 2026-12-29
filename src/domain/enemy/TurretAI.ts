import type { ProjectileSystem } from '../combat/ProjectileSystem';
import { interceptPoint } from '../shared/ballistics';
import type { EmitEvent } from '../shared/events';
import { add, distance, normalize, scale, subtract, vec3 } from '../shared/math';
import type { Random } from '../shared/random';
import type { Structure, TurretSpec } from '../world/Structure';
import type { WorldManager } from '../world/WorldManager';

const BURST = 1.5;
const PAUSE = 1.7;
/** Flak without radar guidance sees less far and shoots worse. */
const BLIND_RANGE = 0.65;
const BLIND_SPREAD = 2.4;

/** Fires the guns of flak positions and ships. */
export class TurretAI {
  private readonly clocks = new Map<string, { cycle: number; reload: number }>();

  constructor(
    private readonly world: WorldManager,
    private readonly projectiles: ProjectileSystem,
    private readonly random: Random,
    private readonly emit: EmitEvent,
  ) {}

  step(dt: number): void {
    const radarLost = this.world.structuresIn('radar').some((radar) => !radar.standing);
    for (const structure of this.world.structures) {
      const turret = structure.spec.turret;
      if (turret && structure.standing) this.operate(structure, turret, radarLost, dt);
    }
  }

  private operate(structure: Structure, turret: TurretSpec, blind: boolean, dt: number): void {
    const clock = this.clocks.get(structure.id) ?? { cycle: this.random() * (BURST + PAUSE), reload: 0 };
    this.clocks.set(structure.id, clock);
    clock.cycle = (clock.cycle + dt) % (BURST + PAUSE);
    clock.reload -= dt;
    if (clock.cycle > BURST || clock.reload > 0) return;

    const range = turret.range * (blind ? BLIND_RANGE : 1);
    const target = this.world.nearestHostile(structure.position, structure.faction, range, true);
    if (!target) return;
    const muzzle = add(structure.position, vec3(0, turret.muzzleHeight, 0));
    const lead = interceptPoint(muzzle, turret.muzzleSpeed, target.position, target.velocity);
    if (!lead || distance(lead.point, muzzle) > range * 1.2) return;

    clock.reload = 1 / turret.roundsPerSecond;
    const spread = turret.spread * (blind ? BLIND_SPREAD : 1);
    const scatter = vec3(this.scatter(spread), this.scatter(spread), this.scatter(spread));
    const direction = normalize(add(normalize(subtract(lead.point, muzzle)), scatter));
    const velocity = scale(direction, turret.muzzleSpeed);
    this.projectiles.addBullet(structure.id, structure.faction, muzzle, velocity, turret.damage);
    this.emit({ type: 'gunFired', by: structure.id, origin: muzzle, velocity });
  }

  private scatter(spread: number): number {
    return (this.random() * 2 - 1) * spread;
  }
}

import type { Aircraft } from '../aircraft/Aircraft';
import type { GunnerSpec } from '../aircraft/AircraftSpec';
import { interceptPoint } from '../shared/ballistics';
import type { EmitEvent } from '../shared/events';
import { add, distance, dot, forwardOf, normalize, rotateByAttitude, scale, subtract, vec3, type Vec3 } from '../shared/math';
import type { Random } from '../shared/random';
import type { WorldManager } from '../world/WorldManager';
import type { ProjectileSystem } from './ProjectileSystem';

/** Seconds until the gunner has the gun on somebody new. */
const REACTION = 0.5;
const BURST = 1.2;
const PAUSE = 1;
/** Cosine of the widest angle from straight behind at which the gun can be held. */
const ARC = Math.cos(1);
/** Sine of the lowest angle. The tail of the own aircraft is in the way below. */
const LOWEST = Math.sin(-0.14);

interface Aim {
  targetId: string;
  /** Seconds on this target, negative while still turning the gun. */
  held: number;
  reload: number;
}

/** Shoots by itself at whoever comes up behind an aircraft with a second seat. */
export class TailGunner {
  private readonly aims = new WeakMap<Aircraft, Aim>();

  constructor(
    private readonly world: WorldManager,
    private readonly projectiles: ProjectileSystem,
    private readonly random: Random,
    private readonly emit: EmitEvent,
  ) {}

  step(dt: number): void {
    for (const aircraft of this.world.aircraft) {
      const { gunner } = aircraft.spec;
      if (gunner && aircraft.alive) this.operate(aircraft, gunner, dt);
    }
  }

  private operate(aircraft: Aircraft, gunner: GunnerSpec, dt: number): void {
    const origin = add(aircraft.position, rotateByAttitude(aircraft.flight.attitude, gunner.muzzle));
    const target = this.findTarget(aircraft, origin, gunner.range);
    if (!target) {
      this.aims.delete(aircraft);
      return;
    }
    const known = this.aims.get(aircraft);
    const aim = known?.targetId === target.id ? known : { targetId: target.id, held: -REACTION, reload: 0 };
    this.aims.set(aircraft, aim);
    aim.held += dt;
    aim.reload -= dt;
    if (aim.held < 0 || aim.held % (BURST + PAUSE) > BURST || aim.reload > 0) return;

    // The round leaves with the speed of the aircraft, so only the movement against each other counts.
    const lead = interceptPoint(origin, gunner.muzzleSpeed, target.position, subtract(target.velocity, aircraft.velocity));
    if (!lead) return;
    aim.reload = 1 / gunner.roundsPerSecond;
    const { spread } = gunner;
    const scatter = vec3(this.scatter(spread), this.scatter(spread), this.scatter(spread));
    const direction = normalize(add(normalize(subtract(lead.point, origin)), scatter));
    const velocity = add(scale(direction, gunner.muzzleSpeed), aircraft.velocity);
    this.projectiles.addBullet(aircraft.id, aircraft.faction, origin, velocity, gunner.damage, gunner);
    this.emit({ type: 'gunFired', by: aircraft.id, origin, velocity, gunner: true });
  }

  /** The nearest enemy that the gun can be turned to. */
  private findTarget(aircraft: Aircraft, origin: Vec3, range: number): Aircraft | null {
    const { attitude } = aircraft.flight;
    const back = scale(forwardOf(attitude), -1);
    const up = rotateByAttitude(attitude, vec3(0, 1, 0));
    let nearest: Aircraft | null = null;
    let least = range;
    for (const other of this.world.aircraft) {
      if (!other.alive || other.hidden || other.faction === aircraft.faction) continue;
      const gap = distance(other.position, origin);
      if (gap >= least) continue;
      const way = normalize(subtract(other.position, origin));
      if (dot(way, back) < ARC || dot(way, up) < LOWEST || !this.world.canSee(origin, other)) continue;
      nearest = other;
      least = gap;
    }
    return nearest;
  }

  private scatter(spread: number): number {
    return (this.random() * 2 - 1) * spread;
  }
}

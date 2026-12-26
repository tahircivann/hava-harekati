import type { Aircraft } from '../aircraft/Aircraft';
import type { ControlInput } from '../flight/ControlInput';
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

const ASSIST_RANGE = 700;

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
    if (input.bomb) this.releaseBomb(aircraft);
  }

  private fireGun(aircraft: Aircraft, aimAssist: number): void {
    const muzzle = aircraft.takeRound();
    if (!muzzle) return;
    const { attitude, position, speed } = aircraft.flight;
    const { muzzleSpeed, damage, spread } = aircraft.spec.gun;
    const origin = add(position, rotateByAttitude(attitude, muzzle));
    const lead = aimAssist > 0 ? this.assistedAim(aircraft, origin, aimAssist) : null;
    // Wing guns converge on a point ahead of the nose.
    const aim = lead ?? normalize(subtract(addScaled(position, forwardOf(attitude), 420), origin));
    const scatter = vec3(this.scatter(spread), this.scatter(spread), this.scatter(spread));
    const velocity = scale(normalize(add(aim, scatter)), muzzleSpeed + speed);
    this.projectiles.addBullet(aircraft.id, aircraft.faction, origin, velocity, damage);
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
    const shotSpeed = aircraft.spec.gun.muzzleSpeed + aircraft.flight.speed;
    let best: Vec3 | null = null;
    let bestCosine = Math.cos(cone);
    for (const target of this.world.aircraft) {
      if (!target.alive || target.faction === aircraft.faction) continue;
      if (length(subtract(target.position, origin)) > ASSIST_RANGE) continue;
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

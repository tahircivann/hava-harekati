import { beforeAll, describe, expect, it } from 'vitest';
import { DamageResolver } from '../src/domain/combat/DamageResolver';
import { ProjectileSystem } from '../src/domain/combat/ProjectileSystem';
import { AIM_ASSIST, WeaponSystem } from '../src/domain/combat/WeaponSystem';
import { NEUTRAL_INPUT } from '../src/domain/flight/ControlInput';
import { interceptPoint, predictBombImpact } from '../src/domain/shared/ballistics';
import type { GameEvent } from '../src/domain/shared/events';
import { GUARD, RAIDERS } from '../src/domain/shared/Faction';
import { distance, horizontalDistance, vec3 } from '../src/domain/shared/math';
import { createRandom } from '../src/domain/shared/random';
import { WorldManager } from '../src/domain/world/WorldManager';
import { loadRapier, RapierCollisionWorld } from '../src/infrastructure/physics/RapierCollisionWorld';
import { makeAircraft, terrain } from './helpers';

beforeAll(loadRapier);

const setUp = () => {
  const events: GameEvent[] = [];
  const emit = (event: GameEvent) => void events.push(event);
  const world = new WorldManager(terrain);
  const collision = new RapierCollisionWorld(terrain);
  const projectiles = new ProjectileSystem(collision, world);
  const weapons = new WeaponSystem(world, projectiles, createRandom(1), emit);
  const damage = new DamageResolver(world, emit);
  const add = (...args: Parameters<typeof makeAircraft>) => {
    const aircraft = makeAircraft(...args);
    world.addAircraft(aircraft);
    collision.placeAircraft(aircraft.id, aircraft.spec.hull, aircraft.position, aircraft.flight.attitude);
    collision.refresh();
    return aircraft;
  };
  return { events, world, collision, projectiles, weapons, damage, add };
};

describe('Aircraft', () => {
  it('fires only while it has rounds and the gun is ready', () => {
    const aircraft = makeAircraft('a', GUARD, vec3(0, 500, 0));
    expect(aircraft.takeRound()).not.toBeNull();
    expect(aircraft.takeRound()).toBeNull();
    let fired = 1;
    for (let i = 0; i < 60 * 120; i++) {
      aircraft.cool(1 / 60);
      if (aircraft.takeRound()) fired += 1;
    }
    expect(fired).toBe(aircraft.spec.maxAmmo);
    expect(aircraft.loadout.ammo).toBe(0);
  });

  it('is destroyed once and cannot be serviced back to life', () => {
    const aircraft = makeAircraft('a', GUARD, vec3(0, 500, 0));
    expect(aircraft.takeDamage(60)).toBe(false);
    expect(aircraft.takeDamage(60)).toBe(true);
    expect(aircraft.takeDamage(60)).toBe(false);
    aircraft.service(1);
    expect(aircraft.alive).toBe(false);
  });

  it('gets bombs back one at a time while serviced', () => {
    const aircraft = makeAircraft('a', GUARD, vec3(0, 500, 0));
    for (let i = 0; i < 6; i++) {
      expect(aircraft.takeBomb()).toBe(true);
      aircraft.cool(1);
    }
    aircraft.service(0.1);
    expect(aircraft.takeBomb()).toBe(false);
    aircraft.service(0.1);
    expect(aircraft.takeBomb()).toBe(true);
  });
});

describe('collision world', () => {
  it('agrees with the height grid the renderer and AI use', () => {
    const { collision } = setUp();
    const random = createRandom(3);
    let checked = 0;
    while (checked < 200) {
      const x = -1950 + (random() - 0.5) * 1500;
      const z = 1800 + (random() - 0.5) * 1500;
      const height = terrain.heightAt(x, z);
      if (height < 2) continue;
      const hit = collision.castSegment(vec3(x, 900, z), vec3(x, -100, z));
      expect(hit?.surface).toBe('ground');
      expect(hit!.point.y).toBeCloseTo(height, 1);
      checked += 1;
    }
  });

  it('finds water where there is no land', () => {
    const { collision } = setUp();
    const hit = collision.castSegment(vec3(3500, 50, 3500), vec3(3500, -50, 3500));
    expect(hit?.surface).toBe('water');
    expect(hit!.point.y).toBeCloseTo(0, 3);
  });
});

describe('machine gun', () => {
  it('shoots down a hostile ahead without tunnelling through it', () => {
    const { world, projectiles, weapons, damage, add, events } = setUp();
    const shooter = add('me', GUARD, vec3(0, 600, 0));
    const target = add('foe', RAIDERS, vec3(0, 600, -300), Math.PI / 2, 'shrike');
    for (let i = 0; i < 240 && target.alive; i++) {
      weapons.update(shooter, { ...NEUTRAL_INPUT, fire: true }, AIM_ASSIST.none, 1 / 60);
      for (const impact of projectiles.step(1 / 60)) damage.resolveImpact(impact);
    }
    expect(target.alive).toBe(false);
    expect(events).toContainEqual(expect.objectContaining({ type: 'aircraftDestroyed', id: 'foe', by: 'me' }));
    expect(world.nearestHostile(shooter.position, GUARD, 5000)).toBeNull();
  });

  it('gives the kill to the attacker when somebody hit flies into the ground, but not much later', () => {
    const { projectiles, damage, add, events } = setUp();
    const ground = { id: null, surface: 'ground', point: vec3(0, 0, 0) } as const;
    const crashAfter = (id: string, seconds: number) => {
      const target = add(id, RAIDERS, vec3(0, 600, -300));
      projectiles.addBullet('me', GUARD, vec3(0, 600, 0), vec3(0, 0, -700), 1);
      damage.resolveImpact({ projectile: [...projectiles.active].at(-1)!, hit: { id, surface: 'aircraft', point: target.position } });
      damage.step(seconds);
      damage.resolveContact(target, ground);
    };
    crashAfter('soon', 5);
    crashAfter('late', 11);
    expect(events).toContainEqual(expect.objectContaining({ type: 'aircraftDestroyed', id: 'soon', by: 'me' }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'aircraftDestroyed', id: 'late', by: null }));
  });

  it('never hurts the own side', () => {
    const { projectiles, weapons, damage, add } = setUp();
    const shooter = add('me', GUARD, vec3(0, 600, 0));
    const friend = add('friend', GUARD, vec3(0, 600, -200));
    for (let i = 0; i < 120; i++) {
      weapons.update(shooter, { ...NEUTRAL_INPUT, fire: true }, AIM_ASSIST.none, 1 / 60);
      for (const impact of projectiles.step(1 / 60)) damage.resolveImpact(impact);
    }
    expect(friend.loadout.health).toBe(friend.spec.maxHealth);
  });
});

describe('bombs', () => {
  it('land where the sight predicts and destroy what is there', () => {
    const { world, collision, projectiles, weapons, damage, add } = setUp();
    const bomber = add('me', GUARD, vec3(3000, 250, 3400));
    const predicted = predictBombImpact(bomber.position, bomber.velocity, (x, z) => terrain.heightAt(x, z));
    const tank = world.addStructure({
      id: 'tank',
      kind: 'fuelTank',
      faction: RAIDERS,
      group: 'fuel',
      position: predicted,
      yaw: 0,
    });
    weapons.update(bomber, { ...NEUTRAL_INPUT, bomb: true }, AIM_ASSIST.none, 1 / 60);
    let impactPoint = null;
    for (let i = 0; i < 600 && !impactPoint; i++) {
      for (const impact of projectiles.step(1 / 60)) {
        impactPoint = impact.hit.point;
        damage.resolveImpact(impact);
      }
    }
    expect(horizontalDistance(impactPoint!, predicted)).toBeLessThan(6);
    expect(tank.standing).toBe(false);
    collision.dispose();
  });
});

describe('interceptPoint', () => {
  it('leads a crossing target', () => {
    const target = vec3(0, 0, -400);
    const velocity = vec3(80, 0, 0);
    const lead = interceptPoint(vec3(0, 0, 0), 500, target, velocity)!;
    expect(lead.point.x).toBeGreaterThan(50);
    expect(distance(vec3(0, 0, 0), lead.point) / 500).toBeCloseTo(lead.time, 5);
  });

  it('gives up on targets that outrun the shot', () => {
    expect(interceptPoint(vec3(0, 0, 0), 100, vec3(0, 0, -400), vec3(0, 0, -200))).toBeNull();
  });
});

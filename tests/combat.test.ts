import { beforeAll, describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS, PLAIN_ROCKET, PLAYER_MODELS, type PlayerModel } from '../src/domain/aircraft/AircraftSpec';
import { DamageResolver } from '../src/domain/combat/DamageResolver';
import { ProjectileSystem } from '../src/domain/combat/ProjectileSystem';
import { AIM_ASSIST, WeaponSystem } from '../src/domain/combat/WeaponSystem';
import { NEUTRAL_INPUT, type ControlInput } from '../src/domain/flight/ControlInput';
import { interceptPoint, predictBombImpact } from '../src/domain/shared/ballistics';
import type { GameEvent } from '../src/domain/shared/events';
import { GUARD, RAIDERS } from '../src/domain/shared/Faction';
import { distance, forwardOf, horizontalDistance, vec3 } from '../src/domain/shared/math';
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
    const aircraft = makeAircraft('a', GUARD, vec3(0, 500, 0), 0, 'pelican');
    for (let i = 0; i < 8; i++) {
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

  it('reaches farther from a Spitfire than from a Swift', () => {
    const hits = (model: PlayerModel, gap: number): boolean => {
      const { projectiles, weapons, damage, add } = setUp();
      const shooter = add('me', GUARD, vec3(0, 600, 0), 0, model);
      const target = add('foe', RAIDERS, vec3(0, 600, -gap), Math.PI / 2, 'pelican');
      for (let i = 0; i < 300; i++) {
        weapons.update(shooter, { ...NEUTRAL_INPUT, fire: i < 120 }, AIM_ASSIST.none, 1 / 60);
        for (const impact of projectiles.step(1 / 60)) damage.resolveImpact(impact);
      }
      return target.loadout.health < target.spec.maxHealth;
    };
    expect(hits('swift', 500)).toBe(true);
    // A round also has the speed of the aircraft, so it flies somewhat past the range of the gun.
    expect(hits('swift', 950)).toBe(false);
    expect(hits('spitfire', 950)).toBe(true);
    expect(hits('heron', 980)).toBe(true);
    expect(hits('kestrel', 980)).toBe(false);
    expect(hits('bf109', 950)).toBe(true);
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
    const bomber = add('me', GUARD, vec3(3000, 250, 3400), 0, 'pelican');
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

describe('plain rockets', () => {
  /** A Kestrel that dives at the ground, with a fuel tank `aside` metres from where it aims. */
  const attack = (aside: number) => {
    const { world, collision, projectiles, weapons, damage, events, add } = setUp();
    const pilot = add('me', GUARD, vec3(3000, 250, 3400));
    pilot.synchronize({ ...pilot.flight, attitude: { yaw: 0, pitch: -0.4, bank: 0 } }, pilot.loadout);
    const nose = forwardOf(pilot.flight.attitude);
    const { x, y, z } = world.rocketImpact(pilot.position, nose, GUARD)!.point;
    const tank = world.addStructure({ id: 'tank', kind: 'fuelTank', faction: RAIDERS, group: 'fuel', position: vec3(x + aside, y, z), yaw: 0 });
    collision.placeStructure(tank.id, tank.spec.hull, tank.position, 0);
    collision.refresh();
    const seen = world.rocketImpact(pilot.position, nose, GUARD)!.target === tank;
    for (let i = 0; i < 60 * 6; i++) {
      weapons.update(pilot, { ...NEUTRAL_INPUT, bomb: i < 20 }, AIM_ASSIST.none, 1 / 60);
      for (const impact of projectiles.step(1 / 60)) damage.resolveImpact(impact);
    }
    return { pilot, tank, events, seen };
  };

  it('fly to the crosshair and destroy a fuel tank', () => {
    const { pilot, tank, events, seen } = attack(0);
    expect(seen).toBe(true);
    expect(tank.standing).toBe(false);
    expect(pilot.loadout.rockets).toBe(6);
    expect(pilot.lock).toBeNull();
    expect(events.filter((e) => e.type === 'rocketFired').every((e) => e.at === null)).toBe(true);
  });

  it('bring down a light aircraft with one hit and any other with two', () => {
    for (const model of PLAYER_MODELS) {
      const hits = Math.ceil(AIRCRAFT_SPECS[model].maxHealth / PLAIN_ROCKET.damage);
      expect(hits).toBe(model === 'kestrel' || model === 'heron' ? 2 : 1);
    }
  });

  it('miss what the crosshair is not on', () => {
    const { tank, seen } = attack(60);
    expect(seen).toBe(false);
    expect(tank.health).toBe(tank.spec.maxHealth);
  });

  it('have no sight in the open sky', () => {
    const { world } = setUp();
    expect(world.rocketImpact(vec3(0, 500, 0), vec3(0, 0.2, -1), GUARD)).toBeNull();
  });
});

describe('rockets and smoke', () => {
  /** An F-16 behind a Kestrel. `course` steers the target, `smokeAt` is when it hides. */
  const chase = (course: (seconds: number) => Partial<ControlInput>, smokeAt = Infinity, hold = 1.3, prey: PlayerModel = 'kestrel', hunter: PlayerModel = 'f16', gap = 600) => {
    const { projectiles, collision, weapons, damage, add, events } = setUp();
    const jet = add('jet', GUARD, vec3(0, 900, 0), 0, hunter);
    const target = add('foe', RAIDERS, vec3(0, 900, -gap), 0, prey);
    let fired = false;
    for (let t = 0; t < 13; t += 1 / 60) {
      jet.fly({ ...NEUTRAL_INPUT, throttle: 1 }, 1 / 60);
      target.fly({ ...NEUTRAL_INPUT, throttle: 1, ...(fired ? course(t) : {}) }, 1 / 60);
      for (const a of [jet, target]) collision.placeAircraft(a.id, a.spec.hull, a.position, a.flight.attitude);
      collision.refresh();
      weapons.update(target, { ...NEUTRAL_INPUT, smoke: t > smokeAt }, AIM_ASSIST.none, 1 / 60);
      const bomb: boolean = !fired && t > hold;
      fired ||= bomb;
      weapons.update(jet, { ...NEUTRAL_INPUT, bomb }, AIM_ASSIST.none, 1 / 60);
      for (const impact of projectiles.step(1 / 60)) damage.resolveImpact(impact);
    }
    const shot = events.find((event) => event.type === 'rocketFired');
    return { jet, target, at: shot?.at, damage: target.spec.maxHealth - target.loadout.health };
  };

  it('follow a locked target, also when it turns away', () => {
    const { jet, at, damage } = chase(() => ({ steerX: 0.5 }));
    expect(at).toBe('foe');
    expect(damage).toBe(AIRCRAFT_SPECS.kestrel.maxHealth);
    expect(jet.loadout.rockets).toBe(3);
  });

  it('lock on farther away from an F-16 than from a KAAN', () => {
    expect(chase(() => ({}), Infinity, 1.3, 'kestrel', 'kaan', 1540).at).toBeNull();
    expect(chase(() => ({}), Infinity, 1.3, 'kestrel', 'kaan', 1400).at).toBe('foe');
    expect(chase(() => ({}), Infinity, 1.3, 'kestrel', 'f16', 1700).at).toBeNull();
  });

  it('catch whoever just flies on, even from far away, but not who boosts away', () => {
    const calm = chase(() => ({}), Infinity, 1.3, 'kestrel', 'f16', 1540);
    expect(calm.at).toBe('foe');
    expect(calm.target.alive).toBe(false);
    const quick = chase(() => ({ boost: true }), Infinity, 1.3, 'f16', 'f16', 1540);
    expect(quick.at).toBe('foe');
    expect(quick.target.alive).toBe(true);
  });

  it('bring down any aircraft with one hit', () => {
    for (const { maxHealth } of Object.values(AIRCRAFT_SPECS)) expect(AIRCRAFT_SPECS.f16.rocket!.damage).toBeGreaterThanOrEqual(maxHealth);
  });

  it('fly straight without a lock', () => {
    const { at, damage } = chase(() => ({ steerX: 1 }), Infinity, 0.3);
    expect(at).toBeNull();
    expect(damage).toBe(0);
  });

  it('lose a target that hides in smoke', () => {
    const { target, at, damage } = chase(() => ({ steerX: 0.5 }), 1.8);
    expect(at).toBe('foe');
    expect(damage).toBe(0);
    expect(target.loadout.smoke).toBeLessThan(target.spec.maxSmoke);
  });

  it('need twice as long to lock on to a KAAN', () => {
    expect(chase(() => ({}), Infinity, 1.3, 'kaan').at).toBeNull();
    expect(chase(() => ({}), Infinity, 2.4, 'kaan').at).toBe('foe');
  });

  it('of a KAAN come out of its belly', () => {
    const { weapons, add, events } = setUp();
    const jet = add('jet', GUARD, vec3(0, 900, 0), 0, 'kaan');
    for (let i = 0; i < 400; i++) weapons.update(jet, { ...NEUTRAL_INPUT, bomb: true }, AIM_ASSIST.none, 1 / 60);
    const shots = events.flatMap((event) => (event.type === 'rocketFired' ? [event.origin] : []));
    expect(shots).toHaveLength(4);
    for (const { x, y } of shots) {
      expect(Math.abs(x)).toBeLessThan(1);
      expect(y).toBeLessThan(899);
    }
  });

  it('cannot lock what is already hidden', () => {
    expect(chase(() => ({}), 0).at).toBeNull();
  });

  it('do not lock through a hill', () => {
    const { world, weapons, add } = setUp();
    const { x, z } = terrain.map.sites.radar!;
    const y = terrain.heightAt(x, z);
    const jet = add('jet', GUARD, vec3(x, 1, z + 600), 0, 'f16');
    add('foe', RAIDERS, vec3(x, 1, z - 400));
    expect(y).toBeGreaterThan(20);
    expect(world.hasClearView(vec3(x, y + 200, z + 600), vec3(x, y + 200, z - 400))).toBe(true);
    for (let i = 0; i < 120; i++) weapons.update(jet, NEUTRAL_INPUT, AIM_ASSIST.none, 1 / 60);
    expect(jet.lock).toBeNull();
  });

  it('are replaced and smoke refilled at the base', () => {
    const jet = makeAircraft('jet', GUARD, vec3(0, 500, 0), 0, 'f16');
    expect(jet.takeRocket()).toBe(3);
    expect(jet.takeRocket()).toBeNull();
    expect(jet.laySmoke()).toBe(true);
    expect(jet.laySmoke()).toBe(false);
    expect(jet.fullyServiced).toBe(false);
    jet.service(1);
    expect(jet.loadout).toMatchObject({ rockets: 4, smoke: 2 });
  });

  it('destroy a fuel tank', () => {
    const { world, projectiles, collision, weapons, damage, add } = setUp();
    const tank = world.addStructure({ id: 'tank', kind: 'fuelTank', faction: RAIDERS, group: 'fuel', position: vec3(0, 600, -900), yaw: 0 });
    collision.placeStructure(tank.id, tank.spec.hull, tank.position, 0);
    const jet = add('jet', GUARD, vec3(0, 600, 0), 0, 'f16');
    for (let i = 0; i < 60 * 8 && tank.standing; i++) {
      weapons.update(jet, { ...NEUTRAL_INPUT, bomb: i > 80 }, AIM_ASSIST.none, 1 / 60);
      for (const impact of projectiles.step(1 / 60)) damage.resolveImpact(impact);
    }
    expect(tank.standing).toBe(false);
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

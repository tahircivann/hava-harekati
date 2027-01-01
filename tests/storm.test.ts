import { beforeAll, describe, expect, it } from 'vitest';
import { GuestSession } from '../src/application/GuestSession';
import { GameSimulation, TICK } from '../src/application/GameSimulation';
import { HostSession } from '../src/application/HostSession';
import { ProjectileSystem } from '../src/domain/combat/ProjectileSystem';
import { AIM_ASSIST, WeaponSystem } from '../src/domain/combat/WeaponSystem';
import { NEUTRAL_INPUT } from '../src/domain/flight/ControlInput';
import { DOGFIGHT } from '../src/domain/mission/missions';
import { GUARD, RAIDERS } from '../src/domain/shared/Faction';
import { vec3, type Vec3 } from '../src/domain/shared/math';
import { createRandom } from '../src/domain/shared/random';
import { CEILING } from '../src/domain/world/airspace';
import { CLOUD_BASE, CLOUD_TOP, cloudBetween, ICING_SECONDS, isInCloud, THAW_SECONDS } from '../src/domain/world/weather';
import { WorldManager } from '../src/domain/world/WorldManager';
import { loadRapier, RapierCollisionWorld } from '../src/infrastructure/physics/RapierCollisionWorld';
import { Lightning } from '../src/presentation/rendering/Lightning';
import { makeAircraft, terrain } from './helpers';

beforeAll(loadRapier);

const MIDDLE = (CLOUD_BASE + CLOUD_TOP) / 2;
const STORM = { ...DOGFIGHT, timeOfDay: 'storm' } as const;

/** Seconds of weather without anybody moving. */
const pass = (world: WorldManager, seconds: number): void => {
  for (let t = 0; t < seconds; t += TICK) world.stepWeather(TICK);
};

/** An F-16 with a Kestrel in front of it, 600 m away. */
const pair = (own: number, other: number, overcast = true) => {
  const world = new WorldManager(terrain, overcast);
  const jet = makeAircraft('jet', GUARD, vec3(0, own, 0), 0, 'f16');
  const foe = makeAircraft('foe', RAIDERS, vec3(0, other, -600));
  for (const aircraft of [jet, foe]) world.addAircraft(aircraft);
  const weapons = new WeaponSystem(world, new ProjectileSystem(new RapierCollisionWorld(terrain), world), createRandom(1), () => {});
  const look = (): void => {
    for (let i = 0; i < 100; i++) weapons.update(jet, NEUTRAL_INPUT, AIM_ASSIST.none, TICK);
  };
  world.stepWeather(TICK);
  return { world, jet, foe, look };
};

describe('the layer of cloud', () => {
  it('leaves room to fight below and above', () => {
    expect(isInCloud(vec3(0, 420, 0))).toBe(false);
    expect(isInCloud(vec3(0, MIDDLE, 0))).toBe(true);
    expect(CEILING - CLOUD_TOP).toBeGreaterThan(400);
  });

  it('is measured along the line of sight', () => {
    const at = (x: number, y: number): Vec3 => vec3(x, y, 0);
    expect(cloudBetween(at(0, 400), at(900, 600))).toBe(0);
    expect(cloudBetween(at(0, 900), at(900, 1200))).toBe(0);
    expect(cloudBetween(at(0, 400), at(0, 1000))).toBe(CLOUD_TOP - CLOUD_BASE);
    expect(cloudBetween(at(0, MIDDLE), at(300, MIDDLE))).toBe(300);
    expect(cloudBetween(at(0, 600), at(300, 900))).toBeCloseTo((CLOUD_TOP - CLOUD_BASE) * Math.SQRT2);
  });
});

describe('hiding in a storm', () => {
  it('keeps rockets from locking on to somebody in the cloud', () => {
    const open = pair(600, 600);
    open.look();
    expect(open.jet.lock).toMatchObject({ targetId: 'foe', progress: 1 });
    const hidden = pair(MIDDLE, MIDDLE);
    hidden.look();
    expect(hidden.jet.lock).toBeNull();
    expect(hidden.foe.hidden).toBe(true);
    const clear = pair(MIDDLE, MIDDLE, false);
    clear.look();
    expect(clear.jet.lock).toMatchObject({ targetId: 'foe', progress: 1 });
  });

  it('works for both sides of the cloud', () => {
    const { world, jet, foe } = pair(CLOUD_BASE - 60, CLOUD_TOP + 60);
    expect(foe.hidden).toBe(false);
    expect(world.canSee(jet.position, foe)).toBe(false);
  });

  it('ends when too much ice has grown, and only works again without any', () => {
    const { world, jet, foe, look } = pair(MIDDLE, MIDDLE);
    pass(world, ICING_SECONDS + 0.2);
    expect(foe).toMatchObject({ hidden: false, betrayed: true, ice: 1 });
    look();
    expect(jet.lock).toMatchObject({ targetId: 'foe', progress: 1 });

    const move = (y: number): void => foe.synchronize({ ...foe.flight, position: vec3(0, y, -600) }, foe.loadout);
    move(600);
    pass(world, THAW_SECONDS / 2);
    move(MIDDLE);
    pass(world, 0.1);
    expect(foe.hidden).toBe(false);
    move(600);
    pass(world, THAW_SECONDS + 0.2);
    move(MIDDLE);
    pass(world, 0.1);
    expect(foe.hidden).toBe(true);
  });

  it('does not use up smoke, which still works inside', () => {
    const { foe } = pair(MIDDLE, MIDDLE);
    expect(foe.laySmoke()).toBe(true);
    expect(foe.laySmoke()).toBe(false);
  });

  it('starts anew with the next aircraft', () => {
    const { world, foe } = pair(MIDDLE, MIDDLE);
    pass(world, ICING_SECONDS + 0.2);
    foe.takeDamage(1000);
    pass(world, 0.1);
    expect(foe.ice).toBe(0);
  });
});

describe('a battle in a storm', () => {
  it('gives the host and the guests the same picture', () => {
    const collision = (): RapierCollisionWorld => new RapierCollisionWorld(terrain);
    const guest = new GuestSession(STORM, terrain, collision(), 'guest', () => {});
    const host = new HostSession(STORM, terrain, collision(), 3, { id: 'host', callsign: 'Host', model: 'kestrel' }, { snapshot: (_id, s) => guest.receive(s), news: (n) => guest.hear(n) });
    host.addGuest({ id: 'guest', callsign: 'Guest', model: 'kestrel' });
    const { world } = (host as unknown as { simulation: GameSimulation }).simulation;
    const lift = (id: string, y: number): void => {
      const aircraft = world.findAircraft(id)!;
      const { flight, loadout } = aircraft;
      aircraft.synchronize({ ...flight, position: { ...flight.position, y }, attitude: { ...flight.attitude, pitch: 0, bank: 0 } }, loadout);
    };
    const run = (seconds: number): void => {
      for (let t = 0; t < seconds; t += TICK) {
        lift('host', MIDDLE);
        lift('guest', 600);
        host.advance(TICK, NEUTRAL_INPUT);
        guest.advance(TICK, NEUTRAL_INPUT);
      }
    };
    const seen = () => guest.frame().aircraft.find(({ id }) => id === 'host');
    run(2);
    expect(host.frame().own).toMatchObject({ cover: 'cloud' });
    expect(guest.frame().own).toMatchObject({ cover: 'none' });
    expect(seen()).toMatchObject({ hidden: true, smoking: false, concealed: true });
    run(ICING_SECONDS);
    expect(host.frame().own).toMatchObject({ cover: 'betrayed' });
    expect(seen()).toMatchObject({ hidden: false, concealed: false });
  });

  it('hides nobody on a clear day', () => {
    const simulation = new GameSimulation(DOGFIGHT, terrain, new RapierCollisionWorld(terrain), 1);
    expect(simulation.world.overcast).toBe(false);
  });
});

describe('lightning', () => {
  it('strikes seldom enough not to flicker', () => {
    const lightning = new Lightning(createRandom(4), () => 0);
    const strikes: number[] = [];
    for (let t = 0; t < 600; t += TICK) if (lightning.step(vec3(0, 400, 0), TICK)) strikes.push(t);
    const gaps = strikes.slice(1).map((t, i) => t - strikes[i]!);
    expect(strikes.length).toBeGreaterThan(40);
    expect(Math.min(...gaps)).toBeGreaterThan(4.9);
  });

  it('comes out of the cloud, ends on the ground and fades at once', () => {
    const lightning = new Lightning(createRandom(4), () => 120);
    while (!lightning.step(vec3(50, 400, 70), TICK));
    expect(lightning.level).toBe(1);
    expect(lightning.strike!.from.y).toBeGreaterThan(CLOUD_BASE);
    expect(lightning.strike!.to.y).toBe(120);
    for (let t = 0; t < 1; t += TICK) lightning.step(vec3(50, 400, 70), TICK);
    expect(lightning.level).toBeLessThan(0.05);
  });
});

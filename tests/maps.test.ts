import { beforeAll, describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../src/domain/aircraft/AircraftSpec';
import { addScaled, forwardOf, vec3 } from '../src/domain/shared/math';
import { createRandom } from '../src/domain/shared/random';
import { BALLOON_HEIGHT, BALLOON_RADIUS } from '../src/domain/world/balloons';
import { MAP_IDS } from '../src/domain/world/maps/WorldMap';
import { Terrain } from '../src/domain/world/Terrain';
import { WorldManager } from '../src/domain/world/WorldManager';
import { loadRapier, RapierCollisionWorld } from '../src/infrastructure/physics/RapierCollisionWorld';
import { terrainOf } from './helpers';

beforeAll(loadRapier);

describe.each(MAP_IDS)('map %s', (id) => {
  const terrain = terrainOf(id);

  it('has a level runway with a free way out for everybody who takes off', () => {
    const { runway } = terrain.map;
    const world = new WorldManager(terrain);
    for (let slot = 0; slot < 4; slot++) {
      const { position } = world.runwayLaunch(slot);
      // Straight ahead with a slow climb, as if nobody touched the controls.
      for (let d = 0; d < 1100; d += 20) {
        const x = position.x - Math.sin(runway.yaw) * d;
        const z = position.z - Math.cos(runway.yaw) * d;
        expect(position.y + d * 0.12 - terrain.skylineAt(x, z)).toBeGreaterThan(8);
      }
    }
    for (const site of Object.values(terrain.map.sites)) expect(terrain.heightAt(site.x, site.z)).toBeGreaterThan(5);
  });

  it('starts battles with a free way ahead', () => {
    const world = new WorldManager(terrain);
    for (let slot = 0; slot < 24; slot++) {
      const { position, attitude } = world.arenaLaunch((slot / 24) * Math.PI * 2);
      expect(position.y).toBeLessThan(700);
      for (let d = 0; d < 700; d += 20) {
        const x = position.x - Math.sin(attitude.yaw) * d;
        const z = position.z - Math.cos(attitude.yaw) * d;
        expect(position.y - terrain.skylineAt(x, z, position.y), `slot ${slot} after ${d} m`).toBeGreaterThan(25);
      }
    }
  });

  it('is solid: no aircraft gets into the ground, however fast or steep', () => {
    const collision = new RapierCollisionWorld(terrain);
    const random = createRandom(5);
    const { hull } = AIRCRAFT_SPECS.kestrel;
    let crashes = 0;
    while (crashes < 60) {
      const attitude = { yaw: random() * Math.PI * 2, pitch: (random() - 0.7) * 0.8, bank: (random() - 0.5) * 3 };
      let position = vec3((random() - 0.5) * 5000, 60 + random() * 400, (random() - 0.5) * 5000);
      if (position.y < terrain.skylineAt(position.x, position.z) + 30) continue;
      for (let tick = 0; tick < 600 && position.y < 1100; tick++) {
        position = addScaled(position, forwardOf(attitude), 170 / 60);
        // Without a refresh only the ground counts, and that is what this is about.
        collision.placeAircraft('a', hull, position, attitude);
        const touches = collision.contactsOf('a').some(({ surface }) => surface === 'ground' || surface === 'water');
        if (position.y < terrain.surfaceAt(position.x, position.z)) expect(touches).toBe(true);
        if (!touches) continue;
        crashes += 1;
        break;
      }
    }
    collision.dispose();
  });

  it('stands all buildings on dry land', () => {
    for (const { x, z, y } of terrain.buildings) {
      expect(terrain.heightAt(x, z)).toBeGreaterThan(4);
      expect(y).toBeLessThan(terrain.heightAt(x, z) + 1);
    }
  });

  it('is the same for all players', () => {
    expect(new Terrain(terrain.map).blocks).toEqual(terrain.blocks);
  });
});

describe('the mountains', () => {
  const terrain = terrainOf('kackar');
  const world = new WorldManager(terrain);

  it('are high, and have valleys to fly in', () => {
    const heights = [...terrain.heights].sort((a, b) => a - b);
    expect(heights.at(-1)).toBeGreaterThan(900);
    // Along the lake and the valley of the airfield.
    for (const [x, z] of [[0, 0], [1450, -1180], [-1500, 1520], [-2300, 2150]] as const) expect(terrain.heightAt(x, z)).toBeLessThan(150);
  });

  it('give cover: low flyers rarely see each other, high ones do', () => {
    const share = (above: number): number => {
      let clear = 0;
      let pairs = 0;
      for (let i = 0; i < 400; i++) {
        const [a, b] = [i * 2.4, i * 2.4 + 1 + (i % 5) * 0.2];
        const at = (angle: number) => {
          const [x, z] = [Math.sin(angle) * 1700, Math.cos(angle) * 1700];
          return vec3(x, above > 1000 ? above : Math.max(0, terrain.heightAt(x, z)) + above, z);
        };
        pairs += 1;
        if (world.hasClearView(at(a), at(b))) clear += 1;
      }
      return clear / pairs;
    };
    expect(share(100)).toBeLessThan(0.4);
    expect(share(1200)).toBe(1);
  });
});

describe('Cappadocia', () => {
  const terrain = terrainOf('kapadokya');
  const { spires, balloons } = terrain;

  it('is full of rock towers and balloons', () => {
    expect(spires.length).toBeGreaterThan(400);
    expect(balloons.length).toBeGreaterThan(60);
  });

  it('roots its towers in the ground and leaves room between them', () => {
    for (const [i, { x, y, z, height, radius }] of spires.entries()) {
      const ground = terrain.heightAt(x, z);
      expect(y).toBeLessThan(ground);
      expect(y + height).toBeGreaterThan(ground + 12);
      for (const other of spires.slice(i + 1)) expect(Math.hypot(other.x - x, other.z - z) - radius - other.radius).toBeGreaterThan(30);
    }
  });

  it('flies its balloons where battles are fought, with a wide way between them', () => {
    for (const { x, y, z, size } of balloons) {
      expect(y - terrain.heightAt(x, z)).toBeGreaterThan(50);
      expect(y).toBeGreaterThanOrEqual(300);
      expect(y + BALLOON_HEIGHT * size).toBeLessThan(700);
      for (const spire of spires) if (Math.hypot(spire.x - x, spire.z - z) < spire.radius + BALLOON_RADIUS) expect(spire.y + spire.height).toBeLessThan(y);
    }
    for (const [i, a] of balloons.entries()) for (const b of balloons.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(150 - 1e-6);
  });

  it('lets pilots know that they can fly below a balloon, but not into it', () => {
    const { x, y, z, size } = balloons[0]!;
    expect(terrain.skylineAt(x, z, y - 60)).toBeLessThan(y - 50);
    expect(terrain.skylineAt(x, z, y + 10)).toBeCloseTo(y + BALLOON_HEIGHT * size);
    expect(terrain.skylineAt(x, z)).toBeCloseTo(y + BALLOON_HEIGHT * size);
  });

  it('has towers and balloons that stop shots and aircraft, but nothing invisible beside them', () => {
    const collision = new RapierCollisionWorld(terrain);
    const across = (x: number, y: number, z: number, aside: number) => collision.castSegment(vec3(x - 20, y, z + aside), vec3(x + 20, y, z + aside));
    for (const { x, y, z, size } of balloons) {
      expect(across(x, y + 25 * size, z, 0)?.surface).toBe('ground');
      expect(across(x, y + 25 * size, z, BALLOON_RADIUS * size * 1.1 + 2)).toBeNull();
    }
    // One of those that stand alone on level ground.
    const lonely = spires.filter((s) => s.kind === 'cap' && Math.abs(terrain.heightAt(s.x - 60, s.z) - terrain.heightAt(s.x + 60, s.z)) < 4 && !spires.some((o) => o !== s && Math.hypot(o.x - s.x, o.z - s.z) < 90));
    expect(lonely.length).toBeGreaterThan(5);
    for (const { x, y, z, height } of lonely) expect(across(x, y + height * 0.9, z, 0)?.surface).toBe('ground');
    const { x, y, z } = balloons[0]!;
    collision.placeAircraft('a', AIRCRAFT_SPECS.kestrel.hull, vec3(x, y + 25, z), { yaw: 0, pitch: 0, bank: 0 });
    collision.refresh();
    expect(collision.contactsOf('a').some(({ surface }) => surface === 'ground')).toBe(true);
    collision.dispose();
  });
});

describe('cities', () => {
  it('fill Istanbul and Warsaw, but leave the bay empty', () => {
    expect(terrainOf('bay').blocks).toHaveLength(0);
    for (const id of ['istanbul', 'warsaw'] as const) {
      expect(terrainOf(id).buildings.length).toBeGreaterThan(1200);
      expect(terrainOf(id).buildings.length).toBeLessThan(5000);
    }
  });

  it('puts water where the Bosphorus, the Golden Horn and the Vistula are', () => {
    const wet = [
      ['istanbul', 0, 0], ['istanbul', 2906, -1676], ['istanbul', -2700, 850], ['istanbul', -400, 2500],
      ['warsaw', 1023, -222], ['warsaw', -682, -2442], ['warsaw', 2455, 1665],
    ] as const;
    for (const [id, x, z] of wet) expect(terrainOf(id).heightAt(x, z), `${id} ${x} ${z}`).toBeLessThan(-4);
  });

  it('has buildings that can be hit, and room to fly under the Bosphorus bridge', () => {
    const terrain = terrainOf('istanbul');
    const collision = new RapierCollisionWorld(terrain);
    const { x, z, y, height } = terrain.buildings[100]!;
    expect(collision.castSegment(vec3(x, 900, z), vec3(x, -50, z))!.point.y).toBeCloseTo(y + height, 1);
    // Along the strait, across the bridge.
    const across = (h: number) => collision.castSegment(vec3(2736, h, -1429), vec3(3076, h, -1923));
    expect(across(35)).toBeNull();
    expect(across(64)?.surface).toBe('ground');
    collision.dispose();
  });
});

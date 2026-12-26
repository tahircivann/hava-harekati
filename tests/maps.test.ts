import { beforeAll, describe, expect, it } from 'vitest';
import { vec3 } from '../src/domain/shared/math';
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

import { beforeAll, describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS, type AircraftModel } from '../src/domain/aircraft/AircraftSpec';
import { NameBook } from '../src/application/shorthand';
import { DamageResolver } from '../src/domain/combat/DamageResolver';
import { ProjectileSystem } from '../src/domain/combat/ProjectileSystem';
import { TailGunner } from '../src/domain/combat/TailGunner';
import { NEUTRAL_INPUT } from '../src/domain/flight/ControlInput';
import type { GameEvent } from '../src/domain/shared/events';
import { GUARD, RAIDERS, type Faction } from '../src/domain/shared/Faction';
import { vec3, type Vec3 } from '../src/domain/shared/math';
import { createRandom } from '../src/domain/shared/random';
import { WorldManager } from '../src/domain/world/WorldManager';
import { loadRapier, RapierCollisionWorld } from '../src/infrastructure/physics/RapierCollisionWorld';
import { makeAircraft, terrain } from './helpers';

beforeAll(loadRapier);

const TICK = 1 / 60;

/** A Heron flies straight along -Z, and the other aircraft next to it, always at the same distance. */
const meet = (offset: Vec3, seconds: number, { model = 'heron', faction = RAIDERS, seed = 1 }: { model?: AircraftModel; faction?: Faction; seed?: number } = {}) => {
  const events: GameEvent[] = [];
  const emit = (event: GameEvent): void => void events.push(event);
  const world = new WorldManager(terrain);
  const collision = new RapierCollisionWorld(terrain);
  const projectiles = new ProjectileSystem(collision, world);
  const gunners = new TailGunner(world, projectiles, createRandom(seed), emit);
  const damage = new DamageResolver(world, emit);
  const heron = makeAircraft('heron', GUARD, vec3(0, 700, 1500), 0, model);
  const other = makeAircraft('other', faction, vec3(offset.x, 700 + offset.y, 1500 + offset.z));
  for (const aircraft of [heron, other]) world.addAircraft(aircraft);
  for (let t = 0; t < seconds && other.alive; t += TICK) {
    heron.fly(NEUTRAL_INPUT, TICK);
    const { x, y, z } = heron.position;
    other.synchronize({ ...heron.flight, position: vec3(x + offset.x, y + offset.y, z + offset.z) }, other.loadout);
    for (const aircraft of [heron, other]) collision.placeAircraft(aircraft.id, aircraft.spec.hull, aircraft.position, aircraft.flight.attitude);
    collision.refresh();
    gunners.step(TICK);
    for (const impact of projectiles.step(TICK)) damage.resolveImpact(impact);
  }
  return { events, heron, other, shots: events.filter((e) => e.type === 'gunFired').length, hurt: other.spec.maxHealth - other.loadout.health };
};

describe('the gunner in the back seat', () => {
  it('shoots at whoever follows within its range, and that counts for the pilot', () => {
    const { shots, other, events } = meet(vec3(0, 5, 150), 60);
    expect(shots).toBeGreaterThan(20);
    expect(other.alive).toBe(false);
    expect(events).toContainEqual(expect.objectContaining({ type: 'aircraftDestroyed', id: 'other', by: 'heron' }));
    expect(events.filter((e) => e.type === 'gunFired')).toContainEqual(expect.objectContaining({ gunner: true }));
  });

  it.each([
    ['ahead', vec3(0, 0, -200)],
    ['beside', vec3(200, 0, 0)],
    ['behind but well below', vec3(0, -90, 180)],
    ['too far behind', vec3(0, 5, AIRCRAFT_SPECS.heron.gunner!.range + 20)],
  ])('leaves alone whoever is %s', (_where, offset) => {
    expect(meet(offset, 5).shots).toBe(0);
  });

  it('spares friends, and only the Heron has one', () => {
    expect(meet(vec3(0, 5, 150), 5, { faction: GUARD }).shots).toBe(0);
    expect(meet(vec3(0, 5, 150), 5, { model: 'kestrel' }).shots).toBe(0);
  });

  it('costs the follower health, but leaves time to shoot first', () => {
    const lost = (gap: number): number => [1, 2, 3, 4, 5, 6].reduce((sum, seed) => sum + meet(vec3(0, 4, gap), 5, { seed }).hurt / 6, 0);
    const [near, far] = [lost(150), lost(350)];
    expect(near).toBeGreaterThan(12);
    expect(near).toBeLessThan(40);
    expect(far).toBeLessThan(near * 0.7);
  });

  it('also shows its shots to the pilot on another machine', () => {
    const { heron, other } = meet(vec3(0, 5, 150), 1);
    const names = new NameBook();
    names.enter([heron, other]);
    const shot = (by: string, gunner: boolean): GameEvent => ({ type: 'gunFired', by, origin: vec3(1, 2, 3), velocity: vec3(0, 0, 400), ...(gunner ? { gunner } : {}) });
    const events = [shot('heron', false), shot('heron', true), shot('other', false)];
    const seen = names.unpack(names.pack({ aircraft: [], rockets: [], markers: [], events }, 'heron')).events;
    expect(seen).toEqual([events[1], events[2]]);
  });
});

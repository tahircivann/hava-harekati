import { beforeAll, describe, expect, it } from 'vitest';
import { GameSimulation } from '../src/application/GameSimulation';
import type { MissionDefinition } from '../src/domain/mission/MissionDefinition';
import { CAMPAIGN, DOGFIGHT, TEAM_BATTLE, TOURNAMENT } from '../src/domain/mission/missions';
import { vec3 } from '../src/domain/shared/math';
import { loadRapier, RapierCollisionWorld } from '../src/infrastructure/physics/RapierCollisionWorld';
import { RivalBook } from '../src/presentation/RivalBook';
import { describeTally } from '../src/presentation/rivalry';
import { terrainOf } from './helpers';

beforeAll(loadRapier);

const HERE = vec3(0, 0, 0);

/** Three friends in a battle that has just begun. */
const battle = (definition: MissionDefinition, rivalry = true) => {
  const terrain = terrainOf(definition.map);
  const simulation = new GameSimulation({ ...definition, rivalry }, terrain, new RapierCollisionWorld(terrain), 5);
  for (const id of ['a', 'b', 'c']) simulation.addPilot({ id, callsign: id, model: 'kestrel', team: id === 'a' ? 'gold' : 'blue' });
  simulation.step(new Map());
  simulation.drainEvents();
  const { mission } = simulation;
  const down = (id: string, by: string | null, times = 1): void => {
    for (let i = 0; i < times; i++) mission.observe({ type: 'aircraftDestroyed', id, by, position: HERE });
  };
  const news = () => simulation.drainEvents().map((event) => event.type);
  return { simulation, mission, down, news, points: (id: string) => mission.roster.pointsOf(id), status: () => mission.status().rivalry };
};

describe('rivalry', () => {
  it('stays out of battles without it, and out of missions against raiders', () => {
    const { down, news, points, status } = battle(DOGFIGHT, false);
    down('b', 'a', 4);
    expect(news()).toEqual([]);
    expect(status()).toBeNull();
    expect(points('a')).toBe(4);
    expect(battle(CAMPAIGN[0]!).status()).toBeNull();
  });

  it('makes a nemesis of whoever shoots a pilot down three times in a row, until the revenge', () => {
    const { down, news, points, status } = battle(DOGFIGHT);
    down('b', 'a', 2);
    down('a', 'c'); // Ends the run of a, not the grudge of b.
    expect(status()!.feuds).toEqual([]);
    down('b', 'a');
    expect(news()).toEqual(['nemesisFound']);
    expect(status()!.feuds).toEqual([{ nemesis: 'a', victim: 'b' }]);
    down('a', 'b');
    expect(news()).toEqual(['revengeTaken']);
    expect(points('b')).toBe(2);
    expect(status()!.feuds).toEqual([]);
    down('a', 'b');
    expect(points('b')).toBe(3);
  });

  it('starts counting again when the victim strikes back in time', () => {
    const { down, status } = battle(DOGFIGHT);
    down('b', 'a', 2);
    down('a', 'b');
    down('b', 'a', 2);
    expect(status()!.feuds).toEqual([]);
  });

  it('puts a price on the head of a pilot on a run, for whoever ends it', () => {
    const { down, news, points, status } = battle(DOGFIGHT);
    down('b', 'a');
    down('c', 'a', 2);
    expect(news()).toEqual(['streakReached']);
    expect(status()!.streaks).toEqual([{ id: 'a', kills: 3 }]);
    down('a', 'c');
    expect(news()).toEqual(['bountyClaimed']);
    expect(points('c')).toBe(2);
    expect(status()!.streaks).toEqual([]);
  });

  it('pays nobody when a run ends in a crash', () => {
    const { down, news, points, status } = battle(DOGFIGHT);
    down('b', 'a');
    down('c', 'a', 2);
    news();
    down('a', null);
    expect(news()).toEqual([]);
    expect(status()!.streaks).toEqual([]);
    expect(points('a')).toBe(2);
  });

  it('gives extra points to the team as well', () => {
    const { mission, down } = battle(TEAM_BATTLE);
    down('b', 'a', 3);
    down('a', 'b');
    // One for the kill, one for the revenge, one for the bounty.
    expect(mission.status().teams).toEqual([{ team: 'gold', points: 3 }, { team: 'blue', points: 3 }]);
  });

  it('never skips an aircraft of a tournament', () => {
    const { down, news, points } = battle(TOURNAMENT);
    down('b', 'a', 3);
    news();
    down('a', 'b');
    expect(news()).toEqual(['revengeTaken', 'bountyClaimed']);
    expect(points('b')).toBe(1);
  });

  it('can be switched in the middle of a battle', () => {
    const { mission, down, points, status } = battle(DOGFIGHT);
    down('b', 'a', 3);
    mission.setRivalry(false);
    expect(status()).toBeNull();
    down('a', 'b');
    expect(points('b')).toBe(1);
    mission.setRivalry(true);
    expect(status()).toEqual({ bonus: 1, feuds: [], streaks: [], awards: [] });
  });

  it('forgets feuds with pilots who have left', () => {
    const { simulation, down, status } = battle(DOGFIGHT);
    down('b', 'a', 3);
    simulation.removePilot('a');
    expect(status()).toMatchObject({ feuds: [], streaks: [] });
  });

  it('hands out titles at the end only', () => {
    const { simulation, mission, down, status } = battle(DOGFIGHT);
    down('c', null, 2);
    down('b', 'a', 3);
    down('a', 'b');
    for (let i = 0; i < 100; i++) mission.observe({ type: 'gunFired', by: 'c', origin: HERE, velocity: HERE });
    for (let i = 0; i < 31; i++) mission.observe({ type: 'aircraftHit', id: 'a', by: 'c' });
    expect(status()!.awards).toEqual([]);
    down('b', 'a', 9);
    simulation.step(new Map());
    expect(mission.status().phase).toBe('completed');
    expect(status()!.awards).toEqual([
      { honour: 'sharpshooter', id: 'c', value: 31 },
      { honour: 'streak', id: 'a', value: 7 },
      { honour: 'avenger', id: 'b', value: 1 },
      { honour: 'hunter', id: 'b', value: 1 },
      { honour: 'diver', id: 'c', value: 2 },
    ]);
  });
});

describe('RivalBook', () => {
  const memory = (): Pick<Storage, 'getItem' | 'setItem'> => {
    const items = new Map<string, string>();
    return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) };
  };
  const KAYA = 'kayakayakaya';

  it('remembers friends and the own key from one evening to the next', () => {
    const storage = memory();
    const first = new RivalBook(storage);
    first.record(KAYA, 'Kaya', true);
    first.record(KAYA, 'Kaya Bey', false);
    first.record(KAYA, 'Kaya Bey', true);
    const second = new RivalBook(storage);
    expect(second.ownKey).toBe(first.ownKey);
    expect(second.rivals).toEqual([{ key: KAYA, name: 'Kaya Bey', won: 2, lost: 1 }]);
    second.forget();
    expect(new RivalBook(storage).rivals).toEqual([]);
    expect(new RivalBook(storage).ownKey).toBe(first.ownKey);
  });

  it('ignores the own key, nonsense keys and broken storage', () => {
    const book = new RivalBook({ getItem: () => '{"x":1', setItem: () => { throw new Error('full'); } });
    book.record(book.ownKey, 'Me', true);
    book.record('?', 'Nobody', true);
    expect(book.rivals).toEqual([]);
    expect(book.against(undefined)).toBeNull();
  });

  it('keeps the hundred met last', () => {
    const book = new RivalBook(memory());
    for (let i = 0; i < 130; i++) book.record(`pilot${String(i).padStart(7, '0')}`, `P${i}`, true);
    expect(book.rivals).toHaveLength(100);
    expect(book.rivals[0]!.name).toBe('P129');
    // Small enough for a chat message.
    expect(book.backup().length).toBeLessThan(6000);
  });

  it('moves to another browser and keeps the longer history', () => {
    const phone = new RivalBook(memory());
    phone.record(KAYA, 'Kaya Ünlü', true);
    const computer = new RivalBook(memory());
    for (const won of [true, false, true]) computer.record(KAYA, 'Kaya Ünlü', won);
    computer.record('alialialiali', 'Ali', false);
    expect(phone.restore(` ${computer.backup().slice(0, 20)}\n${computer.backup().slice(20)}`)).toBe(true);
    expect(phone.ownKey).toBe(computer.ownKey);
    expect(phone.against(KAYA)).toMatchObject({ won: 2, lost: 1 });
    expect(phone.restore('nonsense')).toBe(false);
    expect(phone.rivals).toHaveLength(2);
  });

  it('says who leads', () => {
    expect(describeTally({ won: 14, lost: 11 }, 'Kaya')).toBe('you lead Kaya 14–11');
    expect(describeTally({ won: 1, lost: 4 })).toBe('you trail 1–4');
    expect(describeTally({ won: 2, lost: 2 }, 'Kaya')).toBe('you and Kaya are level at 2–2');
  });
});

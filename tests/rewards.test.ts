import { describe, expect, it } from 'vitest';
import { Aircraft } from '../src/domain/aircraft/Aircraft';
import { AIRCRAFT_SPECS, PLAYER_MODELS, type PlayerModel } from '../src/domain/aircraft/AircraftSpec';
import { KillRewards } from '../src/domain/mission/rewards';
import { vec3 } from '../src/domain/shared/math';
import { describeReward } from '../src/presentation/reward';

const START = { position: vec3(0, 500, 0), attitude: { yaw: 0, pitch: 0, bank: 0 }, speed: 100 };

const worn = (model: PlayerModel, health = 0.2): Aircraft => {
  const fresh = new Aircraft({ id: 'a', callsign: 'a', faction: 'a', model }, START as never);
  fresh.synchronize(fresh.flight, { ...fresh.loadout, health: fresh.spec.maxHealth * health, ammo: 0, rockets: 0, smoke: 0 });
  return fresh;
};

describe('a kill', () => {
  it.each(PLAYER_MODELS)('gives a quarter of the hull and rounds and at least one rocket back: %s', (model) => {
    const aircraft = worn(model);
    const { maxHealth, maxAmmo } = AIRCRAFT_SPECS[model];
    const reward = new KillRewards().grant(aircraft)!;
    expect(reward).toMatchObject({ hull: 25, rounds: Math.ceil(maxAmmo / 4), smoke: 0, streak: null });
    expect(reward.rockets).toBeGreaterThanOrEqual(1);
    expect(aircraft.loadout.health).toBeCloseTo(maxHealth * 0.45);
    expect(aircraft.loadout.rockets).toBe(reward.rockets);
  });

  it('never gives more than there is room for, and nothing to a full aircraft', () => {
    const aircraft = worn('kestrel', 0.9);
    expect(new KillRewards().grant(aircraft)!.hull).toBe(10);
    expect(aircraft.loadout.health).toBe(aircraft.spec.maxHealth);
    aircraft.service(1);
    expect(new KillRewards().grant(aircraft)).toBeNull();
  });

  it('fills everything up when it is the third in one life, and a loss starts the count again', () => {
    const rewards = new KillRewards();
    const aircraft = worn('spitfire');
    rewards.grant(aircraft);
    rewards.lost('a');
    rewards.grant(aircraft);
    rewards.grant(aircraft);
    expect(aircraft.fullyServiced).toBe(false);
    expect(rewards.grant(aircraft)!.streak).toBe(3);
    expect(aircraft.fullyServiced).toBe(true);
  });

  it('gives nothing to somebody who was shot down in the same moment', () => {
    const aircraft = worn('heron');
    aircraft.takeDamage(Infinity);
    expect(new KillRewards().grant(aircraft)).toBeNull();
    expect(aircraft.alive).toBe(false);
  });

  it('is described without what was full already', () => {
    expect(describeReward({ hull: 25, rounds: 150, rockets: 1, smoke: 0, streak: null })).toBe('+25% hull, +150 rounds, +1 rocket');
    expect(describeReward({ hull: 0, rounds: 0, rockets: 2, smoke: 0, streak: null })).toBe('+2 rockets');
    expect(describeReward({ hull: 60, rounds: 90, rockets: 2, smoke: 1, streak: 6 })).toBe('6 kills: everything full');
  });
});

import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../src/domain/shared/events';
import { vec3 } from '../src/domain/shared/math';
import { Downfall } from '../src/presentation/Downfall';

const down = (id: string, by: string | null): GameEvent => ({ type: 'aircraftDestroyed', id, by, position: vec3(0, 0, 0) });

describe('being shot down', () => {
  it('first shows the fall, then whoever did it, until the next aircraft is ready', () => {
    const downfall = new Downfall();
    downfall.observe([down('me', 'ann')], 'me');
    downfall.step(0.8);
    expect(downfall.culprit).toBeNull();
    downfall.step(0.4);
    expect(downfall.culprit).toBe('ann');
    downfall.observe([{ type: 'playerLaunched', id: 'ann' }, down('ann', 'bob')], 'me');
    expect(downfall.culprit).toBe('ann');
    downfall.observe([{ type: 'playerLaunched', id: 'me' }], 'me');
    expect(downfall.culprit).toBeNull();
  });

  it('blames nobody for a crash or an own rocket, nor the one from before', () => {
    const downfall = new Downfall();
    downfall.observe([down('me', 'ann')], 'me');
    downfall.step(2);
    for (const by of [null, 'me']) {
      downfall.observe([down('me', by)], 'me');
      downfall.step(2);
      expect(downfall.culprit).toBeNull();
    }
  });

  it('has nothing to say while others fall', () => {
    const downfall = new Downfall();
    downfall.observe([down('ann', 'bob'), down('bob', 'me')], 'me');
    downfall.step(2);
    expect(downfall.culprit).toBeNull();
  });
});

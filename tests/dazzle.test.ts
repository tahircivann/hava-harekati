import { describe, expect, it } from 'vitest';
import { Dazzle } from '../src/presentation/rendering/Dazzle';

const after = (...blasts: [size: number, gap: number, ahead: number][]): Dazzle => {
  const dazzle = new Dazzle();
  for (const blast of blasts) dazzle.flash(...blast);
  return dazzle;
};

describe('the flash of an explosion', () => {
  it('is brighter near by and in front', () => {
    const near = after([1.15, 60, 1]).level;
    const far = after([1.15, 400, 1]).level;
    expect(near).toBeGreaterThan(0.9);
    expect(far).toBeGreaterThan(0.1);
    expect(far).toBeLessThan(near / 2);
    expect(after([1.15, 60, -1]).level).toBeLessThan(near / 2);
    expect(after([1.15, 3000, 1]).level).toBe(0);
  });

  it('is over in less than a second', () => {
    const dazzle = after([2, 0, 1]);
    for (let i = 0; i < 55; i++) dazzle.step(1 / 60);
    expect(dazzle.level).toBeLessThan(0.01);
  });

  it('counts the larger of two at the same moment', () => {
    expect(after([0.5, 100, 1], [1, 100, 1]).level).toBe(after([1, 100, 1]).level);
  });

  it('never flickers, however much blows up', () => {
    const dazzle = new Dazzle();
    let rises = 0;
    for (let i = 0; i < 180; i++) {
      const before = dazzle.level;
      if (i % 5 === 0) dazzle.flash(1.2, 50, 1);
      if (dazzle.level > before) rises++;
      dazzle.step(1 / 60);
    }
    // Three a second is what counts as safe.
    expect(rises).toBeLessThanOrEqual(3 * 3);
  });

  it('can be switched off', () => {
    const dazzle = new Dazzle();
    dazzle.enabled = false;
    dazzle.flash(2, 10, 1);
    expect(dazzle.level).toBe(0);
  });
});

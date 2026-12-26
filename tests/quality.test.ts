import { describe, expect, it } from 'vitest';
import { QualityGovernor } from '../src/presentation/rendering/quality';

/** Runs for some seconds on a machine whose frame time depends on the pixel ratio. */
const run = (governor: QualityGovernor, seconds: number, frameTime: (pixelRatio: number) => number): void => {
  for (let t = 0; t < seconds; ) {
    const dt = frameTime(governor.level.pixelRatio);
    governor.observe(dt);
    t += dt;
  }
};

describe('automatic graphics quality', () => {
  it('draws less on a machine that is too slow, and stops when it is fast enough', () => {
    const governor = new QualityGovernor(false);
    run(governor, 60, (ratio) => Math.max(1 / 60, ratio * 0.019));
    expect(governor.level.pixelRatio).toBe(1);
  });

  it('draws more on a fast machine', () => {
    const governor = new QualityGovernor(false);
    run(governor, 30, () => 1 / 60);
    expect(governor.level.pixelRatio).toBe(2);
  });

  it('keeps the detail when the browser itself is limited to 30 frames per second', () => {
    const governor = new QualityGovernor(true);
    const { pixelRatio } = governor.level;
    run(governor, 60, () => 1 / 30);
    expect(governor.level.pixelRatio).toBe(pixelRatio);
  });

  it('ignores a short hiccup and leaves a fixed setting alone', () => {
    const governor = new QualityGovernor(false);
    const { pixelRatio } = governor.level;
    run(governor, 1.6, () => 0.1);
    run(governor, 3, () => 1 / 60);
    expect(governor.level.pixelRatio).toBe(pixelRatio);
    governor.choose('high');
    run(governor, 20, () => 0.1);
    expect(governor.level.pixelRatio).toBe(2);
  });
});

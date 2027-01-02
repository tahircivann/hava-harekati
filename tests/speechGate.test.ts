import { expect, it } from 'vitest';
import { createSpeechGate, loudnessOf } from '../src/infrastructure/network/speechGate';

it('tells speech from silence, and does not stop between two words', () => {
  const speaks = createSpeechGate();
  expect(speaks(0.002, 0)).toBe(false);
  expect(speaks(0.1, 100)).toBe(true);
  expect(speaks(0.002, 500)).toBe(true);
  expect(speaks(0.1, 700)).toBe(true);
  expect(speaks(0.002, 1600)).toBe(false);
});

it('measures how loud samples are', () => {
  expect(loudnessOf(new Float32Array(100))).toBe(0);
  expect(loudnessOf(Float32Array.from({ length: 100 }, (_, i) => (i % 2 ? 0.5 : -0.5)))).toBeCloseTo(0.5);
});

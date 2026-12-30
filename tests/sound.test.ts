import { describe, expect, it } from 'vitest';
import { engineLoop, explosion, gunShot, hitMark, jetLoop, metalHit, RATE, rocketLaunch, servo, smokeRelease, turbineLoop, windLoop, type Sound } from '../src/presentation/audio/synth';

const LOOPS: Record<string, Sound> = { radial: engineLoop('radial'), inline: engineLoop('inline'), twin: engineLoop('twin'), jet: jetLoop(false), afterburner: jetLoop(true), turbine: turbineLoop(), wind: windLoop() };
const SHOTS: Record<string, Sound> = {
  machineGun: gunShot('machineGun', 0),
  cannon: gunShot('cannon', 0),
  gatling: gunShot('gatling', 0),
  explosion: explosion(0),
  missile: rocketLaunch(true),
  rocket: rocketLaunch(false),
  metal: metalHit(0),
  mark: hitMark(),
  smoke: smokeRelease(),
  servo: servo(),
};

const peak = (data: Float32Array): number => data.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
const steps = (data: Float32Array): number[] => [...data.slice(1)].map((x, i) => Math.abs(x - data[i]!));

/** How alike a loop is to itself `hz` times a second, 1 for a perfect beat. */
const beat = (data: Float32Array, hz: number): number => {
  const lag = Math.round(RATE / hz);
  let [both, a, b] = [0, 0, 0];
  for (let i = 0; i + lag < data.length; i++) {
    both += data[i]! * data[i + lag]!;
    a += data[i]! ** 2;
    b += data[i + lag]! ** 2;
  }
  return both / Math.sqrt(a * b);
};

describe('synthesised sounds', () => {
  it('are finite, audible and never overloaded', () => {
    for (const [name, sound] of Object.entries({ ...LOOPS, ...SHOTS })) {
      for (const channel of sound) {
        expect(channel.every(Number.isFinite), name).toBe(true);
        expect(peak(channel), name).toBeGreaterThan(0.3);
        expect(peak(channel), name).toBeLessThanOrEqual(1);
      }
    }
  });

  it('loop without a click', () => {
    for (const [name, sound] of Object.entries(LOOPS)) {
      for (const channel of sound) {
        const seam = Math.abs(channel[0]! - channel[channel.length - 1]!);
        expect(seam, name).toBeLessThanOrEqual(peak(Float32Array.from(steps(channel))));
      }
    }
  });

  it('end in silence', () => {
    for (const [name, sound] of Object.entries(SHOTS)) expect(peak(sound[0]!.slice(-60)), name).toBeLessThan(0.03);
  });

  it('give pistons a beat and the jet none', () => {
    for (const kind of ['radial', 'inline', 'twin'] as const) expect(beat(LOOPS[kind]![0]!, 20), kind).toBeGreaterThan(0.4);
    expect(Math.abs(beat(LOOPS.jet![0]!, 20))).toBeLessThan(0.2);
  });
});

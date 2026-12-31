import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { nextShot } from '../src/presentation/audio/cadence';
import { closeLoop, filesOf, LOOP_SECONDS, RECORDED, trimStart } from '../src/presentation/audio/recordings';
import type { ShotName } from '../src/presentation/audio/SoundBank';
import { echo, engineLoop, explosion, gunShot, hitMark, jetLoop, metalHit, RATE, rocketLaunch, servo, smokeRelease, turbineLoop, windLoop, type Sound } from '../src/presentation/audio/synth';

const LOOPS: Record<string, Sound> = { radial: engineLoop('radial'), inline: engineLoop('inline'), twin: engineLoop('twin'), jet: jetLoop(false), afterburner: jetLoop(true), turbine: turbineLoop(), wind: windLoop() };
const SHOTS: Record<string, Sound> = {
  machineGun: gunShot('machineGun', 0),
  cannon: gunShot('cannon', 0),
  gatling: gunShot('gatling', 0),
  explosion: explosion(0),
  echo: echo(),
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

  it('make a cannon deeper than a machine gun', () => {
    /** Share of the energy that a simple low pass at about 150 Hz lets through. */
    const depth = (data: Float32Array): number => {
      let [low, deep, all] = [0, 0, 0];
      for (const x of data) {
        low += (x - low) * 0.029;
        deep += low ** 2;
        all += x ** 2;
      }
      return deep / all;
    };
    expect(depth(SHOTS.cannon![0]!)).toBeGreaterThan(depth(SHOTS.machineGun![0]!) * 1.1);
  });

  it('give pistons a beat and the jet none', () => {
    for (const kind of ['radial', 'inline', 'twin'] as const) expect(beat(LOOPS[kind]![0]!, 20), kind).toBeGreaterThan(0.4);
    expect(Math.abs(beat(LOOPS.jet![0]!, 20))).toBeLessThan(0.2);
  });
});

describe('a burst', () => {
  it('sounds steady although shots are reported picture by picture', () => {
    const played: number[] = [];
    for (let shot = 0; shot < 40; shot++) {
      const reported = Math.ceil((shot / 14) * 60) / 60;
      played.push(nextShot(played.at(-1) ?? -1, 5 + reported, 1 / 14));
    }
    const gaps = played.slice(1).map((at, i) => at - played[i]!);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.002);
  });

  it('starts at once after a pause and never plays in the past', () => {
    expect(nextShot(3, 9, 0.1) - 9).toBeLessThan(0.03);
    for (const previous of [0, 8.95, 8.99, 9.05, 9.5]) expect(nextShot(previous, 9, 0.07)).toBeGreaterThanOrEqual(9);
  });
});

describe('recordings', () => {
  it('are all there, and no file is left over', () => {
    const files = (Object.keys(RECORDED) as ShotName[]).flatMap(filesOf);
    expect(files.filter((file) => !existsSync(`public/sounds/${file}`))).toEqual([]);
    expect(readdirSync('public/sounds').sort()).toEqual([...files].sort());
  });

  it('name their sources', () => {
    const used = [...readFileSync('tools/sounds/cut.py', 'utf8').matchAll(/'(\d{6})'/g)].map(([, id]) => id!);
    const credits = readFileSync('docs/sounds.md', 'utf8');
    expect(used.length).toBeGreaterThan(8);
    for (const id of used) expect(credits).toContain(`/sounds/${id}/`);
  });

  it('start at once', () => {
    const [left, right] = trimStart([Float32Array.of(0, 0, 0, 0.5, 1), Float32Array.of(0, 0, 0.3, 0.2, 0)]);
    expect([...left!]).toEqual([0, 0.5, 1]);
    expect(right!.length).toBe(3);
  });

  it('run on without a seam', () => {
    const rate = 8000;
    // Does not fit into the loop a whole number of times.
    const tone = Float32Array.from({ length: rate * 3.4 }, (_, i) => Math.sin((2 * Math.PI * 100.13 * i) / rate + 0.1));
    const loop = closeLoop([tone], rate)[0]!;
    expect(loop.length).toBe(LOOP_SECONDS * rate);
    expect(Math.abs(loop[0]! - loop.at(-1)!)).toBeLessThan(0.1);
  });
});

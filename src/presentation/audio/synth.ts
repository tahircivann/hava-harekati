import { createRandom, type Random } from '../../domain/shared/random';

/** High enough for everything a gun or an engine does, and a third cheaper than the usual 48000. */
export const RATE = 32000;

/** Left and right, or one channel for sounds that get their place when they are played. */
export type Sound = readonly Float32Array[];

export type EngineKind = 'radial' | 'inline' | 'twin';

const samples = (seconds: number): Float32Array => new Float32Array(Math.round(seconds * RATE));

type Shape = 'lowpass' | 'highpass' | 'bandpass';

/** Second order filter. `loop` lets the end run into the start, so that a loop has no seam. */
const filter = (data: Float32Array, shape: Shape, frequency: number, q = 0.7, loop = false): Float32Array => {
  const w = (2 * Math.PI * Math.min(frequency, RATE * 0.45)) / RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const [b0, b1, b2] = { lowpass: [(1 - cos) / 2, 1 - cos, (1 - cos) / 2], highpass: [(1 + cos) / 2, -1 - cos, (1 + cos) / 2], bandpass: [alpha, 0, -alpha] }[shape] as [number, number, number];
  const out = new Float32Array(data.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  const run = (from: number): void => {
    for (let i = from; i < data.length; i++) {
      const x = data[i]!;
      const y = (b0 * x + b1 * x1 + b2 * x2 + 2 * cos * y1 - (1 - alpha) * y2) / a0;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      out[i] = y;
    }
  };
  if (loop) run(Math.max(0, data.length - RATE / 4));
  run(0);
  return out;
};

const noise = (seconds: number, random: Random): Float32Array => samples(seconds).map(() => random() * 2 - 1);

const mix = (into: Float32Array, from: Float32Array, gain: number, start = 0): void => {
  const offset = Math.round(start * RATE);
  for (let i = 0; i < from.length && i + offset < into.length; i++) into[i + offset]! += from[i]! * gain;
};

const fading = (data: Float32Array, seconds: number, attack = 0): Float32Array =>
  data.map((x, i) => x * Math.exp(-i / RATE / seconds) * (attack > 0 ? Math.min(1, i / RATE / attack) : 1));

/** Overloads like a microphone next to something very loud. Adds the overtones that small speakers need. */
const drive = (data: Float32Array, amount: number): Float32Array => data.map((x) => Math.tanh(x * amount));

/** Same loudness for all of a kind, `peak` at the loudest point. */
const level = (sound: Float32Array[], peak: number): Sound => {
  let most = 1e-6;
  for (const channel of sound) for (const x of channel) most = Math.max(most, Math.abs(x));
  return sound.map((channel) => channel.map((x) => (x * peak) / most));
};

/** A tone that slides down, as air does after a bang. */
const thump = (seconds: number, from: number, to: number, decay: number): Float32Array => {
  let phase = 0;
  return samples(seconds).map((_, i) => {
    const t = i / RATE;
    phase += (2 * Math.PI * (to + (from - to) * Math.exp(-t / (decay * 0.4)))) / RATE;
    return Math.sin(phase) * Math.exp(-t / decay) * Math.min(1, t / 0.001);
  });
};

/** Struck metal: overtones that do not fit together. */
const clang = (seconds: number, base: number, decay: number, random: Random): Float32Array => {
  const out = samples(seconds);
  for (const ratio of [1, 1.58, 2.41, 3.37, 4.9, 6.7]) {
    const w = (2 * Math.PI * base * ratio * (0.95 + random() * 0.1)) / RATE;
    const fade = decay / Math.sqrt(ratio);
    const gain = 1 / ratio ** 0.7;
    for (let i = 0; i < out.length; i++) out[i]! += Math.sin(w * i) * Math.exp(-i / RATE / fade) * gain;
  }
  return out;
};

/** Crank turns per second at which the engine loops are recorded. Four-stroke: every cylinder fires every second turn. */
const CRANK = 40;
const ENGINES: Readonly<Record<EngineKind, { cylinders: number; blades: number; uneven: number; pipes: readonly (readonly [number, number, number])[]; whine: number }>> = {
  // Eighteen big cylinders around one shaft: a deep, rough bellow.
  radial: { cylinders: 18, blades: 3, uneven: 0.5, pipes: [[85, 1.6, 1.5], [170, 1.8, 1.2], [390, 1.5, 0.75], [900, 1.2, 0.35], [2100, 1, 0.12]], whine: 0.05 },
  // A V12 with short open exhausts: smoother, singing, with the supercharger above it.
  inline: { cylinders: 12, blades: 4, uneven: 0.28, pipes: [[120, 2, 1.1], [240, 2.6, 1.3], [520, 2, 0.85], [1150, 1.6, 0.45], [2600, 1.2, 0.2]], whine: 0.13 },
  twin: { cylinders: 12, blades: 3, uneven: 0.36, pipes: [[95, 1.8, 1.4], [205, 2, 1.2], [450, 1.6, 0.7], [1000, 1.4, 0.32], [2200, 1, 0.12]], whine: 0.06 },
};
const ENGINE_SECONDS = 2;

/** One engine firing cylinder by cylinder. No two firings are quite the same, and that is what makes it alive. */
export const engineLoop = (kind: EngineKind): Sound => {
  const { cylinders, blades, uneven, pipes, whine } = ENGINES[kind];
  const random = createRandom(cylinders * 100 + blades);
  const strengths = Array.from({ length: cylinders }, () => 1 + (random() - 0.5) * 2 * uneven);
  const length = ENGINE_SECONDS * RATE;
  const cycles = (ENGINE_SECONDS * CRANK) / 2;
  // Both sides have an own bank of exhausts.
  const banks = [new Float32Array(length), new Float32Array(length)];
  const engines = kind === 'twin' ? 2 : 1;
  for (let engine = 0; engine < engines; engine++) {
    // Two engines never run at quite the same speed. One turn more in the whole loop makes them beat.
    const turns = cycles + engine;
    for (let n = 0; n < turns * cylinders; n++) {
      const cylinder = n % cylinders;
      const at = ((n + (random() - 0.5) * 0.16) / (turns * cylinders)) * length;
      const strength = strengths[(cylinder + engine * 5) % cylinders]! * (0.88 + random() * 0.24);
      const side = engines === 2 ? engine : cylinder % 2;
      for (let i = 0; i < 260; i++) {
        const pulse = strength * Math.exp(-i / 42) * (1 - Math.exp(-i / 5)) * (1 + (random() - 0.5) * 0.9);
        const place = (Math.floor(at) + i + length) % length;
        banks[side]![place]! += pulse;
        banks[1 - side]![place]! += pulse * 0.45;
      }
    }
  }
  const beat = (2 * Math.PI * (CRANK / 2) * blades) / RATE;
  const air = filter(noise(ENGINE_SECONDS, random), 'bandpass', 420, 0.5, true);
  const gear = filter(filter(noise(ENGINE_SECONDS, random), 'bandpass', 2850, 14, true), 'bandpass', 2850, 14, true);
  return level(
    banks.map((bank, side) => {
      const out = new Float32Array(length);
      for (const [frequency, q, gain] of pipes) mix(out, filter(bank, 'bandpass', frequency * (side === 0 ? 1 : 1.04), q, true), gain);
      const body = drive(level([out], 1)[0]!, 1.9);
      return body.map((x, i) => {
        // The propeller slaps the air once per blade.
        const slap = Math.max(0, Math.sin(beat * i)) ** 3;
        return x * (0.8 + 0.3 * slap) + air[(i + side * 977) % length]! * slap * 1.5 + 0.16 * Math.sin(beat * i) + gear[(i + side * 311) % length]! * whine * 14;
      });
    }),
    0.9,
  );
};

/** Jet exhaust: broad roar with a deep floor. With afterburner the air tears and crackles. */
export const jetLoop = (afterburner: boolean): Sound => {
  const random = createRandom(afterburner ? 72 : 71);
  const seconds = 3;
  return level(
    [0, 1].map(() => {
      const white = noise(seconds, random);
      const out = new Float32Array(white.length);
      mix(out, filter(white, 'lowpass', afterburner ? 130 : 180, 0.8, true), afterburner ? 7 : 3.4);
      mix(out, filter(white, 'bandpass', afterburner ? 330 : 480, 0.5, true), afterburner ? 1.8 : 1.4);
      mix(out, filter(white, 'bandpass', 1500, 0.5, true), 0.55);
      mix(out, filter(white, 'highpass', 3600, 0.6, true), 0.13);
      if (!afterburner) return drive(out, 0.7);
      // Steep fronts at random moments.
      const crackle = new Float32Array(white.length);
      for (let n = 0; n < seconds * 260; n++) {
        const at = Math.floor(random() * crackle.length);
        const strength = random() ** 3 * 2.4;
        for (let i = 0; i < 90; i++) crackle[(at + i) % crackle.length]! += strength * (i < 3 ? i / 3 : Math.exp(-i / 16) - 0.12);
      }
      mix(out, filter(crackle, 'bandpass', 900, 0.4, true), 1.5);
      return drive(out, 0.95);
    }),
    0.9,
  );
};

/** The thin whine of the compressor. */
export const turbineLoop = (): Sound => {
  const seconds = 2;
  const random = createRandom(73);
  const hiss = filter(noise(seconds, random), 'bandpass', 4200, 3, true);
  const out = samples(seconds).map((_, i) => {
    const t = i / RATE;
    const wobble = 0.5 * Math.sin(2 * Math.PI * 2 * t) + 0.35 * Math.sin(2 * Math.PI * 5.5 * t);
    // Whole numbers of waves in two seconds, or the loop would click.
    return Math.sin(2 * Math.PI * 2410 * t + wobble) + 0.6 * Math.sin(2 * Math.PI * 3617.5 * t + wobble * 1.4) + 0.3 * Math.sin(2 * Math.PI * 5104 * t) + hiss[i]! * 1.6;
  });
  return level([out], 0.5);
};

/** Air along the canopy, with slow gusts. */
export const windLoop = (): Sound => {
  const seconds = 5;
  const random = createRandom(74);
  return level(
    [0, 1].map((side) => {
      const white = noise(seconds, random);
      const low = filter(white, 'bandpass', 320, 0.5, true);
      const high = filter(white, 'bandpass', 1700, 0.6, true);
      return low.map((x, i) => {
        const t = (2 * Math.PI * i) / low.length;
        const gust = 0.75 + 0.17 * Math.sin(t * 2 + side) + 0.12 * Math.sin(t * 5 + side * 2);
        return x * gust + high[i]! * 0.4 * gust * gust;
      });
    }),
    0.8,
  );
};

export type GunKind = 'machineGun' | 'cannon' | 'gatling';
const GUNS: Readonly<Record<GunKind, { seconds: number; from: number; to: number; boom: number; body: number; crack: number }>> = {
  machineGun: { seconds: 0.4, from: 230, to: 75, boom: 0.032, body: 1500, crack: 1 },
  cannon: { seconds: 0.6, from: 170, to: 48, boom: 0.06, body: 950, crack: 0.8 },
  gatling: { seconds: 0.26, from: 260, to: 95, boom: 0.022, body: 1900, crack: 0.9 },
};

/** One shot: the crack, the blast behind it, the breech and the echo. */
export const gunShot = (kind: GunKind, variant: number): Sound => {
  const { seconds, from, to, boom, body, crack } = GUNS[kind];
  const random = createRandom(200 + variant * 7 + body);
  const tune = 0.94 + random() * 0.12;
  const out = samples(seconds);
  const white = noise(seconds, random);
  mix(out, fading(filter(white, 'highpass', 2600), 0.0045), crack * 0.9);
  mix(out, fading(filter(white, 'bandpass', body * tune, 0.5), boom * 0.8, 0.0006), 3);
  mix(out, fading(filter(white, 'bandpass', body * tune * 0.35, 0.6), boom, 0.001), 3);
  mix(out, thump(seconds, from * tune, to * tune, boom * 0.8), 0.75);
  mix(out, clang(0.07, 1450 * tune, 0.012, random), 0.09, 0.024 + random() * 0.006);
  const loud = drive(out, 2.1);
  mix(loud, fading(filter(white, 'lowpass', 620), seconds * 0.24, 0.03), 0.3);
  return level([fading(loud, seconds)], 0.95);
};

/** Bang, fireball, falling pieces, and the echo from the hills. */
export const explosion = (variant: number): Sound => {
  const seconds = 3.4;
  const random = createRandom(300 + variant);
  const white = noise(seconds, random);
  const out = samples(seconds);
  mix(out, fading(filter(white, 'highpass', 1500), 0.02), 0.8);
  mix(out, thump(seconds, 125, 34, 0.32), 0.9);
  // Small speakers play nothing of the deep part, so the blast needs a middle too.
  mix(out, fading(filter(white, 'bandpass', 900, 0.5), 0.16, 0.001), 2.2);
  mix(out, fading(filter(white, 'bandpass', 330, 0.5), 0.42, 0.002), 5);
  mix(out, fading(filter(white, 'lowpass', 130, 0.8), 0.8, 0.05), 3.2);
  for (let n = 0; n < 46; n++) {
    const at = 0.12 + random() ** 1.7 * 1.7;
    mix(out, fading(filter(noise(0.05, random), 'bandpass', 500 + random() * 2600, 1.2), 0.007 + random() * 0.012), 1.1 * random() * Math.exp(-at), at);
  }
  const loud = drive(out, 1.5);
  const dry = filter(loud, 'lowpass', 480);
  for (const [delay, gain] of [[0.31, 0.3], [0.55, 0.2], [0.93, 0.13]] as const) mix(loud, dry.slice(0, Math.round((seconds - delay) * RATE)), gain, delay);
  const end = loud.length;
  return level([loud.map((x, i) => x * Math.min(1, (end - i) / (RATE * 0.8)))], 0.98);
};

/** Ignition, then the motor running away. */
export const rocketLaunch = (heavy: boolean): Sound => {
  const seconds = heavy ? 1.9 : 1.15;
  const random = createRandom(heavy ? 401 : 402);
  const white = noise(seconds, random);
  const out = samples(seconds);
  mix(out, thump(0.3, 150, 50, 0.07), 1);
  mix(out, fading(filter(white, 'highpass', 1800), 0.03), 0.7);
  mix(out, fading(filter(white, 'bandpass', 760, 0.6), seconds * 0.26, 0.03), 2.6);
  mix(out, fading(filter(white, 'lowpass', 210, 0.8), seconds * 0.32, 0.04), 3.4);
  mix(out, fading(filter(white, 'bandpass', 2900, 0.8), seconds * 0.16, 0.02), 1);
  const end = out.length;
  return level([drive(out, 1.4).map((x, i) => x * Math.min(1, (end - i) / (RATE * 0.25)))], 0.9);
};

/** Bullets through the own skin. */
export const metalHit = (variant: number): Sound => {
  const random = createRandom(500 + variant);
  const out = samples(0.42);
  mix(out, fading(filter(noise(0.42, random), 'bandpass', 2300, 0.7), 0.008), 2.2);
  mix(out, clang(0.42, 330 + random() * 170, 0.07, random), 0.3);
  mix(out, thump(0.42, 240, 110, 0.04), 0.5);
  return level([drive(out, 1.5)], 0.9);
};

/** Tells the shooter that a round has hit something. */
export const hitMark = (): Sound => {
  const random = createRandom(520);
  const out = clang(0.11, 1250, 0.02, random);
  mix(out, fading(filter(noise(0.11, random), 'bandpass', 3000, 1), 0.004), 2);
  return level([out], 0.6);
};

/** Smoke canister: a pop and a long hiss. */
export const smokeRelease = (): Sound => {
  const random = createRandom(530);
  const white = noise(1.7, random);
  const out = samples(1.7);
  mix(out, thump(0.2, 210, 80, 0.03), 0.9);
  mix(out, fading(filter(white, 'bandpass', 1500, 0.5), 0.45, 0.05), 1.3);
  mix(out, fading(filter(white, 'highpass', 4200), 0.3, 0.03), 0.3);
  return level([out], 0.7);
};

/** Electric motor of the flaps. */
export const servo = (): Sound => {
  const random = createRandom(540);
  const rattle = filter(noise(1.25, random), 'bandpass', 1300, 2);
  let phase = 0;
  const out = rattle.map((x, i) => {
    const t = i / RATE;
    phase += (2 * Math.PI * (188 * Math.min(1, 0.4 + t * 5))) / RATE;
    const hum = Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.45 * Math.sin(5 * phase) + 0.25 * Math.sin(9 * phase);
    return (hum * 0.3 + x * (0.7 + 0.5 * Math.sin(phase / 4))) * Math.min(1, t / 0.05, (1.25 - t) / 0.12);
  });
  return level([out], 0.6);
};

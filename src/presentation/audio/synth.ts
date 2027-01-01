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

/** Overloads like a microphone next to something very loud, more on the side of the pressure than of the suction. */
const drive = (data: Float32Array, amount: number, bias = 0): Float32Array => data.map((x) => Math.tanh(x * amount + bias) - Math.tanh(bias));

/** Low pass that closes over time: hot gas sounds sharp for a moment and dull right after. */
const closing = (data: Float32Array, from: number, to: number, seconds: number): Float32Array => {
  let [a, b] = [0, 0];
  return data.map((x, i) => {
    const frequency = to + (from - to) * Math.exp(-i / RATE / seconds);
    const k = 1 - Math.exp((-2 * Math.PI * frequency) / RATE);
    a += (x - a) * k;
    b += (a - b) * k;
    return b;
  });
};

/** Slowly wandering strength around 1, as wind and turbulence have. */
const wander = (length: number, perSecond: number, depth: number, random: Random): Float32Array => {
  const step = RATE / perSecond;
  const marks = Array.from({ length: Math.ceil(length / step) + 2 }, () => 1 + (random() * 2 - 1) * depth);
  return new Float32Array(length).map((_, i) => {
    const at = i / step;
    const t = at % 1;
    const [a, b] = [marks[Math.floor(at)]!, marks[Math.floor(at) + 1]!];
    return a + (b - a) * t * t * (3 - 2 * t);
  });
};

/** The pressure wave of a blast: a steep front, then suction. `width` is the time until the pressure is back to normal. */
const pressure = (width: number): Float32Array =>
  samples(width * 6).map((_, i) => {
    const t = i / RATE;
    return Math.min(1, (t + 0.00004) / 0.00012) * (1 - t / width) * Math.exp((-1.4 * t) / width);
  });

/** A blast together with what comes back from wings, ground and smoke within `spread` seconds, each time softer and duller. */
const blast = (into: Float32Array, at: number, width: number, spread: number, count: number, gain: number, random: Random): void => {
  const waves = [1, 1.5, 2.3, 3.4].map((wider) => pressure(width * wider));
  mix(into, waves[0]!, gain, at);
  for (let n = 0; n < count; n++) {
    const late = random() ** 1.7;
    mix(into, waves[Math.min(3, Math.floor(late * 5))]!, gain * (0.7 - late * 0.45) * (random() < 0.35 ? -1 : 1) * (0.5 + random() * 0.5), at + 0.0007 + late * spread);
  }
};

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
const ENGINE_SECONDS = 3;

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
  const rumble = filter(noise(ENGINE_SECONDS, random), 'lowpass', 95, 0.8, true);
  const gear = filter(filter(noise(ENGINE_SECONDS, random), 'bandpass', 2850, 14, true), 'bandpass', 2850, 14, true);
  return level(
    banks.map((bank, side) => {
      const out = new Float32Array(length);
      for (const [frequency, q, gain] of pipes) mix(out, filter(bank, 'bandpass', frequency * (side === 0 ? 1 : 1.04), q, true), gain);
      const body = drive(level([out], 1)[0]!, 1.9);
      return body.map((x, i) => {
        // The propeller slaps the air once per blade.
        const slap = Math.max(0, Math.sin(beat * i)) ** 3;
        return x * (0.8 + 0.3 * slap) + air[(i + side * 977) % length]! * slap * 1.7 + rumble[(i + side * 613) % length]! * 1.6 + 0.09 * Math.sin(beat * i) + gear[(i + side * 311) % length]! * whine * 14;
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

/** Heavy drops on metal and glass over a steady rush. */
export const rainLoop = (): Sound => {
  const seconds = 4;
  const random = createRandom(91);
  return level(
    [0, 1].map(() => {
      const white = noise(seconds, random);
      const rush = filter(white, 'bandpass', 2600, 0.4, true);
      const dull = filter(white, 'bandpass', 620, 0.6, true);
      const out = rush.map((x, i) => x * 0.55 + dull[i]! * 0.5);
      for (let n = 0; n < 420; n++) {
        const drop = fading(filter(noise(0.016, random), 'bandpass', 900 + random() * 2600, 1.6), 0.003 + random() * 0.003);
        // A drop at the very end would be cut off where the loop starts again.
        mix(out, drop, 0.5 + random() * 1.1, random() * (seconds - 0.02));
      }
      return out;
    }),
    0.7,
  );
};

/** The crack of the nearest part of the bolt, then the rest of it, rolling. */
export const thunder = (variant: number): Sound => {
  const seconds = 6.5;
  const random = createRandom(500 + variant);
  const out = samples(seconds);
  for (let n = 0; n < 4; n++) {
    const at = n * (0.04 + random() * 0.07);
    mix(out, fading(closing(noise(0.9, random), 3600, 260, 0.07), 0.13, 0.003), 2.2 - n * 0.35, at);
  }
  for (let n = 0; n < 7; n++) {
    const at = 0.25 + n * 0.5 + random() * 0.35;
    const roll = filter(filter(noise(2.2, random), 'lowpass', 90 + random() * 60), 'lowpass', 150);
    mix(out, fading(roll, 0.55, 0.16), 6.5 * Math.exp(-n * 0.24) * (0.6 + random() * 0.6), at);
  }
  const loud = filter(drive(out, 1.5, 0.08), 'highpass', 26);
  const end = loud.length;
  return level([loud.map((x, i) => x * Math.min(1, (end - i) / (RATE * 1.6)))], 0.95);
};

export type GunKind = 'machineGun' | 'cannon' | 'gatling';

interface Gun {
  readonly seconds: number;
  /** Width of the pressure wave: the larger the calibre, the deeper the bang. */
  readonly width: number;
  /** Time in which the gas behind the bullet is gone. */
  readonly gas: number;
  /** Lowest note of the airframe that the recoil shakes, Hz. */
  readonly frame: number;
  /** When the barrels fire that one sound stands for, and how unsteadily. */
  readonly rounds: readonly number[];
  readonly loose: number;
}

/** Time between two rounds of the rotary cannon, too fast to count: they join into a growl. */
const ROTARY = 1 / 90;

const GUNS: Readonly<Record<GunKind, Gun>> = {
  // Several guns in the wings that never fire together.
  machineGun: { seconds: 0.42, width: 0.0011, gas: 0.017, frame: 82, rounds: [0, 0.017, 0.038], loose: 0.011 },
  cannon: { seconds: 0.62, width: 0.0027, gas: 0.034, frame: 54, rounds: [0], loose: 0 },
  gatling: { seconds: 0.3, width: 0.0016, gas: 0.009, frame: 96, rounds: [0, 1, 2, 3, 4].map((n) => n * ROTARY), loose: 0.0006 },
};

/** One shot as the pilot hears it: blast, reflections, burning gas, the shaken airframe and the breech. */
export const gunShot = (kind: GunKind, variant: number): Sound => {
  const { seconds, width, gas, frame, rounds, loose } = GUNS[kind];
  const random = createRandom(200 + variant * 7 + Math.round(width * 1e5));
  const out = samples(seconds);
  const body = samples(seconds);
  for (const [n, round] of rounds.entries()) {
    const at = round + (n > 0 ? random() * loose : 0);
    const gain = n === 0 || kind === 'gatling' ? 0.9 + random() * 0.2 : 0.55 + random() * 0.3;
    blast(out, at, width * (0.92 + random() * 0.16), gas * 1.9, 46, gain, random);
    mix(out, fading(closing(noise(gas * 7, random), 9500, 700, gas * 0.9), gas * 1.25, 0.0006), gain * 2.6, at);
    // The crack in front of it.
    mix(out, fading(filter(noise(0.02, random), 'highpass', 2400), 0.0028), gain * 0.7, at);
    // The breech slams a moment later.
    mix(out, fading(filter(noise(0.03, random), 'bandpass', 1700 + random() * 1500, 2.2), 0.005), gain * 0.3, at + 0.012 + random() * 0.01);
    for (const [note, decay, loud] of [[1, 0.05, 1], [1.63, 0.034, 0.7], [2.71, 0.02, 0.45]] as const) {
      mix(body, thump(0.3, frame * note * 1.35, frame * note, decay * (0.85 + random() * 0.3)), gain * loud * 0.3, at);
    }
  }
  mix(out, filter(body, 'lowpass', 420), 1);
  mix(out, fading(filter(noise(seconds, random), 'lowpass', 150, 0.8), gas * 2.6, 0.002), 1.1);
  // Far too loud for any ear or microphone.
  const loud = filter(drive(out, 2.4, 0.2), 'lowpass', 9500, 0.6);
  mix(loud, fading(closing(noise(seconds, random), 2200, 300, 0.07), seconds * 0.2, 0.01), 0.9);
  const end = loud.length;
  return level([filter(loud, 'highpass', 32).map((x, i) => x * Math.min(1, (end - i) / (RATE * 0.12)))], 0.95);
};

/** Bang, burning fuel, a long rumble and falling pieces. */
export const explosion = (variant: number): Sound => {
  const seconds = 4;
  const random = createRandom(300 + variant);
  const out = samples(seconds);
  blast(out, 0, 0.01 + random() * 0.005, 0.16, 110, 0.9, random);
  mix(out, fading(filter(noise(0.2, random), 'highpass', 1200), 0.014), 0.9);
  // The fireball: first sharp, then only a deep roar.
  mix(out, fading(closing(noise(seconds, random), 7500, 210, 0.24), 0.48, 0.002), 5.2);
  // The fuel catches fire a moment later.
  mix(out, fading(closing(noise(1.6, random), 1900, 150, 0.3), 0.42, 0.05), 5.5, 0.07 + random() * 0.05);
  const roll = wander(out.length, 11, 0.6, random);
  mix(out, fading(filter(filter(noise(seconds, random), 'lowpass', 105), 'lowpass', 160), 1, 0.04).map((x, i) => x * roll[i]!), 6);
  for (let n = 0; n < 34; n++) {
    const at = 0.18 + random() ** 1.5 * 1.9;
    mix(out, fading(filter(noise(0.06, random), 'bandpass', 380 + random() * 1700, 0.9), 0.008 + random() * 0.016, 0.001), 0.9 * random() * Math.exp(-at * 1.1), at);
  }
  const loud = filter(drive(out, 2, 0.12), 'highpass', 24);
  const end = loud.length;
  return level([loud.map((x, i) => x * Math.min(1, (end - i) / (RATE * 1.1)))], 0.98);
};

/** Ignition, then the motor running away. */
export const rocketLaunch = (heavy: boolean): Sound => {
  const seconds = heavy ? 1.9 : 1.15;
  const random = createRandom(heavy ? 401 : 402);
  const white = noise(seconds, random);
  const out = samples(seconds);
  mix(out, thump(0.3, 150, 50, 0.07), 1);
  mix(out, fading(filter(white, 'highpass', 1800), 0.03), 0.7);
  blast(out, 0, 0.004, 0.05, 40, 0.8, random);
  const roar = wander(out.length, 24, 0.45, random);
  mix(out, fading(closing(white, 5200, 480, seconds * 0.3), seconds * 0.28, 0.02).map((x, i) => x * roar[i]!), 3.2);
  mix(out, fading(filter(white, 'lowpass', 210, 0.8), seconds * 0.32, 0.04), 3.4);
  mix(out, fading(filter(white, 'bandpass', 2900, 0.8), seconds * 0.14, 0.02), 0.6);
  const end = out.length;
  return level([drive(out, 1.4).map((x, i) => x * Math.min(1, (end - i) / (RATE * 0.25)))], 0.9);
};

/** Bullets through the own skin: a hard knock, torn sheet metal and little of a ring. */
export const metalHit = (variant: number): Sound => {
  const random = createRandom(500 + variant);
  const out = samples(0.42);
  blast(out, 0, 0.0016, 0.02, 30, 1, random);
  mix(out, fading(closing(noise(0.42, random), 6000, 700, 0.03), 0.03), 1.6);
  mix(out, clang(0.42, 240 + random() * 130, 0.045, random), 0.22);
  mix(out, thump(0.42, 190, 85, 0.05), 0.6);
  return level([drive(out, 1.6, 0.1)], 0.9);
};

/** Tells the shooter that a round has hit something: a dull knock on metal, not a bell. */
export const hitMark = (): Sound => {
  const random = createRandom(520);
  const out = clang(0.13, 610, 0.011, random).map((x) => x * 0.5);
  blast(out, 0, 0.0009, 0.012, 16, 0.9, random);
  mix(out, fading(filter(noise(0.13, random), 'bandpass', 1900, 0.8), 0.009), 1.6);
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

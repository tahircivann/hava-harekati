import type { AircraftFrame } from '../../application/Frame';
import { clamp, lerp } from '../../domain/shared/math';
import type { LoopName, SoundBank } from './SoundBank';

type Model = AircraftFrame['model'];

const ENGINE: Readonly<Record<Model, 'radial' | 'inline' | 'twin' | 'jet'>> = {
  kestrel: 'radial',
  shrike: 'radial',
  swift: 'inline',
  spitfire: 'inline',
  bf109: 'inline',
  heron: 'twin',
  pelican: 'twin',
  f16: 'jet',
  kaan: 'jet',
};
/** The same engine at another pitch still sounds like another aircraft. */
const PITCH: Readonly<Record<Model, number>> = { kestrel: 0.9, shrike: 1.04, swift: 1.05, spitfire: 0.96, bf109: 0.87, heron: 0.92, pelican: 0.8, f16: 1, kaan: 0.88 };

interface Loop {
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
}

export interface EngineState {
  /** 0..1 */
  readonly throttle: number;
  readonly speed: number;
  readonly boosting: boolean;
  readonly volume: number;
  /** Change of pitch from the movement towards or away from the listener. */
  readonly doppler: number;
  /** -1 left .. 1 right */
  readonly pan: number;
  /** Highest frequency that still gets through the air, Hz. */
  readonly clarity: number;
}

/** The running engine of one aircraft. */
export class EngineVoice {
  private readonly loops = new Map<LoopName, Loop>();
  private readonly tone: BiquadFilterNode;
  private readonly place: StereoPannerNode;
  private readonly out: GainNode;
  private readonly mood = Math.random() * 100;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly bank: SoundBank,
    output: AudioNode,
    readonly model: Model,
  ) {
    this.tone = context.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = 0.4;
    this.place = context.createStereoPanner();
    this.out = context.createGain();
    this.out.gain.value = 0;
    this.tone.connect(this.place).connect(this.out).connect(output);
  }

  set({ throttle, speed, boosting, volume, doppler, pan, clarity }: EngineState): void {
    const now = this.context.currentTime;
    const boost = boosting ? 1 : 0;
    // No engine runs perfectly evenly, and it keeps the ear from noticing the loop.
    const uneven = 1 + 0.005 * Math.sin(now * 1.7 + this.mood) + 0.003 * Math.sin(now * 4.3 + this.mood * 3);
    const pitch = PITCH[this.model] * doppler * uneven;
    this.out.gain.setTargetAtTime(volume, now, 0.12);
    this.place.pan.setTargetAtTime(clamp(pan, -1, 1), now, 0.05);
    if (ENGINE[this.model] === 'jet') {
      this.run('jet', (0.8 + throttle * 0.28) * pitch, 0.42 + throttle * 0.3);
      this.run('turbine', (0.72 + throttle * 0.36) * pitch, 0.04);
      this.run('afterburner', pitch, boost * 0.75);
      this.tone.frequency.setTargetAtTime(Math.min(clarity, 2600 + throttle * 4200 + boost * 5000), now, 0.2);
      return;
    }
    // A constant speed propeller: throttle changes the sound more than the pitch, speed only a little.
    this.run(ENGINE[this.model] as LoopName, (lerp(0.62, 0.98, throttle) + clamp(speed / 100, 0, 1.6) * 0.1 + boost * 0.1) * pitch, 0.5 + throttle * 0.3 + boost * 0.16);
    this.tone.frequency.setTargetAtTime(Math.min(clarity, 700 + throttle * 2600 + boost * 2600), now, 0.15);
  }

  /** Fades out and frees everything. */
  stop(): void {
    const now = this.context.currentTime;
    this.out.gain.setTargetAtTime(0, now, 0.12);
    for (const { source } of this.loops.values()) source.stop(now + 0.8);
    setTimeout(() => this.out.disconnect(), 1000);
  }

  private run(name: LoopName, rate: number, volume: number): void {
    let loop = this.loops.get(name);
    if (!loop) {
      const buffer = this.bank.get(name);
      if (!buffer) return;
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const gain = this.context.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(this.tone);
      // Anywhere in the loop, so that two of a kind do not march in step.
      source.start(0, Math.random() * buffer.duration);
      loop = { source, gain };
      this.loops.set(name, loop);
    }
    const now = this.context.currentTime;
    loop.source.playbackRate.setTargetAtTime(rate, now, 0.14);
    loop.gain.gain.setTargetAtTime(volume, now, 0.14);
  }
}

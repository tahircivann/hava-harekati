import type { Frame } from '../../application/Frame';
import type { GameEvent } from '../../domain/shared/events';
import { distance, type Vec3 } from '../../domain/shared/math';

const HEARING = 1100;

/** All sounds are synthesised on the fly, so there are no audio files to load or license. */
export class SoundSystem {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private engine: { low: OscillatorNode; high: OscillatorNode; filter: BiquadFilterNode; gain: GainNode; wind: GainNode } | null = null;
  private jet: { roar: BiquadFilterNode; thrust: GainNode; whistle: OscillatorNode; turbine: GainNode } | null = null;
  private lastTick = 0;
  private flaps = 0;
  private flapsMoving = false;
  private locked = false;
  private lastWarning = 0;

  constructor(private volume: number) {}

  /** Browsers only allow sound after a click. Safe to call on every click. */
  unlock(): void {
    if (this.context) {
      void this.context.resume();
      return;
    }
    const context = new AudioContext();
    this.context = context;
    this.master = context.createGain();
    this.master.gain.value = this.volume;
    const limiter = context.createDynamicsCompressor();
    this.master.connect(limiter).connect(context.destination);
    this.noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    this.engine = this.startEngine(context, this.master);
    this.jet = this.startJet(context, this.master);
  }

  setVolume(volume: number): void {
    this.volume = volume;
    if (this.master && this.context) this.master.gain.setTargetAtTime(volume, this.context.currentTime, 0.05);
  }

  play(events: readonly GameEvent[], ownId: string, listener: Vec3): void {
    if (!this.context) return;
    for (const event of events) {
      switch (event.type) {
        case 'gunFired':
          if (event.by === ownId) this.burst(0.07, 1500, 0.8, 0.26);
          else this.burst(0.09, 700, 0.8, 0.2 * this.nearness(event.origin, listener));
          break;
        case 'bombReleased':
          if (event.by === ownId) this.tone(900, 260, 0.9, 0.05, 'sine');
          break;
        case 'bombExploded':
          this.burst(1.6, 190, 0.6, 1.3 * this.nearness(event.position, listener));
          break;
        case 'rocketFired':
          // Plain rockets leave in quick succession, so each one is shorter and softer.
          this.burst(event.at === null ? 0.55 : 1.1, 900, 0.7, (event.at === null ? 0.6 : 1) * (event.by === ownId ? 0.7 : 0.8 * this.nearness(event.origin, listener)));
          break;
        case 'rocketExploded':
          this.burst(1.1, 260, 0.6, 1.1 * this.nearness(event.position, listener));
          break;
        case 'smokeLaid':
          this.burst(1.4, 1100, 0.5, event.by === ownId ? 0.35 : 0.3 * this.nearness(event.position, listener));
          break;
        case 'aircraftDestroyed':
          this.burst(1.2, 320, 0.6, 1.1 * this.nearness(event.position, listener));
          break;
        case 'structureDestroyed':
          this.burst(2.2, 140, 0.6, 1.5 * this.nearness(event.position, listener));
          break;
        case 'aircraftHit':
          if (event.id === ownId) this.burst(0.12, 420, 3, 0.8);
          else if (event.by === ownId) this.tick(2100);
          break;
        case 'structureHit':
          if (event.by === ownId) this.tick(1500);
          break;
        case 'objectiveCompleted':
          this.chime([523, 659, 784]);
          break;
        case 'resupplied':
          this.chime([392, 523]);
          break;
        case 'reinforcements':
          this.chime([440, 349]);
          break;
        case 'missionEnded':
          this.chime(event.outcome === 'completed' ? [523, 659, 784, 1047] : [392, 330, 262, 196]);
          break;
        default:
          break;
      }
    }
  }

  /** Engine note and wind of the own aircraft. */
  hum(frame: Frame, muted: boolean): void {
    if (!this.context || !this.engine || !this.jet) return;
    const now = this.context.currentTime;
    const own = frame.own;
    const flying = !muted && own?.aircraft.alive;
    const flaps = own?.aircraft.surfaces.flaps ?? 0;
    // The motor of the flaps whirrs once when they start to move.
    const travel = Math.abs(flaps - this.flaps) > 0.004;
    if (flying && travel && !this.flapsMoving) this.tone(flaps > this.flaps ? 150 : 210, flaps > this.flaps ? 210 : 150, 1.1, 0.035, 'sawtooth');
    this.flapsMoving = travel;
    this.flaps = flaps;
    const locked = own?.lock?.progress === 1;
    if (flying && locked && !this.locked) this.tone(1250, 1250, 0.35, 0.07, 'square');
    this.locked = locked;
    // The closer the rocket, the faster the warning.
    const threat = own?.threat ?? null;
    if (flying && threat !== null && now - this.lastWarning > Math.min(0.45, 0.1 + threat / 2200)) {
      this.lastWarning = now;
      this.tone(980, 760, 0.09, 0.1, 'square');
    }
    const jet = own?.aircraft.model === 'f16';
    const effort = own ? own.aircraft.speed / 100 + own.throttle * 0.35 + (own.aircraft.boosting ? 0.35 : 0) : 0;
    const { low, high, filter, gain, wind } = this.engine;
    low.frequency.setTargetAtTime(34 + effort * 30, now, 0.12);
    high.frequency.setTargetAtTime(68.7 + effort * 61, now, 0.12);
    filter.frequency.setTargetAtTime(260 + effort * 480, now, 0.12);
    gain.gain.setTargetAtTime(flying && !jet ? 0.15 : 0, now, 0.15);
    wind.gain.setTargetAtTime(flying ? Math.min(0.11, (own.aircraft.speed / 140) ** 2 * 0.09) : 0, now, 0.2);
    const { roar, thrust, whistle, turbine } = this.jet;
    const power = own?.throttle ?? 0;
    const afterburner = own?.aircraft.boosting ? 1 : 0;
    roar.frequency.setTargetAtTime(260 + power * 420 + afterburner * 500, now, 0.25);
    thrust.gain.setTargetAtTime(flying && jet ? 0.28 + power * 0.22 + afterburner * 0.22 : 0, now, 0.2);
    whistle.frequency.setTargetAtTime(1500 + power * 900 + afterburner * 250, now, 0.5);
    turbine.gain.setTargetAtTime(flying && jet ? 0.009 : 0, now, 0.2);
  }

  /** No beat of a propeller: a broad roar, and the thin whistle of the turbine above it. */
  private startJet(context: AudioContext, output: AudioNode): NonNullable<SoundSystem['jet']> {
    const air = context.createBufferSource();
    air.buffer = this.noise;
    air.loop = true;
    const roar = context.createBiquadFilter();
    roar.type = 'lowpass';
    roar.Q.value = 0.4;
    const thrust = context.createGain();
    thrust.gain.value = 0;
    air.connect(roar).connect(thrust).connect(output);
    air.start();
    const whistle = context.createOscillator();
    whistle.type = 'sine';
    const turbine = context.createGain();
    turbine.gain.value = 0;
    whistle.connect(turbine).connect(output);
    whistle.start();
    return { roar, thrust, whistle, turbine };
  }

  private startEngine(context: AudioContext, output: AudioNode): NonNullable<SoundSystem['engine']> {
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 2;
    const gain = context.createGain();
    gain.gain.value = 0;
    const low = context.createOscillator();
    low.type = 'sawtooth';
    const high = context.createOscillator();
    high.type = 'square';
    const soften = context.createGain();
    soften.gain.value = 0.4;
    low.connect(filter);
    high.connect(soften).connect(filter);
    filter.connect(gain).connect(output);
    low.start();
    high.start();

    const air = context.createBufferSource();
    air.buffer = this.noise;
    air.loop = true;
    const band = context.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 620;
    band.Q.value = 0.5;
    const wind = context.createGain();
    wind.gain.value = 0;
    air.connect(band).connect(wind).connect(output);
    air.start();
    return { low, high, filter, gain, wind };
  }

  private nearness(at: Vec3, listener: Vec3): number {
    return Math.max(0, 1 - distance(at, listener) / HEARING) ** 2;
  }

  private burst(seconds: number, frequency: number, q: number, volume: number): void {
    const { context, master, noise } = this;
    if (!context || !master || volume < 0.01) return;
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = seconds > 0.5 ? 'lowpass' : 'bandpass';
    filter.frequency.setValueAtTime(frequency * 2, context.currentTime);
    filter.frequency.exponentialRampToValueAtTime(frequency, context.currentTime + seconds * 0.5);
    filter.Q.value = q;
    const gain = context.createGain();
    gain.gain.setValueAtTime(volume, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + seconds);
    source.connect(filter).connect(gain).connect(master);
    source.start(context.currentTime, Math.random());
    source.stop(context.currentTime + seconds);
  }

  /** Confirms a hit. Limited in rate, or a long burst becomes one long beep. */
  private tick(frequency: number): void {
    const now = this.context?.currentTime ?? 0;
    if (now - this.lastTick < 0.05) return;
    this.lastTick = now;
    this.tone(frequency, frequency * 0.7, 0.05, 0.09, 'triangle');
  }

  private chime(notes: readonly number[]): void {
    notes.forEach((note, i) => this.tone(note, note, 0.35, 0.11, 'triangle', i * 0.13));
  }

  private tone(from: number, to: number, seconds: number, volume: number, type: OscillatorType, delay = 0): void {
    const { context, master } = this;
    if (!context || !master) return;
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + seconds);
    const gain = context.createGain();
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + seconds);
    oscillator.connect(gain).connect(master);
    oscillator.start(start);
    oscillator.stop(start + seconds);
  }
}

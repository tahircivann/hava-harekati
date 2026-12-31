import type { AircraftFrame, Frame } from '../../application/Frame';
import { AIRCRAFT_SPECS } from '../../domain/aircraft/AircraftSpec';
import type { GameEvent } from '../../domain/shared/events';
import { clamp, distance, dot, lerp, scale, subtract, ZERO, type Vec3 } from '../../domain/shared/math';
import { nextShot } from './cadence';
import { EngineVoice } from './EngineVoice';
import { SoundBank, type ShotName } from './SoundBank';
import { echo, RATE } from './synth';

/** Where the player listens from: the camera. */
export interface Listener {
  readonly position: Vec3;
  readonly right: Vec3;
}

const SPEED_OF_SOUND = 340;
/** Metres at which a sound has half its volume, and at which it is gone. */
const GUN = { half: 90, reach: 1100 };
const BANG = { half: 190, reach: 3200 };
const ENGINE = { half: 70, reach: 650 };
/** Other aircraft whose engines are heard at the same time. */
const NEIGHBOURS = 2;
/** More sounds at once than this only make mud, and phones stutter. */
const MOST_SHOTS = 26;
/** Share of the volume that is left while a friend talks. */
const DUCKED = 0.35;
/** How strongly the landscape answers. Things that are not in here are not loud enough. */
const ECHO: Readonly<Partial<Record<ShotName, number>>> = { machineGun: 1, cannon: 1.3, gatling: 1, explosion: 1.3, rocket: 0.7, missile: 0.8 };
/** Height in metres above which little of an echo comes back, and how much that is. */
const ECHO_HEIGHT = 900;
const ECHO_HIGH = 0.35;
/** Leaves everything below `knee` alone and bends the rest so that it never reaches 1. */
const CEILING_INPUT = 2;
const CEILING = Float32Array.from({ length: 2049 }, (_, i) => {
  const x = (i / 1024 - 1) * CEILING_INPUT;
  const knee = 0.7;
  const over = Math.abs(x) - knee;
  return over <= 0 ? x : Math.sign(x) * (knee + (0.98 - knee) * Math.tanh(over / (0.98 - knee)));
});
/** Shots per second of the guns on the ground. */
const FLAK_RATE = 4;

const GUNS: Readonly<Partial<Record<AircraftFrame['model'], ShotName>>> = { spitfire: 'cannon', bf109: 'cannon', heron: 'cannon', f16: 'gatling', kaan: 'gatling' };

/** Turns what happens into sound: recordings (recordings.ts) for guns, engines and explosions, computed sounds (synth.ts) for the rest. */
export class SoundSystem {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private ears: BiquadFilterNode | null = null;
  private bank: SoundBank | null = null;
  private landscape: GainNode | null = null;
  /** When the last shot of everybody who fires was played. */
  private readonly bursts = new Map<string, number>();
  private wind: { source: AudioBufferSourceNode; tone: BiquadFilterNode; gain: GainNode } | null = null;
  private own: EngineVoice | null = null;
  private readonly neighbours = new Map<string, EngineVoice>();
  private models = new Map<string, AircraftFrame['model']>();
  private playing = 0;
  private lastMark = 0;
  private flaps = 0;
  private flapsMoving = false;
  private locked = false;
  private lastWarning = 0;
  private ducked = false;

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
    this.ears = context.createBiquadFilter();
    this.ears.type = 'lowpass';
    this.ears.frequency.value = 18000;
    this.ears.Q.value = 0.3;
    // Holds back the engine for a moment when something explodes.
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -16;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.22;
    this.master.connect(this.ears).connect(limiter);
    // The first moment of a bang slips through the limiter. Bend it instead of cutting it off, which would rattle.
    const half = context.createGain();
    half.gain.value = 1 / CEILING_INPUT;
    const ceiling = context.createWaveShaper();
    ceiling.curve = CEILING;
    limiter.connect(half).connect(ceiling).connect(context.destination);
    this.bank = new SoundBank(context);
    this.landscape = context.createGain();
    const convolver = context.createConvolver();
    this.landscape.connect(convolver).connect(this.master);
    // Takes a moment to compute, which the click that started all this should not have to wait for.
    setTimeout(() => (convolver.buffer = echoBuffer(context)), 200);
  }

  setVolume(volume: number): void {
    this.volume = volume;
    this.level();
  }

  /** Quieter while a friend talks. */
  duck(on: boolean): void {
    this.ducked = on;
    this.level();
  }

  private level(): void {
    if (this.master && this.context) this.master.gain.setTargetAtTime(this.volume * (this.ducked ? DUCKED : 1), this.context.currentTime, 0.08);
  }

  play(events: readonly GameEvent[], ownId: string, listener: Listener): void {
    if (!this.context) return;
    for (const event of events) {
      switch (event.type) {
        case 'gunFired': {
          const model = this.models.get(event.by);
          const gun = model ? (GUNS[model] ?? 'machineGun') : 'cannon';
          const now = this.context.currentTime;
          const at = nextShot(this.bursts.get(event.by) ?? 0, now, 1 / (model ? AIRCRAFT_SPECS[model].gun.roundsPerSecond : FLAK_RATE));
          this.bursts.set(event.by, at);
          if (event.by === ownId) this.shot(gun, gun === 'cannon' ? 0.62 : 0.5, 1, 0, 16000, at - now);
          else this.shotFrom(gun, 0.8, event.origin, listener, GUN, 1, at - now);
          break;
        }
        case 'bombReleased':
          if (event.by === ownId) this.shot('servo', 0.2, 1.6);
          break;
        case 'bombExploded':
          this.shotFrom('explosion', 1.5, event.position, listener, BANG, 0.8);
          break;
        case 'rocketFired': {
          // Plain rockets leave in quick succession, so each one is shorter and softer.
          const rocket = event.at === null ? 'rocket' : 'missile';
          if (event.by === ownId) this.shot(rocket, event.at === null ? 0.55 : 0.8);
          else this.shotFrom(rocket, 0.9, event.origin, listener, GUN);
          break;
        }
        case 'rocketExploded':
          this.shotFrom('explosion', 1.1, event.position, listener, BANG, 1.2);
          break;
        case 'smokeLaid':
          if (event.by === ownId) this.shot('smoke', 0.4);
          else this.shotFrom('smoke', 0.4, event.position, listener, GUN);
          break;
        case 'aircraftDestroyed':
          this.shotFrom('explosion', event.id === ownId ? 1.4 : 1.3, event.position, listener, BANG);
          break;
        case 'structureDestroyed':
          this.shotFrom('explosion', 1.8, event.position, listener, BANG, 0.7);
          break;
        case 'aircraftHit':
          if (event.id === ownId) this.shot('metal', 0.65);
          else if (event.by === ownId) this.mark(1.1);
          break;
        case 'structureHit':
          if (event.by === ownId) this.mark(0.8);
          break;
        case 'objectiveCompleted':
          this.chime([523, 659, 784]);
          break;
        case 'resupplied':
          this.chime([392, 523]);
          break;
        case 'nemesisFound':
          if (event.victim === ownId) this.chime([349, 330, 247]);
          break;
        case 'revengeTaken':
        case 'bountyClaimed':
          if (event.by === ownId) this.chime([523, 659, 784]);
          break;
        case 'streakReached':
          this.chime(event.by === ownId ? [392, 523, 659] : [440, 349]);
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

  /** Everything that runs on: engines, wind and warnings. `strain` 0..1 is the blood missing in the pilot's head. */
  hum(frame: Frame, muted: boolean, listener: Listener, strain: number): void {
    const { context, bank, master } = this;
    if (!context || !bank || !master) return;
    const now = context.currentTime;
    const own = frame.own?.aircraft.alive && !muted ? frame.own : null;
    this.models = new Map(frame.aircraft.map(({ id, model }) => [id, model]));
    this.ears?.frequency.setTargetAtTime(own ? 18000 * (1 - strain) ** 3 + 700 : 18000, now, 0.15);

    if (this.own && this.own.model !== own?.aircraft.model) {
      this.own.stop();
      this.own = null;
    }
    if (own) {
      this.own ??= new EngineVoice(context, bank, master, own.aircraft.model);
      this.own.set({ throttle: own.throttle, speed: own.aircraft.speed, boosting: own.aircraft.boosting, volume: 0.5, doppler: 1, pan: 0, clarity: 16000 });
    }
    this.landscape?.gain.setTargetAtTime(lerp(1, ECHO_HIGH, clamp(listener.position.y / ECHO_HEIGHT, 0, 1)), now, 0.3);
    this.hearNeighbours(frame, muted, listener);
    this.blow(own?.aircraft ?? null, now);
    this.warn(own, now);
  }

  /** The nearest other engines. Their pitch falls as they pass. */
  private hearNeighbours(frame: Frame, muted: boolean, listener: Listener): void {
    const { context, bank, master } = this;
    if (!context || !bank || !master) return;
    const ownId = frame.own?.aircraft.id;
    const near = muted
      ? []
      : frame.aircraft
          .filter(({ alive, id }) => alive && id !== ownId)
          .map((aircraft) => ({ aircraft, gap: distance(aircraft.position, listener.position) }))
          .filter(({ gap }) => gap < ENGINE.reach)
          .sort((a, b) => a.gap - b.gap)
          .slice(0, NEIGHBOURS);
    for (const [id, voice] of this.neighbours) {
      if (near.some(({ aircraft }) => aircraft.id === id && aircraft.model === voice.model)) continue;
      voice.stop();
      this.neighbours.delete(id);
    }
    const drift = frame.own?.aircraft.velocity ?? ZERO;
    for (const { aircraft, gap } of near) {
      let voice = this.neighbours.get(aircraft.id);
      if (!voice) this.neighbours.set(aircraft.id, (voice = new EngineVoice(context, bank, master, aircraft.model)));
      const away = scale(subtract(aircraft.position, listener.position), 1 / Math.max(1, gap));
      const parting = dot(subtract(aircraft.velocity, drift), away);
      voice.set({
        throttle: 0.85,
        speed: aircraft.speed,
        boosting: aircraft.boosting,
        volume: 0.7 * loudness(gap, ENGINE),
        doppler: clamp(SPEED_OF_SOUND / (SPEED_OF_SOUND + parting), 0.65, 1.6),
        pan: dot(away, listener.right) * 0.8,
        clarity: clarity(gap),
      });
    }
  }

  private blow(own: AircraftFrame | null, now: number): void {
    const { context, bank, master } = this;
    if (!context || !bank || !master) return;
    if (!this.wind) {
      const buffer = bank.get('wind');
      if (!buffer) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const tone = context.createBiquadFilter();
      tone.type = 'lowpass';
      const gain = context.createGain();
      gain.gain.value = 0;
      source.connect(tone).connect(gain).connect(master);
      source.start();
      this.wind = { source, tone, gain };
    }
    // Speed makes it louder and sharper, and so does pulling: the air tears off the wings.
    const rush = own ? (own.speed / 140) ** 2 : 0;
    const tearing = own ? clamp((Math.abs(own.load) - 3) / 5, 0, 1) : 0;
    this.wind.gain.gain.setTargetAtTime(Math.min(0.42, rush * 0.22 + tearing * 0.2), now, 0.15);
    this.wind.tone.frequency.setTargetAtTime(600 + rush * 2600 + tearing * 1500, now, 0.15);
  }

  private warn(own: Frame['own'], now: number): void {
    const flaps = own?.aircraft.surfaces.flaps ?? 0;
    // The motor of the flaps whirrs once when they start to move.
    const travel = Math.abs(flaps - this.flaps) > 0.004;
    if (own && travel && !this.flapsMoving) this.shot('servo', 0.16, flaps > this.flaps ? 1 : 1.18);
    this.flapsMoving = travel;
    this.flaps = flaps;
    const locked = own?.lock?.progress === 1;
    if (locked && !this.locked) this.tone(1250, 1250, 0.4, 0.09, 'sine');
    this.locked = locked;
    // The closer the rocket, the faster the warning.
    const threat = own?.threat ?? null;
    if (threat !== null && now - this.lastWarning > Math.min(0.45, 0.1 + threat / 2200)) {
      this.lastWarning = now;
      this.tone(1020, 900, 0.09, 0.16, 'triangle');
    }
  }

  /** Something at a place: quieter, duller and later the farther away it is. */
  private shotFrom(name: ShotName, volume: number, at: Vec3, { position, right }: Listener, range: typeof GUN, rate = 1, delay = 0): void {
    const gap = distance(at, position);
    const pan = gap > 1 ? (dot(subtract(at, position), right) / gap) * 0.8 : 0;
    this.shot(name, volume * loudness(gap, range), rate, pan, clarity(gap), delay + gap / SPEED_OF_SOUND);
  }

  private shot(name: ShotName, volume: number, rate = 1, pan = 0, highest = 16000, delay = 0): void {
    const { context, master, bank } = this;
    const buffer = bank?.get(name);
    if (!context || !master || !buffer || volume < 0.012 || (this.playing >= MOST_SHOTS && volume < 0.5)) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate * (0.98 + Math.random() * 0.04);
    const gain = context.createGain();
    gain.gain.value = volume * (0.9 + Math.random() * 0.2);
    let end: AudioNode = source.connect(gain);
    if (highest < 12000) {
      const air = context.createBiquadFilter();
      air.type = 'lowpass';
      air.frequency.value = highest;
      end = end.connect(air);
    }
    if (pan !== 0) {
      const place = context.createStereoPanner();
      place.pan.value = pan;
      end = end.connect(place);
    }
    end.connect(master);
    const answer = ECHO[name];
    if (answer && this.landscape) {
      const send = context.createGain();
      send.gain.value = answer;
      end.connect(send).connect(this.landscape);
      end = send;
    }
    this.playing += 1;
    source.onended = () => {
      this.playing -= 1;
      gain.disconnect();
      end.disconnect();
    };
    source.start(context.currentTime + delay);
  }

  /** Confirms a hit. Limited in rate, or a long burst becomes one long rattle. */
  private mark(rate: number): void {
    const now = this.context?.currentTime ?? 0;
    if (now - this.lastMark < 0.05) return;
    this.lastMark = now;
    this.shot('mark', 0.4, rate);
  }

  private chime(notes: readonly number[]): void {
    notes.forEach((note, i) => {
      // Two voices a little apart, low and with a soft start: a horn far away rather than a game machine.
      this.tone(note / 2, note / 2, 0.9, 0.085, 'triangle', i * 0.16, 0.05);
      this.tone(note / 2 + 1.3, note / 2 + 1.3, 0.9, 0.06, 'sine', i * 0.16, 0.05);
    });
  }

  private tone(from: number, to: number, seconds: number, volume: number, type: OscillatorType, delay = 0, attack = 0.006): void {
    const { context, master } = this;
    if (!context || !master) return;
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + seconds);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + attack);
    gain.gain.exponentialRampToValueAtTime(0.001, start + seconds);
    oscillator.connect(gain).connect(master);
    oscillator.start(start);
    oscillator.stop(start + seconds);
  }
}

const loudness = (gap: number, { half, reach }: typeof GUN): number => (half / (half + gap)) * clamp((reach - gap) / (reach * 0.3), 0, 1);

/** A convolver only takes the rate of the context. The echo has no high notes, so straight lines between its samples will do. */
const echoBuffer = (context: BaseAudioContext): AudioBuffer => {
  const channels = echo();
  const step = RATE / context.sampleRate;
  const buffer = context.createBuffer(channels.length, Math.floor((channels[0]!.length - 1) / step), context.sampleRate);
  channels.forEach((channel, c) => {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const at = Math.floor(i * step);
      data[i] = lerp(channel[at]!, channel[at + 1]!, i * step - at);
    }
  });
  return buffer;
};

/** Air swallows the high notes first. */
const clarity = (gap: number): number => 350 + 15000 * Math.exp(-gap / 330);

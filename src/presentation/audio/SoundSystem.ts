import type { AircraftFrame, Frame } from '../../application/Frame';
import { AIRCRAFT_SPECS } from '../../domain/aircraft/AircraftSpec';
import type { GameEvent } from '../../domain/shared/events';
import { clamp, distance, dot, scale, subtract, ZERO, type Vec3 } from '../../domain/shared/math';
import { nextShot } from './cadence';
import { EngineVoice } from './EngineVoice';
import { SoundBank, type ShotName } from './SoundBank';

/** Where the player listens from: the camera. */
export interface Listener {
  readonly position: Vec3;
  readonly right: Vec3;
}

const SPEED_OF_SOUND = 340;
/** An explosion is heard sooner than in nature, or nobody would feel that flash and bang belong together. */
const SPEED_OF_BANG = 1500;
/** Metres at which a sound has half its volume, and at which it is gone. */
const GUN = { half: 90, reach: 1100 };
const BANG = { half: 280, reach: 3200 };
/** Far away it still rolls. */
const THUNDER = { half: 1500, reach: 6000 };
const THUNDER_DELAY = 0.3;
const ENGINE = { half: 70, reach: 650 };
/** Other aircraft whose engines are heard at the same time. */
const NEIGHBOURS = 2;
/** More sounds at once than this only make mud, and phones stutter. */
const MOST_SHOTS = 26;
/** Share of the volume that is left while a friend talks. */
const DUCKED = 0.35;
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

interface Loop {
  readonly tone: BiquadFilterNode;
  readonly gain: GainNode;
}

/** Turns what happens into sound. All sounds are computed when the game starts (see synth.ts), so there are no audio files to load or license. */
export class SoundSystem {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private ears: BiquadFilterNode | null = null;
  private bank: SoundBank | null = null;
  /** When the last shot of everybody who fires was played. */
  private readonly bursts = new Map<string, number>();
  private wind: Loop | null = null;
  private rain: Loop | null = null;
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
          const gun = event.gunner ? 'machineGun' : model ? (GUNS[model] ?? 'machineGun') : 'cannon';
          const { gunner, gun: pilotsGun } = AIRCRAFT_SPECS[model ?? 'kestrel'];
          const rate = !model ? FLAK_RATE : ((event.gunner && gunner) || pilotsGun).roundsPerSecond;
          const shooter = event.gunner ? `${event.by} gunner` : event.by;
          const now = this.context.currentTime;
          const at = nextShot(this.bursts.get(shooter) ?? 0, now, 1 / rate);
          this.bursts.set(shooter, at);
          if (event.by === ownId) this.shot(gun, event.gunner ? 0.42 : gun === 'cannon' ? 0.8 : 0.62, 1, 0, 16000, at - now);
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
        case 'killRewarded':
          // Not on top of the fanfare for a run.
          if (event.id === ownId && !events.some((other) => other.type === 'streakReached' && other.by === ownId)) this.chime([392, 523]);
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

  /** Everything that runs on: engines, wind, rain and warnings. `strain` 0..1 is the blood missing in the pilot's head. */
  hum(frame: Frame, muted: boolean, listener: Listener, strain: number, rainfall: number): void {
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
    this.hearNeighbours(frame, muted, listener);
    this.blow(own?.aircraft ?? null, now);
    this.patter(muted ? 0 : rainfall, now);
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

  /** Silent at first. Null until the sound has been computed. */
  private startLoop(name: 'wind' | 'rain'): Loop | null {
    const { context, master } = this;
    const buffer = this.bank?.get(name);
    if (!context || !master || !buffer) return null;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const tone = context.createBiquadFilter();
    tone.type = 'lowpass';
    const gain = context.createGain();
    gain.gain.value = 0;
    source.connect(tone).connect(gain).connect(master);
    source.start();
    return { tone, gain };
  }

  /** Lightning at these places, heard later the farther away it is. */
  thunder(places: readonly Vec3[], listener: Listener): void {
    for (const place of places) this.shotFrom('thunder', 1.3, place, listener, THUNDER, 1, THUNDER_DELAY);
  }

  /** Rain on the canopy. */
  private patter(share: number, now: number): void {
    if (share > 0) this.rain ??= this.startLoop('rain');
    if (!this.rain) return;
    this.rain.gain.gain.setTargetAtTime(share * 0.2, now, 0.3);
    this.rain.tone.frequency.setTargetAtTime(5200, now, 0.3);
  }

  private blow(own: AircraftFrame | null, now: number): void {
    this.wind ??= this.startLoop('wind');
    if (!this.wind) return;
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
    this.shot(name, volume * loudness(gap, range), rate, pan, clarity(gap), delay + gap / (range === GUN ? SPEED_OF_SOUND : SPEED_OF_BANG));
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

/** Air swallows the high notes first. */
const clarity = (gap: number): number => 350 + 15000 * Math.exp(-gap / 330);

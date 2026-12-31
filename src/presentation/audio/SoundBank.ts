import { loadRecording, RECORDED } from './recordings';
import { engineLoop, explosion, gunShot, hitMark, jetLoop, metalHit, RATE, rocketLaunch, servo, smokeRelease, turbineLoop, windLoop, type EngineKind, type GunKind, type Sound } from './synth';

export type LoopName = EngineKind | 'jet' | 'afterburner' | 'turbine' | 'wind';
export type ShotName = GunKind | 'explosion' | 'missile' | 'rocket' | 'metal' | 'mark' | 'smoke' | 'servo';

const variants = (count: number, make: (variant: number) => Sound): (() => Sound)[] => Array.from({ length: count }, (_, i) => () => make(i));

/** How to compute each sound. For the recorded ones this is only the way out when a file does not arrive. */
const RECIPES: Readonly<Record<LoopName | ShotName, (() => Sound)[]>> = {
  wind: [windLoop],
  radial: [() => engineLoop('radial')],
  inline: [() => engineLoop('inline')],
  twin: [() => engineLoop('twin')],
  jet: [() => jetLoop(false)],
  turbine: [turbineLoop],
  afterburner: [() => jetLoop(true)],
  machineGun: variants(6, (i) => gunShot('machineGun', i)),
  cannon: variants(6, (i) => gunShot('cannon', i)),
  gatling: variants(6, (i) => gunShot('gatling', i)),
  mark: [hitMark],
  metal: variants(3, metalHit),
  rocket: [() => rocketLaunch(false)],
  missile: [() => rocketLaunch(true)],
  explosion: variants(3, explosion),
  smoke: [smokeRelease],
  servo: [servo],
};

/** Gets all sounds ready after the first click, a piece at a time so that the game does not stop for it. */
export class SoundBank {
  private readonly buffers = new Map<string, AudioBuffer[]>();
  private readonly jobs: (() => void)[] = [];
  private busy = false;

  constructor(private readonly context: BaseAudioContext) {
    for (const name of Object.keys(RECIPES) as (LoopName | ShotName)[]) {
      if (!RECORDED[name]) this.compute(name);
      // Without the recording the computed sound has to do.
      else loadRecording(context, name).then((buffers) => this.buffers.set(name, buffers), () => this.compute(name));
    }
  }

  /** Undefined until it is ready. */
  get(name: LoopName | ShotName): AudioBuffer | undefined {
    const buffers = this.buffers.get(name);
    return buffers?.[Math.floor(Math.random() * buffers.length)];
  }

  private compute(name: LoopName | ShotName): void {
    this.jobs.push(...RECIPES[name].map((recipe) => () => this.keep(name, recipe())));
    if (this.busy) return;
    this.busy = true;
    const next = (): void => {
      this.jobs.shift()?.();
      this.busy = this.jobs.length > 0;
      if (this.busy) setTimeout(next, 8);
    };
    setTimeout(next, 0);
  }

  private keep(name: string, sound: Sound): void {
    const buffer = this.context.createBuffer(sound.length, sound[0]!.length, RATE);
    sound.forEach((channel, i) => buffer.getChannelData(i).set(channel));
    this.buffers.set(name, [...(this.buffers.get(name) ?? []), buffer]);
  }
}

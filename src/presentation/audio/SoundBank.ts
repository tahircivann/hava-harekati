import { engineLoop, explosion, gunShot, hitMark, jetLoop, metalHit, rainLoop, RATE, rocketLaunch, servo, smokeRelease, thunder, turbineLoop, windLoop, type EngineKind, type GunKind, type Sound } from './synth';

export type LoopName = EngineKind | 'jet' | 'afterburner' | 'turbine' | 'wind' | 'rain';
export type ShotName = GunKind | 'explosion' | 'missile' | 'rocket' | 'metal' | 'mark' | 'smoke' | 'servo' | 'thunder';

const variants = (count: number, make: (variant: number) => Sound): (() => Sound)[] => Array.from({ length: count }, (_, i) => () => make(i));

/** In the order in which a player gets to hear them. */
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
  rain: [rainLoop],
  thunder: variants(2, thunder),
};

/** Computes all sounds once after the first click, a piece at a time so that the game does not stop for it. */
export class SoundBank {
  private readonly buffers = new Map<string, AudioBuffer[]>();

  constructor(private readonly context: BaseAudioContext) {
    const jobs = Object.entries(RECIPES).flatMap(([name, recipes]) => recipes.map((recipe) => () => this.keep(name, recipe())));
    const next = (): void => {
      jobs.shift()?.();
      if (jobs.length > 0) setTimeout(next, 8);
    };
    setTimeout(next, 0);
  }

  /** Undefined until it has been computed. */
  get(name: LoopName | ShotName): AudioBuffer | undefined {
    const buffers = this.buffers.get(name);
    return buffers?.[Math.floor(Math.random() * buffers.length)];
  }

  private keep(name: string, sound: Sound): void {
    const buffer = this.context.createBuffer(sound.length, sound[0]!.length, RATE);
    sound.forEach((channel, i) => buffer.getChannelData(i).set(channel));
    this.buffers.set(name, [...(this.buffers.get(name) ?? []), buffer]);
  }
}

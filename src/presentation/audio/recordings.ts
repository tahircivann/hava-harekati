import type { LoopName, ShotName } from './SoundBank';

/** Recorded sounds and in how many versions they exist: public/sounds/<name><number>.mp3, cut by tools/sounds/cut.py. */
export const RECORDED: Readonly<Partial<Record<LoopName | ShotName, number>>> = {
  machineGun: 6,
  cannon: 3,
  gatling: 8,
  explosion: 3,
  missile: 1,
  rocket: 1,
  metal: 4,
  mark: 3,
  radial: 1,
  inline: 1,
  twin: 1,
  jet: 1,
  turbine: 1,
  afterburner: 1,
};
const LOOPS: ReadonlySet<string> = new Set<LoopName>(['radial', 'inline', 'twin', 'jet', 'turbine', 'afterburner']);

/** Must match LOOP and SEAM in tools/sounds/cut.py. */
export const LOOP_SECONDS = 3;
export const SEAM_SECONDS = 0.25;
/** What counts as silence. */
const QUIET = 0.004;

export const filesOf = (name: LoopName | ShotName): string[] => {
  const count = RECORDED[name] ?? 0;
  return count === 1 ? [`${name}.mp3`] : Array.from({ length: count }, (_, i) => `${name}${i + 1}.mp3`);
};

/** All versions of a recorded sound. Fails if one of them does not arrive. */
export const loadRecording = (context: BaseAudioContext, name: LoopName | ShotName): Promise<AudioBuffer[]> =>
  Promise.all(
    filesOf(name).map(async (file) => {
      const answer = await fetch(`${import.meta.env.BASE_URL}sounds/${file}`);
      if (!answer.ok) throw new Error(`${file}: ${answer.status}`);
      const decoded = await context.decodeAudioData(await answer.arrayBuffer());
      const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i));
      const cut = LOOPS.has(name) ? closeLoop(channels, decoded.sampleRate) : trimStart(channels);
      const buffer = context.createBuffer(cut.length, cut[0]!.length, decoded.sampleRate);
      cut.forEach((channel, i) => buffer.getChannelData(i).set(channel));
      return buffer;
    }),
  );

/** MP3 puts a moment of silence in front, and not every browser takes it away again. A gun must not wait for it. */
export const trimStart = (channels: readonly Float32Array[]): Float32Array[] => {
  const starts = channels.map((channel) => channel.findIndex((x) => Math.abs(x) > QUIET)).filter((at) => at >= 0);
  const start = starts.length > 0 ? Math.min(...starts) : 0;
  return channels.map((channel) => channel.slice(start));
};

/** Blends what comes after the end of the loop into its start, so that it runs on without a seam. */
export const closeLoop = (channels: readonly Float32Array[], rate: number): Float32Array[] =>
  trimStart(channels).map((channel) => {
    const seam = Math.round(SEAM_SECONDS * rate);
    const length = Math.min(Math.round(LOOP_SECONDS * rate), channel.length - seam);
    const loop = channel.slice(0, length);
    for (let i = 0; i < seam; i++) {
      const turn = ((i / seam) * Math.PI) / 2;
      loop[i] = channel[i]! * Math.sin(turn) + channel[length + i]! * Math.cos(turn);
    }
    return loop;
  });

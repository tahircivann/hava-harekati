/** Loudness (root mean square, 0..1) from which on somebody speaks. Breathing and the room are quieter. */
const LOUD = 0.018;
/** ms. Short gaps between words do not count as silence. */
const GAP = 700;

/** Tells from the loudness of an open microphone whether somebody speaks. Call it again and again with the time in ms. */
export const createSpeechGate = (): ((loudness: number, now: number) => boolean) => {
  let lastLoud = -Infinity;
  return (loudness, now) => {
    if (loudness >= LOUD) lastLoud = now;
    return now - lastLoud < GAP;
  };
};

export const loudnessOf = (samples: Float32Array): number => Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);

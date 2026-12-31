/** Shots are played this much later, so that the next one can come in time even if its picture is late. */
const HEADROOM = 0.02;

/**
 * When to play the next shot of a burst. Shots are reported picture by picture, which makes a burst
 * stumble. A gun does not: it fires at steady intervals of `period` seconds.
 */
export const nextShot = (previous: number, now: number, period: number): number => {
  const due = previous + period;
  // Too late, or so early that it belongs to no rhythm: a new burst.
  return due < now || due > now + HEADROOM + period ? now + HEADROOM : due;
};

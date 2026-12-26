import Ticker from './ticker.worker?worker&inline';

/** Calls `draw` for every visible frame and `advance` alone while the tab is in the background. */
export const startGameLoop = (advance: (seconds: number) => void, draw: (seconds: number) => void): void => {
  let last = performance.now();
  const elapsed = (): number => {
    const now = performance.now();
    const seconds = (now - last) / 1000;
    last = now;
    return seconds;
  };

  const onFrame = (): void => {
    requestAnimationFrame(onFrame);
    const seconds = elapsed();
    advance(seconds);
    draw(Math.min(seconds, 0.1));
  };
  requestAnimationFrame(onFrame);

  const ticker = new Ticker();
  ticker.onmessage = () => {
    if (document.hidden) advance(elapsed());
  };
};

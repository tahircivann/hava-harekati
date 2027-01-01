import type { GameEvent } from '../domain/shared/events';

/** For so long one sees the own aircraft fall, then the picture goes over to whoever shot it down. */
const FALL_SECONDS = 1;

/** Knows who shot the player down, until the next aircraft is ready. */
export class Downfall {
  private by: string | null = null;
  private age = 0;

  /** Whom to show now. Nobody after a crash. */
  get culprit(): string | null {
    return this.age >= FALL_SECONDS ? this.by : null;
  }

  reset(): void {
    this.by = null;
    this.age = 0;
  }

  /** Time of the battle, which also passes while a slow device draws nothing. */
  step(seconds: number): void {
    this.age += seconds;
  }

  observe(events: readonly GameEvent[], ownId: string): void {
    for (const event of events) {
      if (event.type === 'playerLaunched' && event.id === ownId) this.reset();
      if (event.type !== 'aircraftDestroyed' || event.id !== ownId) continue;
      this.reset();
      if (event.by !== ownId) this.by = event.by;
    }
  }
}

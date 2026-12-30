import type { AircraftFrame, Frame } from '../../application/Frame';
import type { Vec3 } from '../../domain/shared/math';

/** Seconds the radar remembers an enemy that has slipped behind a mountain. */
const MEMORY = 5;
/** After this long without any enemy in sight the radar gives everybody away, or nobody would find each other. */
const LONELY = 14;

export interface Sighting {
  readonly position: Vec3;
  readonly yaw: number;
  /** 0..1, how fresh it is. */
  readonly strength: number;
}

/** What the pilot knows about enemies that cannot be seen all the time. */
export class Sightings {
  private readonly last = new Map<string, { position: Vec3; yaw: number; age: number }>();
  private alone = 0;

  update(frame: Frame, dt: number): void {
    const own = frame.own?.aircraft;
    this.alone += dt;
    for (const entry of this.last.values()) entry.age += dt;
    for (const other of frame.aircraft) {
      if (other.id === own?.id || other.faction === own?.faction) continue;
      if (!other.alive) this.last.delete(other.id);
      else if (!other.concealed) {
        this.last.set(other.id, { position: other.position, yaw: other.attitude.yaw, age: 0 });
        this.alone = 0;
      }
    }
  }

  of(enemy: AircraftFrame): Sighting | null {
    const entry = this.last.get(enemy.id);
    if (entry && entry.age === 0) return { ...entry, strength: 1 };
    if (this.alone > LONELY) return { position: enemy.position, yaw: enemy.attitude.yaw, strength: 0.6 };
    return entry && entry.age < MEMORY ? { ...entry, strength: 0.6 * (1 - entry.age / MEMORY) } : null;
  }
}

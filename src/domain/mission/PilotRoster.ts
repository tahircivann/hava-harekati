import type { Team } from '../shared/Faction';

export interface PilotRecord {
  readonly id: string;
  readonly callsign: string;
  /** Null unless this is a team battle. */
  readonly team: Team | null;
  /** Score in a dogfight or team battle. */
  readonly points: number;
  readonly kills: number;
  readonly structures: number;
  readonly losses: number;
  /** Seconds until relaunch, or null while flying or grounded. */
  readonly relaunchIn: number | null;
  /** No spare aircraft left for this pilot. */
  readonly grounded: boolean;
}

const RELAUNCH_SECONDS = 3.5;

/** Who is flying the mission, what they achieved and when they get their next aircraft. */
export class PilotRoster {
  private readonly records = new Map<string, PilotRecord>();

  /** `spares` null means unlimited. */
  constructor(private sparesLeft: number | null) {}

  get spares(): number | null {
    return this.sparesLeft;
  }
  get pilots(): readonly PilotRecord[] {
    return [...this.records.values()];
  }
  get size(): number {
    return this.records.size;
  }
  get allGrounded(): boolean {
    return this.records.size > 0 && this.pilots.every((pilot) => pilot.grounded);
  }

  has(id: string): boolean {
    return this.records.has(id);
  }

  enlist(id: string, callsign: string, team: Team | null = null): void {
    this.records.set(id, {
      id,
      callsign,
      team,
      points: 0,
      kills: 0,
      structures: 0,
      losses: 0,
      relaunchIn: null,
      grounded: false,
    });
  }

  discharge(id: string): void {
    this.records.delete(id);
  }

  teamOf(id: string): Team | null {
    return this.records.get(id)?.team ?? null;
  }

  pointsOf(id: string): number {
    return this.records.get(id)?.points ?? 0;
  }

  creditKill(id: string): void {
    this.update(id, (r) => ({ kills: r.kills + 1 }));
  }

  addPoints(id: string, points: number): void {
    this.update(id, (r) => ({ points: r.points + points }));
  }

  creditStructure(id: string): void {
    this.update(id, (r) => ({ structures: r.structures + 1 }));
  }

  reportLoss(id: string): void {
    if (!this.has(id)) return;
    const grounded = this.sparesLeft === 0;
    if (this.sparesLeft !== null && this.sparesLeft > 0) this.sparesLeft -= 1;
    this.update(id, (r) => ({
      losses: r.losses + 1,
      grounded,
      relaunchIn: grounded ? null : RELAUNCH_SECONDS,
    }));
  }

  /** Counts down and returns the pilots whose next aircraft is ready now. */
  step(dt: number): string[] {
    const ready: string[] = [];
    for (const record of this.records.values()) {
      if (record.relaunchIn === null) continue;
      const relaunchIn = record.relaunchIn - dt;
      if (relaunchIn <= 0) ready.push(record.id);
      this.update(record.id, () => ({ relaunchIn: relaunchIn > 0 ? relaunchIn : null }));
    }
    return ready;
  }

  private update(id: string, change: (record: PilotRecord) => Partial<PilotRecord>): void {
    const record = this.records.get(id);
    if (record) this.records.set(id, { ...record, ...change(record) });
  }
}

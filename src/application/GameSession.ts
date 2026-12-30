import type { ControlInput } from '../domain/flight/ControlInput';
import type { MissionDefinition } from '../domain/mission/MissionDefinition';
import type { GameEvent } from '../domain/shared/events';
import type { Frame } from './Frame';

/** One flown mission as seen from one machine. Solo, host and guest play through the same interface. */
export interface GameSession {
  readonly definition: MissionDefinition;
  readonly pilotId: string;
  /** Advances by real time. Runs as many fixed simulation steps as fit. */
  advance(seconds: number, input: ControlInput): void;
  frame(): Frame;
  /** Events since the last call, oldest first. */
  drainEvents(): GameEvent[];
  dispose(): void;
  /** How well the host can be reached. Only guests have one. */
  readonly link?: Link;
}

export interface Link {
  /** Seconds until the host's answer to an input is here. */
  readonly delay: number;
  /** Seconds since the last word from the host. */
  readonly silence: number;
}

/** Longest stretch simulated at once, so a stalled tab does not freeze while catching up. */
export const MAX_CATCH_UP = 0.25;

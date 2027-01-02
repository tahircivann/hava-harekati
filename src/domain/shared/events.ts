import type { Reward } from '../mission/rewards';
import type { Vec3 } from './math';

export type ImpactSurface = 'aircraft' | 'structure' | 'ground' | 'water' | 'air';

/** Things that happened in the battle that sound, effects, HUD or remote players care about. */
export type GameEvent =
  /** `gunner`: fired by the back seat and not by the pilot. */
  | { readonly type: 'gunFired'; readonly by: string; readonly origin: Vec3; readonly velocity: Vec3; readonly gunner?: boolean }
  | { readonly type: 'bulletImpact'; readonly position: Vec3; readonly surface: ImpactSurface }
  | { readonly type: 'bombReleased'; readonly by: string; readonly origin: Vec3; readonly velocity: Vec3 }
  | { readonly type: 'bombExploded'; readonly position: Vec3; readonly onWater: boolean }
  | { readonly type: 'rocketFired'; readonly by: string; readonly at: string | null; readonly origin: Vec3 }
  | { readonly type: 'rocketExploded'; readonly position: Vec3; readonly surface: ImpactSurface }
  | { readonly type: 'smokeLaid'; readonly by: string; readonly position: Vec3 }
  | { readonly type: 'aircraftHit'; readonly id: string; readonly by: string }
  | { readonly type: 'aircraftDestroyed'; readonly id: string; readonly by: string | null; readonly position: Vec3 }
  | { readonly type: 'structureHit'; readonly id: string; readonly by: string }
  | { readonly type: 'structureDestroyed'; readonly id: string; readonly by: string | null; readonly position: Vec3 }
  | { readonly type: 'playerLaunched'; readonly id: string }
  | { readonly type: 'resupplied'; readonly id: string }
  /** Repaired and rearmed in the air for a kill. */
  | ({ readonly type: 'killRewarded'; readonly id: string } & Reward)
  /** Continues in another aircraft without having lost the last one. */
  | { readonly type: 'aircraftChanged'; readonly id: string }
  /** Shot this pilot down so often in a row that it has become personal. */
  | { readonly type: 'nemesisFound'; readonly nemesis: string; readonly victim: string }
  | { readonly type: 'revengeTaken'; readonly by: string; readonly on: string; readonly points: number }
  /** `kills` in one life, so there is a price on the pilot's head. */
  | { readonly type: 'streakReached'; readonly by: string; readonly kills: number }
  | { readonly type: 'bountyClaimed'; readonly by: string; readonly on: string; readonly kills: number; readonly points: number }
  | { readonly type: 'objectiveStarted'; readonly label: string }
  | { readonly type: 'objectiveCompleted'; readonly label: string }
  | { readonly type: 'reinforcements'; readonly text: string }
  | { readonly type: 'missionEnded'; readonly outcome: 'completed' | 'failed' };

export type EmitEvent = (event: GameEvent) => void;

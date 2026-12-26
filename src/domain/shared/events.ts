import type { Vec3 } from './math';

export type ImpactSurface = 'aircraft' | 'structure' | 'ground' | 'water';

/** Things that happened in the battle that sound, effects, HUD or remote players care about. */
export type GameEvent =
  | { readonly type: 'gunFired'; readonly by: string; readonly origin: Vec3; readonly velocity: Vec3 }
  | { readonly type: 'bulletImpact'; readonly position: Vec3; readonly surface: ImpactSurface }
  | { readonly type: 'bombReleased'; readonly by: string; readonly origin: Vec3; readonly velocity: Vec3 }
  | { readonly type: 'bombExploded'; readonly position: Vec3; readonly onWater: boolean }
  | { readonly type: 'aircraftHit'; readonly id: string; readonly by: string }
  | { readonly type: 'aircraftDestroyed'; readonly id: string; readonly by: string | null; readonly position: Vec3 }
  | { readonly type: 'structureHit'; readonly id: string; readonly by: string }
  | { readonly type: 'structureDestroyed'; readonly id: string; readonly by: string | null; readonly position: Vec3 }
  | { readonly type: 'playerLaunched'; readonly id: string }
  | { readonly type: 'resupplied'; readonly id: string }
  | { readonly type: 'objectiveStarted'; readonly label: string }
  | { readonly type: 'objectiveCompleted'; readonly label: string }
  | { readonly type: 'reinforcements'; readonly text: string }
  | { readonly type: 'missionEnded'; readonly outcome: 'completed' | 'failed' };

export type EmitEvent = (event: GameEvent) => void;

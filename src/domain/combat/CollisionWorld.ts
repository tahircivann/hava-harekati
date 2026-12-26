import type { ImpactSurface } from '../shared/events';
import type { Attitude, Vec3 } from '../shared/math';

export interface Hit {
  readonly surface: ImpactSurface;
  /** Id of the aircraft or structure, or null for ground and water. */
  readonly id: string | null;
  readonly point: Vec3;
}

/** Spatial queries the combat rules need. Implemented with Rapier in the infrastructure layer. */
export interface CollisionWorld {
  placeAircraft(id: string, hull: Vec3, position: Vec3, attitude: Attitude): void;
  placeStructure(id: string, hull: Vec3, position: Vec3, yaw: number): void;
  remove(id: string): void;
  /** Makes placements since the last call visible to queries. */
  refresh(): void;
  /** First thing on the way from `from` to `to`, passing through everything `ignores` accepts. */
  castSegment(from: Vec3, to: Vec3, ignores?: (id: string) => boolean): Hit | null;
  /** Everything the placed aircraft currently overlaps. */
  contactsOf(aircraftId: string): Hit[];
  dispose(): void;
}

import RAPIER from '@dimforge/rapier3d-compat';
import type { CollisionWorld, Hit } from '../../domain/combat/CollisionWorld';
import type { ImpactSurface } from '../../domain/shared/events';
import { add, addScaled, distance, rotateByAttitude, scale, subtract, vec3, type Attitude, type Vec3 } from '../../domain/shared/math';
import type { Terrain } from '../../domain/world/Terrain';

interface Placed {
  readonly surface: ImpactSurface;
  readonly id: string | null;
}

let ready: Promise<void> | null = null;
/** Loads the WebAssembly module. Must finish before the first world is created. */
export const loadRapier = (): Promise<void> => (ready ??= RAPIER.init());

const attitudeToQuaternion = ({ yaw, pitch, bank }: Attitude): RAPIER.Quaternion => {
  const [cy, sy] = [Math.cos(yaw / 2), Math.sin(yaw / 2)];
  const [cx, sx] = [Math.cos(pitch / 2), Math.sin(pitch / 2)];
  const [cz, sz] = [Math.cos(bank / 2), Math.sin(bank / 2)];
  return new RAPIER.Quaternion(
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  );
};

/** Middle, nose, tail, wing tips and corners of a hull, as shares of its half extents. */
const HULL_POINTS: readonly Vec3[] = [
  ...[-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => vec3(x, y, z)))),
  ...[vec3(0, 0, 0), vec3(1, 0, 0), vec3(-1, 0, 0), vec3(0, 0, 1), vec3(0, 0, -1)],
];

/**
 * Collision queries backed by Rapier. Movement is arcade style and lives in the domain; Rapier
 * answers what a bullet, bomb or hull touches, against exact terrain and rotated boxes.
 */
export class RapierCollisionWorld implements CollisionWorld {
  private readonly world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  private readonly colliders = new Map<string, RAPIER.Collider>();
  private readonly placed = new Map<number, Placed>();
  private readonly attitudes = new Map<string, Attitude>();
  /** Ground and sea. Shots ask Rapier for them, hulls do not. */
  private readonly surfaces = new Set<number>();

  constructor(private readonly terrain: Terrain) {
    const n = terrain.segments;
    // Rapier stores heights column by column.
    const heights = new Float32Array(terrain.heights.length);
    for (let row = 0; row <= n; row++) {
      for (let column = 0; column <= n; column++) {
        heights[column * (n + 1) + row] = terrain.heights[row * (n + 1) + column] ?? 0;
      }
    }
    const land = RAPIER.ColliderDesc.heightfield(n, n, heights, new RAPIER.Vector3(terrain.size, 1, terrain.size));
    this.placeSurface(land, 'ground');

    const sea = RAPIER.ColliderDesc.cuboid(terrain.size * 2, 10, terrain.size * 2).setTranslation(0, -10, 0);
    this.placeSurface(sea, 'water');

    for (const { x, y, z, yaw, width, height, depth } of terrain.blocks) {
      const block = RAPIER.ColliderDesc.cuboid(width / 2, height / 2, depth / 2)
        .setTranslation(x, y + height / 2, z)
        .setRotation(attitudeToQuaternion({ yaw, pitch: 0, bank: 0 }));
      this.placed.set(this.world.createCollider(block).handle, { surface: 'ground', id: null });
    }
    this.refresh();
  }

  placeAircraft(id: string, hull: Vec3, position: Vec3, attitude: Attitude): void {
    this.attitudes.set(id, attitude);
    this.place(id, 'aircraft', hull, position, attitudeToQuaternion(attitude));
  }

  placeStructure(id: string, hull: Vec3, position: Vec3, yaw: number): void {
    // Structures are positioned by their base.
    const centre = vec3(position.x, position.y + hull.y, position.z);
    this.place(id, 'structure', hull, centre, attitudeToQuaternion({ yaw, pitch: 0, bank: 0 }));
  }

  remove(id: string): void {
    const collider = this.colliders.get(id);
    if (!collider) return;
    this.placed.delete(collider.handle);
    this.colliders.delete(id);
    this.attitudes.delete(id);
    this.world.removeCollider(collider, false);
  }

  refresh(): void {
    this.world.step();
  }

  castSegment(from: Vec3, to: Vec3, ignores?: (id: string) => boolean): Hit | null {
    const reach = distance(from, to);
    if (reach < 1e-6) return null;
    const direction = scale(subtract(to, from), 1 / reach);
    const hit = this.world.castRay(
      new RAPIER.Ray(from, direction),
      reach,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (collider) => {
        const id = this.placed.get(collider.handle)?.id;
        return !id || !ignores?.(id);
      },
    );
    const target = hit && this.placed.get(hit.collider.handle);
    return target ? { ...target, point: addScaled(from, direction, hit.timeOfImpact) } : null;
  }

  contactsOf(aircraftId: string): Hit[] {
    const collider = this.colliders.get(aircraftId);
    const hull = collider?.halfExtents();
    if (!collider || !hull) return [];
    const contacts: Hit[] = [];
    const point = collider.translation();
    // The hit box is generous for bullets; flying past things uses a slimmer one.
    const slim = new RAPIER.Cuboid(hull.x * 0.7, hull.y * 0.6, hull.z * 0.8);
    this.world.intersectionsWithShape(
      point,
      collider.rotation(),
      slim,
      (other) => {
        const target = this.surfaces.has(other.handle) ? undefined : this.placed.get(other.handle);
        if (target) contacts.push({ ...target, point: vec3(point.x, point.y, point.z) });
        return true;
      },
      undefined,
      undefined,
      collider,
    );
    const attitude = this.attitudes.get(aircraftId);
    const surface = attitude && this.surfaceUnder(slim.halfExtents, point, attitude);
    if (surface) contacts.push({ surface, id: null, point: vec3(point.x, point.y, point.z) });
    return contacts;
  }

  /**
   * What the hull has sunk into. Rapier's height field is a thin sheet, and it misses most boxes that
   * go through steep parts of it. Here everything below the surface is solid.
   */
  private surfaceUnder(half: RAPIER.Vector, centre: RAPIER.Vector, attitude: Attitude): ImpactSurface | null {
    for (const { x, y, z } of HULL_POINTS) {
      const at = add(centre, rotateByAttitude(attitude, vec3(x * half.x, y * half.y, z * half.z)));
      const ground = this.terrain.heightAt(at.x, at.z);
      if (at.y < Math.max(0, ground)) return ground < 0 ? 'water' : 'ground';
    }
    return null;
  }

  private placeSurface(shape: RAPIER.ColliderDesc, surface: ImpactSurface): void {
    const { handle } = this.world.createCollider(shape);
    this.placed.set(handle, { surface, id: null });
    this.surfaces.add(handle);
  }

  dispose(): void {
    this.world.free();
  }

  private place(id: string, surface: ImpactSurface, hull: Vec3, position: Vec3, rotation: RAPIER.Quaternion): void {
    let collider = this.colliders.get(id);
    if (!collider) {
      collider = this.world.createCollider(RAPIER.ColliderDesc.cuboid(hull.x, hull.y, hull.z));
      this.colliders.set(id, collider);
      this.placed.set(collider.handle, { surface, id });
    }
    collider.setTranslation(position);
    collider.setRotation(rotation);
  }
}

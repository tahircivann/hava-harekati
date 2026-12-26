import RAPIER from '@dimforge/rapier3d-compat';
import type { CollisionWorld, Hit } from '../../domain/combat/CollisionWorld';
import type { ImpactSurface } from '../../domain/shared/events';
import { addScaled, distance, scale, subtract, vec3, type Attitude, type Vec3 } from '../../domain/shared/math';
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

/**
 * Collision queries backed by Rapier. Movement is arcade style and lives in the domain; Rapier
 * answers what a bullet, bomb or hull touches, against exact terrain and rotated boxes.
 */
export class RapierCollisionWorld implements CollisionWorld {
  private readonly world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  private readonly colliders = new Map<string, RAPIER.Collider>();
  private readonly placed = new Map<number, Placed>();

  constructor(terrain: Terrain) {
    const n = terrain.segments;
    // Rapier stores heights column by column.
    const heights = new Float32Array(terrain.heights.length);
    for (let row = 0; row <= n; row++) {
      for (let column = 0; column <= n; column++) {
        heights[column * (n + 1) + row] = terrain.heights[row * (n + 1) + column] ?? 0;
      }
    }
    const land = RAPIER.ColliderDesc.heightfield(n, n, heights, new RAPIER.Vector3(terrain.size, 1, terrain.size));
    this.placed.set(this.world.createCollider(land).handle, { surface: 'ground', id: null });

    const sea = RAPIER.ColliderDesc.cuboid(terrain.size * 2, 10, terrain.size * 2).setTranslation(0, -10, 0);
    this.placed.set(this.world.createCollider(sea).handle, { surface: 'water', id: null });

    for (const { x, y, z, yaw, width, height, depth } of terrain.blocks) {
      const block = RAPIER.ColliderDesc.cuboid(width / 2, height / 2, depth / 2)
        .setTranslation(x, y + height / 2, z)
        .setRotation(attitudeToQuaternion({ yaw, pitch: 0, bank: 0 }));
      this.placed.set(this.world.createCollider(block).handle, { surface: 'ground', id: null });
    }
    this.refresh();
  }

  placeAircraft(id: string, hull: Vec3, position: Vec3, attitude: Attitude): void {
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
        const target = this.placed.get(other.handle);
        if (target) contacts.push({ ...target, point: vec3(point.x, point.y, point.z) });
        return true;
      },
      undefined,
      undefined,
      collider,
    );
    return contacts;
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

import { MeshStandardMaterial, Vector3, Vector4, type BufferGeometry, type IUniform, type Texture } from 'three';
import type { AircraftFrame } from '../../application/Frame';
import type { GameEvent } from '../../domain/shared/events';
import { clamp, distance, dot, rotateByAttitude, subtract, vec3, type Vec3 } from '../../domain/shared/math';
import { createRandom } from '../../domain/shared/random';
import type { Markings } from './Markings';
import { receiveShade } from './Shade';
import { MAX_HITS, paintSkin } from './skinShader';

/** Set by the renderer before the first aircraft appears. */
export const skinDetail = { fine: true };

/** What the skin has to know about a model. */
export interface Hull {
  /** Places spread evenly over the painted skin. */
  readonly places: readonly Vector3[];
  /** Where soot starts: xyz, and 1 in w if the other side has the same. */
  readonly exhaust: Vector4;
  readonly guns: Vector4;
  /** Half extents of the hit box. */
  readonly box: Vec3;
}

/** Radius of a hit in metres. */
const BULLET = 0.6;
const ROCKET = 1.5;
/** Hits this close to each other are one place that grows. */
const SAME_PLACE = 0.5;
/** How little the way through the hit box counts when looking for the skin that was hit. */
const INWARDS = 0.02;
/** Share of the health that may go without a known hit before a place is made up. */
const UNEXPLAINED = 0.13;
/** Farther from the middle of an aircraft than this, an impact was not on it. */
const REACH = 15;

const NOWHERE = new Vector4(0, -1e4, 0, 0.1);
/** The program of the last aircraft would be thrown away with it, and compiled again for the next. */
let keptForProgram: MeshStandardMaterial | null = null;

/** Paint and damage of one aircraft. All of them share one shader program. */
export class AircraftSkin {
  readonly material = new MeshStandardMaterial({ vertexColors: true, metalness: 0 });
  private readonly damage: IUniform<number> = { value: 0 };
  private readonly hits = Array.from({ length: MAX_HITS }, () => NOWHERE.clone());
  private count = 0;
  /** Oldest place, the next one to be replaced. */
  private next = 0;
  private unexplained = 0;
  /** Damage and number of places before repairs began. Both go down together. */
  private worst = { damage: 0, count: 0 };

  constructor(
    private readonly hull: Hull,
    glow: IUniform<number>,
    detail: IUniform<Texture | null>,
    markings: Markings,
  ) {
    const { material } = this;
    if (skinDetail.fine) material.defines!.FINE_SKIN = '';
    material.customProgramCacheKey = () => 'aircraft';
    material.onBeforeCompile = (shader) => {
      receiveShade(shader);
      Object.assign(shader.uniforms, {
        uGlow: glow,
        uDetail: detail,
        uExhaust: { value: hull.exhaust },
        uGuns: { value: hull.guns },
        uDamage: this.damage,
        uHits: { value: this.hits },
        uMarks: { value: markings.texture },
        uLetters: { value: markings.letters },
        uNumber: { value: markings.number },
        uInk: { value: markings.ink },
      });
      Object.assign(shader, paintSkin(shader));
    };
  }

  /** Damage from 0 to 1 without any known hits. With `like`, it has the same ones as that skin. */
  start(damage: number, like?: AircraftSkin): void {
    this.damage.value = damage;
    this.unexplained = 0;
    this.count = like?.count ?? 0;
    this.next = like?.next ?? 0;
    this.hits.forEach((hit, i) => hit.copy(like?.hits[i] ?? NOWHERE));
    this.worst = { damage, count: this.count };
  }

  /** Call as often as you like. Losses that no hit explains get a place by a fixed rule, repairs remove places. */
  setDamage(value: number): void {
    const damage = clamp(value, 0, 1);
    const change = damage - this.damage.value;
    if (change === 0) return;
    this.damage.value = damage;
    if (change < 0) {
      this.unexplained = 0;
      while (this.count > Math.ceil((this.worst.count * damage) / this.worst.damage)) this.repairOne();
      return;
    }
    this.worst = { damage, count: this.count };
    const { places } = this.hull;
    for (this.unexplained += change; this.unexplained > UNEXPLAINED && places.length > 0; this.unexplained -= UNEXPLAINED) {
      this.add(places[(this.next * 53 + this.count * 17 + 5) % places.length]!, BULLET);
    }
  }

  /**
   * A hit on the hit box, in the axes of the aircraft. The box is generous and the skin lies
   * somewhere behind it, so the hit goes on inwards from the side it came through.
   */
  hit(at: Vec3, rocket: boolean): void {
    const { box } = this.hull;
    const [x, y, z] = [Math.abs(at.x) / box.x, Math.abs(at.y) / box.y, Math.abs(at.z) / box.z];
    const side = Math.max(x, y, z);
    const [wx, wy, wz] = [x === side ? INWARDS : 1, y === side ? INWARDS : 1, z === side ? INWARDS : 1];
    let nearest: Vector3 | null = null;
    let gap = Infinity;
    for (const place of this.hull.places) {
      const d = wx * (place.x - at.x) ** 2 + wy * (place.y - at.y) ** 2 + wz * (place.z - at.z) ** 2;
      if (d < gap) [gap, nearest] = [d, place];
    }
    if (nearest) this.add(nearest, rocket ? ROCKET : BULLET);
    // For guests the loss of health arrives a moment before or after the hit.
    this.unexplained = Math.max(-0.5, Math.min(0, this.unexplained) - (rocket ? 0.5 : 0.1));
  }

  dispose(): void {
    if (keptForProgram !== this.material) keptForProgram?.dispose();
    keptForProgram = this.material;
  }

  private add(place: Vector3, size: number): void {
    for (let i = 0; i < this.count; i++) {
      const hit = this.hits[i]!;
      if (Math.hypot(hit.x - place.x, hit.y - place.y, hit.z - place.z) > SAME_PLACE) continue;
      hit.w = Math.max(size, Math.min(ROCKET, hit.w * 1.12));
      return;
    }
    this.hits[this.next]!.set(place.x, place.y, place.z, size);
    this.next = (this.next + 1) % MAX_HITS;
    this.count = Math.min(MAX_HITS, this.count + 1);
    this.worst = { damage: this.damage.value, count: this.count };
  }

  private repairOne(): void {
    this.count -= 1;
    this.hits[this.count]!.copy(NOWHERE);
    this.next = this.count;
  }
}

/** Marks hits of this frame on the nearest aircraft. */
export const markHits = (events: readonly GameEvent[], aircraft: readonly AircraftFrame[], skinOf: (id: string) => AircraftSkin | undefined): void => {
  for (const event of events) {
    if ((event.type !== 'bulletImpact' && event.type !== 'rocketExploded') || event.surface !== 'aircraft') continue;
    let nearest: AircraftFrame | null = null;
    let gap = REACH;
    for (const candidate of aircraft) {
      const d = distance(candidate.position, event.position);
      if (d < gap) [gap, nearest] = [d, candidate];
    }
    if (!nearest) continue;
    const { attitude, position } = nearest;
    const offset = subtract(event.position, position);
    const along = (axis: Vec3): number => dot(offset, rotateByAttitude(attitude, axis));
    skinOf(nearest.id)?.hit(vec3(along(vec3(1, 0, 0)), along(vec3(0, 1, 0)), along(vec3(0, 0, 1))), event.type === 'rocketExploded');
  }
};

/** Places on the skin, by area, so that wings get as many as they deserve. */
export const spreadPlaces = (body: BufferGeometry, painted: (vertex: number) => boolean): Vector3[] => {
  const position = body.getAttribute('position');
  const { index } = body;
  const corners = index?.count ?? position.count;
  const corner = (i: number): number => index?.getX(i) ?? i;
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  const load = (i: number): void => {
    a.fromBufferAttribute(position, corner(i));
    b.fromBufferAttribute(position, corner(i + 1)).sub(a);
    c.fromBufferAttribute(position, corner(i + 2)).sub(a);
  };
  const triangles: { first: number; upTo: number }[] = [];
  const normal = new Vector3();
  let area = 0;
  for (let i = 0; i < corners; i += 3) {
    if (!painted(corner(i))) continue;
    load(i);
    area += normal.crossVectors(b, c).length() / 2;
    triangles.push({ first: i, upTo: area });
  }
  const random = createRandom(7);
  const places: Vector3[] = [];
  let t = 0;
  for (let k = 0; k < PLACES && triangles.length > 0; k++) {
    const wanted = ((k + random()) / PLACES) * area;
    while (t < triangles.length - 1 && triangles[t]!.upTo < wanted) t += 1;
    load(triangles[t]!.first);
    const u = random();
    const v = random() * (1 - u);
    places.push(a.clone().addScaledVector(b, u).addScaledVector(c, v));
  }
  return places;
};
const PLACES = 300;

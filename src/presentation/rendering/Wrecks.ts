import { Mesh, Object3D, Quaternion, Vector3, type BufferGeometry } from 'three';
import type { AircraftFrame } from '../../application/Frame';
import { add, addScaled, rotateByAttitude, scale, vec3, type Vec3 } from '../../domain/shared/math';
import type { Terrain } from '../../domain/world/Terrain';
import { breakApart, breakWing, type Section } from './breakWing';
import type { Effects } from './Effects';
import { FALL_KINDS, stepFall, type Fall, type FallKind } from './fall';
import { Propeller } from './Propeller';

/** Closer to the ground or to a wall than this there is no time to fall. */
const LEAST_ROOM = 6;
/** Metres between the points that tell how steep the ground is. */
const SLOPE_STEP = 4;
const MOST_WRECKS = 5;
const MOST_PIECES = 30;
/** A wreck that is still in the air by then blows up. */
const LONGEST_FALL = 18;
/** How long pieces burn after they came down. */
const BURN_SECONDS = 3.2;
const SMALL_PARTS = /^(Aileron|Flap|Elevator|Rudder)/;
const GRAVITY = 15;
/** How fast the pieces of an aircraft that blew up part from each other, m/s. */
const BURST = 17;
/** Upward part of the normal below which nothing stays lying. */
const STEEP = 0.75;

interface Wreck {
  readonly id: string;
  readonly object: Object3D;
  readonly body: Mesh;
  /** Of the body before anything broke. */
  readonly whole: BufferGeometry;
  readonly propellers: readonly Propeller[];
  fall: Fall;
  /** Seconds until the next small part comes off. */
  shedIn: number;
}

/** Something that came off, tumbling through the air or burning on the ground. */
interface Piece {
  readonly object: Object3D;
  readonly velocity: Vector3;
  readonly axis: Vector3;
  /** Radians per second. */
  spin: number;
  /** Speed at which it sails down, m/s. */
  readonly sail: number;
  /** Metres between puffs of smoke in the air, or 0 for none. */
  readonly smoke: number;
  /** Keeps it from sinking half into the ground. */
  readonly radius: number;
  left: number;
  landed: boolean;
  /** The trunk of the aircraft with this id: the camera follows it, and it hits the ground with a bang. */
  readonly trunkOf?: string;
}

const turn = new Quaternion();
const spot = new Vector3();
const normal = new Vector3();

/**
 * Shot-down aircraft on their way to the ground, and everything that comes off them. Visual only.
 * All pieces are parts of the aircraft's own model, so a crash costs no more than the aircraft did.
 */
export class Wrecks {
  private wrecks: Wreck[] = [];
  private pieces: Piece[] = [];
  /** Where wrecks hit the ground, with the seconds they still burn. */
  private sites: { readonly id: string; readonly position: Vec3; left: number; readonly onLand: boolean }[] = [];
  /** Aircraft that will be cut into pieces ahead of their end, because that takes a moment. */
  private toCut: BufferGeometry[] = [];
  terrain: Terrain;

  constructor(
    private readonly place: Object3D,
    private readonly effects: Effects,
    terrain: Terrain,
  ) {
    this.terrain = terrain;
  }

  clear(): void {
    this.wrecks = [];
    this.pieces = [];
    this.sites = [];
    this.toCut = [];
  }

  /** Call for every new aircraft. */
  prepare(aircraft: Object3D): void {
    const body = bodyOf(aircraft);
    if (body && !this.toCut.includes(body.geometry)) this.toCut.push(body.geometry);
  }

  /** What the camera can look at after a loss: the falling wreck, then the place where it came down. */
  whereIs(id: string): Vec3 | null {
    return this.wrecks.find((wreck) => wreck.id === id)?.fall.position ?? this.pieces.find((piece) => piece.trunkOf === id)?.object.position ?? this.sites.find((site) => site.id === id)?.position ?? null;
  }

  /**
   * `object` is a new instance of the model. With `apart` it breaks into pieces at once instead of
   * falling as a whole. `kind` is left to chance unless given.
   */
  add(aircraft: AircraftFrame, object: Object3D, position: Vec3, apart: boolean, kind: FallKind = FALL_KINDS[Math.floor(Math.random() * FALL_KINDS.length)]!): void {
    const body = bodyOf(object);
    if (!body) return;
    if (this.wrecks.length >= MOST_WRECKS) this.blowUp(this.wrecks[0]!);
    // The rockets are gone with the explosion.
    for (const part of object.children) if (part.name.startsWith('Rocket')) part.visible = false;
    const wreck: Wreck = {
      id: aircraft.id,
      object,
      body,
      whole: body.geometry,
      propellers: object.children.filter((part) => part.name.startsWith('Prop')).map((blades) => new Propeller(blades)),
      fall: {
        kind,
        side: Math.random() < 0.5 ? 1 : -1,
        position,
        velocity: scale(aircraft.velocity, 0.9),
        attitude: aircraft.attitude,
        age: 0,
      },
      shedIn: kind === 'wing' ? 0.9 : 0.15 + Math.random() * 0.5,
    };
    for (const propeller of wreck.propellers) propeller.run(aircraft.speed, 0);
    this.sites = this.sites.filter(({ id }) => id !== aircraft.id);
    this.wrecks.push(wreck);
    this.place.add(object);
    this.hold(wreck);
    if (this.roomAround(position) < LEAST_ROOM) this.crash(wreck);
    else if (apart) this.shatter(wreck);
    else if (kind === 'wing') this.loseWing(wreck, wreck.fall.side);
  }

  step(dt: number): void {
    const next = this.toCut.pop();
    if (next) breakApart(next);
    if (dt <= 0) return;
    this.stepPieces(dt);
    for (const site of this.sites) {
      site.left -= dt;
      if (site.onLand && Math.random() < 7 * dt) this.effects.pyre(site.position);
    }
    this.sites = this.sites.filter(({ left }) => left > 0);
    for (const wreck of [...this.wrecks]) this.stepWreck(wreck, dt);
  }

  private stepWreck(wreck: Wreck, dt: number): void {
    wreck.fall = stepFall(wreck.fall, dt);
    const { position, velocity, attitude, kind, side, age } = wreck.fall;
    this.hold(wreck);
    for (const propeller of wreck.propellers) propeller.coast(dt);
    this.burn(position, attitude, velocity, kind, side, dt);
    // Cutting takes a moment, so it is done ahead of the crash and one wing at a time.
    if (age > 0.6) breakWing(wreck.whole, 1);
    if (age > 1.2) breakWing(wreck.whole, -1);
    wreck.shedIn -= dt;
    if (wreck.shedIn < 0) {
      wreck.shedIn = 0.7 + Math.random() * 1.4;
      const parts = wreck.object.children.filter((part) => SMALL_PARTS.test(part.name));
      // Leave some of them for the end.
      if (parts.length > 3) this.shed(wreck, parts[Math.floor(Math.random() * parts.length)]!, 6);
    }
    if (position.y <= this.terrain.surfaceAt(position.x, position.z)) this.crash(wreck);
    else if (age > LONGEST_FALL) this.blowUp(wreck);
  }

  private hold({ object, fall }: Wreck): void {
    const { position, attitude } = fall;
    object.position.set(position.x, position.y, position.z);
    object.rotation.set(attitude.pitch, attitude.yaw, attitude.bank, 'YXZ');
  }

  /** Flames that stick to the wreck and the smoke it leaves behind. */
  private burn(position: Vec3, attitude: Fall['attitude'], velocity: Vec3, kind: FallKind, side: number, dt: number): void {
    const at = (x: number, y: number, z: number): Vec3 => add(position, rotateByAttitude(attitude, vec3(x, y, z)));
    // The wing root burns when the wing is gone, otherwise the engine does.
    const [x, z] = kind === 'wing' ? [side * 1.7, 0.4] : [0, -1.6];
    for (let flames = 55 * dt; Math.random() < flames; flames--) {
      this.effects.flame(at(x + Math.random() - 0.5, 0.4, z + Math.random() * 2.6), velocity, 2 + Math.random() * 2.2);
    }
    for (let puffs = 60 * dt; Math.random() < puffs; puffs--) {
      // Spread over the way of this frame, so that the trail has no gaps.
      this.effects.smoke(add(at(x, 0.3, z + 2), scale(velocity, -Math.random() * dt)), true);
    }
  }

  /** Direction away from the ground. */
  private normalAt(x: number, z: number): Vector3 {
    const rise = (dx: number, dz: number): number => this.terrain.surfaceAt(x - dx, z - dz) - this.terrain.surfaceAt(x + dx, z + dz);
    return normal.set(rise(SLOPE_STEP, 0), SLOPE_STEP * 2, rise(0, SLOPE_STEP)).normalize();
  }

  /** Metres to the nearest ground, also to the side. Below 0 inside of it. */
  private roomAround({ x, y, z }: Vec3): number {
    return (y - this.terrain.surfaceAt(x, z)) * this.normalAt(x, z).y;
  }

  private crash(wreck: Wreck): void {
    const { position } = wreck.fall;
    const onLand = this.terrain.heightAt(position.x, position.z) >= 0;
    // Out of the ground on the shortest way. Straight up would be far too high on a steep wall.
    const out = -this.roomAround(position);
    const at = onLand ? addScaled(position, this.normalAt(position.x, position.z), out) : { ...position, y: 0 };
    wreck.fall = { ...wreck.fall, position: at };
    this.hold(wreck);
    if (onLand) {
      this.effects.explosion({ ...at, y: at.y + 2 }, 1.15, 'ground', scale({ ...wreck.fall.velocity, y: 0 }, 0.35));
      this.effects.scraps(at, vec3(0, 24, 0));
      this.scatter(wreck, 5);
    } else {
      this.effects.explosion(at, 0.6, 'water');
      this.effects.splash(at, 2.8);
      // Smaller ones where nose, tail and wings go in, or it would look like one ball of foam.
      for (let i = 0; i < 4; i++) this.effects.splash({ x: at.x + spread(7), y: 0, z: at.z + spread(7) }, 0.6 + Math.random());
    }
    this.sites.push({ id: wreck.id, position: at, left: BURN_SECONDS, onLand });
    this.remove(wreck);
  }

  private blowUp(wreck: Wreck): void {
    this.effects.explosion(wreck.fall.position, 0.9, 'air', scale(wreck.fall.velocity, 0.6));
    this.shatter(wreck);
  }

  private remove(wreck: Wreck): void {
    this.place.remove(wreck.object);
    this.wrecks = this.wrecks.filter((other) => other !== wreck);
  }

  /** Breaks a wreck into its wings and some small parts. */
  private scatter(wreck: Wreck, small: number): void {
    for (const side of [1, -1] as const) {
      if (wreck.fall.kind !== 'wing' || wreck.fall.side !== side) this.loseWing(wreck, side);
    }
    const parts = wreck.object.children.filter((part) => SMALL_PARTS.test(part.name) || part.name.startsWith('Prop'));
    for (const part of parts.slice(-small)) this.shed(wreck, part, 0);
    const { velocity } = wreck.fall;
    for (const piece of this.pieces.slice(-small - 2)) {
      // The ground throws them up and onwards.
      piece.velocity.set(velocity.x * 0.3 + spread(17), 10 + Math.random() * 15, velocity.z * 0.3 + spread(17));
      this.bounce(piece, 1.5);
    }
  }

  /** Turns a piece that flies into a slope away from it. */
  private bounce({ object, velocity }: Piece, strength: number): void {
    const away = this.normalAt(object.position.x, object.position.z);
    velocity.addScaledVector(away, -Math.min(0, velocity.dot(away)) * strength);
  }

  /** Nose, trunk, tail and wings go their own ways, each with the small parts that belong to it. */
  private shatter(wreck: Wreck): void {
    const { object, whole, fall, id } = wreck;
    const { nose, trunk, tail, right, left, cut, noseEnd, tailStart } = breakApart(whole);
    const sections = new Map<Section, Object3D>([nose, trunk, tail, right, left].map((section) => [section, new Object3D()]));
    for (const part of object.children.filter((child): child is Mesh => child instanceof Mesh && child !== wreck.body && child.visible)) {
      // Some small ones, and the propeller, fly off alone.
      if (part.name.startsWith('Prop') || (SMALL_PARTS.test(part.name) && Math.random() < 0.3)) {
        this.shed(wreck, part, 14);
        continue;
      }
      if (!part.geometry.boundingSphere) part.geometry.computeBoundingSphere();
      const { x, z } = spot.copy(part.geometry.boundingSphere!.center).add(part.position);
      sections.get(x > cut ? right : x < -cut ? left : z < noseEnd ? nose : z > tailStart ? tail : trunk)!.add(part);
    }
    for (const [section, piece] of sections) {
      const { geometry, middle } = section;
      piece.add(new Mesh(geometry, wreck.body.material));
      for (const part of piece.children) part.position.sub(middle);
      piece.position.copy(object.localToWorld(spot.copy(middle)));
      piece.quaternion.copy(object.quaternion);
      const wing = section === right || section === left;
      const how = wing ? { sail: 24, smoke: 2.6, radius: 0.5, spin: 5 } : { sail: section === tail ? 40 : 58, smoke: 2, radius: 0.9, spin: 3.2 };
      this.throwOff(piece, fall, Math.sign(middle.x) * (wing ? BURST : 0), section === trunk ? { ...how, trunkOf: id } : how);
      // Away from the middle of the aircraft, where the blast was.
      const thrown = this.pieces[this.pieces.length - 1]!;
      thrown.velocity.add(spot.copy(middle).setX(0).normalize().multiplyScalar(section === trunk ? 0 : BURST * 0.8).applyQuaternion(object.quaternion));
      thrown.velocity.add(spot.set(spread(5), spread(6), spread(5)));
      thrown.axis.set(spread(1), spread(0.6), spread(1)).normalize();
    }
    this.effects.scraps(fall.position, scale(fall.velocity, 0.8));
    this.remove(wreck);
  }

  private loseWing({ object, body, whole, fall }: Wreck, side: 1 | -1): void {
    const { wing: panel, rest, cut, middle } = breakWing(whole, side);
    const wing = new Object3D();
    wing.add(new Mesh(panel, body.material), ...object.children.filter((part) => SMALL_PARTS.test(part.name) && part.position.x * side > cut));
    // It tumbles around its own middle.
    for (const part of wing.children) part.position.sub(middle);
    body.geometry = rest;
    wing.position.copy(object.localToWorld(spot.copy(middle)));
    wing.quaternion.copy(object.quaternion);
    this.throwOff(wing, fall, side * 9, { sail: 21, smoke: 3.2, radius: 0.5, spin: 3.4 });
  }

  /** A small part comes off. */
  private shed({ object, fall }: Wreck, part: Object3D, push: number): void {
    const way = Math.sign(part.position.x) || spread(1);
    object.localToWorld(spot.copy(part.position));
    turn.copy(object.quaternion).multiply(part.quaternion);
    object.remove(part);
    part.position.copy(spot);
    part.quaternion.copy(turn);
    this.throwOff(part, fall, way * push, { sail: 27, smoke: Math.random() < 0.4 ? 5 : 0, radius: 0.3, spin: 9 });
  }

  private throwOff(object: Object3D, { velocity, attitude }: Fall, push: number, how: Pick<Piece, 'sail' | 'smoke' | 'radius' | 'spin' | 'trunkOf'>): void {
    const away = rotateByAttitude(attitude, vec3(push, 3 + Math.random() * 5, 0));
    this.place.add(object);
    this.pieces.push({
      ...how,
      object,
      velocity: new Vector3(velocity.x * 0.85 + away.x, velocity.y * 0.85 + away.y, velocity.z * 0.85 + away.z),
      axis: new Vector3(spread(1), spread(0.5), 1).normalize(),
      spin: how.spin * (0.7 + Math.random() * 0.6) * (push < 0 ? 1 : -1),
      left: 13,
      landed: false,
    });
    if (this.pieces.length > MOST_PIECES) this.place.remove(this.pieces.shift()!.object);
  }

  private stepPieces(dt: number): void {
    this.pieces = this.pieces.filter((piece) => {
      const { object, velocity } = piece;
      piece.left -= dt;
      if (piece.left <= 0) {
        this.place.remove(object);
        return false;
      }
      velocity.multiplyScalar(Math.exp((-GRAVITY * velocity.length() * dt) / piece.sail ** 2));
      velocity.y -= GRAVITY * dt;
      object.position.addScaledVector(velocity, dt);
      object.quaternion.multiply(turn.setFromAxisAngle(piece.axis, piece.spin * dt));
      const { x, y, z } = object.position;
      if (piece.smoke > 0) {
        // Along the way of this frame, so that the trail has no gaps. On the ground it burns on slowly.
        const way = Math.max(velocity.length(), piece.landed ? 22 : 0) * dt;
        for (let gone = Math.random() * piece.smoke; gone < way; gone += piece.smoke) {
          this.effects.smoke(spot.copy(object.position).addScaledVector(velocity, (-gone * dt) / way), piece.landed || piece.left > 9);
        }
      }

      const ground = this.terrain.heightAt(x, z);
      if (y - piece.radius > Math.max(0, ground)) {
        // High up it burns away before it comes down.
        object.scale.setScalar(Math.min(1, piece.left / 0.7));
        return true;
      }
      if (ground < 0) {
        this.effects.splash({ x, y: 0, z }, piece.trunkOf ? 2.4 : 0.8);
        if (piece.trunkOf) this.sites.push({ id: piece.trunkOf, position: { x, y: 0, z }, left: BURN_SECONDS, onLand: false });
        this.place.remove(object);
        return false;
      }
      const away = this.normalAt(x, z);
      if (piece.trunkOf && !piece.landed) {
        piece.landed = true;
        piece.left = Math.min(piece.left, BURN_SECONDS);
        this.effects.explosion({ x, y: ground + 1, z }, 0.65, 'ground');
        this.sites.push({ id: piece.trunkOf, position: { x, y: ground, z }, left: BURN_SECONDS, onLand: true });
      }
      if (away.y < STEEP) {
        // It tumbles down the wall.
        object.position.addScaledVector(away, (ground + piece.radius - y) * away.y);
        this.bounce(piece, 1.35);
        return true;
      }
      object.position.y = ground + piece.radius;
      if (!piece.landed) {
        piece.landed = true;
        piece.left = Math.min(piece.left, BURN_SECONDS * (0.7 + Math.random() * 0.3));
      }
      // Each bounce takes most of the speed. Then it slides until it lies still.
      const bounces = velocity.y < -3;
      if (velocity.y < -6) this.effects.dust(object.position, 0.6);
      const keep = bounces ? 0.55 : Math.exp(-5 * dt);
      velocity.set(velocity.x * keep, bounces ? velocity.y * -0.38 : 0, velocity.z * keep);
      piece.spin *= keep;
      // It burns away at the end.
      object.scale.setScalar(Math.min(1, piece.left / 0.7));
      return true;
    });
  }
}

const spread = (reach: number): number => (Math.random() * 2 - 1) * reach;

const bodyOf = (aircraft: Object3D): Mesh | undefined =>
  aircraft.children.find((part): part is Mesh => part.name === 'Body' && part instanceof Mesh);

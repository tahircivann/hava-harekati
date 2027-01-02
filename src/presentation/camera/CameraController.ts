import { PerspectiveCamera, Vector3 } from 'three';
import type { AircraftFrame, Frame } from '../../application/Frame';
import { AIRCRAFT_SPECS } from '../../domain/aircraft/AircraftSpec';
import type { GameEvent } from '../../domain/shared/events';
import { GUARD } from '../../domain/shared/Faction';
import type { AimPoint } from '../../domain/flight/ControlInput';
import { add, clamp, damp, distance, forwardOf, headingOf, lerp, lerpAngle, rotateByAttitude, vec3, type Vec3 } from '../../domain/shared/math';
import type { Terrain } from '../../domain/world/Terrain';
import type { Glance } from '../input/InputController';

const BASE_FOV = 62;

const VIEWS = ['chase', 'far', 'nose'] as const;
const REACH = { chase: { back: 15.5, up: 4.3 }, far: { back: 27, up: 7.5 } } as const;

/** Half the length of an aircraft, in metres, that fits these views. The camera stays farther behind a longer one. */
const USUAL_LENGTH = 6.4;

/** How much the horizon tilts with the wings. */
const TILT = 0.24;
/** Looking around stops short of straight up and down. */
const GLANCE_STEEPEST = 1.35;
/** From the nose one can look over the shoulder, but not all the way round. */
const GLANCE_SHOULDER = 2.7;
/** From this angle on the view swings back round the side of the aircraft, and not over its top. */
const ROUND_THE_SIDE = 2.2;
/** From this pull on, in g, the picture starts to shake. */
const SHAKY_LOAD = 5.2;
/** From here on the camera goes after the falling wreck of the own aircraft. */
const WATCH_DISTANCE = 55;
/** How the one who shot the player down is shown: from ahead and to the side (radians), this close (m). */
const PORTRAIT_SIDE = 0.65;
const PORTRAIT_REACH = 13;
/** Gun positions are larger, and stand on the ground. */
const PORTRAIT_OF_GUN = { reach: 46, up: 16 };

/**
 * Third-person chase camera. With the mouse it looks where the pilot aims and the aircraft follows;
 * otherwise it lags behind the nose, so that turns can be felt. It goes along through loops.
 */
/** The boost leaves the camera behind for a moment and opens its lens. */
const PUSH_FOV = 7;
const PUSH_BACK = 0.6;
const PUSH_SHAKE = 0.1;
/** From how far one feels an explosion, m. */
const BLAST_REACH: Partial<Record<GameEvent['type'], number>> = { bombExploded: 700, structureDestroyed: 900, aircraftDestroyed: 700, rocketExploded: 220 };
/** Extra jolt for the one who did it. */
const OWN_WORK = 0.2;

export class CameraController {
  readonly camera = new PerspectiveCamera(BASE_FOV, 1, 2, 12000);
  private yaw = 0;
  private readonly look = new Vector3(0, 0, -1);
  private readonly up = new Vector3(0, 1, 0);
  /** Where the player looks around to: in the world from behind, and from the nose as the turn of the head. */
  private free: { yaw: number; pitch: number } | null = null;
  private head = { yaw: 0, pitch: 0 };
  private shake = 0;
  /** Opening of the lens that goes with the speed, and 0..1 for the push of the boost. */
  private pace = BASE_FOV;
  private push = 0;
  private time = 0;
  private settled = false;
  /** Seconds since the own aircraft was lost. */
  private lost = 0;
  private crashed = false;
  /** The portrait that is on the screen: for how long, from which side, and where its subject was last. */
  private portrait: { age: number; yaw: number; at: Vec3 } | null = null;
  private view: (typeof VIEWS)[number] = 'chase';
  private chasing = false;
  private spectatedId: string | null = null;

  constructor(private terrain: Terrain) {
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  /** From the nose, the own aircraft would only be in the way. */
  get hidesOwnAircraft(): boolean {
    return this.view === 'nose' && this.chasing;
  }

  /** Where the player hears from. */
  get ears(): { readonly position: Vec3; readonly right: Vec3 } {
    const { position, matrixWorld } = this.camera;
    const [x, y, z] = matrixWorld.elements;
    return { position, right: { x: x!, y: y!, z: z! } };
  }

  nextView(): void {
    this.view = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length]!;
  }

  /** Jump to the aircraft on the next frame instead of flying there. */
  reset(terrain: Terrain): void {
    this.terrain = terrain;
    this.settled = false;
    this.shake = 0;
    this.spectatedId = null;
    this.portrait = null;
  }

  feel(events: readonly GameEvent[], ownId: string): void {
    for (const event of events) {
      if (event.type === 'aircraftHit' && event.id === ownId) this.shake = Math.min(1, this.shake + 0.3);
      if (event.type === 'aircraftDestroyed' && event.id === ownId) this.shake = 1;
      if (event.type === 'playerLaunched' && event.id === ownId) this.settled = false;
      const reach = BLAST_REACH[event.type];
      if (reach && 'position' in event) {
        const near = Math.sqrt(Math.max(0, 1 - distance(event.position, this.camera.position) / reach));
        const mine = near > 0 && 'by' in event && event.by === ownId ? OWN_WORK : 0;
        this.shake = Math.max(this.shake, Math.min(1, near * 0.75 + mine));
      }
    }
  }

  /** `wreckOf` tells where a lost aircraft falls, and `culprit` is who is to be shown after the own one. */
  update(frame: Frame, aim: AimPoint | null, glance: Glance | null, lookBack: boolean, wreckOf: (id: string) => Vec3 | null, culprit: string | null, dt: number): void {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 1.5);
    const own = frame.own?.aircraft;
    this.chasing = own?.alive === true;
    if (!own?.alive) {
      this.free = null;
      this.head = { yaw: 0, pitch: 0 };
    }
    if (own?.alive || culprit === null) this.portrait = null;
    if (own?.alive) this.chase(own, aim, glance, lookBack && !glance, dt);
    else if (own) {
      if (culprit === null || !this.face(frame, culprit, wreckOf, dt)) this.watch(own, wreckOf(own.id), dt);
    }
    else this.spectate(frame, dt);
  }

  private chase(aircraft: AircraftFrame, aim: AimPoint | null, glance: Glance | null, lookBack: boolean, dt: number): void {
    this.lost = 0;
    const { attitude, load, speed } = aircraft;
    const canopy = toVector(rotateByAttitude(attitude, vec3(0, 1, 0)));
    const nose = toVector(forwardOf(attitude));
    this.lookAround(glance, dt);
    const target = this.view === 'nose' ? null : (this.free ?? aim);
    const wanted = target ? toVector(forwardOf({ ...target, bank: 0 })) : nose;
    if (!this.settled) {
      this.settled = true;
      this.look.copy(wanted);
      this.up.set(0, 1, 0);
    }
    this.turnTo(wanted, 1 - Math.exp(-(this.free ? 22 : aim ? 13 : 5.5) * dt));
    this.turnUp(canopy, dt);
    const strain = clamp((Math.abs(load) - SHAKY_LOAD) / 3, 0, 1) * 0.42;
    this.shake = Math.max(this.shake, strain);
    const fov = lerp(BASE_FOV - 3, BASE_FOV + 16, clamp((speed - 40) / 110, 0, 1));
    this.push = damp(this.push, aircraft.boosting ? 1 : 0, aircraft.boosting ? 6 : 2.5, dt);
    this.pace = damp(this.pace, fov, 3, dt);
    this.camera.fov = this.pace + this.push * PUSH_FOV;
    this.shake = Math.max(this.shake, this.push * PUSH_SHAKE);
    this.camera.updateProjectionMatrix();

    if (this.view === 'nose') {
      const eye = add(aircraft.position, rotateByAttitude(attitude, vec3(0, 1.1, -1)));
      this.camera.position.set(eye.x, eye.y, eye.z);
      const ahead = toVector(rotateByAttitude(attitude, forwardOf({ ...this.head, bank: 0 })));
      this.point(lookBack ? ahead.negate() : ahead, canopy);
      return;
    }
    const { back, up } = REACH[this.view];
    const longer = Math.max(0, AIRCRAFT_SPECS[aircraft.model].hull.z - USUAL_LENGTH);
    const look = lookBack ? this.look.clone().negate() : this.look;
    const position = toVector(aircraft.position).addScaledVector(look, -back - longer * 2 - this.push * PUSH_BACK).addScaledVector(this.up, up + longer * 0.5);
    position.y = Math.max(position.y, this.terrain.surfaceAt(position.x, position.z) + 3);
    this.camera.position.copy(position);
    this.point(look, this.up);
  }

  /** The aircraft flies on by itself while the player looks around. */
  private lookAround(glance: Glance | null, dt: number): void {
    const fromNose = this.view === 'nose';
    if (!glance || !fromNose) {
      this.head.yaw = damp(this.head.yaw, 0, 10, dt);
      this.head.pitch = damp(this.head.pitch, 0, 10, dt);
    }
    if (!glance || fromNose) this.free = null;
    if (!glance) return;
    if (!fromNose) this.free ??= headingOf(this.look);
    const looking = this.free ?? this.head;
    // Sideways the same travel covers the same distance on the screen, also when looking up or down.
    looking.yaw -= glance.right * Math.min(3, 1 / Math.cos(looking.pitch));
    looking.pitch = clamp(looking.pitch + glance.up, -GLANCE_STEEPEST, GLANCE_STEEPEST);
    if (fromNose) looking.yaw = clamp(looking.yaw, -GLANCE_SHOULDER, GLANCE_SHOULDER);
  }

  private turnTo(wanted: Vector3, share: number): void {
    const { look, up } = this;
    const angle = look.angleTo(wanted);
    if (angle < ROUND_THE_SIDE) look.lerp(wanted, share);
    else look.applyAxisAngle(up, (new Vector3().crossVectors(look, wanted).dot(up) < 0 ? -1 : 1) * angle * share);
    look.normalize();
  }

  /** Keeps the horizon nearly level. Straight up or down there is none, so there the canopy decides. */
  private turnUp(canopy: Vector3, dt: number): void {
    const { look, up } = this;
    const flat = (v: Vector3): Vector3 => v.addScaledVector(look, -v.dot(look));
    flat(up).normalize();
    const wanted = flat(new Vector3(0, 1 - TILT, 0)).addScaledVector(flat(canopy.clone()), TILT);
    if (wanted.lengthSq() < 1e-4) return;
    const angle = Math.atan2(new Vector3().crossVectors(up, wanted).dot(look), up.dot(wanted));
    up.applyAxisAngle(look, angle * (1 - Math.exp(-4 * dt)));
  }

  private point(look: Vector3, up: Vector3): void {
    this.camera.up.copy(up);
    this.camera.lookAt(this.camera.position.clone().add(look));
    this.camera.rotateX(this.wobble(1.1));
    this.camera.rotateY(this.wobble(1.7));
    this.camera.rotateZ(this.wobble(2.3));
    this.camera.up.set(0, 1, 0);
  }

  /** After a crash: stay where the camera is. After being shot down: glide on and watch the wreck fall. */
  private watch({ position, velocity }: AircraftFrame, wreck: Vec3 | null, dt: number): void {
    const { camera, terrain } = this;
    // A wreck that lies on the ground from the start did not fall: that was a crash.
    if (this.lost === 0) this.crashed = !wreck || wreck.y - terrain.surfaceAt(wreck.x, wreck.z) < 2;
    this.lost += dt;
    if (wreck && !this.crashed) {
      const way = toVector(velocity);
      const ahead = camera.position.clone().addScaledVector(way, 0.4);
      // Not into the side of a mountain.
      const free = terrain.skylineAt(ahead.x, ahead.z, camera.position.y) < camera.position.y;
      if (free) camera.position.addScaledVector(way, 0.85 * Math.exp(-0.5 * this.lost) * dt);
      // A steep dive would soon be a dot, so the camera goes after it.
      const target = toVector(wreck);
      const beyond = Math.max(0, 1 - WATCH_DISTANCE / camera.position.distanceTo(target));
      camera.position.lerp(target, beyond * (1 - Math.exp(-1.4 * dt)));
      const room = terrain.skylineAt(camera.position.x, camera.position.z, camera.position.y) + 8;
      if (camera.position.y < room) camera.position.y = damp(camera.position.y, room, 3, dt);
    }
    camera.position.y = Math.max(camera.position.y, terrain.surfaceAt(camera.position.x, camera.position.z) + 3);
    this.look.lerp(toVector(wreck ?? position).sub(camera.position).normalize(), 1 - Math.exp(-7 * dt)).normalize();
    camera.lookAt(camera.position.clone().add(this.look));
  }

  /** Flies ahead of whoever shot the player down and looks back at them. False if they were gone before. */
  private face(frame: Frame, id: string, wreckOf: (id: string) => Vec3 | null, dt: number): boolean {
    const aircraft = frame.aircraft.find((a) => a.id === id && a.alive);
    const gun = aircraft ? undefined : frame.structures.find((s) => s.id === id);
    const subject = aircraft ?? gun;
    if (!subject && !this.portrait) return false;
    const heading = aircraft?.attitude.yaw ?? gun?.yaw ?? this.portrait!.yaw;
    const portrait = (this.portrait ??= { age: 0, yaw: heading, at: subject!.position });
    portrait.age += dt;
    const { camera } = this;
    if (subject) {
      portrait.yaw = lerpAngle(portrait.yaw, heading, 1 - Math.exp(-2.5 * dt));
      portrait.at = subject.position;
      const angle = portrait.yaw + Math.PI - PORTRAIT_SIDE + portrait.age * 0.14;
      const longer = aircraft ? Math.max(0, AIRCRAFT_SPECS[aircraft.model].hull.z - USUAL_LENGTH) : 0;
      // A narrow picture needs more room for the wings.
      const room = Math.max(1, 1.25 / camera.aspect);
      const reach = (aircraft ? PORTRAIT_REACH + longer * 1.3 + 5 * Math.exp(-2.2 * portrait.age) : PORTRAIT_OF_GUN.reach) * room;
      const { x, y, z } = portrait.at;
      camera.position.set(x + Math.sin(angle) * reach, y + (aircraft ? 2.4 : PORTRAIT_OF_GUN.up), z + Math.cos(angle) * reach);
      camera.position.y = Math.max(camera.position.y, this.terrain.surfaceAt(camera.position.x, camera.position.z) + 3);
    } else {
      // Somebody took revenge already, so one watches them fall.
      const { x, y, z } = wreckOf(id) ?? portrait.at;
      const share = 1 - Math.exp(-6 * dt);
      portrait.at = { x: lerp(portrait.at.x, x, share), y: lerp(portrait.at.y, y, share), z: lerp(portrait.at.z, z, share) };
    }
    camera.fov = 50;
    camera.updateProjectionMatrix();
    camera.lookAt(portrait.at.x, portrait.at.y, portrait.at.z);
    // The name stands below, on the left.
    camera.rotateX(-0.07);
    if (camera.aspect > 1.1) camera.rotateY(0.1);
    return true;
  }

  /** Behind the menu: follow one of the AI pilots from a slow orbit. */
  private spectate(frame: Frame, dt: number): void {
    const flying = frame.aircraft.filter((a) => a.alive);
    const subject = flying.find((a) => a.id === this.spectatedId) ?? flying.find((a) => a.faction === GUARD) ?? flying[0];
    if (!subject) return;
    this.spectatedId = subject.id;
    const angle = subject.attitude.yaw + 2.5 + Math.sin(this.time * 0.13) * 0.8;
    this.yaw = this.settled ? lerpAngle(this.yaw, angle, 1 - Math.exp(-1.2 * dt)) : angle;
    this.settled = true;
    const { x, y, z } = subject.position;
    const height = 3.5 + Math.sin(this.time * 0.21) * 2.5;
    const position = new Vector3(x + Math.sin(this.yaw) * 17, y + height, z + Math.cos(this.yaw) * 17);
    position.y = Math.max(position.y, this.terrain.surfaceAt(position.x, position.z) + 3);
    this.camera.position.copy(position);
    this.camera.fov = 50;
    this.camera.updateProjectionMatrix();
    // The menu covers the left side, so the aircraft goes to the right.
    this.camera.lookAt(x, y + 0.5, z);
    this.camera.rotateY(this.camera.aspect > 1.1 ? 0.24 : 0);
  }

  private wobble(phase: number): number {
    return Math.sin(this.time * 47 * phase) * this.shake * this.shake * 0.035;
  }

  private resize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }
}

const toVector = ({ x, y, z }: Vec3): Vector3 => new Vector3(x, y, z);

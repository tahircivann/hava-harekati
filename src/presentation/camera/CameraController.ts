import { PerspectiveCamera, Vector3 } from 'three';
import type { AircraftFrame, Frame } from '../../application/Frame';
import { AIRCRAFT_SPECS } from '../../domain/aircraft/AircraftSpec';
import type { GameEvent } from '../../domain/shared/events';
import { GUARD } from '../../domain/shared/Faction';
import type { AimPoint } from '../../domain/flight/ControlInput';
import { add, clamp, damp, distance, forwardOf, lerp, lerpAngle, rotateByAttitude, vec3, type Vec3 } from '../../domain/shared/math';
import type { Terrain } from '../../domain/world/Terrain';

const BASE_FOV = 62;

const VIEWS = ['chase', 'far', 'nose'] as const;
const REACH = { chase: { back: 15.5, up: 4.3 }, far: { back: 27, up: 7.5 } } as const;

/** Half the length of an aircraft, in metres, that fits these views. The camera stays farther behind a longer one. */
const USUAL_LENGTH = 6.4;

/** How much the horizon tilts with the wings. */
const TILT = 0.24;
/** From this pull on, in g, the picture starts to shake. */
const SHAKY_LOAD = 5.2;
/** From here on the camera goes after the falling wreck of the own aircraft. */
const WATCH_DISTANCE = 55;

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
  private shake = 0;
  /** Opening of the lens that goes with the speed, and 0..1 for the push of the boost. */
  private pace = BASE_FOV;
  private push = 0;
  private time = 0;
  private settled = false;
  /** Seconds since the own aircraft was lost. */
  private lost = 0;
  private crashed = false;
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

  /** `wreck` is where the own aircraft falls after a loss. */
  update(frame: Frame, aim: AimPoint | null, lookBack: boolean, wreck: Vec3 | null, dt: number): void {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 1.5);
    const own = frame.own?.aircraft;
    this.chasing = own?.alive === true;
    if (own?.alive) this.chase(own, aim, lookBack, dt);
    else if (own) this.watch(own, wreck, dt);
    else this.spectate(frame, dt);
  }

  private chase(aircraft: AircraftFrame, aim: AimPoint | null, lookBack: boolean, dt: number): void {
    this.lost = 0;
    const { attitude, load, speed } = aircraft;
    const canopy = toVector(rotateByAttitude(attitude, vec3(0, 1, 0)));
    const nose = toVector(forwardOf(attitude));
    const wanted = this.view !== 'nose' && aim ? toVector(forwardOf({ ...aim, bank: 0 })) : nose;
    if (!this.settled) {
      this.settled = true;
      this.look.copy(wanted);
      this.up.set(0, 1, 0);
    }
    const follow = 1 - Math.exp(-(aim ? 13 : 5.5) * dt);
    this.look.lerp(wanted, follow).normalize();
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
      this.point(lookBack ? nose.negate() : nose, canopy);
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
      const free = terrain.skylineAt(ahead.x, ahead.z) < camera.position.y;
      if (free) camera.position.addScaledVector(way, 0.85 * Math.exp(-0.5 * this.lost) * dt);
      // A steep dive would soon be a dot, so the camera goes after it.
      const target = toVector(wreck);
      const beyond = Math.max(0, 1 - WATCH_DISTANCE / camera.position.distanceTo(target));
      camera.position.lerp(target, beyond * (1 - Math.exp(-1.4 * dt)));
      const room = terrain.skylineAt(camera.position.x, camera.position.z) + 8;
      if (camera.position.y < room) camera.position.y = damp(camera.position.y, room, 3, dt);
    }
    camera.position.y = Math.max(camera.position.y, terrain.surfaceAt(camera.position.x, camera.position.z) + 3);
    this.look.lerp(toVector(wreck ?? position).sub(camera.position).normalize(), 1 - Math.exp(-7 * dt)).normalize();
    camera.lookAt(camera.position.clone().add(this.look));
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

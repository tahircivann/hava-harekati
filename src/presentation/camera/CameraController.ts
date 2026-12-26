import { PerspectiveCamera, Vector3 } from 'three';
import type { AircraftFrame, Frame } from '../../application/Frame';
import type { GameEvent } from '../../domain/shared/events';
import { GUARD } from '../../domain/shared/Faction';
import { add, damp, distance, lerp, lerpAngle, rotateByAttitude, vec3, type Vec3 } from '../../domain/shared/math';
import type { Terrain } from '../../domain/world/Terrain';

const BASE_FOV = 62;

const VIEWS = ['chase', 'far', 'nose'] as const;
const REACH = { chase: { back: 15.5, up: 4.3 }, far: { back: 27, up: 7.5 } } as const;

/** Third-person chase camera that lags behind the aircraft, so turns and boosts can be felt. */
export class CameraController {
  readonly camera = new PerspectiveCamera(BASE_FOV, 1, 2, 12000);
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private shake = 0;
  private time = 0;
  private settled = false;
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
      if (event.type === 'bombExploded') {
        const near = 1 - distance(event.position, this.camera.position) / 420;
        this.shake = Math.min(1, this.shake + Math.max(0, near) * 0.7);
      }
    }
  }

  update(frame: Frame, lookBack: boolean, dt: number): void {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 1.5);
    const own = frame.own?.aircraft;
    this.chasing = own?.alive === true;
    if (own?.alive) this.chase(own, lookBack, dt);
    else if (own) this.watch(own.position);
    else this.spectate(frame, dt);
  }

  private chase(aircraft: AircraftFrame, lookBack: boolean, dt: number): void {
    const { yaw, pitch, bank } = aircraft.attitude;
    if (!this.settled) {
      this.settled = true;
      this.yaw = yaw;
      this.pitch = pitch;
      this.roll = 0;
    }
    this.yaw = lerpAngle(this.yaw, yaw, 1 - Math.exp(-5.5 * dt));
    this.pitch = damp(this.pitch, pitch, 6, dt);
    this.roll = damp(this.roll, Math.sin(bank) * 0.34, 5, dt);
    const fov = lerp(BASE_FOV - 2, BASE_FOV + 15, Math.min(1, aircraft.speed / 150));
    this.camera.fov = damp(this.camera.fov, fov, 3, dt);
    this.camera.updateProjectionMatrix();

    const behind = lookBack ? -1 : 1;
    if (this.view === 'nose') {
      const nose = add(aircraft.position, rotateByAttitude(aircraft.attitude, vec3(0, 1.1, -1)));
      this.camera.position.set(nose.x, nose.y, nose.z);
      this.camera.rotation.set(pitch * behind + this.wobble(1.1), yaw + (lookBack ? Math.PI : 0), bank * behind + this.wobble(2.3), 'YXZ');
      return;
    }
    const { back, up } = REACH[this.view];
    const reach = back * behind;
    const c = Math.cos(this.pitch);
    const position = new Vector3(
      aircraft.position.x + Math.sin(this.yaw) * c * reach,
      aircraft.position.y - Math.sin(this.pitch) * reach + up,
      aircraft.position.z + Math.cos(this.yaw) * c * reach,
    );
    position.y = Math.max(position.y, this.terrain.surfaceAt(position.x, position.z) + 3);
    this.camera.position.copy(position);
    this.camera.rotation.set(
      this.pitch * behind + this.wobble(1.1),
      this.yaw + (lookBack ? Math.PI : 0) + this.wobble(1.7),
      this.roll * behind + this.wobble(2.3),
      'YXZ',
    );
  }

  /** After a crash: stay where the camera is and look at the wreck. */
  private watch(position: Vec3): void {
    this.camera.lookAt(position.x, position.y, position.z);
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

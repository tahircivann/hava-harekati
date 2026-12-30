import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  ACESFilmicToneMapping,
  CircleGeometry,
  PCFShadowMap,
  Quaternion,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
  type Object3D,
  type PerspectiveCamera,
  type Texture,
} from 'three';
import type { AircraftFrame, Frame, StructureFrame } from '../../application/Frame';
import { AIRCRAFT_SPECS } from '../../domain/aircraft/AircraftSpec';
import type { MissionDefinition } from '../../domain/mission/MissionDefinition';
import type { PilotRecord } from '../../domain/mission/PilotRoster';
import type { GameEvent } from '../../domain/shared/events';
import { GUARD } from '../../domain/shared/Faction';
import { add, addScaled, clamp, rotateByAttitude, scale, vec3, type Attitude, type Vec3 } from '../../domain/shared/math';
import type { Terrain } from '../../domain/world/Terrain';
import { SERVICE_HEIGHT, SERVICE_RADIUS } from '../../domain/world/WorldManager';
import { liveryOf } from '../liveries';
import type { Quality } from '../settings';
import { markHits, skinDetail, type AircraftSkin } from './AircraftSkin';
import { ATMOSPHERES } from './atmosphere';
import { SurfaceRig } from './ControlSurfaces';
import { Effects } from './Effects';
import { createDetailTexture } from './detail';
import { Landscape } from './Landscape';
import { installHaze } from './haze';
import { modelDetail, modelGlow, type ModelLibrary } from './ModelLibrary';
import { QualityGovernor } from './quality';
import { Sea } from './Sea';
import { FOG_FAR, FOG_NEAR, Sky } from './Sky';

const MAX_TRACERS = 500;
const TRACER_LENGTH = 11;
/** Per second. */
const SMOKE_PUFFS = 42;
const SHROUD_PUFFS = 26;
/** Metres between two puffs behind a rocket. */
const ROCKET_PUFF_GAP = 3;
const GUARD_TRACER = new Color('#ffe48a');
const RAIDER_TRACER = new Color('#ff6a3d');
const WING_TIP: Readonly<Record<AircraftFrame['model'], number>> = { kestrel: 5.3, swift: 4.7, heron: 7.6, f16: 4.6, shrike: 4.8, pelican: 10.5 };

interface AircraftView {
  readonly object: Object3D;
  readonly skin: AircraftSkin;
  readonly propellers: readonly Object3D[];
  readonly rig: SurfaceRig;
  /** Under the wings, one or more in a part. They disappear from the last part to the first. */
  readonly rockets: readonly Object3D[];
  /** Colour of its smoke screen. */
  readonly smoke: Color;
}

interface StructureView {
  readonly object: Object3D;
  readonly dish: Object3D | undefined;
  destroyedFor: number;
  smokeIn: number;
}

/** A shot-down aircraft on its way to the ground. Visual only. */
interface Wreck {
  readonly object: Object3D;
  position: Vec3;
  velocity: Vec3;
  attitude: Attitude;
  readonly spin: number;
}

interface Scenery {
  readonly landscape: Landscape;
  readonly sea: Sea;
}

/** Draws frames. Holds no game state: everything here can be rebuilt from the next frame. */
export class GameRenderer {
  private readonly webgl: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly sky: Sky;
  private readonly effects = new Effects();
  private readonly battle = new Group();
  private readonly tracers: InstancedMesh;
  private readonly bombs: InstancedMesh;
  private readonly rockets: InstancedMesh;
  private readonly detail: Texture;
  /** Maps that have been shown so far. Building one takes a moment. */
  private readonly sceneries = new Map<Terrain, Scenery>();
  private readonly place = new Group();
  private terrain: Terrain;
  private scenery: Scenery;
  private readonly quality: QualityGovernor;
  private readonly landingZone: Mesh<CylinderGeometry, ShaderMaterial>;
  private readonly aircraft = new Map<string, AircraftView>();
  private readonly structures = new Map<string, StructureView>();
  private wrecks: Wreck[] = [];
  private lastFrame: Frame | null = null;
  private time = 0;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly models: ModelLibrary,
    terrain: Terrain,
    /** Phones and tablets start with less detail. */
    weakDevice: boolean,
  ) {
    this.quality = new QualityGovernor(weakDevice);
    this.webgl = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.webgl.toneMapping = ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 1.02;
    this.webgl.shadowMap.enabled = true;
    this.webgl.shadowMap.type = PCFShadowMap;

    installHaze();
    this.detail = createDetailTexture();
    modelDetail.value = this.detail;
    skinDetail.fine = !weakDevice;
    this.sky = new Sky(this.scene, this.webgl, weakDevice, this.detail);
    this.terrain = terrain;
    this.scenery = this.sceneryOf(terrain);
    this.tracers = new InstancedMesh(
      new BoxGeometry(1, 1, 1),
      new MeshBasicMaterial({ blending: AdditiveBlending, transparent: true, depthWrite: false, fog: false }),
      MAX_TRACERS,
    );
    this.tracers.instanceMatrix.setUsage(DynamicDrawUsage);
    this.tracers.frustumCulled = false;
    this.tracers.setColorAt(0, GUARD_TRACER);
    this.bombs = new InstancedMesh(models.geometry('bomb'), new MeshStandardMaterial({ vertexColors: true }), 32);
    this.bombs.frustumCulled = false;
    this.rockets = new InstancedMesh(models.geometry('rocket'), new MeshStandardMaterial({ vertexColors: true }), 64);
    this.rockets.frustumCulled = false;
    this.landingZone = createLandingZone();
    this.effects.object.renderOrder = 6;
    this.scene.add(
      this.sky.group,
      this.place,
      this.battle,
      this.tracers,
      this.bombs,
      this.rockets,
      this.landingZone,
      this.effects.object,
    );
    this.applyQuality();
    window.addEventListener('resize', () => this.resize());
  }

  chooseQuality(quality: Quality): void {
    this.quality.choose(quality);
    this.applyQuality();
  }

  /** Prepares the stage for a new mission. */
  begin(definition: MissionDefinition, terrain: Terrain): void {
    this.terrain = terrain;
    this.scenery = this.sceneryOf(terrain);
    const { landscape, sea } = this.scenery;
    this.place.clear();
    this.place.add(sea.mesh, landscape.group);
    const { x, z, height } = terrain.map.runway;
    this.landingZone.position.set(x, height + SERVICE_HEIGHT / 2, z);

    const atmosphere = ATMOSPHERES[definition.timeOfDay];
    this.sky.apply(atmosphere);
    sea.apply(atmosphere);
    landscape.apply(atmosphere);
    modelGlow.value = atmosphere.lamps;
    this.effects.setFog(this.sky.horizon, FOG_NEAR, FOG_FAR);
    this.effects.setBrightness(atmosphere.brightness);
    this.effects.clear();
    this.battle.clear();
    this.aircraft.clear();
    this.structures.clear();
    this.wrecks = [];
    this.lastFrame = null;
    this.applyQuality();
  }

  private sceneryOf(terrain: Terrain): Scenery {
    let scenery = this.sceneries.get(terrain);
    if (!scenery) {
      scenery = {
        landscape: new Landscape(terrain, this.models, this.detail),
        sea: new Sea(terrain, this.sky.sunDirection, this.sky.horizon, this.detail),
      };
      this.sceneries.set(terrain, scenery);
    }
    return scenery;
  }

  render(frame: Frame, events: readonly GameEvent[], camera: PerspectiveCamera, hideOwn: boolean, dt: number): void {
    this.time += dt;
    if (this.quality.observe(dt)) this.applyQuality();
    markHits(events, frame.aircraft, (id) => this.aircraft.get(id)?.skin);
    for (const event of events) this.show(event);
    this.drawAircraft(frame, dt);
    const own = frame.own && this.aircraft.get(frame.own.aircraft.id);
    if (own) own.object.visible = !hideOwn;
    this.drawStructures(frame, dt);
    this.drawProjectiles(frame, dt, camera);
    this.stepWrecks(dt);
    this.landingZone.visible = frame.mission.kind === 'returnToBase' && frame.mission.phase === 'active';
    this.landingZone.material.uniforms.uTime!.value = this.time;
    this.effects.update(dt);
    this.scenery.sea.update(camera.position, dt);
    const focus = frame.own?.aircraft.position ?? camera.position;
    this.sky.follow(camera.position, new Vector3(focus.x, focus.y, focus.z));
    this.webgl.render(this.scene, camera);
    this.lastFrame = frame;
  }

  private applyQuality(): void {
    const { shadows, trees } = this.quality.level;
    this.sky.shadows = shadows;
    this.scenery.landscape.showTrees(trees);
    this.resize();
  }

  private resize(): void {
    const { pixelRatio } = this.quality.level;
    this.webgl.setPixelRatio(Math.min(window.devicePixelRatio, pixelRatio));
    this.webgl.setSize(window.innerWidth, window.innerHeight, false);
  }

  private show(event: GameEvent): void {
    const { effects } = this;
    switch (event.type) {
      case 'gunFired': {
        const shooter = this.lastFrame?.aircraft.find((a) => a.id === event.by);
        effects.muzzleFlash(event.origin, shooter?.velocity ?? vec3(0, 0, 0));
        break;
      }
      case 'bulletImpact':
        if (event.surface === 'water') effects.splash(event.position, 0.35);
        else if (event.surface === 'ground') effects.dust(event.position, 0.7);
        else effects.sparks(event.position);
        break;
      case 'bombExploded':
        effects.explosion(event.position, 1.25);
        if (event.onWater) effects.splash(event.position, 3.4);
        else effects.dust(event.position, 3);
        break;
      case 'rocketExploded':
        effects.explosion(event.position, event.surface === 'air' ? 0.3 : 0.55);
        if (event.surface === 'water') effects.splash(event.position, 1.6);
        break;
      case 'aircraftDestroyed':
        effects.explosion(event.position, 0.75);
        this.addWreck(event.id, event.position);
        break;
      case 'structureDestroyed':
        effects.explosion(add(event.position, vec3(0, 6, 0)), 2.1);
        effects.explosion(add(event.position, vec3(9, 3, -6)), 1.3);
        break;
      default:
        break;
    }
  }

  private drawAircraft(frame: Frame, dt: number): void {
    const present = new Set<string>();
    for (const aircraft of frame.aircraft) {
      if (!aircraft.alive) continue;
      present.add(aircraft.id);
      let view = this.aircraft.get(aircraft.id);
      if (!view) {
        view = this.createAircraft(aircraft, frame.mission.pilots);
        this.aircraft.set(aircraft.id, view);
        this.battle.add(view.object);
      }
      pose(view.object, aircraft.position, aircraft.attitude);
      // The wings need an angle to the air to pull, the more so the slower it goes.
      // Flaps give lift without it, and the rudder pushes the nose off the flight path.
      const { surfaces } = aircraft;
      view.object.rotateX(clamp(aircraft.load * 0.016 * (80 / aircraft.speed) ** 2, -0.08, 0.17) - surfaces.flaps * 0.05);
      view.object.rotateY(-surfaces.rudder * 0.09);
      view.rig.move(surfaces);
      view.skin.setDamage(1 - aircraft.health);
      view.rockets.forEach((rocket, i) => (rocket.visible = i < Math.ceil((aircraft.rockets / AIRCRAFT_SPECS[aircraft.model].maxRockets) * view.rockets.length)));
      for (const propeller of view.propellers) propeller.rotation.z += dt * (26 + aircraft.speed * 0.16);
      this.trail(aircraft, view, aircraft.id === frame.own?.aircraft.id, dt);
    }
    for (const [id, view] of this.aircraft) {
      if (present.has(id)) continue;
      this.battle.remove(view.object);
      this.aircraft.delete(id);
    }
  }

  private createAircraft(aircraft: AircraftFrame, pilots: readonly PilotRecord[]): AircraftView {
    const object = this.models.create(aircraft.model, liveryOf(aircraft.id, pilots));
    const propellers = object.children.filter((child) => child.name.startsWith('Prop'));
    for (const propeller of propellers) propeller.add(createBlur(propeller));
    const rockets = object.children.filter((child) => child.name.startsWith('Rocket')).sort((a, b) => a.name.localeCompare(b.name));
    const smoke = new Color('#c9cccb').lerp(new Color(liveryOf(aircraft.id, pilots)), 0.72);
    // A wreck looks like the aircraft it was a moment ago, only worse.
    const before = this.aircraft.get(aircraft.id)?.skin;
    const skin = object.userData.skin as AircraftSkin;
    skin.start(1 - aircraft.health, before);
    if (before) skin.setDamage(1);
    return { object, skin, rig: new SurfaceRig(object), propellers, rockets, smoke };
  }

  private trail(aircraft: AircraftFrame, view: AircraftView, own: boolean, dt: number): void {
    const at = (x: number, y: number, z: number): Vec3 =>
      add(aircraft.position, rotateByAttitude(aircraft.attitude, vec3(x, y, z)));
    const chance = (perSecond: number): boolean => Math.random() < perSecond * dt;
    if (aircraft.health < 0.6 && chance(aircraft.health < 0.3 ? 45 : 22)) {
      this.effects.smoke(at(0, 0.2, -1), aircraft.health < 0.3);
    }
    if (aircraft.smoking) {
      // The own screen starts behind the camera, or one would see nothing else.
      const start = own ? 34 : 4;
      for (let puffs = dt * SMOKE_PUFFS; Math.random() < puffs; puffs--) {
        this.effects.screen(at(0, 0, start + Math.random() * aircraft.speed * dt), aircraft.velocity, view.smoke);
      }
      if (own) {
        for (const side of [-1, 1]) this.effects.stream(at(side * WING_TIP[aircraft.model], 0, 0.8 + Math.random() * aircraft.speed * dt), view.smoke);
      } else if (chance(SHROUD_PUFFS)) this.effects.shroud(at(0, 0, -3), aircraft.velocity, view.smoke);
    }
    if (aircraft.model === 'f16') {
      this.effects.flame(at(0, 0.1, 6.9), aircraft.velocity, aircraft.boosting ? 1.7 : 0.8);
      if (aircraft.boosting) this.effects.flame(at(0, 0.1, 8), aircraft.velocity, 1.2);
    } else if (aircraft.boosting && chance(70)) this.effects.exhaust(at(Math.random() < 0.5 ? -1 : 1, -0.4, 0.2));
    const tip = WING_TIP[aircraft.model];
    if (aircraft.load > 4.6) {
      if (chance(60)) this.effects.vapour(at(tip, 0, 0.4));
      if (chance(60)) this.effects.vapour(at(-tip, 0, 0.4));
    }
  }

  private drawStructures(frame: Frame, dt: number): void {
    for (const structure of frame.structures) {
      let view = this.structures.get(structure.id);
      if (!view) {
        const object = this.models.create(structure.kind);
        pose(object, structure.position, { yaw: structure.yaw, pitch: 0, bank: 0 });
        view = { object, dish: object.getObjectByName('Dish'), destroyedFor: 0, smokeIn: 0 };
        this.structures.set(structure.id, view);
        this.battle.add(object);
      }
      if (structure.health > 0) {
        if (view.dish) view.dish.rotation.y += dt * (structure.kind === 'radar' ? 0.9 : 0.4);
      } else {
        this.drawRuin(structure, view, dt);
      }
    }
  }

  private drawRuin(structure: StructureFrame, view: StructureView, dt: number): void {
    view.destroyedFor += dt;
    const t = Math.min(1, view.destroyedFor / (structure.kind === 'ship' ? 11 : 0.5));
    if (structure.kind === 'ship') {
      view.object.position.y = -20 * t * t;
      view.object.rotation.set(0.35 * t, structure.yaw, 0.5 * t);
      if (t === 1) view.object.visible = false;
    } else {
      view.object.scale.set(1, 1 - 0.78 * t, 1);
    }
    view.smokeIn -= dt;
    if (view.smokeIn <= 0 && (structure.kind !== 'ship' || t < 1)) {
      view.smokeIn = 0.14;
      this.effects.pyre(add(structure.position, vec3(0, 4, 0)));
    }
  }

  private drawProjectiles(frame: Frame, dt: number, camera: PerspectiveCamera): void {
    const matrix = new Matrix4();
    const position = new Vector3();
    const direction = new Vector3();
    const rotation = new Quaternion();
    const size = new Vector3();
    const forward = new Vector3(0, 0, -1);
    const side = frame.own?.aircraft.faction ?? GUARD;
    const raiders = new Set(frame.aircraft.filter((a) => a.faction !== side).map((a) => a.id));
    let tracers = 0;
    let bombs = 0;
    let rockets = 0;
    for (const { kind, ownerId, homing, position: at, velocity } of frame.projectiles) {
      position.set(at.x, at.y, at.z);
      rotation.setFromUnitVectors(forward, direction.set(velocity.x, velocity.y, velocity.z).normalize());
      if (kind === 'bomb') {
        if (bombs < this.bombs.instanceMatrix.count) {
          this.bombs.setMatrixAt(bombs++, matrix.compose(position, rotation, size.setScalar(1.3)));
        }
      } else if (kind === 'rocket') {
        if (rockets < this.rockets.instanceMatrix.count) {
          this.rockets.setMatrixAt(rockets++, matrix.compose(position, rotation, size.setScalar(homing ? 1.3 : 0.9)));
        }
        const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
        const behind = (metres: number): Vec3 => addScaled(at, velocity, -metres / speed);
        this.effects.flame(behind(2.4), velocity, 1.6);
        for (let gone = Math.random() * ROCKET_PUFF_GAP; gone < speed * dt; gone += ROCKET_PUFF_GAP) this.effects.rocketTrail(behind(3 + gone));
      } else if (tracers < MAX_TRACERS) {
        // Never thinner than about a pixel, or distant tracers flicker.
        const width = Math.max(0.16, camera.position.distanceTo(position) * 0.0011);
        this.tracers.setMatrixAt(tracers, matrix.compose(position, rotation, size.set(width, width, TRACER_LENGTH)));
        const hostile = raiders.has(ownerId) || !frame.aircraft.some((a) => a.id === ownerId);
        this.tracers.setColorAt(tracers++, hostile ? RAIDER_TRACER : GUARD_TRACER);
      }
    }
    this.tracers.count = tracers;
    this.tracers.instanceMatrix.needsUpdate = true;
    if (this.tracers.instanceColor) this.tracers.instanceColor.needsUpdate = true;
    this.bombs.count = bombs;
    this.bombs.instanceMatrix.needsUpdate = true;
    this.rockets.count = rockets;
    this.rockets.instanceMatrix.needsUpdate = true;
  }

  private addWreck(id: string, position: Vec3): void {
    const last = this.lastFrame?.aircraft.find((a) => a.id === id);
    if (!last || position.y - this.terrain.surfaceAt(position.x, position.z) < 6) return;
    const { object } = this.createAircraft(last, this.lastFrame?.mission.pilots ?? []);
    this.battle.add(object);
    this.wrecks.push({
      object,
      position,
      velocity: scale(last.velocity, 0.8),
      attitude: last.attitude,
      spin: (Math.random() < 0.5 ? -1 : 1) * (2 + Math.random() * 3),
    });
  }

  private stepWrecks(dt: number): void {
    this.wrecks = this.wrecks.filter((wreck) => {
      wreck.velocity = { ...wreck.velocity, y: wreck.velocity.y - 17 * dt };
      wreck.position = add(wreck.position, scale(wreck.velocity, dt));
      const { yaw, pitch, bank } = wreck.attitude;
      wreck.attitude = { yaw, pitch: Math.max(-1.3, pitch - 0.5 * dt), bank: bank + wreck.spin * dt };
      pose(wreck.object, wreck.position, wreck.attitude);
      if (Math.random() < 50 * dt) this.effects.smoke(wreck.position, true);

      const ground = this.terrain.heightAt(wreck.position.x, wreck.position.z);
      if (wreck.position.y > Math.max(0, ground)) return true;
      if (ground < 0) this.effects.splash({ ...wreck.position, y: 0 }, 2.6);
      else this.effects.explosion(wreck.position, 1);
      this.battle.remove(wreck.object);
      return false;
    });
  }
}

/** What the eye makes of blades that turn too fast to follow. */
const blurMaterial = new ShaderMaterial({
  transparent: true,
  depthWrite: false,
  side: DoubleSide,
  vertexShader: /* glsl */ `
    varying vec2 vPlace;
    void main() {
      vPlace = uv * 2.0 - 1.0;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    varying vec2 vPlace;
    void main() {
      float r = length(vPlace);
      float streak = 0.6 + 0.4 * sin(atan(vPlace.y, vPlace.x) * 3.0 + r * 1.5);
      float tip = smoothstep(0.86, 0.93, r) * smoothstep(1.0, 0.96, r);
      float alpha = smoothstep(0.2, 0.35, r) * smoothstep(1.0, 0.94, r) * 0.2 * streak + tip * 0.12;
      gl_FragColor = vec4(mix(vec3(0.05), vec3(0.6, 0.45, 0.12), tip), alpha);
    }`,
});

const createBlur = (propeller: Object3D): Mesh => {
  const { geometry } = propeller as Mesh;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const disc = new Mesh(new CircleGeometry(geometry.boundingSphere!.radius, 40), blurMaterial);
  disc.position.z = -0.12;
  return disc;
};

const pose = (object: Object3D, position: Vec3, { yaw, pitch, bank }: Attitude): void => {
  object.position.set(position.x, position.y, position.z);
  object.rotation.set(pitch, yaw, bank, 'YXZ');
};

/** Curtain of light around the area that counts as being home. */
const createLandingZone = (): Mesh<CylinderGeometry, ShaderMaterial> => {
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uColour: { value: new Color('#ffc94a') } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColour;
      varying vec2 vUv;
      void main() {
        float bars = smoothstep(0.42, 0.5, abs(fract(vUv.x * 36.0 + uTime * 0.25) - 0.5));
        float strength = pow(1.0 - vUv.y, 1.6) * (0.22 + bars * 0.4);
        gl_FragColor = vec4(uColour * strength, strength);
        #include <colorspace_fragment>
      }`,
  });
  const zone = new Mesh(new CylinderGeometry(SERVICE_RADIUS, SERVICE_RADIUS, SERVICE_HEIGHT, 72, 1, true), material);
  zone.renderOrder = 4;
  return zone;
};

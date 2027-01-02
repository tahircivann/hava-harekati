import {
  AdditiveBlending,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  ACESFilmicToneMapping,
  PCFShadowMap,
  Quaternion,
  Scene,
  ShaderChunk,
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
import { add, addScaled, clamp, distance, rotateByAttitude, scale, vec3, type Attitude, type Vec3 } from '../../domain/shared/math';
import type { Terrain } from '../../domain/world/Terrain';
import { CLOUD_TOP } from '../../domain/world/weather';
import { SERVICE_HEIGHT, SERVICE_RADIUS } from '../../domain/world/WorldManager';
import { liveryOf } from '../liveries';
import type { Quality } from '../settings';
import { markHits, skinDetail, type AircraftSkin } from './AircraftSkin';
import { ATMOSPHERES } from './atmosphere';
import { Light } from './Light';
import { installShade } from './Shade';
import { Storm } from './Storm';
import { inscriptionOf, type Inscription } from './Markings';
import { BodyMotion, roughAir, seedOf } from './BodyMotion';
import { SurfaceRig } from './ControlSurfaces';
import { ExhaustFlames } from './ExhaustFlames';
import { Effects } from './Effects';
import { createDetailTexture } from './detail';
import { Gunfire } from './Gunfire';
import { Landscape } from './Landscape';
import { installHaze } from './haze';
import { isJet, modelDetail, modelGlow, type ModelLibrary } from './ModelLibrary';
import { Propeller } from './Propeller';
import { QualityGovernor } from './quality';
import { Sea } from './Sea';
import { FOG_FAR, FOG_NEAR, Sky } from './Sky';
import { Wrecks } from './Wrecks';

/** Per second. */
const SMOKE_PUFFS = 42;
const SHROUD_PUFFS = 26;
/** Metres between two puffs behind a rocket. */
const ROCKET_PUFF_GAP = 3;
const WING_TIP: Readonly<Record<AircraftFrame['model'], number>> = { kestrel: 5.4, swift: 5.3, heron: 7.7, f16: 4.7, spitfire: 5.5, bf109: 4.9, kaan: 6.7, shrike: 5, pelican: 10.4 };

interface AircraftView {
  readonly model: AircraftFrame['model'];
  readonly object: Object3D;
  readonly skin: AircraftSkin;
  readonly propellers: readonly Propeller[];
  readonly motion: BodyMotion;
  readonly flames: ExhaustFlames;
  /** Stands in for all parts but the propellers when it is far away. */
  readonly distant: Object3D;
  readonly parts: readonly Object3D[];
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

interface Scenery {
  readonly landscape: Landscape;
  readonly sea: Sea;
}

/** Brightness of the picture, and how much a blast right in front adds to it for a moment. */
const EXPOSURE = 1.02;
const DAZZLED = 1.7;
/** A rocket that hit an aircraft exploded this close to its middle, m. */
const ROCKET_REACH = 20;
/** How often an aircraft that was shot down with guns blows up at once. */
const TANK_CHANCE = 0.25;
/** Metres between the puffs of soot behind a boosting propeller aircraft. */
const EXHAUST_GAP = 2.6;

const inscribe = ({ id, callsign }: AircraftFrame, pilots: readonly PilotRecord[]): Inscription => inscriptionOf(callsign, pilots.findIndex((pilot) => pilot.id === id), seedOf(id));

/** Draws frames. Holds no game state: everything here can be rebuilt from the next frame. */
export class GameRenderer {
  private readonly webgl: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly sky: Sky;
  private readonly storm: Storm;
  private readonly effects: Effects;
  private readonly gunfire: Gunfire;
  private readonly battle = new Group();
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
  private readonly wrecks: Wrecks;
  private strikes: Vec3[] = [];
  private lastFrame: Frame | null = null;
  private time = 0;
  private readonly look = new Vector3();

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
    this.webgl.toneMappingExposure = EXPOSURE;
    this.webgl.shadowMap.enabled = true;
    this.webgl.shadowMap.type = PCFShadowMap;

    installHaze();
    installShade(ShaderChunk.lights_fragment_begin);
    this.detail = createDetailTexture();
    modelDetail.value = this.detail;
    skinDetail.fine = !weakDevice;
    this.sky = new Sky(this.scene, this.webgl, weakDevice, this.detail);
    this.storm = new Storm(this.detail, this.sky.sunDirection, (x, z) => this.terrain.surfaceAt(x, z));
    this.effects = new Effects(this.detail, this.sky.sunDirection);
    this.gunfire = new Gunfire(this.effects);
    this.terrain = terrain;
    this.scenery = this.sceneryOf(terrain);
    this.wrecks = new Wrecks(this.battle, this.effects, terrain);
    this.bombs = new InstancedMesh(models.geometry('bomb'), new MeshStandardMaterial({ vertexColors: true }), 32);
    this.bombs.frustumCulled = false;
    this.rockets = new InstancedMesh(models.geometry('rocket'), new MeshStandardMaterial({ vertexColors: true }), 64);
    this.rockets.frustumCulled = false;
    this.landingZone = createLandingZone();
    this.scene.add(
      this.sky.group,
      this.storm.group,
      this.place,
      this.battle,
      this.gunfire.object,
      this.bombs,
      this.rockets,
      this.landingZone,
      this.effects.object,
    );
    this.applyQuality();
    window.addEventListener('resize', () => this.resize());
  }

  get context(): WebGLRenderingContext | WebGL2RenderingContext {
    return this.webgl.getContext();
  }

  /** For reports. */
  get levelName(): string {
    const { pixelRatio, shadows } = this.quality.level;
    return `${pixelRatio}x${shadows ? '' : ' without shadows'}`;
  }

  /** Whether explosions light up the whole picture. */
  set flashes(on: boolean) {
    this.effects.dazzle.enabled = on;
    this.storm.flashes = on;
  }

  /** 0..1, how much rain falls on the camera. */
  get rainfall(): number {
    return this.storm.rainfall;
  }

  /** Where lightning has struck since the last call. */
  takeStrikes(): Vec3[] {
    return this.strikes.splice(0);
  }

  /** True once the level of detail is known to suit the device. */
  get proven(): boolean {
    return this.quality.proven;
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
    const overcast = definition.timeOfDay === 'storm';
    const light = overcast ? this.storm.below : Light.of(atmosphere, FOG_NEAR, FOG_FAR);
    this.sky.begin(terrain, atmosphere, overcast ? [light, this.storm.above] : [light], overcast);
    this.storm.group.visible = false;
    if (overcast) this.storm.begin();
    this.strikes = [];
    landscape.apply(atmosphere);
    modelGlow.value = atmosphere.lamps;
    this.gunfire.begin(atmosphere.brightness);
    this.paint(light);
    this.effects.clear();
    this.battle.clear();
    this.aircraft.clear();
    this.structures.clear();
    this.wrecks.clear();
    this.wrecks.terrain = terrain;
    this.lastFrame = null;
    this.applyQuality();
  }

  private paint(light: Light): void {
    this.sky.paint(light);
    // Shows through the edge of a cloud close to the eye.
    this.webgl.setClearColor(this.sky.horizon);
    this.scenery.sea.paint(light);
    this.effects.setFog(this.sky.horizon, light.fogNear, light.fogFar);
    this.effects.setBrightness(light.brightness);
    this.gunfire.setFog(light.fogNear, light.fogFar);
  }

  private stormAround({ position }: PerspectiveCamera, dt: number): void {
    const { storm } = this;
    const strike = storm.step(position, dt);
    if (strike) this.strikes.push(strike.to);
    this.paint(storm.light);
    this.sky.reflect(position.y > CLOUD_TOP ? storm.above : storm.below);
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

  /** Where the last aircraft of this pilot is falling or has come down, for the camera. */
  wreckOf(id: string): Vec3 | null {
    return this.wrecks.whereIs(id);
  }

  /** `still`: the battle is paused, so nothing in the air may move. */
  render(frame: Frame, events: readonly GameEvent[], camera: PerspectiveCamera, hideOwn: boolean, dt: number, still = false): void {
    this.time += dt;
    if (this.quality.observe(dt)) this.applyQuality();
    this.effects.watch(camera.position, camera.getWorldDirection(this.look));
    markHits(events, frame.aircraft, (id) => this.aircraft.get(id)?.skin);
    for (const event of events) this.show(event, events, frame);
    this.drawAircraft(frame, camera.position, dt, still);
    const own = frame.own && this.aircraft.get(frame.own.aircraft.id);
    if (own) own.object.visible = !hideOwn;
    this.drawStructures(frame, dt);
    this.drawProjectiles(frame, dt);
    this.wrecks.step(still ? 0 : dt);
    this.landingZone.visible = frame.mission.kind === 'returnToBase' && frame.mission.phase === 'active';
    this.landingZone.material.uniforms.uTime!.value = this.time;
    this.effects.update(dt);
    this.webgl.toneMappingExposure = EXPOSURE * (1 + DAZZLED * this.effects.dazzle.level);
    this.sky.drift(still ? 0 : dt);
    if (this.storm.group.visible) this.stormAround(camera, still ? 0 : dt);
    this.scenery.sea.update(camera.position, dt);
    this.scenery.landscape.update(camera.position);
    const focus = frame.own?.aircraft.alive ? frame.own.aircraft.position : camera.position;
    this.sky.follow(camera.position, new Vector3(focus.x, focus.y, focus.z));
    this.webgl.render(this.scene, camera);
    this.lastFrame = frame;
  }

  private applyQuality(): void {
    const { shadows, trees, near, blast } = this.quality.level;
    this.sky.shadows = shadows;
    this.effects.detail = blast;
    this.storm.drops = blast;
    this.scenery.landscape.showTrees(trees, near);
    this.resize();
  }

  private resize(): void {
    const { pixelRatio } = this.quality.level;
    this.webgl.setPixelRatio(Math.min(window.devicePixelRatio, pixelRatio));
    this.webgl.setSize(window.innerWidth, window.innerHeight, false);
  }

  private show(event: GameEvent, events: readonly GameEvent[], frame: Frame): void {
    const { effects } = this;
    switch (event.type) {
      case 'gunFired':
        this.gunfire.fire(event.by, event.origin, event.velocity, frame.aircraft.find((a) => a.id === event.by));
        if (!event.gunner) this.aircraft.get(event.by)?.motion.kick();
        break;
      case 'bulletImpact':
        this.gunfire.hit(event.position, event.surface, this.lastFrame);
        break;
      case 'bombExploded':
        effects.explosion(event.position, 1.25, event.onWater ? 'water' : 'ground');
        break;
      case 'rocketExploded':
        effects.explosion(event.position, event.surface === 'air' ? 0.3 : 0.55, event.surface === 'water' ? 'water' : event.surface === 'ground' ? 'ground' : 'air');
        break;
      case 'aircraftHit':
        this.aircraft.get(event.id)?.motion.jolt();
        break;
      case 'aircraftDestroyed':
        this.addWreck(event.id, event.position, events.some((other) => other.type === 'rocketExploded' && other.surface === 'aircraft' && distance(other.position, event.position) < ROCKET_REACH));
        break;
      case 'structureDestroyed':
        effects.explosion(add(event.position, vec3(0, 6, 0)), 2.1, 'ground');
        effects.explosion(add(event.position, vec3(9, 3, -6)), 1.3, 'ground', undefined, 0.35);
        break;
      default:
        break;
    }
  }

  private drawAircraft(frame: Frame, eye: Vector3, dt: number, still: boolean): void {
    const { near } = this.quality.level;
    const present = new Set<string>();
    for (const aircraft of frame.aircraft) {
      if (!aircraft.alive) continue;
      present.add(aircraft.id);
      let view = this.aircraft.get(aircraft.id);
      if (!view || view.model !== aircraft.model) {
        // Somebody may have changed to another aircraft.
        if (view) this.battle.remove(view.object);
        view = this.createAircraft(aircraft, frame.mission.pilots);
        this.aircraft.set(aircraft.id, view);
        this.battle.add(view.object);
      }
      pose(view.object, aircraft.position, aircraft.attitude);
      const own = aircraft.id === frame.own?.aircraft.id;
      view.motion.step(aircraft, roughAir(this.terrain, aircraft.position, aircraft.speed), own, still ? 0 : dt);
      view.motion.apply(view.object);
      // The wings need an angle to the air to pull, the more so the slower it goes.
      // Flaps give lift without it, and the rudder pushes the nose off the flight path.
      const { surfaces } = aircraft;
      view.object.rotateX(clamp(aircraft.load * 0.016 * (80 / aircraft.speed) ** 2, -0.08, 0.17) - surfaces.flaps * 0.05);
      view.object.rotateY(-surfaces.rudder * 0.09);
      const far = !own && eye.distanceTo(view.object.position) > near;
      view.distant.visible = far;
      for (const part of view.parts) part.visible = !far;
      if (!far) view.rig.move(surfaces);
      view.skin.setDamage(1 - aircraft.health);
      view.rockets.forEach((rocket, i) => (rocket.visible = !far && i < Math.ceil((aircraft.rockets / AIRCRAFT_SPECS[aircraft.model].maxRockets) * view.rockets.length)));
      for (const propeller of view.propellers) propeller.run(aircraft.speed, dt);
      view.flames.step(aircraft.boosting, still ? 0 : dt);
      this.trail(aircraft, view, own, far, dt);
    }
    for (const [id, view] of this.aircraft) {
      if (present.has(id)) continue;
      this.battle.remove(view.object);
      this.aircraft.delete(id);
    }
  }

  private createAircraft(aircraft: AircraftFrame, pilots: readonly PilotRecord[]): AircraftView {
    const object = this.models.create(aircraft.model, liveryOf(aircraft.id, pilots), inscribe(aircraft, pilots));
    const propellers = object.children.filter((child) => child.name.startsWith('Prop')).map((blades) => new Propeller(blades));
    const rockets = object.children.filter((child) => child.name.startsWith('Rocket')).sort((a, b) => a.name.localeCompare(b.name));
    const parts = object.children.filter((child) => !child.name.startsWith('Prop'));
    this.wrecks.prepare(object);
    const distant = this.models.createDistant(aircraft.model, liveryOf(aircraft.id, pilots), object);
    const flames = new ExhaustFlames(this.models.exhaustFlames(aircraft.model), isJet(aircraft.model));
    object.add(distant, flames.object);
    const smoke = new Color('#c9cccb').lerp(new Color(liveryOf(aircraft.id, pilots)), 0.72);
    const skin = object.userData.skin as AircraftSkin;
    skin.start(1 - aircraft.health);
    return { model: aircraft.model, object, flames, distant, parts, skin, rig: new SurfaceRig(object), propellers, motion: new BodyMotion(aircraft.model, seedOf(aircraft.id)), rockets, smoke };
  }

  private trail(aircraft: AircraftFrame, view: AircraftView, own: boolean, far: boolean, dt: number): void {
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
    const tip = WING_TIP[aircraft.model];
    if (aircraft.boosting && !far && !isJet(aircraft.model)) {
      // By distance and not by time, so that it has no gaps at any frame rate.
      const flown = aircraft.speed * dt;
      for (let gone = Math.random() * EXHAUST_GAP; gone < flown; gone += EXHAUST_GAP) {
        for (const side of [-1, 1]) this.effects.strainedExhaust(at(side * 0.8, -0.2, 1.5 + gone), aircraft.velocity);
      }
    }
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

  private drawProjectiles(frame: Frame, dt: number): void {
    const matrix = new Matrix4();
    const position = new Vector3();
    const direction = new Vector3();
    const rotation = new Quaternion();
    const size = new Vector3();
    const forward = new Vector3(0, 0, -1);
    let bombs = 0;
    let rockets = 0;
    for (const { kind, homing, position: at, velocity } of frame.projectiles) {
      if (kind === 'bullet') continue;
      position.set(at.x, at.y, at.z);
      rotation.setFromUnitVectors(forward, direction.set(velocity.x, velocity.y, velocity.z).normalize());
      if (kind === 'bomb') {
        if (bombs < this.bombs.instanceMatrix.count) {
          this.bombs.setMatrixAt(bombs++, matrix.compose(position, rotation, size.setScalar(1.3)));
        }
      } else {
        if (rockets < this.rockets.instanceMatrix.count) {
          this.rockets.setMatrixAt(rockets++, matrix.compose(position, rotation, size.setScalar(homing ? 1.3 : 0.9)));
        }
        const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
        const behind = (metres: number): Vec3 => addScaled(at, velocity, -metres / speed);
        this.effects.flame(behind(2.4), velocity, 1.6);
        for (let gone = Math.random() * ROCKET_PUFF_GAP; gone < speed * dt; gone += ROCKET_PUFF_GAP) this.effects.rocketTrail(behind(3 + gone));
      }
    }
    this.gunfire.draw(frame, frame.own?.aircraft.faction ?? GUARD, dt);
    this.bombs.count = bombs;
    this.bombs.instanceMatrix.needsUpdate = true;
    this.rockets.count = rockets;
    this.rockets.instanceMatrix.needsUpdate = true;
  }

  private addWreck(id: string, position: Vec3, byRocket: boolean): void {
    const last = this.lastFrame?.aircraft.find((a) => a.id === id);
    const drift = last ? scale(last.velocity, 0.6) : vec3(0, 0, 0);
    const apart = byRocket || Math.random() < TANK_CHANCE;
    this.effects.explosion(position, apart ? 1.15 : 0.7, 'air', drift);
    // The fuel goes up a moment after the warhead.
    if (apart) this.effects.explosion(add(position, scale(drift, 0.2)), 0.75, 'air', drift, 0.24);
    if (!last) return;
    const pilots = this.lastFrame?.mission.pilots ?? [];
    const object = this.models.create(last.model, liveryOf(id, pilots), inscribe(last, pilots));
    // A wreck looks like the aircraft it was a moment ago, only worse.
    const skin = object.userData.skin as AircraftSkin;
    skin.start(1 - last.health, this.aircraft.get(id)?.skin);
    skin.setDamage(1);
    this.wrecks.add(last, object, position, apart);
  }
}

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

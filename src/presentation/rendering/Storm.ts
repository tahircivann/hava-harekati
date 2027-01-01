import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
  type Color,
  type Texture,
} from 'three';
import { clamp, lerp, type Vec3 } from '../../domain/shared/math';
import { createRandom } from '../../domain/shared/random';
import { CLOUD_BASE, CLOUD_TOP, SIGHT_IN_CLOUD } from '../../domain/world/weather';
import { ABOVE_THE_STORM, ATMOSPHERES } from './atmosphere';
import { HAZE } from './haze';
import { Light } from './Light';
import { Lightning, type Strike } from './Lightning';

/** Metres before the cloud in which it gets misty. */
const MIST = 55;
/** Rain hides what is far away, but never an enemy within reach of a rocket. */
const RAIN_FOG = { near: 900, far: 5200 };
const CLEAR_FOG = { near: 1800, far: 7600 };
const DECK_REACH = 9000;

/** Edge of the box around the camera in which drops fall, m. */
const RAIN_BOX = 46;
const DROPS = 1500;
/** Metres per second. */
const FALL = new Vector3(5, -26, 3);
/** Seconds for which the eye keeps the trace of a drop. */
const TRACE = 0.022;
/** Faster than any aircraft: the camera has jumped. */
const JUMP = 400;

const BOLT_JOINTS = 22;
const BRANCHES = 3;
const BRANCH_JOINTS = 7;
const BOLT_SEGMENTS = BOLT_JOINTS + BRANCHES * BRANCH_JOINTS;

/**
 * Everything one sees of a storm: a closed layer of cloud with dark rain below and sunshine above, and lightning.
 * Whether somebody is hidden in the cloud is not decided here but by the rules (see domain/world/weather.ts).
 */
export class Storm {
  readonly group = new Group();
  /** As it is at the camera. */
  readonly light = new Light();
  readonly below: Light;
  readonly above: Light;
  private readonly deck: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly rain: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly bolt: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly random = createRandom(Date.now());
  private readonly lightning: Lightning;
  private readonly lastEye = new Vector3();
  private readonly mistColour: Color;
  private wetness = 0;
  /** Without flashes one still sees the bolt, but the picture stays calm. */
  flashes = true;

  constructor(detail: Texture, sunDirection: Vector3, groundAt: (x: number, z: number) => number) {
    this.below = Light.of(ATMOSPHERES.storm, RAIN_FOG.near, RAIN_FOG.far);
    this.above = Light.of(ABOVE_THE_STORM, CLEAR_FOG.near, CLEAR_FOG.far);
    this.mistColour = this.below.cloudBase.clone();
    this.lightning = new Lightning(this.random, groundAt);
    this.deck = createDeck(detail, sunDirection, this.light);
    this.rain = createRain();
    this.bolt = createBolt();
    this.group.add(this.deck, this.rain, this.bolt);
    this.group.visible = false;
  }

  /** 0..1, how much rain falls on the camera. */
  get rainfall(): number {
    return this.group.visible ? this.wetness : 0;
  }

  /** Everything is drawn once, so that no shader has to be prepared in the middle of a fight. */
  begin(): void {
    this.group.visible = true;
    for (const mesh of [this.deck, this.rain, this.bolt]) mesh.visible = true;
    this.lightning.strike = null;
  }

  /** 0..1, less on weak machines. */
  set drops(share: number) {
    this.rain.geometry.instanceCount = Math.round(DROPS * share ** 1.5);
  }

  /** Moves everything to the camera. Returns lightning that strikes in this step. */
  step(eye: Vector3, dt: number): Strike | null {
    const { y } = eye;
    const strike = this.lightning.step(eye, dt);
    if (strike) this.forge(strike, eye);

    const height = clamp((y - CLOUD_BASE) / (CLOUD_TOP - CLOUD_BASE), 0, 1);
    const outside = Math.max(CLOUD_BASE - y, y - CLOUD_TOP, 0);
    const mist = (1 - clamp(outside / MIST, 0, 1)) ** 2;
    this.blend(height, mist);
    // Lightning shines through the whole cloud, but up in the sun it hardly counts.
    const flash = this.lightning.level * (this.flashes ? 1 : 0.18);
    this.brighten(flash * (1 - height));

    const inside = y > CLOUD_BASE && y < CLOUD_TOP;
    const over = y >= CLOUD_TOP;
    this.deck.visible = !inside;
    this.deck.position.set(eye.x, over ? CLOUD_TOP : CLOUD_BASE, eye.z);
    const { uniforms } = this.deck.material;
    uniforms.uOver!.value = over ? 1 : 0;
    uniforms.uTime!.value += dt;
    uniforms.uFlash!.value = flash;
    uniforms.uFogRange!.value.set(this.light.fogNear, this.light.fogFar);

    this.pour(eye, 1 - height, dt);
    this.bolt.visible = this.lightning.strike !== null && this.lightning.level > 0.03 && y < CLOUD_BASE;
    this.bolt.material.uniforms.uStrength!.value = this.lightning.level;
    return strike;
  }

  private blend(height: number, mist: number): void {
    const { light } = this;
    light.mix(this.below, this.above, height);
    this.mistColour.lerpColors(this.below.cloudBase, this.above.cloudTop, height ** 1.5);
    for (const colour of [light.horizon, light.zenith, light.skyLight]) colour.lerp(this.mistColour, mist);
    light.glare *= 1 - mist;
    // Sight shrinks by the same share for every metre closer to the cloud.
    light.fogNear = lerp(light.fogNear, 0, Math.min(1, mist * 3));
    light.fogFar *= ((SIGHT_IN_CLOUD * 1.4) / light.fogFar) ** mist;
  }

  private brighten(flash: number): void {
    const { light } = this;
    light.ambientIntensity *= 1 + flash * 1.1;
    for (const colour of [light.horizon, light.zenith]) colour.multiplyScalar(1 + flash * 0.55);
    light.brightness *= 1 + flash * 0.5;
  }

  private pour(eye: Vector3, share: number, dt: number): void {
    this.wetness = share;
    this.rain.visible = share > 0.02;
    const { uniforms } = this.rain.material;
    const moved = eye.clone().sub(this.lastEye);
    this.lastEye.copy(eye);
    const speed = dt > 0 ? moved.divideScalar(dt) : moved.set(0, 0, 0);
    if (speed.length() > JUMP) speed.set(0, 0, 0);
    uniforms.uTrace!.value.copy(FALL).sub(speed).multiplyScalar(TRACE);
    uniforms.uEye!.value.copy(eye);
    uniforms.uOpacity!.value = share;
    const fallen: Vector3 = uniforms.uFallen!.value;
    fallen.addScaledVector(FALL, dt);
    // Stays small, or the graphics card would lose the decimals.
    for (const axis of ['x', 'y', 'z'] as const) fallen[axis] %= RAIN_BOX;
  }

  /** Bends the bolt of a strike, facing the eye. */
  private forge({ from, to }: Strike, eye: Vec3): void {
    const places = this.bolt.geometry.getAttribute('position') as BufferAttribute;
    const edges = this.bolt.geometry.getAttribute('aEdge') as BufferAttribute;
    const range = Math.hypot(from.x - eye.x, from.z - eye.z);
    const [rightX, rightZ] = [(from.z - eye.z) / range, -(from.x - eye.x) / range];
    let segment = 0;
    const draw = (start: Vec3, end: Vec3, joints: number, width: number, strength: number): Vec3[] => {
      const path = [start];
      const jag = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z) * 0.055;
      for (let i = 1; i <= joints; i++) {
        const t = i / joints;
        const loose = i === joints ? 0 : 1;
        const aside = (this.random() * 2 - 1) * jag * loose;
        path.push({
          x: lerp(start.x, end.x, t) + rightX * aside,
          y: lerp(start.y, end.y, t) + (this.random() * 2 - 1) * jag * 0.35 * loose,
          z: lerp(start.z, end.z, t) + rightZ * aside,
        });
        const [a, b] = [path[i - 1]!, path[i]!];
        const long = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1;
        // Across the segment, in the plane that faces the eye.
        const along = (b.x - a.x) * rightX + (b.z - a.z) * rightZ;
        const [across, up] = [(-(b.y - a.y) / long) * width, (along / long) * width];
        [[a, 1], [a, -1], [b, 1], [b, 1], [a, -1], [b, -1]].forEach(([at, side], k) => {
          const { x, y, z } = at as Vec3;
          const s = side as number;
          places.setXYZ(segment * 6 + k, x + rightX * across * s, y + up * s, z + rightZ * across * s);
          edges.setXY(segment * 6 + k, s, strength);
        });
        segment += 1;
      }
      return path;
    };
    const width = range * 0.011;
    const trunk = draw(from, to, BOLT_JOINTS, width, 1);
    for (let n = 0; n < BRANCHES; n++) {
      const root = trunk[3 + n * 5]!;
      const drop = (root.y - to.y) * (0.35 + this.random() * 0.3);
      const aside = (n % 2 === 0 ? 1 : -1) * drop * (0.5 + this.random() * 0.5);
      draw(root, { x: root.x + rightX * aside, y: root.y - drop, z: root.z + rightZ * aside }, BRANCH_JOINTS, width * 0.6, 0.45);
    }
    places.needsUpdate = true;
    edges.needsUpdate = true;
    this.deck.material.uniforms.uStrike!.value.set(from.x, from.z);
  }
}

/** One sheet of cloud, seen from below or from above. It follows the camera. */
const createDeck = (detail: Texture, sunDirection: Vector3, light: Light): Mesh<PlaneGeometry, ShaderMaterial> => {
  const sheet = new PlaneGeometry(2, 2, 72, 72).rotateX(-Math.PI / 2);
  const places = sheet.getAttribute('position');
  // Small steps near the camera, where one sees the shape of the hills.
  const stretch = (x: number): number => Math.sign(x) * Math.abs(x) ** 2.4 * DECK_REACH;
  for (let i = 0; i < places.count; i++) places.setXYZ(i, stretch(places.getX(i)), 0, stretch(places.getZ(i)));
  const material = new ShaderMaterial({
    side: DoubleSide,
    transparent: true,
    uniforms: {
      uDetail: { value: detail },
      uSunDirection: { value: sunDirection },
      uTop: { value: light.cloudTop },
      uBase: { value: light.cloudBase },
      uHorizon: { value: light.horizon },
      uSun: { value: light.sun },
      uOver: { value: 0 },
      uTime: { value: 0 },
      uFlash: { value: 0 },
      uStrike: { value: new Vector2() },
      uFogRange: { value: new Vector2(0, 1) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uOver;
      varying vec3 vWorld;
      varying float vDepth;
      varying float vHill;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vec2 p = world.xz + uTime * vec2(9.0, 5.0);
        vHill = (sin(p.x * 0.0105 + 1.7 * sin(p.y * 0.0062)) + sin(p.y * 0.0133 + 1.4 * sin(p.x * 0.0081 + 2.0))) * 0.5;
        world.y += uOver > 0.5 ? vHill * 26.0 - 14.0 : vHill * 7.0;
        vWorld = world.xyz;
        vec4 view = viewMatrix * world;
        vDepth = -view.z;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uDetail;
      uniform vec3 uSunDirection;
      uniform vec3 uTop;
      uniform vec3 uBase;
      uniform vec3 uHorizon;
      uniform vec3 uSun;
      uniform float uOver;
      uniform float uTime;
      uniform float uFlash;
      uniform vec2 uStrike;
      uniform vec2 uFogRange;
      ${HAZE}
      varying vec3 vWorld;
      varying float vDepth;
      varying float vHill;
      void main() {
        vec2 p = vWorld.xz + uTime * vec2(9.0, 5.0);
        vec4 broad = texture2D(uDetail, p * 0.00042);
        vec4 lumps = texture2D(uDetail, p.yx * 0.0017 + broad.rg * 0.12);
        vec4 fine = texture2D(uDetail, p * 0.0068 + 0.4);
        float thick = broad.r * 0.45 + lumps.r * 0.37 + fine.g * 0.18;
        vec2 slope = (broad.ba - 0.5) * 0.9 + (lumps.ba - 0.5) * 1.3 + (fine.ba - 0.5) * 0.7 * exp(-vDepth / 1500.0);
        vec3 normal = normalize(vec3(slope.x, 0.24, slope.y));
        float lit = clamp(dot(normal, uSunDirection) * 1.05 + vHill * 0.16, 0.0, 1.0);
        // From above hills in the sun, from below dark bellies with a little light in between.
        vec3 over = mix(uBase, uTop, smoothstep(0.25, 1.1, lit * 0.8 + thick * 0.5));
        vec3 under = mix(uBase, uTop, smoothstep(0.34, 0.72, thick + slope.x * 0.25));
        vec3 colour = mix(under, over, uOver);
        // Lightning lights up the cloud around it from the inside.
        float reach = distance(vWorld.xz, uStrike);
        colour += vec3(0.72, 0.8, 1.0) * uFlash * (exp(-reach / 420.0) * 1.5 + exp(-reach / 1700.0) * 0.35) * (0.5 + thick);
        vec3 look = normalize(vWorld - cameraPosition);
        float haze = hazeAmount(vDepth, uFogRange.x, uFogRange.y, 1.0);
        colour = mix(colour, hazeColour(uHorizon, uSun * 0.16 * uOver, dot(look, uSunDirection), haze), haze);
        // What flies into it does not get cut off in front of one's eyes.
        gl_FragColor = vec4(colour, smoothstep(12.0, 90.0, vDepth));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const deck = new Mesh(sheet, material);
  deck.frustumCulled = false;
  // Before the sea, which then need not be drawn where the cloud covers it.
  deck.renderOrder = -6;
  return deck;
};

/** Drops in a box that surrounds the camera. One that leaves it on one side comes back on the other. */
const createRain = (): Mesh<InstancedBufferGeometry, ShaderMaterial> => {
  const quad = new PlaneGeometry(1, 1);
  const geometry = new InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.getAttribute('position'));
  const random = createRandom(5);
  const seeds = Float32Array.from({ length: DROPS * 3 }, () => random());
  geometry.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 3));
  geometry.instanceCount = DROPS;
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // Which side a streak shows depends on where it flies past.
    side: DoubleSide,
    uniforms: {
      uEye: { value: new Vector3() },
      uFallen: { value: new Vector3() },
      uTrace: { value: new Vector3() },
      uOpacity: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform vec3 uEye;
      uniform vec3 uFallen;
      uniform vec3 uTrace;
      varying float vAcross;
      varying float vFade;
      const float BOX = ${RAIN_BOX.toFixed(1)};
      void main() {
        vec3 around = mod(aSeed * BOX + uFallen - uEye, BOX) - BOX * 0.5;
        vec3 head = mat3(viewMatrix) * around;
        vec3 trace = mat3(viewMatrix) * uTrace;
        vec3 at = head + trace * (position.y - 0.5);
        vec3 side = normalize(cross(trace, at) + 1e-5);
        // Never thinner than about a pixel, and fainter instead.
        float width = max(0.018, -at.z * 0.0021);
        at += side * position.x * width;
        vAcross = position.x * 2.0;
        vFade = smoothstep(2.5, 6.0, -at.z) * smoothstep(BOX * 0.5, BOX * 0.3, length(around)) * min(1.0, 0.045 / width);
        gl_Position = -head.z < 2.2 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * vec4(at, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vAcross;
      varying float vFade;
      void main() {
        gl_FragColor = vec4(0.74, 0.8, 0.85, (1.0 - vAcross * vAcross) * vFade * uOpacity * 0.68);
      }`,
  });
  const rain = new Mesh(geometry, material);
  rain.frustumCulled = false;
  rain.renderOrder = 7;
  return rain;
};

const createBolt = (): Mesh<BufferGeometry, ShaderMaterial> => {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(BOLT_SEGMENTS * 18), 3).setUsage(DynamicDrawUsage));
  geometry.setAttribute('aEdge', new BufferAttribute(new Float32Array(BOLT_SEGMENTS * 12), 2).setUsage(DynamicDrawUsage));
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: { uStrength: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec2 aEdge;
      varying vec2 vEdge;
      void main() {
        vEdge = aEdge;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uStrength;
      varying vec2 vEdge;
      void main() {
        float off = abs(vEdge.x);
        float core = smoothstep(0.2, 0.06, off);
        float glow = pow(1.0 - off, 3.0) * 0.4;
        gl_FragColor = vec4(mix(vec3(0.55, 0.66, 1.0), vec3(1.0), core), (core + glow) * vEdge.y * min(1.0, uStrength * 1.6));
      }`,
  });
  const bolt = new Mesh(geometry, material);
  bolt.frustumCulled = false;
  bolt.renderOrder = -4;
  return bolt;
};

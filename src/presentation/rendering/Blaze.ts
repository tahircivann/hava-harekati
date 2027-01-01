import {
  CustomBlending,
  DynamicDrawUsage,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  type Color,
  type Texture,
  type Vector3,
} from 'three';
import type { Vec3 } from '../../domain/shared/math';

/** What a square shows. Puffs start as fire if they are hot, and turn into the smoke, dust or foam they are named after. */
export const KIND = { soot: 0, dust: 1, foam: 2, haze: 3, spark: 4, flash: 5, ring: 6, scrap: 7 } as const;

export interface Puff {
  readonly kind: number;
  readonly at: Vec3;
  readonly velocity: Vec3;
  /** Seconds from now until it appears. */
  readonly delay: number;
  readonly life: number;
  /** Metres across, at first and at the end. */
  readonly from: number;
  readonly to: number;
  /** Share of the speed that it loses per second. */
  readonly drag: number;
  /** 1 burns bright yellow, 0 does not burn. */
  readonly heat: number;
  /** Puffs: speed at which it ends up rising, m/s. Sparks and scrap: acceleration upwards, so below 0. */
  readonly lift: number;
  readonly opacity: number;
}

const CAPACITY = 3072;
/** Numbers per square. */
const STRIDE = 16;

const vertexShader = /* glsl */ `
  attribute vec4 aFrom;   // xyz, time of birth
  attribute vec4 aMove;   // velocity, drag
  attribute vec4 aShape;  // first and last size, life, kind
  attribute vec4 aLook;   // seed, heat, lift, opacity
  uniform float uTime;
  uniform float uNearFade;
  uniform vec3 uSunDirection;
  varying vec2 vUv;
  varying vec4 vSeed;     // where in the noise, and how it is turned
  varying vec4 vState;    // share of the life, heat, opacity, distance
  varying vec3 vSun;
  varying float vKind;

  vec3 wayAfter(float age) {
    float glide = aMove.w > 0.001 ? (1.0 - exp(-aMove.w * age)) / aMove.w : age;
    float rise = aShape.w == 4.0 || aShape.w == 7.0 ? 0.5 * age * age : age - (1.0 - exp(-1.6 * age)) / 1.6;
    return aFrom.xyz + aMove.xyz * glide + vec3(0.0, aLook.z * rise, 0.0);
  }

  void main() {
    float age = uTime - aFrom.w;
    float t = age / aShape.z;
    vUv = position.xy * 2.0;
    vSeed = vec4(0.0);
    vState = vec4(0.0);
    vSun = vec3(0.0);
    vKind = aShape.w;
    if (t < 0.0 || t >= 1.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec4 view = viewMatrix * vec4(wayAfter(age), 1.0);
    float away = -view.z;
    float size = mix(aShape.x, aShape.y, (1.0 - exp(-3.2 * t)) / 0.959);
    float opacity = aLook.w;
    if (vKind == 4.0) {
      // A streak as long as its way of the last moment, and never thinner than one can see.
      vec4 before = viewMatrix * vec4(wayAfter(max(0.0, age - 0.05)), 1.0);
      vec2 along = view.xy - before.xy;
      float far = length(along);
      vec2 way = far > 0.001 ? along / far : vec2(0.0, 1.0);
      float width = size * max(1.0, away / 300.0);
      view.xyz = mix(before.xyz, view.xyz, position.y + 0.5);
      view.xy += way * position.y * width + vec2(-way.y, way.x) * position.x * width;
    } else if (vKind == 7.0) {
      // A piece of sheet metal that tumbles, so one sees it from the side again and again.
      float spin = age * (9.0 + 14.0 * aLook.x) + aLook.x * 20.0;
      vec2 corner = position.xy * vec2(1.0, sin(spin)) * size * max(1.0, away / 350.0);
      float lean = aLook.x * 40.0 + age * 3.0;
      view.xy += mat2(cos(lean), sin(lean), -sin(lean), cos(lean)) * corner;
      opacity *= abs(cos(spin));
    } else {
      // Towards the eye without looking larger, so that the ground does not cut it in half.
      float nearer = 1.0 - min(vKind < 3.5 ? 0.5 : 0.8, (vKind < 3.5 ? 0.45 : 0.9) * size / max(1.0, length(view.xyz)));
      view.xyz *= nearer;
      view.xy += position.xy * size * nearer;
      opacity *= smoothstep(uNearFade * 0.2, uNearFade, away - size * 0.2);
    }
    float turn = aLook.x * 6.2832 + age * (fract(aLook.x * 7.0) - 0.5) * 0.7;
    vSeed = vec4(fract(aLook.x * 13.7), fract(aLook.x * 41.3) - age * 0.02, cos(turn), sin(turn));
    vState = vec4(t, aLook.y * exp(-4.2 * t), opacity, away);
    vec3 sun = mat3(viewMatrix) * uSunDirection;
    vSun = vec3(sun.xy, dot(normalize(view.xyz), sun));
    gl_Position = projectionMatrix * view;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uFogColour;
  uniform vec2 uFogRange;
  uniform float uBrightness;
  uniform sampler2D uDetail;
  varying vec2 vUv;
  varying vec4 vSeed;
  varying vec4 vState;
  varying vec3 vSun;
  varying float vKind;

  /** What something as hot as this looks like: dark red, orange, yellow, white. */
  vec3 glowOf(float heat) {
    return vec3(1.9 * heat, 0.78 * heat * heat, 0.3 * heat * heat * heat * heat);
  }

  void main() {
    float t = vState.x;
    float r = length(vUv);
    float fog = smoothstep(uFogRange.x, uFogRange.y, vState.w);
    vec3 colour;
    float alpha;
    // How much of it is light, which adds to what is behind instead of covering it.
    float light = 1.0;
    if (vKind > 3.5) {
      if (vKind < 4.5) {
        float body = (1.0 - vUv.x * vUv.x) * smoothstep(-1.0, 0.9, vUv.y) * smoothstep(1.0, 0.8, vUv.y);
        colour = glowOf(0.45 + vState.y);
        alpha = body * body * vState.z * (1.0 - t * t);
      } else if (vKind > 6.5) {
        if (vUv.x + vUv.y * (vSeed.x - 0.5) * 2.0 > 0.75) discard;
        // Dark, and bright for a moment when it catches the sun.
        colour = (vec3(0.05) + vec3(0.75) * pow(vState.z, 6.0)) * uBrightness + glowOf(vState.y) * 0.5;
        alpha = smoothstep(1.0, 0.8, t);
        light = 0.0;
      } else if (vKind < 5.5) {
        // The largest of all, so it has to be simple.
        if (r > 0.97) discard;
        float body = 1.0 - r;
        // White in the middle, orange around it, with a few rays.
        colour = glowOf(vState.y * (0.35 + body * 1.1) + body * 0.4);
        vec2 ray = abs(mat2(vSeed.z, vSeed.w, -vSeed.w, vSeed.z) * vUv);
        float rays = exp(-ray.x * 26.0) + exp(-ray.y * 26.0) + 0.6 * exp(-abs(ray.x - ray.y) * 22.0);
        alpha = min(1.0, body * body * (0.45 + body * body * 2.6 + rays * 0.9)) * vState.z * (1.0 - t) * (1.0 - t);
      } else {
        if (r < 0.72 || r > 1.0) discard;
        float edge = smoothstep(0.7, 0.98, r) * smoothstep(1.0, 0.97, r);
        colour = vec3(1.0) * mix(uBrightness, 1.0, 0.3);
        alpha = edge * vState.z * (1.0 - t) * (1.0 - t);
      }
      alpha *= 1.0 - fog * 0.6;
    } else {
      if (r > 1.0) discard;
      mat2 turn = mat2(vSeed.z, vSeed.w, -vSeed.w, vSeed.z);
      vec2 place = turn * vUv * 0.2 + vSeed.xy;
      vec4 coarse = texture2D(uDetail, place);
      float body = 1.0 - r * r;
      // The noise eats its way from the edge into the middle as it grows older.
      float left = body * 1.25 - mix(0.12, 0.8, t * t);
      // Nothing to see here, whatever the fine noise says.
      if (left + (coarse.r * 0.62 - 0.14) * 2.6 < 0.0) discard;
      float fine = texture2D(uDetail, place * 2.9 + coarse.rg * 0.12 - t * 0.1).g;
      float lumps = coarse.r * 0.62 + fine * 0.38 - 0.48;
      float density = left + lumps * 2.6;
      // Thin smoke has a softer edge.
      alpha = smoothstep(0.0, mix(1.25, 0.6, vState.z), density) * smoothstep(1.0, 0.7, r) * (1.0 - t * t * t) * vState.z;
      if (alpha < 0.004) discard;

      vec3 smoke = vKind < 0.5 ? mix(vec3(0.035, 0.032, 0.03), vec3(0.2, 0.19, 0.185), smoothstep(0.1, 1.0, t))
        : vKind < 1.5 ? vec3(0.42, 0.33, 0.21)
        : vKind < 2.5 ? vec3(0.86, 0.93, 0.93)
        : mix(vec3(0.85), vec3(0.4), t);
      // Bumps from the slope of the noise, and a side in the sun.
      vec2 slope = (coarse.ba - 0.5) * turn;
      float lit = clamp(0.5 + dot(vUv, vSun.xy) * 0.38 + dot(slope, vSun.xy) * 1.5 + lumps * 0.5, 0.0, 1.2);
      smoke *= mix(0.5, 1.45, lit) * uBrightness;
      smoke += smoke * pow(max(vSun.z, 0.0), 8.0) * r;

      // Hottest in the middle and where the smoke is thick, with dark folds in between.
      float heat = vState.y * (0.42 + body * 0.62 + lumps * 2.9);
      float burning = smoothstep(0.1, 0.36, heat);
      smoke += vec3(0.55, 0.13, 0.02) * vState.y * vState.y;
      colour = mix(mix(smoke, uFogColour, fog), glowOf(clamp(heat, 0.0, 1.35)), burning);
      light = burning * 0.45;
      alpha *= 1.0 - fog * 0.85 * (1.0 - burning);
    }
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(colour, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor = vec4(gl_FragColor.rgb * alpha, alpha * (1.0 - light));
  }
`;

/**
 * Fire, smoke and sparks in one draw call. A puff is written once when it starts; from then on the
 * graphics card moves it, cools it down and lets it fall apart, and the processor has nothing to do.
 */
export class Blaze {
  readonly mesh: Mesh;
  private readonly numbers = new InstancedInterleavedBuffer(new Float32Array(CAPACITY * STRIDE), STRIDE).setUsage(DynamicDrawUsage) as InstancedInterleavedBuffer;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private time = 0;
  /** The next one to be written. The oldest gives way when all are in use. */
  private next = 0;
  private written = 0;
  private used = 0;
  /** When the last one is gone. */
  private over = 0;

  constructor(detail: Texture, sunDirection: Vector3, nearFade: number) {
    const quad = new PlaneGeometry(1, 1);
    this.geometry.index = quad.index;
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    ['aFrom', 'aMove', 'aShape', 'aLook'].forEach((name, i) => this.geometry.setAttribute(name, new InterleavedBufferAttribute(this.numbers, 4, i * 4)));
    this.geometry.instanceCount = 0;
    this.material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uDetail: { value: detail },
        uSunDirection: { value: sunDirection },
        uFogColour: { value: null },
        uFogRange: { value: new Vector2(0, 1) },
        uNearFade: { value: nearFade },
        uBrightness: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
  }

  /** How many are written so far and not over yet, at most. */
  get count(): number {
    return this.used;
  }

  setFog(colour: Color, near: number, far: number): void {
    this.material.uniforms.uFogColour!.value = colour;
    this.material.uniforms.uFogRange!.value.set(near, far);
  }

  setBrightness(brightness: number): void {
    this.material.uniforms.uBrightness!.value = brightness;
  }

  clear(): void {
    this.time = 0;
    this.next = 0;
    this.written = 0;
    this.used = 0;
    this.over = 0;
    this.geometry.instanceCount = 0;
  }

  add({ kind, at, velocity, delay, life, from, to, drag, heat, lift, opacity }: Puff): void {
    const birth = this.time + delay;
    this.numbers.array.set(
      [at.x, at.y, at.z, birth, velocity.x, velocity.y, velocity.z, drag, from, to, life, kind, Math.random(), heat, lift, opacity],
      this.next * STRIDE,
    );
    this.over = Math.max(this.over, birth + life);
    this.next = (this.next + 1) % CAPACITY;
    this.written = Math.min(CAPACITY, this.written + 1);
    this.used = Math.max(this.used, this.next === 0 ? CAPACITY : this.next);
  }

  update(dt: number): void {
    // Start over while nothing burns, so that the time never becomes too large to be exact.
    if (this.time > this.over && this.written === 0) this.clear();
    this.time += dt;
    this.material.uniforms.uTime!.value = this.time;
    this.geometry.instanceCount = this.used;
    if (this.written === 0) return;
    // Only what is new goes to the graphics card.
    const first = this.next - this.written;
    if (this.next > 0) this.numbers.addUpdateRange(Math.max(0, first) * STRIDE, (this.next - Math.max(0, first)) * STRIDE);
    if (first < 0) this.numbers.addUpdateRange((CAPACITY + first) * STRIDE, -first * STRIDE);
    this.numbers.needsUpdate = true;
    this.written = 0;
  }
}

import {
  CustomBlending,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  type Color,
  type Vector3,
  type WebGLRenderer,
} from 'three';
import { HAZE } from './haze';

const vertexShader = /* glsl */ `
  attribute vec4 aHead;  // xyz, half the width in metres
  attribute vec4 aTail;  // from the head to the tail, strength
  attribute vec4 aTint;  // rgb, heat
  uniform vec2 uResolution;
  uniform vec2 uFogRange;
  varying vec2 vPlace;   // pixels along and across, from the tail
  varying vec3 vShape;   // length, half width at the tail and at the head, in pixels
  varying vec4 vTint;
  varying float vStrength;
  ${HAZE}
  // The camera starts to see at 2 m.
  const float NEAR = -2.1;
  const float REACH = 2.6;
  void main() {
    vec3 head = (viewMatrix * vec4(aHead.xyz, 1.0)).xyz;
    vec3 back = mat3(viewMatrix) * aTail.xyz;
    float size = length(back);
    float crossing = size > 0.0 ? length(cross(back / size, normalize(head))) : 1.0;
    vec3 tail = head + back * mix(0.7, 1.0, crossing);
    if (min(head.z, tail.z) > NEAR) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    if (head.z > NEAR) head = mix(tail, head, (NEAR - tail.z) / (head.z - tail.z));
    if (tail.z > NEAR) tail = mix(head, tail, (NEAR - head.z) / (tail.z - head.z));

    // From here on in pixels, so that nothing gets thinner than one.
    vec4 headClip = projectionMatrix * vec4(head, 1.0);
    vec4 tailClip = projectionMatrix * vec4(tail, 1.0);
    vec2 a = headClip.xy / headClip.w * uResolution * 0.5;
    vec2 b = tailClip.xy / tailClip.w * uResolution * 0.5;
    float span = distance(a, b);
    // Flying straight away it is only a dot, and any direction will do.
    vec2 along = span > 0.01 ? (a - b) / span : vec2(1.0, 0.0);
    float metre = projectionMatrix[1][1] * uResolution.y * 0.5;
    vec2 real = aHead.w * metre / vec2(-tail.z, -head.z);
    vec2 width = clamp(real, max(1.0, uResolution.y * 0.0018), uResolution.y * 0.016);

    bool front = position.x > 0.0;
    float mine = front ? width.y : width.x;
    vPlace = vec2(front ? span + mine * REACH : -mine * REACH, position.y * 2.0 * mine * REACH);
    vec2 pixel = b + along * vPlace.x + vec2(-along.y, along.x) * vPlace.y;
    vShape = vec3(span, width);
    vTint = aTint;
    float depth = front ? -head.z : -tail.z;
    // What would be thinner than a pixel gets fainter instead, but never disappears.
    float thin = min(1.0, real.y / width.y);
    vStrength = aTail.w * mix(0.8, 1.0, crossing) * max(0.85, pow(thin, 0.3));
    // Far away the colour matters more than the hot core.
    vTint.a *= mix(0.6, 1.0, thin);
    vStrength *= smoothstep(2.0, 8.0, depth) * (1.0 - hazeAmount(-head.z, uFogRange.x, uFogRange.y, 1.0));
    vec4 clip = front ? headClip : tailClip;
    gl_Position = vec4(pixel / (uResolution * 0.5), clip.z / clip.w, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  varying vec2 vPlace;
  varying vec3 vShape;
  varying vec4 vTint;
  varying float vStrength;
  void main() {
    float s = clamp(vPlace.x / max(vShape.x, 0.01), 0.0, 1.0);
    float stretched = smoothstep(1.0, 5.0, vShape.x / vShape.z);
    vec2 off = vec2(vPlace.x - s * vShape.x, vPlace.y) / mix(vShape.y * mix(1.0, 0.4, stretched), vShape.z, s);
    float r2 = dot(off, off);
    float core = exp(-r2 * 1.6);
    float glow = max(0.0, exp(-r2 * 0.5) - 0.034);
    // Bright at the head, fading to the tail. A dot has no tail.
    float fade = mix(1.0, 0.7 * s * sqrt(s) + 0.3 * pow(s, 8.0), stretched);
    float alpha = min(1.0, (core * 1.1 + glow * 0.6) * fade * vStrength);
    if (alpha < 0.01) discard;
    vec3 colour = mix(vTint.rgb, vec3(1.0), min(1.0, core * 1.3) * fade * vTint.a);
    gl_FragColor = vec4(colour, 1.0);
    #include <colorspace_fragment>
    // Premultiplied. Pure light would lose its colour in front of a bright sky, so it covers a little too.
    gl_FragColor = vec4(gl_FragColor.rgb * alpha, alpha * mix(1.0, 0.85, vTint.a));
  }
`;

/** Thin streaks that always face the camera, all in one draw call: tracers, flashes, sparks and spurts. */
export class Tracers {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly heads: InstancedBufferAttribute;
  private readonly tails: InstancedBufferAttribute;
  private readonly tints: InstancedBufferAttribute;
  private readonly fogRange = new Vector2(0, 1);
  private count = 0;

  constructor(private readonly capacity: number) {
    const quad = new PlaneGeometry(1, 1);
    this.geometry.index = quad.index;
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    const attribute = (name: string): InstancedBufferAttribute => {
      const data = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
      this.geometry.setAttribute(name, data);
      return data;
    };
    this.heads = attribute('aHead');
    this.tails = attribute('aTail');
    this.tints = attribute('aTint');
    this.geometry.instanceCount = 0;
    const resolution = new Vector2();
    const material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: { uResolution: { value: resolution }, uFogRange: { value: this.fogRange } },
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
    });
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.onBeforeRender = (webgl: WebGLRenderer) => void webgl.getDrawingBufferSize(resolution);
  }

  setFog(near: number, far: number): void {
    this.fogRange.set(near, far);
  }

  /** `heat` 1 glows with a white core, 0 is a solid thing lit by the day. `tail` starts at the head. */
  add(head: Vector3, tail: Vector3, halfWidth: number, strength: number, colour: Color, heat: number): void {
    if (this.count === this.capacity) return;
    const i = this.count++;
    this.heads.setXYZW(i, head.x, head.y, head.z, halfWidth);
    this.tails.setXYZW(i, tail.x, tail.y, tail.z, strength);
    this.tints.setXYZW(i, colour.r, colour.g, colour.b, heat);
  }

  /** Hands everything added since the last call to the graphics card. */
  commit(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    for (const data of [this.heads, this.tails, this.tints]) {
      data.clearUpdateRanges();
      data.addUpdateRange(0, this.count * 4);
      data.needsUpdate = this.count > 0;
    }
    this.count = 0;
  }
}

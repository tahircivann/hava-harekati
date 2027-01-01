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
  type Texture,
  type Vector3,
} from 'three';
import { CLOUD_FIELD, shadeUniforms } from './Shade';

const vertexShader = /* glsl */ `
  attribute vec4 aPlace;   // xyz, size
  attribute vec4 aColour;  // rgb, opacity
  attribute vec2 aLook;    // glow, rotation
  varying vec2 vUv;
  varying vec4 vColour;
  varying float vGlow;
  varying float vDepth;
  #ifdef CLOUD
    const float FIELD = ${CLOUD_FIELD.toFixed(1)};
    uniform vec3 uSunDirection;
    uniform vec2 uCloudDrift;
    varying vec2 vSeed;
    varying vec3 vToSun;
  #endif
  void main() {
    float c = cos(aLook.y);
    float s = sin(aLook.y);
    vec3 place = aPlace.xyz;
    #ifdef CLOUD
      place.xz = mod(place.xz + uCloudDrift + FIELD * 0.5, FIELD) - FIELD * 0.5;
    #endif
    vec4 view = viewMatrix * vec4(place, 1.0);
    view.xy += mat2(c, s, -s, c) * position.xy * aPlace.w;
    vUv = position.xy * 2.0;
    vColour = aColour;
    #ifdef CLOUD
      // Nobody sees them jump from one side of the field to the other.
      vColour.a *= smoothstep(0.0, 700.0, FIELD * 0.5 - max(abs(place.x), abs(place.z)));
    #endif
    vGlow = aLook.x;
    vDepth = -view.z;
    #ifdef CLOUD
      vSeed = fract(aPlace.xz * 0.0137);
      vec3 sun = mat3(viewMatrix) * uSunDirection;
      // Where the sun is across the turned square, and how much one looks towards it.
      vToSun = vec3(sun.xy * mat2(c, s, -s, c), dot(normalize(view.xyz), sun));
    #endif
    gl_Position = projectionMatrix * view;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uFogColour;
  uniform vec2 uFogRange;
  uniform float uNearFade;
  uniform float uBrightness;
  varying vec2 vUv;
  varying vec4 vColour;
  varying float vGlow;
  varying float vDepth;
  #ifdef CLOUD
    uniform sampler2D uDetail;
    varying vec2 vSeed;
    varying vec3 vToSun;
    float billow(vec2 p) {
      #ifdef SIMPLE
        return texture2D(uDetail, p * 0.24 + vSeed).r;
      #endif
      return texture2D(uDetail, p * 0.17 + vSeed).r * 0.62 + texture2D(uDetail, p * 0.47 + vSeed.yx).g * 0.38;
    }
  #endif
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    // A lumpy edge, so puffs do not look like discs.
    float angle = atan(vUv.y, vUv.x);
    float edge = 0.88 + 0.07 * sin(angle * 2.0 + vColour.a * 40.0) + 0.05 * sin(angle * 3.0 + 2.0);
    float alpha = vColour.a * smoothstep(edge, 0.05, r);
    alpha *= smoothstep(uNearFade * 0.15, uNearFade, vDepth);
    vec3 tint = vColour.rgb;
    #ifdef CLOUD
      // Noise eats into the edge, and the side towards the sun is brighter.
      float here = billow(vUv);
      float body = 1.0 - r * r;
      alpha = vColour.a * smoothstep(0.12, 0.62, body * 1.25 + (here - 0.5) * 2.4 - 0.32) * smoothstep(1.0, 0.8, r);
      alpha *= smoothstep(uNearFade * 0.15, uNearFade, vDepth);
      float lit = clamp(0.5 + dot(vUv, vToSun.xy) * 0.3 + (here - billow(vUv + vToSun.xy * 0.3)) * 2.2, 0.0, 1.0);
      tint *= mix(0.66, 1.16, lit);
      tint += vColour.rgb * pow(max(vToSun.z, 0.0), 10.0) * (1.0 - body) * 0.7;
    #endif
    if (alpha < 0.004) discard;
    float fog = smoothstep(uFogRange.x, uFogRange.y, vDepth);
    vec3 colour = mix(tint * mix(uBrightness, 1.0, vGlow), uFogColour, fog * (1.0 - vGlow));
    alpha *= 1.0 - fog * 0.85;
    gl_FragColor = vec4(colour, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Premultiplied: glow 1 adds light, glow 0 covers what is behind.
    gl_FragColor = vec4(gl_FragColor.rgb * alpha, alpha * (1.0 - vGlow));
  }
`;

/** A batch of soft camera-facing puffs drawn in one call. Used for clouds, smoke, fire and spray. */
export class Sprites {
  readonly mesh: Mesh;
  private readonly places: InstancedBufferAttribute;
  private readonly colours: InstancedBufferAttribute;
  private readonly looks: InstancedBufferAttribute;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;

  /** `cloud` turns the plain puffs into sunlit clouds. */
  constructor(capacity: number, nearFade: number, cloud?: { readonly detail: Texture; readonly sunDirection: Vector3; readonly simple: boolean }) {
    const quad = new PlaneGeometry(1, 1);
    this.geometry.index = quad.index;
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    this.places = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.colours = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.looks = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('aPlace', this.places);
    this.geometry.setAttribute('aColour', this.colours);
    this.geometry.setAttribute('aLook', this.looks);
    this.geometry.instanceCount = 0;
    this.material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      defines: cloud ? { CLOUD: '', ...(cloud.simple && { SIMPLE: '' }) } : {},
      uniforms: {
        ...(cloud && { uDetail: { value: cloud.detail }, uSunDirection: { value: cloud.sunDirection }, uCloudDrift: shadeUniforms.uCloudDrift }),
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

  setFog(colour: Color, near: number, far: number): void {
    this.material.uniforms.uFogColour!.value = colour;
    this.material.uniforms.uFogRange!.value.set(near, far);
  }

  /** Dims everything that does not glow by itself. */
  setBrightness(brightness: number): void {
    this.material.uniforms.uBrightness!.value = brightness;
  }

  set(
    index: number,
    x: number,
    y: number,
    z: number,
    size: number,
    colour: Color,
    opacity: number,
    glow: number,
    rotation: number,
  ): void {
    this.places.setXYZW(index, x, y, z, size);
    this.colours.setXYZW(index, colour.r, colour.g, colour.b, opacity);
    this.looks.setXY(index, glow, rotation);
  }

  commit(count: number): void {
    this.geometry.instanceCount = count;
    this.places.needsUpdate = true;
    this.colours.needsUpdate = true;
    this.looks.needsUpdate = true;
  }
}

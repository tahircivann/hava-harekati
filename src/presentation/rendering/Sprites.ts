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
  type Color,
} from 'three';

const vertexShader = /* glsl */ `
  attribute vec4 aPlace;   // xyz, size
  attribute vec4 aColour;  // rgb, opacity
  attribute vec2 aLook;    // glow, rotation
  varying vec2 vUv;
  varying vec4 vColour;
  varying float vGlow;
  varying float vDepth;
  void main() {
    float c = cos(aLook.y);
    float s = sin(aLook.y);
    vec4 view = viewMatrix * vec4(aPlace.xyz, 1.0);
    view.xy += mat2(c, s, -s, c) * position.xy * aPlace.w;
    vUv = position.xy * 2.0;
    vColour = aColour;
    vGlow = aLook.x;
    vDepth = -view.z;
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
  void main() {
    float r = length(vUv);
    // A lumpy edge, so puffs do not look like discs.
    float angle = atan(vUv.y, vUv.x);
    float edge = 0.88 + 0.07 * sin(angle * 2.0 + vColour.a * 40.0) + 0.05 * sin(angle * 3.0 + 2.0);
    float alpha = vColour.a * smoothstep(edge, 0.05, r);
    alpha *= smoothstep(uNearFade * 0.15, uNearFade, vDepth);
    if (alpha < 0.004) discard;
    float fog = smoothstep(uFogRange.x, uFogRange.y, vDepth);
    vec3 colour = mix(vColour.rgb * mix(uBrightness, 1.0, vGlow), uFogColour, fog * (1.0 - vGlow));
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

  constructor(capacity: number, nearFade: number) {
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
      uniforms: {
        uFogColour: { value: null },
        uFogRange: { value: [0, 1] },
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
    this.material.uniforms.uFogRange!.value = [near, far];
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

import { AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, Mesh, ShaderMaterial, type Vector3 } from 'three';
import { damp } from '../../domain/shared/math';

/** One flame: where it leaves the pipe, and how long and thick it gets at full power, in metres. */
export interface Flame {
  readonly root: Vector3;
  readonly length: number;
  readonly radius: number;
  /** Not fire but a white line in the air, as wing tips draw it. */
  readonly wisp?: boolean;
}

/** Soft balls of light along a flame. They fill it when one looks into it from behind. */
const GLOWS = 7;
const STREAK = -1;

/**
 * Flames that are fixed to the pipes. Each is a streak that always turns its broad side to the
 * camera, with a chain of glows inside, all in one draw call for the whole aircraft.
 */
const material = new ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: AdditiveBlending,
  // Which way a streak faces depends on the side one sees it from.
  side: DoubleSide,
  uniforms: { uPower: { value: 0 }, uFlicker: { value: 0 }, uJet: { value: 0 } },
  vertexShader: /* glsl */ `
    attribute vec2 aCorner;
    /** Place along the flame, or below zero for the streak. */
    attribute float aAlong;
    /** Length, thickness, and a number that sets it apart from its neighbours, below zero for a white line. */
    attribute vec3 aSize;
    uniform float uPower;
    uniform float uFlicker;
    varying vec2 vCorner;
    varying float vAlong;
    varying float vSeed;
    void main() {
      float unrest = 0.86 + 0.14 * sin(uFlicker * 61.0 + aSize.z * 17.0) * sin(uFlicker * 37.0 + aSize.z * 5.0);
      float reach = aSize.x * uPower * unrest;
      vec3 root = (modelViewMatrix * vec4(position, 1.0)).xyz;
      vec3 back = normalize((modelViewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
      vec3 place;
      if (aAlong < 0.0) {
        vec3 side = cross(back, normalize(root));
        side /= max(length(side), 0.05);
        place = root + back * reach * (aCorner.y * 0.5 + 0.5) + side * aCorner.x * aSize.y;
      } else {
        place = root + back * reach * aAlong * 0.75;
        place.xy += aCorner * aSize.y * (1.0 - aAlong * 0.55);
      }
      vCorner = aCorner;
      vAlong = aAlong;
      vSeed = aSize.z;
      gl_Position = projectionMatrix * vec4(place, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform float uPower;
    uniform float uFlicker;
    uniform float uJet;
    varying vec2 vCorner;
    varying float vAlong;
    varying float vSeed;
    void main() {
      float along = vAlong < 0.0 ? vCorner.y * 0.5 + 0.5 : vAlong * 0.75;
      float strength;
      float core;
      if (vAlong < 0.0) {
        float width = mix(0.8, 0.2, along);
        float off = vCorner.x / width;
        core = exp(-off * off * 5.0);
        strength = core * 1.25 * pow(1.0 - along, 1.2) * smoothstep(0.0, 0.05, along);
        // Shock waves stand in the jet of an afterburner as bright knots.
        float knots = pow(0.5 + 0.5 * cos(along * 30.0), 3.0) * (1.0 - along) * smoothstep(0.4, 0.9, uPower);
        strength *= 1.0 + uJet * knots * 1.5 * core;
        // Tongues that run to the end of the flame.
        strength *= 0.82 + 0.18 * sin(along * 14.0 - uFlicker * 45.0 + vSeed * 9.0);
      } else {
        float r = length(vCorner);
        core = exp(-r * r * 4.5) - 0.011;
        strength = max(core, 0.0) * 0.3 * pow(1.0 - along, 1.8);
      }
      vec3 hot = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.9, 0.72), uJet);
      vec3 cool = mix(vec3(1.0, 0.38, 0.08), vec3(1.0, 0.36, 0.12), uJet);
      vec3 colour = mix(hot, cool, smoothstep(0.05, 0.55, along + (1.0 - core) * 0.35));
      // The tail of an afterburner turns violet.
      colour = mix(colour, vec3(0.45, 0.35, 1.0), uJet * smoothstep(0.45, 0.95, along) * 0.7);
      float light = 1.45 * smoothstep(0.0, 0.2, uPower);
      if (vSeed < 0.0) {
        colour = vec3(0.9, 0.95, 1.0);
        strength = core * (1.0 - along) * smoothstep(0.0, 0.08, along);
        light = 0.24 * smoothstep(0.3, 0.9, uPower);
      }
      gl_FragColor = vec4(colour * strength * light, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});

/** Geometry for the flames of one model. */
export const buildFlames = (flames: readonly Flame[]): BufferGeometry => {
  const roots: number[] = [];
  const corners: number[] = [];
  const along: number[] = [];
  const sizes: number[] = [];
  const index: number[] = [];
  flames.forEach(({ root, length, radius, wisp }, seed) => {
    for (let k = wisp ? GLOWS : 0; k <= GLOWS; k++) {
      const first = along.length;
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        roots.push(root.x, root.y, root.z);
        corners.push(x, y);
        along.push(k === GLOWS ? STREAK : k / GLOWS);
        sizes.push(length, radius, wisp ? -1 : seed);
      }
      index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(roots), 3));
  geometry.setAttribute('aCorner', new BufferAttribute(new Float32Array(corners), 2));
  geometry.setAttribute('aAlong', new BufferAttribute(new Float32Array(along), 1));
  geometry.setAttribute('aSize', new BufferAttribute(new Float32Array(sizes), 3));
  geometry.setIndex(index);
  return geometry;
};

/** What a jet engine shows without afterburner, at full throttle. */
const DRY = 0.2;

/** The exhaust flames of one aircraft. Without boost only the jet shows any. */
export class ExhaustFlames {
  readonly object: Mesh;
  private power = 0;
  private time = Math.random() * 10;

  constructor(
    geometry: BufferGeometry,
    private readonly jet: boolean,
  ) {
    this.object = new Mesh(geometry, material);
    this.object.frustumCulled = false;
    this.object.renderOrder = 7;
    this.object.visible = false;
    // All flames share one material, so each sets its own strength just before it is drawn.
    this.object.onBeforeRender = () => {
      const { uniforms } = material;
      uniforms.uPower!.value = this.power;
      uniforms.uFlicker!.value = this.time;
      uniforms.uJet!.value = this.jet ? 1 : 0;
      material.uniformsNeedUpdate = true;
    };
  }

  step(boosting: boolean, dt: number): void {
    this.time = (this.time + dt) % 100;
    this.power = damp(this.power, boosting ? 1 : this.jet ? DRY : 0, boosting ? 11 : 6, dt);
    this.object.visible = this.power > 0.02;
  }
}

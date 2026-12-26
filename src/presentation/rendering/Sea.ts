import {
  Color,
  DataTexture,
  LinearFilter,
  Mesh,
  PlaneGeometry,
  RedFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  type Vector3,
} from 'three';
import type { Terrain } from '../../domain/world/Terrain';
import type { Atmosphere } from './atmosphere';
import { FOG_FAR, FOG_NEAR } from './Sky';

const MAX_DEPTH = 32;

/** Water whose colour follows the real depth, with foam along the beaches. */
export class Sea {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;

  constructor(terrain: Terrain, sunDirection: Vector3, horizon: Color) {
    const side = terrain.segments + 1;
    const depths = new Uint8Array(side * side);
    terrain.heights.forEach((height, i) => {
      depths[i] = Math.round(Math.min(1, Math.max(0, (-height + 2) / (MAX_DEPTH + 2))) * 255);
    });
    const depthMap = new DataTexture(depths, side, side, RedFormat, UnsignedByteType);
    depthMap.unpackAlignment = 1;
    depthMap.minFilter = LinearFilter;
    depthMap.magFilter = LinearFilter;
    depthMap.needsUpdate = true;

    const material = new ShaderMaterial({
      uniforms: {
        uDepthMap: { value: depthMap },
        uMapSize: { value: terrain.size },
        uTime: { value: 0 },
        uDeep: { value: new Color() },
        uShallow: { value: new Color() },
        uZenith: { value: new Color() },
        uHorizon: { value: horizon },
        uSun: { value: new Color() },
        uSunDirection: { value: sunDirection },
        uFogRange: { value: new Vector2(FOG_NEAR, FOG_FAR) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        varying float vDepth;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          vec4 view = viewMatrix * world;
          vDepth = -view.z;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uDepthMap;
        uniform float uMapSize;
        uniform float uTime;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uSun;
        uniform vec3 uSunDirection;
        uniform vec2 uFogRange;
        varying vec3 vWorld;
        varying float vDepth;

        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        }
        float swell(vec2 p) {
          return noise(p * 0.035 + uTime * vec2(0.22, 0.10))
               + noise(p * 0.09 - uTime * vec2(0.16, 0.31)) * 0.55
               + noise(p * 0.23 + uTime * vec2(0.5, -0.4)) * 0.25;
        }

        void main() {
          vec2 p = vWorld.xz;
          vec2 uv = p / uMapSize + 0.5;
          float inside = step(0.0, min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y)));
          float depth = mix(1.0, texture2D(uDepthMap, uv).r, inside) * ${(MAX_DEPTH + 2).toFixed(1)} - 2.0;

          // Ripples fade with distance, otherwise they shimmer.
          float calm = exp(-vDepth / 620.0);
          float e = 1.6;
          float h = swell(p);
          vec3 normal = normalize(vec3((h - swell(p + vec2(e, 0.0))) * 1.5 * calm, 1.0, (h - swell(p + vec2(0.0, e))) * 1.5 * calm));

          vec3 view = normalize(cameraPosition - vWorld);
          vec3 water = mix(uShallow, uDeep, smoothstep(0.5, 24.0, depth + (h - 0.9) * 3.0));
          water *= 0.86 + 0.28 * mix(0.5, h * 0.55, calm);

          vec3 bounce = reflect(-view, normal);
          vec3 sky = mix(uHorizon, uZenith, 1.0 - pow(1.0 - max(bounce.y, 0.0), 3.0));
          float fresnel = 0.04 + 0.62 * pow(1.0 - max(dot(view, normal), 0.0), 4.0);
          vec3 colour = mix(water, sky, fresnel);

          // Single sparkles up close blend into one broad shine further out.
          float shine = max(dot(bounce, uSunDirection), 0.0);
          colour += uSun * mix(pow(shine, 34.0) * 0.3, pow(shine, 190.0) * 1.5, calm);

          float wave = sin(depth * 2.1 + uTime * 1.3 + noise(p * 0.05) * 5.0) * 0.5 + 0.5;
          float foam = smoothstep(2.6, 0.4, depth) * smoothstep(0.35, 0.9, wave * 0.65 + noise(p * 0.3 + uTime * 0.2) * 0.55);
          colour = mix(colour, vec3(1.0, 0.98, 0.93), foam * 0.75);

          colour = mix(colour, uHorizon, smoothstep(uFogRange.x, uFogRange.y, vDepth));
          gl_FragColor = vec4(colour, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new Mesh(new PlaneGeometry(20000, 20000).rotateX(-Math.PI / 2), material);
  }

  apply(atmosphere: Atmosphere): void {
    const { uniforms } = this.mesh.material;
    uniforms.uDeep!.value.set(atmosphere.deepWater);
    uniforms.uShallow!.value.set(atmosphere.shallowWater);
    uniforms.uZenith!.value.set(atmosphere.zenith);
    uniforms.uSun!.value.set(atmosphere.sun);
  }

  update(camera: Vector3, dt: number): void {
    this.mesh.position.set(camera.x, 0, camera.z);
    this.mesh.material.uniforms.uTime!.value += dt;
  }
}

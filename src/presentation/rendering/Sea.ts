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
  type Texture,
  type Vector3,
} from 'three';
import type { Terrain } from '../../domain/world/Terrain';
import { HAZE } from './haze';
import type { Light } from './Light';
import { shadeUniforms, SUNLIT } from './Shade';

const MAX_DEPTH = 32;

/** Water whose colour follows the real depth, with foam along the beaches. */
export class Sea {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;

  /** What rivers carry along. Null for the clear water of the sea. */
  private readonly silt: Color | null;
  private readonly carried = new Color();

  constructor(terrain: Terrain, sunDirection: Vector3, horizon: Color, detail: Texture) {
    this.silt = terrain.map.id === 'warsaw' ? new Color('#3f4a38') : null;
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
      transparent: true,
      uniforms: {
        ...shadeUniforms,
        uDepthMap: { value: depthMap },
        uDetail: { value: detail },
        uMapSize: { value: terrain.size },
        uTime: { value: 0 },
        uDeep: { value: new Color() },
        uShallow: { value: new Color() },
        uZenith: { value: new Color() },
        uHorizon: { value: horizon },
        uSun: { value: new Color() },
        uBrightness: { value: 1 },
        uSunDirection: { value: sunDirection },
        uFogRange: { value: new Vector2(0, 1) },
      },
      vertexShader: /* glsl */ `
        ${HAZE}
        varying vec3 vWorld;
        varying float vDepth;
        varying float vAir;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          vec4 view = viewMatrix * world;
          vDepth = -view.z;
          vAir = airBetween(cameraPosition.y, 0.0);
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uDepthMap;
        uniform sampler2D uDetail;
        uniform float uMapSize;
        uniform float uTime;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uSun;
        uniform float uBrightness;
        uniform vec3 uSunDirection;
        uniform vec2 uFogRange;
        ${HAZE}
        ${SUNLIT}
        varying vec3 vWorld;
        varying float vDepth;
        varying float vAir;

        /** Slope of the waves in xy, height in z. */
        vec3 waves(vec2 p) {
          vec4 swell = texture2D(uDetail, p * 0.0031 + uTime * vec2(0.0042, 0.0021));
          vec4 chop = texture2D(uDetail, p * 0.0125 - uTime * vec2(0.0061, 0.0112));
          vec4 ripple = texture2D(uDetail, p.yx * 0.046 + uTime * vec2(0.021, -0.017));
          return vec3(
            (swell.ba - 0.5) * 0.3 + (chop.ba - 0.5) * 0.34 + (ripple.ba - 0.5) * 0.3,
            swell.r * 0.5 + chop.r * 0.3 + ripple.r * 0.2);
        }

        void main() {
          vec2 p = vWorld.xz;
          vec2 uv = p / uMapSize + 0.5;
          // Beyond the map the texture repeats its edge, and so does the ground.
          float depth = texture2D(uDepthMap, uv).r * ${(MAX_DEPTH + 2).toFixed(1)} - 2.0;

          // Ripples fade with distance, otherwise they shimmer.
          float calm = exp(-vDepth / 900.0);
          vec3 wave = waves(p);
          float h = wave.z * 2.0;
          vec3 normal = normalize(vec3(wave.x * (0.25 + 0.75 * calm), 1.0, wave.y * (0.25 + 0.75 * calm)));

          vec3 view = normalize(cameraPosition - vWorld);
          vec3 water = mix(uShallow, uDeep, smoothstep(0.5, 24.0, depth + (h - 0.9) * 3.0));
          water *= 0.86 + 0.28 * mix(0.5, h * 0.55, calm);
          float sunlit = sunlitAt(vec3(p.x, 0.0, p.y));
          water *= 0.62 + 0.38 * sunlit;

          vec3 bounce = reflect(-view, normal);
          vec3 sky = mix(uHorizon, uZenith, 1.0 - pow(1.0 - max(bounce.y, 0.0), 3.0));
          float fresnel = 0.04 + 0.62 * pow(1.0 - max(dot(view, normal), 0.0), 4.0);
          vec3 colour = mix(water, sky, fresnel);

          // Single sparkles up close blend into one broad shine further out.
          float shine = max(dot(bounce, uSunDirection), 0.0);
          colour += uSun * sunlit * mix(pow(shine, 34.0) * 0.3, pow(shine, 190.0) * 1.5, calm);

          // Lines of foam that roll in towards the beach.
          vec4 broken = texture2D(uDetail, p * 0.034 + uTime * vec2(0.006, 0.004));
          float surf = sin(depth * 1.9 + uTime * 1.1 + broken.g * 6.0) * 0.5 + 0.5;
          float foam = smoothstep(4.2, 0.6, depth) * smoothstep(0.42, 0.85, surf * 0.6 + broken.r * 0.55);
          // From far away single flecks would flicker, so they blend into one even line.
          foam = mix(smoothstep(3.4, 0.2, depth) * 0.55, foam, exp(-vDepth / 700.0));
          foam += smoothstep(0.62, 0.74, wave.z) * 0.12 * calm;
          colour = mix(colour, vec3(1.0, 0.98, 0.93) * (0.55 + 0.45 * uSun * sunlit) * uBrightness, clamp(foam, 0.0, 1.0) * 0.8);

          // Clear in the shallows and gone at the water line, so land and sea never compete there.
          float body = mix(0.42, 1.0, smoothstep(0.0, 11.0, depth));
          float alpha = smoothstep(-0.7, 0.9, depth) * max(body, max(foam * 0.9, fresnel));

          float haze = hazeAmount(vDepth, uFogRange.x, uFogRange.y, vAir);
          colour = mix(colour, hazeColour(uHorizon, uSun * 0.22, dot(-view, uSunDirection), haze), haze);
          gl_FragColor = vec4(colour, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new Mesh(new PlaneGeometry(20000, 20000).rotateX(-Math.PI / 2), material);
    // Before smoke, tracers and every other see-through thing.
    this.mesh.renderOrder = -5;
  }

  paint(light: Light): void {
    const { uniforms } = this.mesh.material;
    uniforms.uDeep!.value.copy(light.deepWater);
    uniforms.uShallow!.value.copy(light.shallowWater);
    if (this.silt) {
      const silt = this.carried.copy(this.silt).multiplyScalar(light.brightness);
      uniforms.uDeep!.value.lerp(silt, 0.6);
      uniforms.uShallow!.value.lerp(silt, 0.8);
    }
    uniforms.uZenith!.value.copy(light.zenith);
    // No path of light on the water without a sun.
    uniforms.uSun!.value.copy(light.sun).multiplyScalar(light.glare);
    uniforms.uBrightness!.value = light.brightness;
    uniforms.uFogRange!.value.set(light.fogNear, light.fogFar);
  }

  update(camera: Vector3, dt: number): void {
    this.mesh.position.set(camera.x, 0, camera.z);
    this.mesh.material.uniforms.uTime!.value += dt;
  }
}

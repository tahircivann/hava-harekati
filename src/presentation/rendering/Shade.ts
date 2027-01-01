import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RedFormat, RepeatWrapping, UnsignedByteType, Vector2, Vector4, type Vector3 } from 'three';
import type { Terrain } from '../../domain/world/Terrain';
import { shadeHeights } from './relief';

/** Clouds drift inside a square of this size, m. One that leaves it comes back on the other side. */
export const CLOUD_FIELD = 11200;
/** Metres per second. */
export const WIND = new Vector2(-9, -5);

const CLOUD_CELLS = 256;
/** Metres over which the shadow of a mountain fades out on level ground. */
const PENUMBRA = 42;
/** Share of the sunlight that a cloud keeps away. */
const CLOUD_SHADE = 0.8;
/** A low sun draws the shadow of a cloud out, but clouds are flat. */
const LONGEST_SHADOW = 2.2;

const empty = (): DataTexture => {
  const texture = new DataTexture(new Uint8Array(1), 1, 1, RedFormat, UnsignedByteType);
  texture.needsUpdate = true;
  return texture;
};

/** One for all materials, as there is only one sun. */
export const shadeUniforms = {
  /** Height up to which the mountains shade every place of the map. */
  uRelief: { value: empty() },
  /** Thickness of the clouds, seen from the sun, where their shadow meets sea level. */
  uCloudShade: { value: empty() },
  /** 1 / size of the map, half the height in which a shadow fades out, strength of mountains and of clouds. */
  uShade: { value: new Vector4(1, 1, 0, 0) },
  /** Metres that a shadow moves aside for every metre farther down. */
  uSlant: { value: new Vector2() },
  uCloudDrift: { value: new Vector2() },
};

/** `sunlitAt`: share of the sunlight that arrives somewhere, 0..1. */
export const SUNLIT = /* glsl */ `
  uniform sampler2D uRelief;
  uniform sampler2D uCloudShade;
  uniform vec4 uShade;
  uniform vec2 uSlant;
  uniform vec2 uCloudDrift;
  float sunlitAt(vec3 place) {
    float edge = texture2D(uRelief, place.xz * uShade.x + 0.5).r;
    float open = mix(1.0, smoothstep(edge - uShade.y, edge + uShade.y, place.y), uShade.z);
    float cloud = texture2D(uCloudShade, (place.xz - uSlant * place.y - uCloudDrift) * ${(1 / CLOUD_FIELD).toExponential(6)} + 0.5).r;
    return open * (1.0 - cloud * uShade.w * smoothstep(900.0, 620.0, place.y));
  }
`;

interface Shader {
  uniforms: Record<string, unknown>;
  vertexShader: string;
  fragmentShader: string;
}

/**
 * Lets mountains and clouds keep the sun away from a material. By vertex, which is enough for small things.
 * `place` is the world position in the fragment shader, for large ones.
 */
export const receiveShade = (shader: Shader, place?: string): void => {
  Object.assign(shader.uniforms, shadeUniforms);
  if (!place) {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${SUNLIT}\nvarying float vSunlit;`).replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vec4 shadePlace = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        shadePlace = instanceMatrix * shadePlace;
      #endif
      vSunlit = sunlitAt((modelMatrix * shadePlace).xyz);`,
    );
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${place ? SUNLIT : 'varying float vSunlit;'}`)
    .replace('#include <lights_fragment_begin>', `float sunlit = ${place ? `sunlitAt(${place})` : 'vSunlit'};\n${SUN_ONLY}`)
    // Whatever takes the sun away hides a part of the bright sky too, and what is left is bluer.
    .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= mix(vec3(0.62, 0.69, 0.8), vec3(1.0), sunlit);');
};

/** Three's own lights, set by `Shade` before the first material is compiled. */
let SUN_ONLY = '';
export const installShade = (lights: string): void => {
  const sun = 'getDirectionalLightInfo( directionalLight, directLight );';
  if (!lights.includes(sun)) throw new Error('three has changed how it lights things');
  SUN_ONLY = lights.replace(sun, `${sun}\n\t\tdirectLight.color *= sunlit;`);
};

/** A round piece of cloud. */
export interface CloudPuff {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly size: number;
}

/** Once for every battle. The sun does not move, so nothing has to be drawn for these shadows while one flies. */
export const castShade = (terrain: Terrain, sun: Vector3, clouds: readonly CloudPuff[]): void => {
  const { uRelief, uCloudShade, uShade, uSlant, uCloudDrift } = shadeUniforms;
  const side = terrain.segments + 1;
  const reach = shadeHeights(terrain.heights, side, terrain.size / terrain.segments, sun);
  const relief = new DataTexture(Uint16Array.from(reach, DataUtils.toHalfFloat), side, side, RedFormat, HalfFloatType);
  relief.magFilter = LinearFilter;
  relief.minFilter = LinearFilter;
  relief.needsUpdate = true;
  uRelief.value.dispose();
  uRelief.value = relief;

  const level = Math.hypot(sun.x, sun.z);
  uSlant.value.set(sun.x / sun.y, sun.z / sun.y);
  uShade.value.set(1 / terrain.size, (PENUMBRA * 0.5 * sun.y) / level, 0, 0);
  uCloudDrift.value.set(0, 0);

  const cloudShade = new DataTexture(cloudShadows(clouds, sun), CLOUD_CELLS, CLOUD_CELLS, RedFormat, UnsignedByteType);
  cloudShade.wrapS = RepeatWrapping;
  cloudShade.wrapT = RepeatWrapping;
  cloudShade.magFilter = LinearFilter;
  cloudShade.minFilter = LinearFilter;
  cloudShade.needsUpdate = true;
  uCloudShade.value.dispose();
  uCloudShade.value = cloudShade;
};

/** `glare` is how much one sees of the sun: without it nothing casts a shadow. */
export const strengthenShade = (glare: number): void => {
  const { value } = shadeUniforms.uShade;
  value.z = glare;
  value.w = glare * CLOUD_SHADE;
};

const cloudShadows = (clouds: readonly CloudPuff[], sun: Vector3): Uint8Array<ArrayBuffer> => {
  const light = new Float32Array(CLOUD_CELLS ** 2).fill(1);
  const cell = CLOUD_FIELD / CLOUD_CELLS;
  const level = Math.hypot(sun.x, sun.z) || 1;
  const [alongX, alongZ] = [sun.x / level, sun.z / level];
  const stretch = Math.min(LONGEST_SHADOW, 1 / sun.y);
  for (const { x, y, z, size } of clouds) {
    // As large as it is drawn.
    const radius = size * 0.62;
    const [cx, cz] = [(x - (sun.x / sun.y) * y) / cell + CLOUD_CELLS / 2, (z - (sun.z / sun.y) * y) / cell + CLOUD_CELLS / 2];
    const cells = Math.ceil((radius * stretch) / cell);
    for (let row = Math.floor(cz) - cells; row <= cz + cells; row++) {
      for (let column = Math.floor(cx) - cells; column <= cx + cells; column++) {
        const [dx, dz] = [(column + 0.5 - cx) * cell, (row + 0.5 - cz) * cell];
        const along = (dx * alongX + dz * alongZ) / stretch;
        const across = dx * alongZ - dz * alongX;
        const body = 1 - (along * along + across * across) / (radius * radius);
        if (body <= 0) continue;
        const wrap = (i: number): number => ((i % CLOUD_CELLS) + CLOUD_CELLS) % CLOUD_CELLS;
        light[wrap(row) * CLOUD_CELLS + wrap(column)]! *= 1 - 0.7 * body;
      }
    }
  }
  return Uint8Array.from(light, (share) => (1 - share) * 255);
};

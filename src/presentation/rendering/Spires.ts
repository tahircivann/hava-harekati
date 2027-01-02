import { BufferGeometry, Color, Float32BufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3, type Texture } from 'three';
import { createRandom } from '../../domain/shared/random';
import { SPIRE_KINDS, SPIRE_SHAPES, type Outline, type Spire, type SpireKind } from '../../domain/world/spires';
import { receiveShade } from './Shade';
import { TUFF } from './tuff';

/** Drawn in pieces of this size, so that valleys out of view cost nothing. */
const CHUNK = 1000;
const UP = new Vector3(0, 1, 0);

interface Detail {
  readonly sides: number;
  /** Rings between two corners of the outline. */
  readonly rings: number;
  readonly rough: number;
}
const CLOSE: Detail = { sides: 18, rings: 2, rough: 1 };
const FAR: Detail = { sides: 8, rings: 1, rough: 0 };

interface Group {
  readonly mesh: InstancedMesh;
  readonly left: number;
  readonly top: number;
  readonly close: BufferGeometry;
  readonly far: BufferGeometry;
}

/** The fairy chimneys of Cappadocia. */
export class Spires {
  readonly meshes: readonly InstancedMesh[];
  private readonly groups: readonly Group[];

  constructor(spires: readonly Spire[], detail: Texture) {
    const chunks = new Map<string, Spire[]>();
    for (const spire of spires) {
      const key = `${spire.kind}/${Math.floor(spire.x / CHUNK)}/${Math.floor(spire.z / CHUNK)}`;
      chunks.set(key, [...(chunks.get(key) ?? []), spire]);
    }
    const material = createMaterial(detail);
    const shapes = new Map<SpireKind, { close: BufferGeometry; far: BufferGeometry }>();
    if (spires.length > 0) for (const kind of SPIRE_KINDS) shapes.set(kind, { close: shapeOf(kind, CLOSE), far: shapeOf(kind, FAR) });
    const random = createRandom(12);
    this.groups = [...chunks.values()].map((chunk) => {
      const { kind, x, z } = chunk[0]!;
      const { close, far } = shapes.get(kind)!;
      const mesh = new InstancedMesh(close, material, chunk.length);
      const matrix = new Matrix4();
      const tint = new Color();
      chunk.forEach((spire, i) => {
        matrix.compose(new Vector3(spire.x, spire.y, spire.z), new Quaternion().setFromAxisAngle(UP, spire.yaw), new Vector3(spire.radius, spire.height, spire.radius));
        mesh.setMatrixAt(i, matrix);
        const light = 0.88 + random() * 0.24;
        mesh.setColorAt(i, tint.setRGB(light, light * (0.95 + random() * 0.06), light * (0.9 + random() * 0.14)));
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      return { mesh, close, far, left: Math.floor(x / CHUNK) * CHUNK, top: Math.floor(z / CHUNK) * CHUNK };
    });
    this.meshes = this.groups.map(({ mesh }) => mesh);
  }

  /** Beyond `near` metres simple ones are enough. */
  update({ x, y, z }: Vector3, near: number): void {
    for (const { mesh, left, top, close, far } of this.groups) {
      const aside = Math.max(left - x, x - left - CHUNK, 0);
      const ahead = Math.max(top - z, z - top - CHUNK, 0);
      mesh.geometry = Math.hypot(aside, ahead, y * 0.5) < near ? close : far;
    }
  }
}

/** Radius 1 and height 1. Instances stretch it. */
const shapeOf = (kind: SpireKind, { sides, rings, rough }: Detail): BufferGeometry => {
  const positions: number[] = [];
  /** 1 for the dark slab on top. */
  const caps: number[] = [];
  const index: number[] = [];
  SPIRE_SHAPES[kind].forEach((part, p) => {
    const first = positions.length / 3;
    const outline = refined(part.outline, rings);
    outline.forEach(([height, radius], ring) => {
      const cap = isCapped(part.outline) && height > 0.84 ? 1 : 0;
      for (let side = 0; side < sides; side++) {
        const angle = (side / sides) * Math.PI * 2;
        // Rain has left ribs and hollows, and the whole tower leans a little.
        const ribs = Math.sin(angle * 5 + p * 2 + height * 3) * 0.05 + Math.sin(angle * 3 - height * 9 + p) * 0.06 + Math.sin(angle * 8 + height * 17) * 0.025;
        const r = radius * (1 + ribs * rough) * part.radius;
        const lean = Math.sin(p * 1.7 + 0.5) * 0.06 * height ** 2;
        positions.push(part.x + Math.sin(angle) * r + lean * part.radius, (height + (cap && ring < outline.length - 1 ? Math.sin(angle + p) * 0.012 : 0)) * part.height, part.z + Math.cos(angle) * r);
        caps.push(cap);
      }
    });
    for (let ring = 0; ring < outline.length - 1; ring++) {
      for (let side = 0; side < sides; side++) {
        const [a, b] = [first + ring * sides + side, first + ring * sides + ((side + 1) % sides)];
        index.push(a, b, a + sides, b, b + sides, a + sides);
      }
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aCap', new Float32BufferAttribute(caps, 1));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
};

const isCapped = (outline: Outline): boolean => outline.some(([, radius], i) => i > 0 && radius > outline[i - 1]![1]);

const refined = (outline: Outline, rings: number): Outline =>
  outline.flatMap(([height, radius], i) => {
    const next = outline[i + 1];
    return next ? Array.from({ length: rings }, (_, k) => [height + ((next[0] - height) * k) / rings, radius + ((next[1] - radius) * k) / rings] as const) : [[height, radius] as const];
  });

const createMaterial = (detail: Texture): MeshLambertMaterial => {
  const material = new MeshLambertMaterial();
  material.onBeforeCompile = (shader) => {
    receiveShade(shader);
    shader.uniforms.uDetail = { value: detail };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aCap;
        varying float vCap;
        varying vec3 vPlace;
        /** Around the tower and up from its foot, m. */
        varying vec2 vWall;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vCap = aCap;
        vPlace = (instanceMatrix * vec4(position, 1.0)).xyz;
        vWall = vec2(atan(position.x, abs(position.z) + 0.001) * length(instanceMatrix[0].xyz) * 0.8, position.y * length(instanceMatrix[1].xyz));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uDetail;
        varying float vCap;
        varying vec3 vPlace;
        varying vec2 vWall;
        ${TUFF}`)
      .replace('#include <color_fragment>', `
        // Streaks run down the sides, grains are seen only from close by.
        vec4 streaks = texture2D(uDetail, vec2((vPlace.x - vPlace.z) * 0.021, vPlace.y * 0.004));
        vec4 rubble = texture2D(uDetail, vec2(vPlace.x + vPlace.z, vPlace.y) * 0.047);
        vec3 stone = tuffAt(vPlace.y, rubble.r * 0.5 + streaks.g * 0.5) * (0.74 + streaks.r * 0.3 + rubble.g * 0.24);
        vec3 slab = vec3(0.155, 0.12, 0.098) * (0.7 + rubble.r * 0.8);
        stone = mix(stone, slab, smoothstep(0.3, 0.7, vCap));
        // People have lived in some of them: small doors and windows.
        vec2 room = vWall / vec2(5.2, 6.4);
        vec2 blur = max(fwidth(room), 0.0001);
        vec2 off = abs(fract(room) - 0.5);
        vec2 hole = clamp((vec2(0.12, 0.16) - off) / blur + 0.5, 0.0, 1.0);
        float dice = fract(sin(dot(floor(room), vec2(12.99, 78.23)) + floor(vPlace.x * 0.02) * 3.1) * 43758.5453);
        float inside = hole.x * hole.y * step(0.74, dice) * step(1.0, room.y) * step(room.y, 5.0) * (1.0 - vCap) * (1.0 - smoothstep(0.25, 0.6, max(blur.x, blur.y)));
        stone = mix(stone, vec3(0.05, 0.035, 0.028), inside * 0.92);
        stone *= mix(0.66, 1.0, smoothstep(2.0, 16.0, vWall.y));
        diffuseColor.rgb *= stone;
        #ifdef USE_INSTANCING_COLOR
          diffuseColor.rgb *= vColor.rgb;
        #endif`);
  };
  return material;
};

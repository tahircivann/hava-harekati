import { BufferGeometry, Color, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3 } from 'three';
import { ENVELOPE, type Balloon } from '../../domain/world/balloons';
import { createRandom } from '../../domain/shared/random';
import type { Atmosphere } from './atmosphere';
import { receiveShade } from './Shade';

const SIDES = 24;
const UP = new Vector3(0, 1, 0);
/** First and second colour of the cloth. */
const CLOTHS: readonly (readonly [string, string])[] = [
  ['#c8201f', '#f5d9a0'],
  ['#e8a313', '#a5231c'],
  ['#1b4f96', '#f1e7d2'],
  ['#0f7d78', '#f0b429'],
  ['#d6541c', '#3a2a63'],
  ['#efe3cc', '#c02a2a'],
  ['#6a2a78', '#f0a63a'],
  ['#2f7d3b', '#f4dd8a'],
  ['#d8336a', '#fbe7d6'],
  ['#f2c230', '#1f4d8f'],
];

/** All hot-air balloons in one draw call. Their cloth is lit from inside when it is dark. */
export class Balloons {
  readonly meshes: readonly InstancedMesh[];
  private readonly glow = { value: 0 };

  constructor(balloons: readonly Balloon[]) {
    if (balloons.length === 0) {
      this.meshes = [];
      return;
    }
    const geometry = createShape();
    const random = createRandom(99);
    const mesh = new InstancedMesh(geometry, createMaterial(this.glow), balloons.length);
    const second: number[] = [];
    const patterns: number[] = [];
    const matrix = new Matrix4();
    const colour = new Color();
    balloons.forEach(({ x, y, z, yaw, size }, i) => {
      matrix.compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(UP, yaw), new Vector3(size, size, size));
      mesh.setMatrixAt(i, matrix);
      const [one, two] = CLOTHS[Math.floor(random() * CLOTHS.length)]!;
      mesh.setColorAt(i, colour.set(one));
      second.push(...colour.set(two).toArray());
      patterns.push(Math.floor(random() * 4), random());
    });
    geometry.setAttribute('aSecond', new InstancedBufferAttribute(new Float32Array(second), 3));
    geometry.setAttribute('aPattern', new InstancedBufferAttribute(new Float32Array(patterns), 2));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    this.meshes = [mesh];
  }

  apply(atmosphere: Atmosphere): void {
    this.glow.value = atmosphere.lamps;
  }
}

/** Envelope, basket and ropes. `aCloth`: gore and height of the cloth, or -1 for the rest. */
const createShape = (): BufferGeometry => {
  const positions: number[] = [];
  const normals: number[] = [];
  const cloth: number[] = [];
  const index: number[] = [];
  const outline = ENVELOPE.flatMap(([y, r], i) => {
    const next = ENVELOPE[i + 1];
    return next ? [[y, r], [(y + next[0]) / 2, ((r + next[1]) / 2) * 1.02]] as const : [[y, r]] as const;
  });
  outline.forEach(([y, r], ring) => {
    const [below, above] = [outline[Math.max(0, ring - 1)]!, outline[Math.min(outline.length - 1, ring + 1)]!];
    const [rise, grow] = [above[0] - below[0], above[1] - below[1]];
    const length = Math.hypot(rise, grow);
    for (let side = 0; side <= SIDES; side++) {
      const angle = (side / SIDES) * Math.PI * 2;
      // Every second edge lies between two bulging strips of cloth.
      const reach = r * (side % 2 === 0 ? 1 : 1.035);
      positions.push(Math.sin(angle) * reach, y, Math.cos(angle) * reach);
      normals.push((Math.sin(angle) * rise) / length, -grow / length, (Math.cos(angle) * rise) / length);
      cloth.push(side / 2, (y - ENVELOPE[0][0]) / (38 - ENVELOPE[0][0]));
      if (ring === 0 || side === 0) continue;
      const b = positions.length / 3 - 1;
      const a = b - 1;
      index.push(a - SIDES - 1, b - SIDES - 1, a, b - SIDES - 1, b, a);
    }
  });
  const face = (corners: readonly (readonly [number, number, number])[], normal: readonly [number, number, number]): void => {
    const first = positions.length / 3;
    for (const corner of corners) {
      positions.push(...corner);
      normals.push(...normal);
      cloth.push(-1, 0);
    }
    for (let i = 2; i < corners.length; i++) index.push(first, first + i - 1, first + i);
  };
  for (let side = 0; side < 4; side++) {
    const [s, c] = [Math.sin((side * Math.PI) / 2), Math.cos((side * Math.PI) / 2)];
    const at = (across: number, y: number, out: number): [number, number, number] => [c * across + s * out, y, -s * across + c * out];
    face([at(-1.5, 0, 1.3), at(1.5, 0, 1.3), at(1.6, 2.6, 1.6), at(-1.6, 2.6, 1.6)], [s, 0, c]);
    // Ropes, seen from outside and from behind.
    for (const x of [-1.4, 1.4]) {
      const rope = [at(x - 0.07, 2.6, 1.5), at(x + 0.07, 2.6, 1.5), at(x * 1.1 + 0.07, 9.7, 2), at(x * 1.1 - 0.07, 9.7, 2)];
      face(rope, [s, 0, c]);
      face([...rope].reverse(), [s, 0, c]);
    }
  }
  face([[-1.5, 2, 1.5], [1.5, 2, 1.5], [1.5, 2, -1.5], [-1.5, 2, -1.5]], [0, 1, 0]);
  face([[-1.4, 0, -1.3], [1.4, 0, -1.3], [1.4, 0, 1.3], [-1.4, 0, 1.3]], [0, -1, 0]);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('aCloth', new Float32BufferAttribute(cloth, 2));
  geometry.setIndex(index);
  return geometry;
};

const createMaterial = (glow: { value: number }): MeshLambertMaterial => {
  const material = new MeshLambertMaterial();
  material.onBeforeCompile = (shader) => {
    receiveShade(shader);
    shader.uniforms.uGlow = glow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 aCloth;
        attribute vec3 aSecond;
        attribute vec2 aPattern;
        varying vec2 vCloth;
        varying vec3 vSecond;
        varying vec2 vPattern;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vCloth = aCloth;
        vSecond = aSecond;
        vPattern = aPattern;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uGlow;
        varying vec2 vCloth;
        varying vec3 vSecond;
        varying vec2 vPattern;`)
      .replace('#include <color_fragment>', `
        float gore = vCloth.x;
        float along = vCloth.y;
        // Stripes, a zigzag belt, rings or a spiral. Edges are as sharp as the pixels allow.
        float wave = vPattern.x < 0.5 ? fract(gore * 0.5) - 0.5
          : vPattern.x < 1.5 ? 0.17 - abs(along - 0.52 - (abs(fract(gore * 0.5) - 0.5) - 0.25) * 0.5)
          : vPattern.x < 2.5 ? fract(along * 3.5 + vPattern.y) - 0.5
          : fract(gore / 4.0 + along * 1.5) - 0.5;
        float edge = clamp(wave / max(fwidth(wave), 0.0001) + 0.5, 0.0, 1.0);
        vec3 fabric = mix(vColor.rgb, vSecond, edge);
        // The seams and the crown.
        fabric *= 0.86 + 0.14 * smoothstep(0.0, 0.14, abs(fract(gore + 0.5) - 0.5));
        fabric = mix(fabric, vSecond, smoothstep(0.93, 0.945, along));
        float isCloth = step(-0.5, gore);
        vec3 wicker = vec3(0.21, 0.115, 0.05);
        diffuseColor.rgb = mix(wicker, fabric, isCloth);
        // Thin cloth lets the daylight through, and the flame at night.
        totalEmissiveRadiance += fabric * isCloth * (0.045 + vec3(1.0, 0.62, 0.3) * uGlow * (0.5 + 1.1 * exp(-along * 3.2)));`);
  };
  return material;
};

import {
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Texture,
} from 'three';
import { clamp, smoothstep } from '../../domain/shared/math';
import { createRandom } from '../../domain/shared/random';
import { RUNWAY, SITES } from '../../domain/world/bayMap';
import type { Terrain } from '../../domain/world/Terrain';
import type { ModelLibrary } from './ModelLibrary';

/** Sea floor below this is never visible and not worth drawing. */
const VISIBLE_DEPTH = -16;
const TREE_COUNT = 5200;
const TREE_CHUNK = 1000;
const CROWN_CENTRE = new Vector3(0, 2.5, 0);

/** Islands, trees and the runway. Static, built once. */
export class Landscape {
  readonly group = new Group();
  private readonly trees: readonly { readonly mesh: InstancedMesh; readonly planted: number }[];

  constructor(terrain: Terrain, models: ModelLibrary, detail: Texture) {
    this.trees = createTrees(terrain, models).map((mesh) => ({ mesh, planted: mesh.count }));
    this.group.add(...createGround(terrain, detail), createRunway(), ...this.trees.map(({ mesh }) => mesh));
  }

  /** Thins out the woods. `share` is 0..1. */
  showTrees(share: number): void {
    for (const { mesh, planted } of this.trees) mesh.count = Math.ceil(planted * share);
  }
}

const distanceToRunway = (x: number, z: number): number => {
  const ax = -Math.sin(RUNWAY.yaw);
  const az = -Math.cos(RUNWAY.yaw);
  const along = Math.max(-300, Math.min(300, (x - RUNWAY.x) * ax + (z - RUNWAY.z) * az));
  return Math.hypot(x - RUNWAY.x - ax * along, z - RUNWAY.z - az * along);
};

const GROUND_CHUNKS = 10;

/** Smooth ground in square pieces, so that islands out of view cost nothing. */
const createGround = (terrain: Terrain, detail: Texture): Mesh[] => {
  const n = terrain.segments;
  const cell = terrain.size / n;
  const at = (row: number, column: number): number => {
    const r = Math.min(n, Math.max(0, row));
    const c = Math.min(n, Math.max(0, column));
    return terrain.heights[r * (n + 1) + c]!;
  };
  const material = createGroundMaterial(detail);
  const span = n / GROUND_CHUNKS;
  const meshes: Mesh[] = [];
  const normal = new Vector3();

  for (let chunk = 0; chunk < GROUND_CHUNKS ** 2; chunk++) {
    const top = Math.floor(chunk / GROUND_CHUNKS) * span;
    const left = (chunk % GROUND_CHUNKS) * span;
    const positions: number[] = [];
    const normals: number[] = [];
    const looks: number[] = [];
    const index: number[] = [];
    for (let row = top; row <= top + span; row++) {
      for (let column = left; column <= left + span; column++) {
        const x = column * cell - terrain.size / 2;
        const z = row * cell - terrain.size / 2;
        const y = at(row, column);
        positions.push(x, y, z);
        normal.set(at(row, column - 1) - at(row, column + 1), 2 * cell, at(row - 1, column) - at(row + 1, column));
        normals.push(...normal.normalize().toArray());
        // Hollows get less light from the sky than ridges.
        const around = (at(row, column - 2) + at(row, column + 2) + at(row - 2, column) + at(row + 2, column)) / 4;
        const light = clamp(1 - (around - y) / 70, 0.6, 1.12);
        looks.push(light, 1 - smoothstep(150, 215, distanceToRunway(x, z)));
        if (row === top + span || column === left + span) continue;
        if (Math.max(y, at(row, column + 1), at(row + 1, column), at(row + 1, column + 1)) < VISIBLE_DEPTH) continue;
        const i = (row - top) * (span + 1) + (column - left);
        const below = i + span + 1;
        // Same diagonal as Terrain.heightAt and the Rapier height field.
        index.push(i, below, i + 1, i + 1, below, below + 1);
      }
    }
    if (index.length === 0) continue;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    geometry.setAttribute('aLook', new Float32BufferAttribute(looks, 2));
    geometry.setIndex(index);
    const mesh = new Mesh(geometry, material);
    mesh.receiveShadow = true;
    meshes.push(mesh);
  }
  return meshes;
};

/** Sand, grass, woods and rock, mixed per pixel by height and steepness. */
const createGroundMaterial = (detail: Texture): MeshLambertMaterial => {
  const material = new MeshLambertMaterial();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uDetail = { value: detail };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 aLook;
        varying vec3 vGround;
        varying vec3 vUp;
        varying vec2 vLook;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vGround = position;
        vUp = normal;
        vLook = aLook;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uDetail;
        varying vec3 vGround;
        varying vec3 vUp;
        varying vec2 vLook;`)
      .replace('#include <color_fragment>', `
        vec4 broad = texture2D(uDetail, vGround.xz * 0.0011);
        vec4 mid = texture2D(uDetail, vGround.xz * 0.0085);
        vec4 fine = texture2D(uDetail, vGround.xz * 0.055);
        // Cliffs are textured from the side, or the pattern would smear down the slope.
        vec4 cliff = texture2D(uDetail, vec2((vGround.x + vGround.z) * 0.007, vGround.y * 0.022));
        float y = vGround.y + (mid.r - 0.5) * 9.0;
        float up = normalize(vUp).y + (mid.g - 0.5) * 0.16;

        vec3 grass = mix(vec3(0.115, 0.215, 0.045), vec3(0.30, 0.34, 0.085), smoothstep(0.3, 0.68, broad.r * 0.6 + mid.g * 0.4));
        grass *= 0.68 + fine.r * 0.68;
        vec3 woods = vec3(0.075, 0.15, 0.04) * (0.6 + fine.g * 0.9);
        vec3 rock = mix(vec3(0.20, 0.175, 0.15), vec3(0.46, 0.41, 0.35), smoothstep(0.25, 0.75, cliff.r)) * (0.72 + fine.r * 0.58);
        vec3 sand = vec3(0.70, 0.54, 0.31) * (0.84 + fine.g * 0.32);
        vec3 lawn = vec3(0.21, 0.32, 0.085) * (0.84 + 0.32 * fine.r);

        vec3 ground = mix(grass, woods, smoothstep(38.0, 85.0, y) * 0.75);
        ground = mix(ground, lawn, vLook.y);
        ground = mix(ground, rock, max(smoothstep(0.88, 0.76, up), smoothstep(190.0, 235.0, y)) * (1.0 - vLook.y));
        ground = mix(sand, ground, smoothstep(4.0, 9.0, y));
        // Wet at the water line, darker and bluer below it.
        ground *= mix(0.6, 1.0, smoothstep(0.1, 2.0, vGround.y));
        ground = mix(ground, ground * vec3(0.35, 0.72, 0.75), smoothstep(0.0, -8.0, vGround.y));
        diffuseColor.rgb = ground * vLook.x;`)
      .replace('#include <normal_fragment_maps>', `
        vec2 bumps = (mid.ba - 0.5) * 0.75 + (fine.ba - 0.5) * 0.55;
        normal = normalize(mat3(viewMatrix) * normalize(vUp + vec3(bumps.x, 0.0, bumps.y)));`);
  };
  return material;
};

const createRunway = (): Mesh => {
  const width = 128;
  const length = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = length;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#5b5a58';
  g.fillRect(0, 0, width, length);
  const random = createRandom(4);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(${random() < 0.5 ? '30,30,30' : '150,146,138'},0.09)`;
    g.fillRect(random() * width, random() * length, 6 + random() * 40, 10 + random() * 90);
  }
  g.fillStyle = '#ece5d2';
  for (const y of [22, length - 82]) for (let i = 0; i < 6; i++) g.fillRect(14 + i * 18, y, 9, 60);
  for (let y = 130; y < length - 130; y += 62) g.fillRect(width / 2 - 3, y, 6, 34);
  g.fillRect(4, 0, 3, length);
  g.fillRect(width - 7, 0, 3, length);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;

  const material = new MeshStandardMaterial({ map: texture, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
  const runway = new Mesh(new PlaneGeometry(RUNWAY.halfWidth * 2, RUNWAY.halfLength * 2), material);
  runway.rotation.set(-Math.PI / 2, 0, RUNWAY.yaw);
  runway.position.set(RUNWAY.x, RUNWAY.height + 0.4, RUNWAY.z);
  runway.receiveShadow = true;
  return runway;
};

/** Instanced trees, grouped into chunks so that islands out of view cost nothing. */
const createTrees = (terrain: Terrain, models: ModelLibrary): InstancedMesh[] => {
  const random = createRandom(77);
  const chunks = new Map<string, Matrix4[]>();
  const up = new Vector3(0, 1, 0);
  const sites = Object.values(SITES);
  let planted = 0;
  for (let tries = 0; tries < TREE_COUNT * 40 && planted < TREE_COUNT; tries++) {
    const x = (random() - 0.5) * terrain.size;
    const z = (random() - 0.5) * terrain.size;
    const y = terrain.heightAt(x, z);
    if (y < 7 || y > 200) continue;
    const slope = Math.abs(terrain.heightAt(x + 8, z) - y) + Math.abs(terrain.heightAt(x, z + 8) - y);
    if (slope > 8 || distanceToRunway(x, z) < 210) continue;
    if (sites.some((s) => Math.hypot(s.x - x, s.z - z) < 42)) continue;
    // Clumps: dense woods with open meadows between them.
    const clump = Math.sin(x / 95) * Math.cos(z / 80) + Math.sin((x + z) / 170);
    if (clump < random() * 1.4 - 0.5) continue;
    const kind = y > 55 || random() < 0.35 ? 'pine' : 'broadleaf';
    const key = `${kind}/${Math.floor(x / TREE_CHUNK)}/${Math.floor(z / TREE_CHUNK)}`;
    const size = 1.1 + random() * 1.1;
    const matrix = new Matrix4().compose(
      new Vector3(x, y - 0.4, z),
      new Quaternion().setFromAxisAngle(up, random() * Math.PI * 2),
      new Vector3(size, size * (0.9 + random() * 0.35), size),
    );
    const chunk = chunks.get(key) ?? [];
    chunk.push(matrix);
    chunks.set(key, chunk);
    planted += 1;
  }
  const leaves = { pine: softened(models.geometry('pine')), broadleaf: softened(models.geometry('broadleaf')) };
  const material = new MeshLambertMaterial({ vertexColors: true });
  const tint = new Color();
  return [...chunks].map(([key, matrices]) => {
    const kind = key.startsWith('pine') ? 'pine' : 'broadleaf';
    const mesh = new InstancedMesh(leaves[kind], material, matrices.length);
    matrices.forEach((matrix, i) => {
      mesh.setMatrixAt(i, matrix);
      // Every tree a little lighter, darker, yellower or bluer than its neighbour.
      const light = 0.72 + random() * 0.5;
      mesh.setColorAt(i, tint.setRGB(light * (0.88 + random() * 0.3), light, light * (0.8 + random() * 0.3)));
    });
    mesh.castShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  });
};

/** Normals that point away from the trunk light a crown as one soft volume instead of single facets. */
const softened = (source: BufferGeometry): BufferGeometry => {
  const geometry = source.clone();
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const outward = new Vector3();
  const facet = new Vector3();
  for (let i = 0; i < positions.count; i++) {
    outward.fromBufferAttribute(positions, i).sub(CROWN_CENTRE).normalize();
    facet.fromBufferAttribute(normals, i);
    outward.multiplyScalar(0.75).addScaledVector(facet, 0.25).normalize();
    normals.setXYZ(i, outward.x, outward.y, outward.z);
  }
  return geometry;
};

import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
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
} from 'three';
import { createRandom } from '../../domain/shared/random';
import { RUNWAY, SITES } from '../../domain/world/bayMap';
import type { Terrain } from '../../domain/world/Terrain';
import { modelMaterial, type ModelLibrary } from './ModelLibrary';

/** Sea floor below this is never visible and not worth drawing. */
const VISIBLE_DEPTH = -16;
const TREE_COUNT = 5200;
const TREE_CHUNK = 1000;

const SAND = new Color('#dcc48f');
const WET_SAND = new Color('#a8946a');
const GRASS = [new Color('#7d9a4a'), new Color('#6c8f47'), new Color('#8fa352')] as const;
const WOODS = [new Color('#648a4b'), new Color('#5a8248')] as const;
const ROCK = [new Color('#a3968a'), new Color('#92877c'), new Color('#b3a594')] as const;
const LAWN = new Color('#8aa656');

/** Islands, trees and the runway. Static, built once. */
export const createLandscape = (terrain: Terrain, models: ModelLibrary): Group => {
  const group = new Group();
  group.add(createGround(terrain), createRunway(), ...createTrees(terrain, models));
  return group;
};

const distanceToRunway = (x: number, z: number): number => {
  const ax = -Math.sin(RUNWAY.yaw);
  const az = -Math.cos(RUNWAY.yaw);
  const along = Math.max(-300, Math.min(300, (x - RUNWAY.x) * ax + (z - RUNWAY.z) * az));
  return Math.hypot(x - RUNWAY.x - ax * along, z - RUNWAY.z - az * along);
};

/** Flat-shaded triangles with one colour each, chosen by height and steepness. */
const createGround = (terrain: Terrain): Mesh => {
  const n = terrain.segments;
  const cell = terrain.size / n;
  const height = (row: number, column: number): number => terrain.heights[row * (n + 1) + column]!;
  const positions: number[] = [];
  const colours: number[] = [];
  const random = createRandom(21);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const colour = new Color();

  const corner = (target: Vector3, row: number, column: number): Vector3 =>
    target.set(column * cell - terrain.size / 2, height(row, column), row * cell - terrain.size / 2);

  const triangle = (): void => {
    const normalY = b.clone().sub(a).cross(c.clone().sub(a)).normalize().y;
    const y = (a.y + b.y + c.y) / 3;
    const x = (a.x + b.x + c.x) / 3;
    const z = (a.z + b.z + c.z) / 3;
    const pick = random();
    if (y < 1) colour.copy(WET_SAND);
    else if (y < 4.5 + pick * 2) colour.copy(SAND);
    else if (normalY < 0.76 || y > 205 + pick * 40) colour.copy(ROCK[Math.floor(pick * 3)]!);
    else if (distanceToRunway(x, z) < 170) colour.copy(LAWN);
    else if (y > 46 + pick * 26) colour.copy(WOODS[Math.floor(pick * 2)]!);
    else colour.copy(GRASS[Math.floor(pick * 3)]!);
    colour.multiplyScalar(0.94 + random() * 0.12);
    for (const v of [a, b, c]) {
      positions.push(v.x, v.y, v.z);
      colours.push(colour.r, colour.g, colour.b);
    }
  };

  for (let row = 0; row < n; row++) {
    for (let column = 0; column < n; column++) {
      const highest = Math.max(
        height(row, column),
        height(row, column + 1),
        height(row + 1, column),
        height(row + 1, column + 1),
      );
      if (highest < VISIBLE_DEPTH) continue;
      // Same diagonal as Terrain.heightAt and the Rapier height field.
      corner(a, row, column);
      corner(b, row + 1, column);
      corner(c, row, column + 1);
      triangle();
      corner(a, row, column + 1);
      corner(b, row + 1, column);
      corner(c, row + 1, column + 1);
      triangle();
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colours), 3));
  geometry.computeVertexNormals();
  const ground = new Mesh(geometry, new MeshLambertMaterial({ vertexColors: true }));
  ground.receiveShadow = true;
  return ground;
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

  const material = new MeshStandardMaterial({ map: texture, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2 });
  const runway = new Mesh(new PlaneGeometry(RUNWAY.halfWidth * 2, RUNWAY.halfLength * 2), material);
  runway.rotation.set(-Math.PI / 2, 0, RUNWAY.yaw);
  runway.position.set(RUNWAY.x, RUNWAY.height + 0.25, RUNWAY.z);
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
  return [...chunks].map(([key, matrices]) => {
    const kind = key.startsWith('pine') ? 'pine' : 'broadleaf';
    const mesh = new InstancedMesh(models.geometry(kind), modelMaterial, matrices.length);
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.castShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  });
};

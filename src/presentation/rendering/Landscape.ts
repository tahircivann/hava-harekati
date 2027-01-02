import {
  type Box3,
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
import { AIRSPACE_RADIUS } from '../../domain/world/airspace';
import type { Runway, WorldMap } from '../../domain/world/maps/WorldMap';
import type { Terrain } from '../../domain/world/Terrain';
import type { Atmosphere } from './atmosphere';
import { Balloons } from './Balloons';
import { Buildings } from './Buildings';
import { receiveShade } from './Shade';
import { simplify } from './simplify';
import { Spires } from './Spires';
import { TUFF } from './tuff';
import type { ModelLibrary } from './ModelLibrary';

/** Sea floor below this is never visible and not worth drawing. */
const VISIBLE_DEPTH = -16;
const TREE_COUNT = 5200;
/** In dry country. */
const FEW_TREES = 2400;
const OLIVE = new Color(1.25, 0.8, 0.85);
const TREE_CHUNK = 1000;
/** Unless the map says otherwise. */
const TREE_LINE = 200;
/** Size in metres of what may get lost on a distant tree. */
const DISTANT_LEAVES = 2.8;
const CROWN_CENTRE = new Vector3(0, 2.5, 0);

/** Trees of one kind in one square of the map. */
interface Wood {
  readonly mesh: InstancedMesh;
  readonly planted: number;
  /** Corner of the square. */
  readonly left: number;
  readonly top: number;
  readonly full: BufferGeometry;
  readonly simple: BufferGeometry;
}

/** Ground, trees, buildings and the runway of one map. Static, built once. */
export class Landscape {
  readonly group = new Group();
  private readonly buildings: Buildings;
  private readonly trees: readonly Wood[];
  private readonly spires: Spires;
  private readonly balloons: Balloons;
  private near = 0;

  constructor(terrain: Terrain, models: ModelLibrary, detail: Texture) {
    this.trees = createTrees(terrain, models);
    this.buildings = new Buildings(terrain.buildings);
    this.spires = new Spires(terrain.spires, detail);
    this.balloons = new Balloons(terrain.balloons);
    this.group.add(
      ...createGround(terrain, detail),
      createRunway(terrain.map.runway),
      ...this.trees.map(({ mesh }) => mesh),
      ...this.buildings.meshes,
      ...this.spires.meshes,
      ...this.balloons.meshes,
      ...terrain.landmarks.map(({ kind, x, y, z, yaw }) => {
        const landmark = models.create(kind);
        landmark.position.set(x, y, z);
        landmark.rotation.y = yaw;
        return landmark;
      }),
    );
  }

  apply(atmosphere: Atmosphere): void {
    this.buildings.apply(atmosphere);
    this.balloons.apply(atmosphere);
  }

  /** Thins out the woods. `share` is 0..1. Beyond `near` metres simple trees are enough. */
  showTrees(share: number, near: number): void {
    this.near = near;
    for (const { mesh, planted } of this.trees) mesh.count = Math.ceil(planted * share);
  }

  update(camera: Vector3): void {
    const { x, y, z } = camera;
    this.spires.update(camera, this.near);
    for (const { mesh, left, top, full, simple } of this.trees) {
      const aside = Math.max(left - x, x - left - TREE_CHUNK, 0);
      const ahead = Math.max(top - z, z - top - TREE_CHUNK, 0);
      mesh.geometry = Math.hypot(aside, ahead, y) < this.near ? full : simple;
    }
  }
}

const distanceToRunway = (runway: Runway, x: number, z: number): number => {
  const ax = -Math.sin(runway.yaw);
  const az = -Math.cos(runway.yaw);
  const along = clamp((x - runway.x) * ax + (z - runway.z) * az, -300, 300);
  return Math.hypot(x - runway.x - ax * along, z - runway.z - az * along);
};

/** 0..1, how much of the ground is paved. */
const urbanAt = (map: WorldMap, x: number, z: number): number =>
  map.districts.reduce((most, { x: dx, z: dz, radius, density }) => {
    const reach = Math.hypot(x - dx, z - dz) / radius;
    return Math.max(most, (1 - smoothstep(0.8, 1.08, reach)) * Math.min(1, 0.35 + density * 0.65));
  }, 0);

const GROUND_CHUNKS = 10;
/** The ground goes on this far beyond the map, into the haze. */
const OUTSKIRTS = 7000;

/** Smooth ground in square pieces, so that islands out of view cost nothing. */
const createGround = (terrain: Terrain, detail: Texture): Mesh[] => {
  const n = terrain.segments;
  const cell = terrain.size / n;
  const at = (row: number, column: number): number => {
    const r = Math.min(n, Math.max(0, row));
    const c = Math.min(n, Math.max(0, column));
    return terrain.heights[r * (n + 1) + c]!;
  };
  const material = createGroundMaterial(detail, terrain.map);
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
        const lawn = 1 - smoothstep(150, 215, distanceToRunway(terrain.map.runway, x, z));
        looks.push(light, lawn, urbanAt(terrain.map, x, z) * (1 - lawn));
        if (row === top + span || column === left + span) continue;
        if (Math.max(y, at(row, column + 1), at(row + 1, column), at(row + 1, column + 1)) < VISIBLE_DEPTH) continue;
        const i = (row - top) * (span + 1) + (column - left);
        const below = i + span + 1;
        // Same diagonal as Terrain.heightAt and the Rapier height field.
        index.push(i, below, i + 1, i + 1, below, below + 1);
      }
    }
    if (index.length > 0) meshes.push(groundPiece(positions, normals, looks, index, material));
  }
  return [...meshes, ...createOutskirts(terrain, at, material)];
};

const groundPiece = (positions: number[], normals: number[], looks: number[], index: number[], material: MeshLambertMaterial): Mesh => {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('aLook', new Float32BufferAttribute(looks, 3));
  geometry.setIndex(index);
  const mesh = new Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
};

/** Stretches the edge of the map outwards on all sides, so that nobody sees where it ends. */
const createOutskirts = (
  terrain: Terrain,
  at: (row: number, column: number) => number,
  material: MeshLambertMaterial,
): Mesh[] => {
  const n = terrain.segments;
  const half = terrain.size / 2;
  // Two extra lines beyond the grid: -1 and n + 1 stand for the far ends.
  const place = (i: number): number => (i < 0 ? -half - OUTSKIRTS : i > n ? half + OUTSKIRTS : (i / n) * terrain.size - half);
  const along = Array.from({ length: n + 3 }, (_, i) => i - 1);
  const strips: (readonly (readonly [row: number, column: number])[][])[] = [
    [along.map((c) => [-1, c] as const), along.map((c) => [0, c] as const)],
    [along.map((c) => [n, c] as const), along.map((c) => [n + 1, c] as const)],
    [along.slice(1, -1).map((r) => [r, 0] as const), along.slice(1, -1).map((r) => [r, -1] as const)],
    [along.slice(1, -1).map((r) => [r, n + 1] as const), along.slice(1, -1).map((r) => [r, n] as const)],
  ];
  return strips.flatMap((lines) => {
    const positions: number[] = [];
    const normals: number[] = [];
    const looks: number[] = [];
    const index: number[] = [];
    const count = lines[0]!.length;
    for (const line of lines) {
      for (const [row, column] of line) {
        const x = place(column);
        const z = place(row);
        positions.push(x, at(row, column), z);
        normals.push(0, 1, 0);
        looks.push(1, 0, urbanAt(terrain.map, clamp(x, -half, half), clamp(z, -half, half)));
      }
    }
    for (let i = 0; i < count - 1; i++) {
      const [a, b, c, d] = [i, i + 1, i + count, i + count + 1];
      if (Math.max(...[a, b, c, d].map((v) => positions[v * 3 + 1]!)) < VISIBLE_DEPTH) continue;
      index.push(a, c, b, b, c, d);
    }
    return index.length > 0 ? [groundPiece(positions, normals, looks, index, material)] : [];
  });
};

/** Runs down the cliffs like water. */
const FOLDS = 'vec2((vGround.x - vGround.z) * 0.013, vGround.y * 0.003)';

/** Folded cliffs of bare ash, and dry meadows that are green only near the water. */
const DRY_COUNTRY = /* glsl */ `
  rock = tuffAt(vGround.y, broad.r * 0.55 + cliff.g * 0.45) * (0.72 + strata.r * 0.34 + fine.r * 0.22);
  vec3 steppe = mix(vec3(0.33, 0.24, 0.135), vec3(0.45, 0.325, 0.205), smoothstep(0.35, 0.65, mid.g)) * (0.74 + fine.r * 0.5);
  vec3 vineyard = mix(vec3(0.17, 0.185, 0.065), vec3(0.30, 0.265, 0.12), smoothstep(0.3, 0.7, mid.g)) * (0.68 + fine.r * 0.68);
  vineyard = mix(vineyard, steppe, smoothstep(0.38, 0.56, mid.r * 0.5 + broad.g * 0.5));
  grass = mix(vineyard, steppe, smoothstep(52.0, 92.0, y));
  woods = mix(grass, rock, 0.55 * smoothstep(95.0, 150.0, y) * smoothstep(0.35, 0.7, broad.r * 0.5 + mid.r * 0.5));
  lawn = mix(lawn, steppe, 0.45);
  sand = vec3(0.47, 0.37, 0.235) * (0.84 + fine.g * 0.32);
`;

/** Sand, grass, woods and rock, mixed per pixel by height and steepness. */
const createGroundMaterial = (detail: Texture, { treeLine = TREE_LINE, snowLine, tuff = false }: WorldMap): MeshLambertMaterial => {
  const material = new MeshLambertMaterial();
  material.customProgramCacheKey = () => `ground/${tuff}`;
  material.onBeforeCompile = (shader) => {
    receiveShade(shader, 'vGround');
    shader.uniforms.uDetail = { value: detail };
    shader.uniforms.uTreeLine = { value: treeLine };
    shader.uniforms.uSnowLine = { value: snowLine ?? 1e5 };
    shader.uniforms.uHighWalls = { value: snowLine === undefined ? 0 : 1 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aLook;
        varying vec3 vGround;
        varying vec3 vUp;
        varying vec3 vLook;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vGround = position;
        vUp = normal;
        vLook = aLook;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uDetail;
        uniform float uTreeLine;
        uniform float uSnowLine;
        uniform float uHighWalls;
        varying vec3 vGround;
        varying vec3 vUp;
        varying vec3 vLook;
        ${tuff ? TUFF : ''}`)
      .replace('#include <color_fragment>', `
        vec4 broad = texture2D(uDetail, vGround.xz * 0.0011);
        // Two layers, turned against each other, or flat country would show the repeating pattern.
        vec2 turned = mat2(0.79, 0.61, -0.61, 0.79) * vGround.xz;
        vec4 mid = (texture2D(uDetail, vGround.xz * 0.0085) + texture2D(uDetail, turned * 0.0051) - 1.0) * 0.72 + 0.5;
        vec4 fine = (texture2D(uDetail, vGround.xz * 0.055) + texture2D(uDetail, turned * 0.031) - 1.0) * 0.72 + 0.5;
        // Cliffs are textured from the side, or the pattern would smear down the slope.
        vec4 cliff = texture2D(uDetail, vec2((vGround.x + vGround.z) * 0.007, vGround.y * 0.022));
        // High walls would show the pattern again and again, so a second one, tilted and much larger, breaks it up.
        vec4 strata = texture2D(uDetail, ${tuff ? FOLDS : 'vec2((vGround.x - vGround.z) * 0.0023 + vGround.y * 0.0011, vGround.y * 0.0047 + (vGround.x + vGround.z) * 0.0006 + broad.g * 0.4)'});
        cliff = mix(cliff, (cliff + strata * 2.0) / 3.0, uHighWalls);
        float y = vGround.y + (mid.r - 0.5) * 9.0;
        float up = normalize(vUp).y + (mid.g - 0.5) * 0.16;

        // Tufts and gravel, only close to the camera.
        float near = exp(-length(vViewPosition) / 170.0);
        vec4 tiny = texture2D(uDetail, vGround.xz * 0.31);
        fine.rg = mix(fine.rg, tiny.rg * 0.75 + fine.rg * 0.25, near * 0.65);
        fine.ba += (tiny.ba - 0.5) * near * 0.9;

        vec3 grass = mix(vec3(0.10, 0.17, 0.05), vec3(0.31, 0.30, 0.12), smoothstep(0.3, 0.68, broad.r * 0.6 + mid.g * 0.4));
        grass *= 0.68 + fine.r * 0.68;
        vec3 woods = vec3(0.062, 0.115, 0.04) * (0.6 + fine.g * 0.9);
        vec3 rock = mix(vec3(0.20, 0.175, 0.15), vec3(0.46, 0.41, 0.35), smoothstep(0.25, 0.75, cliff.r)) * (0.72 + fine.r * 0.58);
        vec3 sand = vec3(0.70, 0.54, 0.31) * (0.84 + fine.g * 0.32);
        vec3 lawn = vec3(0.19, 0.265, 0.095) * (0.84 + 0.32 * fine.r);

        ${tuff ? DRY_COUNTRY : ''}
        vec3 ground = mix(grass, woods, smoothstep(38.0, 85.0, y) * 0.75);
        ground = mix(ground, lawn, vLook.y);
        ground = mix(ground, rock, max(smoothstep(0.88 - uHighWalls * 0.1, 0.76 - uHighWalls * 0.14, up), ${tuff ? 'smoothstep(420.0, 560.0, y)' : 'smoothstep(uTreeLine - 10.0, uTreeLine + 35.0, y)'}) * (1.0 - vLook.y));
        // Snow stays where it is not too steep, and the wind leaves some rock bare.
        float hold = smoothstep(0.42, 0.66, up + (cliff.r - 0.5) * 0.35);
        ground = mix(ground, vec3(0.80, 0.84, 0.90) * (0.86 + fine.r * 0.24), smoothstep(-70.0, 90.0, y - uSnowLine + (broad.r - 0.5) * 160.0) * hold);
        ground = mix(sand, ground, smoothstep(4.0, 9.0, y));
        // Streets, yards and small gardens.
        vec3 paving = mix(vec3(0.21, 0.20, 0.19), vec3(0.36, 0.34, 0.31), smoothstep(0.35, 0.65, mid.g * 0.6 + fine.r * 0.4));
        paving = mix(paving, grass * 0.9, smoothstep(0.56, 0.68, mid.r));
        ${tuff ? 'paving = mix(steppe, paving * vec3(1.5, 1.2, 0.95), 0.45);' : ''}
        ground = mix(ground, paving, vLook.z * smoothstep(1.0, 3.0, y));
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

const createRunway = ({ x, z, yaw, height, halfWidth, halfLength }: Runway): Mesh => {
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
  material.onBeforeCompile = (shader) => receiveShade(shader);
  const runway = new Mesh(new PlaneGeometry(halfWidth * 2, halfLength * 2), material);
  runway.rotation.set(-Math.PI / 2, 0, yaw);
  runway.position.set(x, height + 0.4, z);
  runway.receiveShadow = true;
  return runway;
};

/** Instanced trees, grouped into chunks so that islands out of view cost nothing. */
const createTrees = (terrain: Terrain, models: ModelLibrary): Wood[] => {
  const random = createRandom(77);
  const chunks = new Map<string, Matrix4[]>();
  const up = new Vector3(0, 1, 0);
  const sites = Object.values(terrain.map.sites);
  const treeLine = terrain.map.treeLine ?? TREE_LINE;
  const alpine = terrain.map.snowLine !== undefined;
  const { tuff: dry = false } = terrain.map;
  const count = dry ? FEW_TREES : TREE_COUNT;
  /** Rise in metres over eight metres in both directions together. */
  const steepest = alpine ? 13 : 8;
  let planted = 0;
  for (let tries = 0; tries < TREE_COUNT * 40 && planted < count; tries++) {
    const x = (random() - 0.5) * terrain.size;
    const z = (random() - 0.5) * terrain.size;
    // Woods in the mountains, not in the foothills where nobody flies.
    if (alpine && Math.hypot(x, z) > AIRSPACE_RADIUS) continue;
    const y = terrain.heightAt(x, z);
    if (y < 7 || y > treeLine) continue;
    const slope = Math.abs(terrain.heightAt(x + 8, z) - y) + Math.abs(terrain.heightAt(x, z + 8) - y);
    if (slope > steepest || distanceToRunway(terrain.map.runway, x, z) < 210) continue;
    if (sites.some((s) => Math.hypot(s.x - x, s.z - z) < 42)) continue;
    if (terrain.skylineAt(x, z, y) > y + 5) continue;
    // Clumps: dense woods with open meadows between them.
    const clump = Math.sin(x / 95) * Math.cos(z / 80) + Math.sin((x + z) / 170);
    if (clump < random() * 1.4 - 0.5) continue;
    const kind = !dry && (y > 55 || random() < 0.35) ? 'pine' : 'broadleaf';
    const key = `${kind}/${Math.floor(x / TREE_CHUNK)}/${Math.floor(z / TREE_CHUNK)}`;
    const size = 1.1 + random() * 1.1;
    const matrix = new Matrix4().compose(
      new Vector3(x, y - 0.4, z),
      new Quaternion().setFromAxisAngle(up, random() * Math.PI * 2),
      // Poplars are tall and slim.
      dry ? new Vector3(size * 0.62, size * (1.15 + random() * 0.6), size * 0.62) : new Vector3(size, size * (0.9 + random() * 0.35), size),
    );
    const chunk = chunks.get(key) ?? [];
    chunk.push(matrix);
    chunks.set(key, chunk);
    planted += 1;
  }
  const leaves = { pine: softened(models.geometry('pine')), broadleaf: softened(models.geometry('broadleaf')) };
  const fromAfar = { pine: fromFarAway(leaves.pine), broadleaf: fromFarAway(leaves.broadleaf) };
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => receiveShade(shader);
  const tint = new Color();
  return [...chunks].map(([key, matrices]) => {
    const kind = key.startsWith('pine') ? 'pine' : 'broadleaf';
    const mesh = new InstancedMesh(leaves[kind], material, matrices.length);
    matrices.forEach((matrix, i) => {
      mesh.setMatrixAt(i, matrix);
      // Every tree a little lighter, darker, yellower or bluer than its neighbour.
      const light = 0.72 + random() * 0.5;
      mesh.setColorAt(i, tint.setRGB(light * (0.88 + random() * 0.3), light, light * (0.8 + random() * 0.3)));
      if (dry) mesh.setColorAt(i, tint.multiply(OLIVE));
    });
    mesh.castShadow = true;
    mesh.computeBoundingSphere();
    const [left, top] = key.split('/').slice(1).map((square) => Number(square) * TREE_CHUNK) as [number, number];
    return { mesh, planted: matrices.length, left, top, full: leaves[kind], simple: fromAfar[kind] };
  });
};

/** Fewer corners cut off the edges of a crown, so it is stretched to its old size again. */
const fromFarAway = (full: BufferGeometry): BufferGeometry => {
  const simple = simplify(full, DISTANT_LEAVES);
  const [before, after] = [full, simple].map((geometry) => {
    geometry.computeBoundingBox();
    return geometry.boundingBox!;
  }) as [Box3, Box3];
  const size = before.getSize(new Vector3()).divide(after.getSize(new Vector3()));
  return simple.scale(size.x, size.y, size.z).translate(0, before.min.y - after.min.y * size.y, 0);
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

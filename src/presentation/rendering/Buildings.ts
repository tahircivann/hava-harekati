import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  Vector2,
  Vector3,
} from 'three';
import { createRandom } from '../../domain/shared/random';
import type { Building, BuildingStyle } from '../../domain/world/city';
import type { Atmosphere } from './atmosphere';
import { receiveShade } from './Shade';

/** Buildings are drawn in pieces of this size, so that quarters out of view cost nothing. */
const CHUNK = 2000;
const UP = new Vector3(0, 1, 0);

interface Look {
  readonly walls: readonly string[];
  /** The second one is for every third house. */
  readonly roofs: readonly [string, string];
  readonly glass: string;
  /** Distance between windows, sideways and upwards. */
  readonly pitch: readonly [number, number];
  /** Share of that distance the window takes. */
  readonly opening: readonly [number, number];
  /** Share of the windows with the light on, once it is dark. */
  readonly lit: number;
}

const LOOKS: Readonly<Record<BuildingStyle, Look>> = {
  old: {
    walls: ['#e6d3ae', '#d9b98c', '#dcc7b4', '#c99b78', '#efe5d2', '#cfa9a0', '#b9c2b4', '#e0c274'],
    roofs: ['#96604c', '#7f5546'],
    glass: '#39424a',
    pitch: [3.4, 3.4],
    opening: [0.36, 0.52],
    lit: 0.38,
  },
  block: {
    walls: ['#cfc9bc', '#b9b4aa', '#d8cdb6', '#a9a8a4', '#c6b49c', '#dcdad2', '#b79f8a'],
    roofs: ['#85827c', '#82594a'],
    glass: '#3b4a55',
    pitch: [3.8, 3.2],
    opening: [0.56, 0.46],
    lit: 0.34,
  },
  tower: {
    walls: ['#8fa3ad', '#a8b2b5', '#6f8794', '#b9b6ac', '#7c8a92'],
    roofs: ['#5d6468', '#72716c'],
    glass: '#33566b',
    pitch: [3.2, 3.8],
    opening: [0.84, 0.76],
    lit: 0.16,
  },
  stone: {
    walls: ['#d9c7a8', '#cdb593', '#e2d4bb', '#c7ab8c', '#d3bd9f'],
    roofs: ['#b99c78', '#a98a6a'],
    glass: '#3a2c22',
    pitch: [4.2, 3.9],
    opening: [0.26, 0.42],
    lit: 0.4,
  },
};

/** All ordinary buildings of a city: three shapes, instanced, with windows drawn by the shader. */
export class Buildings {
  readonly meshes: readonly InstancedMesh[];
  private readonly glow = { value: 0 };

  constructor(buildings: readonly Building[]) {
    const chunks = new Map<string, Building[]>();
    for (const building of buildings) {
      const key = `${building.style}/${Math.floor(building.x / CHUNK)}/${Math.floor(building.z / CHUNK)}`;
      const chunk = chunks.get(key);
      if (chunk) chunk.push(building);
      else chunks.set(key, [building]);
    }
    const parts = new Map<BuildingStyle, { geometry: BufferGeometry; material: MeshLambertMaterial }>();
    const random = createRandom(31);
    this.meshes = [...chunks.values()].map((chunk) => {
      const { style } = chunk[0]!;
      const part = parts.get(style) ?? { geometry: SHAPES[style](), material: createMaterial(LOOKS[style], this.glow) };
      parts.set(style, part);
      const mesh = new InstancedMesh(part.geometry, part.material, chunk.length);
      const matrix = new Matrix4();
      const colour = new Color();
      const { walls } = LOOKS[style];
      chunk.forEach(({ x, y, z, yaw, width, height, depth }, i) => {
        matrix.compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(UP, yaw), new Vector3(width, height, depth));
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, colour.set(walls[Math.floor(random() * walls.length)]!).multiplyScalar(0.82 + random() * 0.26));
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      return mesh;
    });
  }

  apply(atmosphere: Atmosphere): void {
    this.glow.value = atmosphere.lamps;
  }
}

type Corner = readonly [x: number, y: number, z: number];

/** Part of a building in a unit cube: centre and half sizes sideways, top, and brightness of its roof. */
interface Part {
  readonly x: number;
  readonly z: number;
  readonly w: number;
  readonly d: number;
  readonly from: number;
  readonly to: number;
  readonly shade: number;
}

/** Collects flat faces. */
class Shape {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  /** For every corner: roof or wall, how far it hangs below the ridge, and brightness. */
  private readonly surfaces: number[] = [];

  face(corners: readonly Corner[], normal: Corner, roof: number, shade: number, drops: readonly number[] = []): this {
    for (let i = 2; i < corners.length; i++) {
      for (const k of [0, i - 1, i]) {
        this.positions.push(...corners[k]!);
        this.normals.push(...normal);
        this.surfaces.push(roof, drops[k] ?? 0, shade);
      }
    }
    return this;
  }

  /** `drop` lowers the tops of the walls to make room for a roof. */
  walls({ x, z, w, d, from, to, shade }: Part, drop = 0): this {
    const drops = [0, 0, drop, drop];
    const [l, r, b, f] = [x - w, x + w, z - d, z + d];
    this.face([[l, from, f], [r, from, f], [r, to, f], [l, to, f]], [0, 0, 1], 0, shade, drops);
    this.face([[r, from, b], [l, from, b], [l, to, b], [r, to, b]], [0, 0, -1], 0, shade, drops);
    this.face([[r, from, f], [r, from, b], [r, to, b], [r, to, f]], [1, 0, 0], 0, shade, drops);
    return this.face([[l, from, b], [l, from, f], [l, to, f], [l, to, b]], [-1, 0, 0], 0, shade, drops);
  }

  flat(part: Part): this {
    const { x, z, w, d, to, shade } = part;
    this.walls(part);
    return this.face([[x - w, to, z + d], [x + w, to, z + d], [x + w, to, z - d], [x - w, to, z - d]], [0, 1, 0], 1, shade);
  }

  /** Tiled roof that slopes to all four sides. */
  tiled(part: Part, drop: number): this {
    const { x, z, to, shade } = part;
    const [w, d] = [part.w * 1.07, part.d * 1.07];
    const ridge = part.w * 0.45;
    const [l, r, b, f] = [x - w, x + w, z - d, z + d];
    this.walls(part, drop);
    this.face([[l, to, f], [r, to, f], [x + ridge, to, z], [x - ridge, to, z]], [0, 0.8, 0.6], 1, shade, [drop, drop, 0, 0]);
    this.face([[r, to, b], [l, to, b], [x - ridge, to, z], [x + ridge, to, z]], [0, 0.8, -0.6], 1, shade, [drop, drop, 0, 0]);
    this.face([[r, to, f], [r, to, b], [x + ridge, to, z]], [0.6, 0.8, 0], 1, shade, [drop, drop, 0]);
    return this.face([[l, to, b], [l, to, f], [x - ridge, to, z]], [-0.6, 0.8, 0], 1, shade, [drop, drop, 0]);
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('aSurface', new Float32BufferAttribute(this.surfaces, 3));
    return geometry;
  }
}

const SHAPES: Readonly<Record<BuildingStyle, () => BufferGeometry>> = {
  // Five houses wall to wall.
  old: () =>
    new Shape()
      .tiled({ x: -0.27, z: -0.26, w: 0.22, d: 0.23, from: 0, to: 0.86, shade: 0.86 }, 0.5)
      .tiled({ x: 0.22, z: -0.28, w: 0.26, d: 0.2, from: 0, to: 1, shade: 1.06 }, 0.45)
      .tiled({ x: -0.32, z: 0.24, w: 0.17, d: 0.24, from: 0, to: 0.72, shade: 1.14 }, 0.4)
      .tiled({ x: 0.03, z: 0.22, w: 0.17, d: 0.24, from: 0, to: 0.93, shade: 0.94 }, 0.42)
      .tiled({ x: 0.36, z: 0.2, w: 0.13, d: 0.26, from: 0, to: 0.78, shade: 0.8 }, 0.32)
      .build(),
  // Wings around a courtyard, as in most of the inner city.
  block: () =>
    new Shape()
      .flat({ x: 0, z: 0.37, w: 0.5, d: 0.13, from: 0, to: 0.94, shade: 1 })
      .flat({ x: 0, z: -0.37, w: 0.5, d: 0.13, from: 0, to: 0.86, shade: 0.88 })
      .flat({ x: 0.37, z: 0, w: 0.13, d: 0.24, from: 0, to: 0.8, shade: 1.1 })
      .flat({ x: -0.37, z: 0, w: 0.13, d: 0.24, from: 0, to: 0.9, shade: 0.94 })
      .flat({ x: 0.2, z: 0.37, w: 0.05, d: 0.06, from: 0.94, to: 1, shade: 0.8 })
      .flat({ x: -0.28, z: 0.37, w: 0.05, d: 0.06, from: 0.94, to: 1, shade: 0.8 })
      .build(),
  // Cubes on top of each other, as if cut out of the slope.
  stone: () =>
    new Shape()
      .flat({ x: -0.12, z: -0.14, w: 0.34, d: 0.32, from: 0, to: 0.62, shade: 1 })
      .flat({ x: 0.28, z: 0.2, w: 0.22, d: 0.28, from: 0, to: 0.42, shade: 1.08 })
      .flat({ x: -0.22, z: 0.3, w: 0.24, d: 0.18, from: 0, to: 0.32, shade: 0.92 })
      .flat({ x: -0.2, z: -0.22, w: 0.2, d: 0.2, from: 0.62, to: 1, shade: 1.05 })
      .build(),
  tower: () =>
    new Shape()
      .flat({ x: 0, z: 0, w: 0.5, d: 0.5, from: 0, to: 0.88, shade: 1 })
      .flat({ x: 0.06, z: 0, w: 0.36, d: 0.42, from: 0.88, to: 0.97, shade: 0.9 })
      .flat({ x: 0.1, z: 0, w: 0.12, d: 0.16, from: 0.97, to: 1, shade: 0.8 })
      .build(),
};

const createMaterial = (look: Look, glow: { value: number }): MeshLambertMaterial => {
  const material = new MeshLambertMaterial({ flatShading: true });
  material.onBeforeCompile = (shader) => {
    receiveShade(shader);
    shader.uniforms.uPitch = { value: new Vector2(...look.pitch) };
    shader.uniforms.uOpening = { value: new Vector2(...look.opening) };
    shader.uniforms.uRoof = { value: new Color(look.roofs[0]) };
    shader.uniforms.uOtherRoof = { value: new Color(look.roofs[1]) };
    shader.uniforms.uGlass = { value: new Color(look.glass) };
    shader.uniforms.uLit = { value: look.lit };
    shader.uniforms.uGlow = glow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aSurface;
        varying float vShade;
        varying vec2 vWall;
        varying float vTop;
        varying float vHouse;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        transformed.y -= aSurface.y * min(size.x, size.z) * 0.26 / size.y;
        vWall = vec2(abs(normal.x) > 0.5 ? transformed.z * size.z : transformed.x * size.x, transformed.y * size.y);
        vTop = aSurface.x;
        vShade = aSurface.z;
        vHouse = fract(instanceMatrix[3].x * 0.0173 + instanceMatrix[3].z * 0.0311);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec2 uPitch;
        uniform vec2 uOpening;
        uniform vec3 uRoof;
        uniform vec3 uOtherRoof;
        varying float vShade;
        uniform vec3 uGlass;
        uniform float uLit;
        uniform float uGlow;
        varying vec2 vWall;
        varying float vTop;
        varying float vHouse;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 cell = vWall / uPitch;
        vec2 blur = max(fwidth(cell), 0.0001);
        vec2 off = abs(fract(cell) - 0.5);
        vec2 pane = clamp((uOpening * 0.5 - off) / blur + 0.5, 0.0, 1.0);
        // Windows smaller than a pixel would flicker, so they blend into an even tone.
        float fine = 1.0 - smoothstep(0.3, 0.75, max(blur.x, blur.y));
        float wall = 1.0 - step(0.5, vTop);
        float glass = mix(uOpening.x * uOpening.y, pane.x * pane.y, fine) * wall;
        vec2 room = floor(cell);
        float dice = fract(sin(dot(room, vec2(12.99, 78.23)) + vHouse * 91.7) * 43758.5453);
        float lit = mix(uLit, step(dice, uLit), fine);
        diffuseColor.rgb = mix(diffuseColor.rgb, uGlass * (0.8 + 0.4 * dice * fine), glass);
        vec3 roof = mix(uRoof, uOtherRoof, step(0.64, vHouse)) * (0.8 + 0.45 * fract(vHouse * 13.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, roof, step(0.5, vTop)) * vShade;
        // Streets keep the lower storeys in the shade.
        diffuseColor.rgb *= mix(1.0, mix(0.62, 1.0, smoothstep(0.0, 14.0, vWall.y)), wall);
        totalEmissiveRadiance += vec3(1.0, 0.7, 0.36) * (glass * lit * uGlow * (0.55 + 0.6 * fract(dice * 7.0)));`);
  };
  return material;
};

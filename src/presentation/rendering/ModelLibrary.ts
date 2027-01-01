import {
  Box3,
  BufferAttribute,
  Color,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Vector3,
  Vector4,
  type BufferGeometry,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { AIRCRAFT_SPECS, type AircraftModel } from '../../domain/aircraft/AircraftSpec';
import { LANDMARK_BOXES, type LandmarkKind } from '../../domain/world/landmarks';
import type { StructureKind } from '../../domain/world/Structure';
import type { Vec3 } from '../../domain/shared/math';
import { AircraftSkin, spreadPlaces, type Hull } from './AircraftSkin';
import { buildFlames, type Flame } from './ExhaustFlames';
import { markingsOf, type Inscription } from './Markings';
import { receiveShade } from './Shade';
import { simplify } from './simplify';

export type ModelName = AircraftModel | StructureKind | LandmarkKind | 'bomb' | 'rocket' | 'pine' | 'broadleaf';

const MODEL_NAMES: readonly ModelName[] = [
  'kestrel',
  'swift',
  'heron',
  'f16',
  'spitfire',
  'bf109',
  'kaan',
  'shrike',
  'pelican',
  'hangar',
  'tower',
  'fuelTank',
  'radar',
  'flakGun',
  'ship',
  'bomb',
  'rocket',
  'pine',
  'broadleaf',
  'hagiaSophia',
  'blueMosque',
  'suleymaniye',
  'smallMosque',
  'galataTower',
  'maidensTower',
  'waterfrontPalace',
  'bosphorusBridge',
  'girderBridge',
  'camlicaTower',
  'palaceOfCulture',
  'varsoTower',
  'warsawSpire',
  'nationalStadium',
  'royalCastle',
  'cableBridge',
];

/** Name of the GLB material that takes the pilot's colour. */
const LIVERY = 'Livery';
/** GLB materials that shine in the dark start with this. */
const LAMP = 'Lamp';

const PAINT_ROUGHNESS = 0.4;
/** Slightly different values tell the shader what kind of skin it paints. */
const BARE_METAL_ROUGHNESS = 0.3;
const CAMOUFLAGE_ROUGHNESS = 0.46;
/** The smooth coat of a stealth aircraft, whose GLB materials all begin with this. */
const COATED = 'Falcon';
const COATED_ROUGHNESS = 0.49;
/** GLB materials of aircraft that get a camouflage pattern, and those that are not painted at all. */
const CAMOUFLAGED: ReadonlySet<string> = new Set(['Drab', 'Slate', 'Maroon', 'Olive', 'Earth', 'Dusk']);
const BARE: ReadonlySet<string> = new Set(['Silver', 'Steel']);
/** The pilot is not made of sheet metal, and no wear shows on the flag. */
const SOFT: ReadonlySet<string> = new Set(['Leather', 'Skin', 'Flag', 'FlagWhite']);
const SOFT_ROUGHNESS = 0.85;
/** GLB material of exhaust pipes. Soot starts there. */
const EXHAUST = 'Burnt';
/** Propellers, guns and pipes are solid: no panels, rivets or holes. */
const SOLID: ReadonlySet<string> = new Set(['Dark', EXHAUST]);
const SOLID_ROUGHNESS = 0.52;

/** 0..1, how brightly lamps shine. */
export const modelGlow = { value: 0 };

/** Noise for dirt and wear, set by the renderer. */
export const modelDetail: { value: Texture | null } = { value: null };

/**
 * One material for all buildings, ships and trees: colour, polish and lamps are baked into the
 * vertices, so they batch well. Aircraft have their own, see AircraftSkin.
 */
export const modelMaterial = new MeshStandardMaterial({ vertexColors: true, metalness: 0 });
modelMaterial.onBeforeCompile = (shader) => {
  receiveShade(shader);
  shader.uniforms.uGlow = modelGlow;
  shader.uniforms.uDetail = modelDetail;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec2 aFinish;\nvarying vec2 vFinish;\nvarying vec3 vLocal;\nvarying vec3 vFace;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinish = aFinish;\nvLocal = position;\nvFace = normal;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float uGlow;\nuniform sampler2D uDetail;\nvarying vec2 vFinish;\nvarying vec3 vLocal;\nvarying vec3 vFace;')
    .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 facing = abs(vFace);
      vec2 side = facing.y > max(facing.x, facing.z) ? vLocal.xz : facing.x > facing.z ? vLocal.zy : vLocal.xy;
      float dirt = smoothstep(0.46, 0.74, texture2D(uDetail, side * 0.021).r) * 0.2 + (0.5 - texture2D(uDetail, side * 0.11).g) * 0.22;
      diffuseColor.rgb *= 1.0 - dirt * 1.1;`)
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * (vFinish.y * uGlow * 1.6);')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vFinish.x;');
};

/** Perspex: mostly see-through, with a clear reflection of the sky. */
const canopyMaterial = new MeshStandardMaterial({ color: '#9fc4cc', transparent: true, opacity: 0.3, roughness: 0.04, metalness: 0.5, depthWrite: false, envMapIntensity: 2 });

/** Where the jets leave the engines. Aircraft that are not in here have exhaust pipes. */
const NOZZLES: Readonly<Partial<Record<AircraftModel, readonly Vector3[]>>> = {
  f16: [new Vector3(0, 0.1, 6.6)],
  kaan: [new Vector3(-1.09, 0.03, 7.6), new Vector3(1.09, 0.03, 7.6)],
};
export const isJet = (model: AircraftModel): boolean => model in NOZZLES;
/** Pipes closer together than this belong to one row. */
const ROW_GAP = 0.35;
/** Metres of a row of pipes that make one flame. */
const FLAME_GAP = 0.45;

/** Size in metres of what may get lost on a distant aircraft. */
const DISTANT_CELL = 0.42;

const UNKNOWN: Inscription = { letters: '', number: '' };

/** Landmarks are lit from below at night. */
const FLOODLIGHT = 0.16;
const GLASS_ROUGHNESS = 0.08;
const BUILDING_ROUGHNESS = 0.85;

/**
 * Loads the GLB files from public/models. To replace a placeholder, export a GLB with the same
 * file name; moving parts keep the object names "Prop…" and "Dish".
 */
export class ModelLibrary {
  private readonly sources = new Map<ModelName, Object3D>();
  private readonly baked = new Map<string, Map<string, BufferGeometry>>();
  private readonly hulls = new Map<AircraftModel, Hull>();
  private readonly distant = new Map<string, BufferGeometry>();
  private readonly flames = new Map<AircraftModel, BufferGeometry>();

  static async load(onProgress: (fraction: number) => void): Promise<ModelLibrary> {
    const library = new ModelLibrary();
    const loader = new GLTFLoader();
    let loaded = 0;
    await Promise.all(
      MODEL_NAMES.map(async (name) => {
        const gltf = await persistently(() => loader.loadAsync(`${import.meta.env.BASE_URL}models/${name}.glb`));
        library.sources.set(name, gltf.scene);
        loaded += 1;
        onProgress(loaded / MODEL_NAMES.length);
      }),
    );
    return library;
  }

  /**
   * A new instance whose moving parts are separate children, found by name. An aircraft has its
   * own `userData.skin`, and `userData.setDamage` for a quick look at damage from 0 to 1.
   */
  create(name: ModelName, livery?: string, inscription: Inscription = UNKNOWN): Object3D {
    const root = new Object3D();
    let material = modelMaterial;
    if (isAircraft(name)) {
      const skin = new AircraftSkin(this.hull(name), modelGlow, modelDetail, markingsOf(name, inscription));
      material = skin.material;
      root.userData.skin = skin;
      root.userData.setDamage = (value: number) => skin.setDamage(value);
      root.addEventListener('removed', () => skin.dispose());
    }
    for (const [part, geometry] of this.geometries(name, livery)) {
      const mesh = new Mesh(geometry, part === 'Canopy' ? canopyMaterial : material);
      mesh.name = part;
      // Control surfaces are too small for their missing shadow to be noticed.
      mesh.castShadow = !isAircraft(name) || part === 'Body' || part.startsWith('Prop');
      if (part === 'Canopy') mesh.renderOrder = 1;
      mesh.receiveShadow = true;
      const node = this.source(name).getObjectByName(part);
      if (node) {
        mesh.position.copy(node.position);
        mesh.quaternion.copy(node.quaternion);
      }
      root.add(mesh);
    }
    return root;
  }

  /**
   * The same aircraft from far away: everything but the propellers in one simple piece. It takes one
   * draw call instead of about fifteen. Shares the material of `aircraft`, so it shows the same damage.
   */
  createDistant(name: AircraftModel, livery: string, aircraft: Object3D): Mesh {
    const key = `${name}/${livery}`;
    let geometry = this.distant.get(key);
    if (!geometry) {
      const parts = [...this.geometries(name, livery)].filter(([part]) => !part.startsWith('Prop') && !part.startsWith('Rocket'));
      const whole = mergeGeometries(
        parts.map(([, part]) => {
          const atRest = part.clone();
          return atRest.setAttribute('position', part.getAttribute('aPlace')).setAttribute('normal', part.getAttribute('aFace'));
        }),
      );
      geometry = simplify(whole, DISTANT_CELL);
      geometry.setAttribute('aPlace', geometry.getAttribute('position'));
      this.distant.set(key, geometry);
    }
    const mesh = new Mesh(geometry, (aircraft.userData.skin as AircraftSkin).material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Flames at the exhaust pipes, which are found by their material, and a line at each wing tip. */
  exhaustFlames(name: AircraftModel): BufferGeometry {
    const known = this.flames.get(name);
    if (known) return known;
    const flames: Flame[] = NOZZLES[name]?.map((root) => ({ root, length: 8, radius: 0.8 })) ?? flamesFrom(this.cornersOf(name, EXHAUST));
    const corners = this.cornersOf(name);
    const tip = corners.reduce((out, corner) => (corner.x > out.x ? corner : out), new Vector3());
    const wisps = [-1, 1].map((side): Flame => ({ root: new Vector3(side * tip.x, tip.y, tip.z), length: 9, radius: 0.1, wisp: true }));
    const geometry = buildFlames([...flames, ...wisps]);
    this.flames.set(name, geometry);
    return geometry;
  }

  /** All corners of the body, or only of its parts in one material. */
  private cornersOf(name: AircraftModel, material?: string): Vector3[] {
    const corners: Vector3[] = [];
    this.source(name).getObjectByName('Body')?.traverse((child) => {
      if (!(child instanceof Mesh) || (material && (child.material as MeshStandardMaterial).name !== material)) return;
      const position = (child.geometry as BufferGeometry).getAttribute('position');
      for (let i = 0; i < position.count; i++) corners.push(new Vector3().fromBufferAttribute(position, i));
    });
    return corners;
  }

  /** The body as one geometry, for instancing. */
  geometry(name: ModelName): BufferGeometry {
    const geometry = this.geometries(name).get('Body');
    if (!geometry) throw new Error(`Model ${name} has no object called "Body"`);
    return geometry;
  }

  private source(name: ModelName): Object3D {
    const source = this.sources.get(name);
    if (!source) throw new Error(`Model ${name} is not loaded`);
    return source;
  }

  private hull(name: AircraftModel): Hull {
    let hull = this.hulls.get(name);
    if (!hull) {
      const { gun, hull: box } = AIRCRAFT_SPECS[name];
      const body = this.geometry(name);
      const finish = body.getAttribute('aFinish');
      hull = {
        places: spreadPlaces(body, (i) => finish.getX(i) > 0.25 && finish.getX(i) < 0.5),
        exhaust: sootFrom(this.cornersOf(name, EXHAUST)),
        guns: sootFrom(gun.damage > 0 ? gun.muzzles : []),
        box,
      };
      this.hulls.set(name, hull);
    }
    return hull;
  }

  private geometries(name: ModelName, livery = ''): Map<string, BufferGeometry> {
    const key = `${name}/${livery}`;
    let geometries = this.baked.get(key);
    if (!geometries) {
      geometries = new Map(
        this.source(name).children.map((node) => [node.name, bakeColours(node, livery ? new Color(livery) : null, isAircraft(name), name in LANDMARK_BOXES ? FLOODLIGHT : 0)]),
      );
      this.baked.set(key, geometries);
    }
    return geometries;
  }
}

const isAircraft = (name: ModelName): name is AircraftModel => name in AIRCRAFT_SPECS;

/** The middle of all sources, folded onto the right side if there are some on both. */
const sootFrom = (sources: readonly Vec3[]): Vector4 => {
  // Without any, far away from the skin.
  if (sources.length === 0) return new Vector4(0, -1e4, 0, 0);
  const both = sources.some(({ x }) => x > 0) && sources.some(({ x }) => x < 0);
  const sum = new Vector3();
  for (const { x, y, z } of sources) sum.add(new Vector3(both ? Math.abs(x) : x, y, z));
  sum.divideScalar(sources.length);
  return new Vector4(sum.x, sum.y, sum.z, both ? 1 : 0);
};

/** Rows of pipes along an engine get a flame every so often, single pipes one larger flame. */
const flamesFrom = (pipes: readonly Vector3[]): Flame[] => {
  const rows: Vector3[][] = [];
  for (const corner of pipes) {
    const row = rows.find((known) => known.some((other) => other.distanceTo(corner) < ROW_GAP));
    if (row) row.push(corner);
    else rows.push([corner]);
  }
  return rows.flatMap((row) => {
    const { min, max } = new Box3().setFromPoints(row);
    const middle = min.clone().add(max).multiplyScalar(0.5);
    const count = Math.max(1, Math.round((max.z - min.z) / FLAME_GAP));
    return Array.from({ length: count }, (_, i) => ({
      root: new Vector3(middle.x, middle.y, min.z + ((i + 0.7) / count) * (max.z - min.z)),
      length: count > 1 ? 2.1 : 3.4,
      radius: count > 1 ? 0.24 : 0.4,
    }));
  });
};

/** One hiccup of the network among thirty files should not keep the game from starting. */
const persistently = async <T>(load: () => Promise<T>): Promise<T> => {
  for (const pause of [400, 1200, 3000]) {
    try {
      return await load();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
  return load();
};

/** Merges an object's single-colour pieces into one geometry with vertex colours. */
const bakeColours = (node: Object3D, livery: Color | null, polished: boolean, floodlight: number): BufferGeometry => {
  const pieces: BufferGeometry[] = [];
  node.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    const material = child.material as MeshStandardMaterial;
    const colour = livery && material.name === LIVERY ? livery : material.color;
    const geometry = (child.geometry as BufferGeometry).clone();
    for (const attribute of Object.keys(geometry.attributes)) {
      if (attribute !== 'position' && attribute !== 'normal') geometry.deleteAttribute(attribute);
    }
    const colours = new Float32Array(geometry.getAttribute('position').count * 3);
    for (let i = 0; i < colours.length; i += 3) colour.toArray(colours, i);
    geometry.setAttribute('color', new BufferAttribute(colours, 3));
    const glass = material.roughness < 0.5;
    const skin = SOFT.has(material.name) ? SOFT_ROUGHNESS : SOLID.has(material.name) ? SOLID_ROUGHNESS : CAMOUFLAGED.has(material.name) ? CAMOUFLAGE_ROUGHNESS : BARE.has(material.name) ? BARE_METAL_ROUGHNESS : material.name.startsWith(COATED) ? COATED_ROUGHNESS : PAINT_ROUGHNESS;
    const roughness = glass ? GLASS_ROUGHNESS : polished ? skin : BUILDING_ROUGHNESS;
    const glow = material.name.startsWith(LAMP) ? 1 : floodlight;
    const finish = Float32Array.from({ length: (colours.length / 3) * 2 }, (_, i) => (i % 2 === 0 ? roughness : glow));
    geometry.setAttribute('aFinish', new BufferAttribute(finish, 2));
    pieces.push(geometry);
  });
  const merged = mergeGeometries(pieces);
  if (polished) {
    // The same numbers as if the part were at rest on the aircraft. See skinShader.ts.
    const atRest = new Matrix4().compose(node.position, node.quaternion, new Vector3(1, 1, 1));
    merged.setAttribute('aPlace', merged.getAttribute('position').clone().applyMatrix4(atRest));
    merged.setAttribute('aFace', merged.getAttribute('normal').clone().transformDirection(atRest));
  }
  return merged;
};

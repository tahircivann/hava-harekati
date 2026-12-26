import {
  BufferAttribute,
  Color,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  type BufferGeometry,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { AIRCRAFT_SPECS, type AircraftModel } from '../../domain/aircraft/AircraftSpec';
import type { StructureKind } from '../../domain/world/Structure';

export type ModelName = AircraftModel | StructureKind | 'bomb' | 'pine' | 'broadleaf';

const MODEL_NAMES: readonly ModelName[] = [
  'kestrel',
  'swift',
  'heron',
  'shrike',
  'pelican',
  'hangar',
  'tower',
  'fuelTank',
  'radar',
  'flakGun',
  'ship',
  'bomb',
  'pine',
  'broadleaf',
];

/** Name of the GLB material that takes the pilot's colour. */
const LIVERY = 'Livery';

/** One material for all models: colour and polish are baked into the vertices, so they batch well. */
export const modelMaterial = new MeshStandardMaterial({ vertexColors: true, metalness: 0 });
modelMaterial.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aRoughness;\nvarying float vRoughness;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoughness = aRoughness;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vRoughness;')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRoughness;');
};

const GLASS_ROUGHNESS = 0.08;
const PAINT_ROUGHNESS = 0.4;
const BUILDING_ROUGHNESS = 0.85;

/**
 * Loads the GLB files from public/models. To replace a placeholder, export a GLB with the same
 * file name; moving parts keep the object names "Prop…" and "Dish".
 */
export class ModelLibrary {
  private readonly sources = new Map<ModelName, Object3D>();
  private readonly baked = new Map<string, Map<string, BufferGeometry>>();

  static async load(onProgress: (fraction: number) => void): Promise<ModelLibrary> {
    const library = new ModelLibrary();
    const loader = new GLTFLoader();
    let loaded = 0;
    await Promise.all(
      MODEL_NAMES.map(async (name) => {
        const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/${name}.glb`);
        library.sources.set(name, gltf.scene);
        loaded += 1;
        onProgress(loaded / MODEL_NAMES.length);
      }),
    );
    return library;
  }

  /** A new instance whose moving parts are separate children, found by name. */
  create(name: ModelName, livery?: string): Object3D {
    const root = new Object3D();
    for (const [part, geometry] of this.geometries(name, livery)) {
      const mesh = new Mesh(geometry, modelMaterial);
      mesh.name = part;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const node = this.source(name).getObjectByName(part);
      if (node) mesh.position.copy(node.position);
      root.add(mesh);
    }
    return root;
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

  private geometries(name: ModelName, livery = ''): Map<string, BufferGeometry> {
    const key = `${name}/${livery}`;
    let geometries = this.baked.get(key);
    if (!geometries) {
      geometries = new Map(
        this.source(name).children.map((node) => [node.name, bakeColours(node, livery ? new Color(livery) : null, name in AIRCRAFT_SPECS)]),
      );
      this.baked.set(key, geometries);
    }
    return geometries;
  }
}

/** Merges an object's single-colour pieces into one geometry with vertex colours. */
const bakeColours = (node: Object3D, livery: Color | null, polished: boolean): BufferGeometry => {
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
    const roughness = glass ? GLASS_ROUGHNESS : polished ? PAINT_ROUGHNESS : BUILDING_ROUGHNESS;
    geometry.setAttribute('aRoughness', new BufferAttribute(new Float32Array(colours.length / 3).fill(roughness), 1));
    pieces.push(geometry);
  });
  return mergeGeometries(pieces);
};

import {
  BufferAttribute,
  Color,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  type BufferGeometry,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { AIRCRAFT_SPECS, type AircraftModel } from '../../domain/aircraft/AircraftSpec';
import { LANDMARK_BOXES, type LandmarkKind } from '../../domain/world/landmarks';
import type { StructureKind } from '../../domain/world/Structure';

export type ModelName = AircraftModel | StructureKind | LandmarkKind | 'bomb' | 'rocket' | 'pine' | 'broadleaf';

const MODEL_NAMES: readonly ModelName[] = [
  'kestrel',
  'swift',
  'heron',
  'f16',
  'spitfire',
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
/** GLB materials of aircraft that get a camouflage pattern, and those that are not painted at all. */
const CAMOUFLAGED: ReadonlySet<string> = new Set(['Drab', 'Slate', 'Maroon', 'Olive', 'Earth']);
const BARE: ReadonlySet<string> = new Set(['Silver', 'Steel']);

/** 0..1, how brightly lamps shine. */
export const modelGlow = { value: 0 };

/** Noise for dirt and wear, set by the renderer. */
export const modelDetail: { value: Texture | null } = { value: null };

/**
 * One material for all models: colour, polish and lamps are baked into the vertices, so they batch
 * well. Aircraft get panel lines, worn paint and a metallic sheen, everything else some dirt.
 */
export const modelMaterial = new MeshStandardMaterial({ vertexColors: true, metalness: 0 });
modelMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uGlow = modelGlow;
  shader.uniforms.uDetail = modelDetail;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec2 aFinish;\nvarying vec2 vFinish;\nvarying vec3 vLocal;\nvarying vec3 vFace;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinish = aFinish;\nvLocal = position;\nvFace = normal;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float uGlow;\nuniform sampler2D uDetail;\nvarying vec2 vFinish;\nvarying vec3 vLocal;\nvarying vec3 vFace;')
    .replace('#include <color_fragment>', `#include <color_fragment>
      float painted = step(0.25, vFinish.x) * step(vFinish.x, 0.5);
      float bare = painted * step(vFinish.x, 0.35);
      float camouflage = painted * step(0.43, vFinish.x);
      vec3 facing = abs(vFace);
      vec2 skin = facing.y > max(facing.x, facing.z) ? vLocal.xz : facing.x > facing.z ? vLocal.zy : vLocal.xy;
      float pixel = length(fwidth(vLocal));
      vec4 wear = texture2D(uDetail, skin * mix(0.021, 0.13, painted));
      float speckle = texture2D(uDetail, skin * mix(0.11, 0.7, painted)).g;
      vec2 seam = abs(fract(skin / vec2(0.92, 1.18) - 0.5) - 0.5) * vec2(0.92, 1.18);
      float panels = (1.0 - smoothstep(0.004, 0.004 + pixel * 0.7, min(seam.x, seam.y))) * clamp(0.035 / pixel, 0.0, 1.0);
      float dirt = smoothstep(0.46, 0.74, wear.r) * 0.2 + (0.5 - speckle) * 0.22;
      // Two tones with a soft sprayed edge, not on the pale underside.
      float patch_ = texture2D(uDetail, vLocal.xz * vec2(0.1, 0.075) + 0.37).r * 0.8 + wear.g * 0.2;
      vec3 dark = diffuseColor.rgb * vec3(0.45, 0.52, 0.52);
      diffuseColor.rgb = mix(diffuseColor.rgb, dark, camouflage * smoothstep(0.485, 0.515, patch_));
      diffuseColor.rgb *= 1.0 - mix(dirt * 1.1, dirt + panels * 0.3, painted);`)
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * (vFinish.y * uGlow * 1.6);')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vFinish.x + painted * ((wear.g - 0.5) * 0.5 + panels * 0.2), 0.05, 1.0);')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = mix(painted * 0.12, 0.85, bare);');
};

/** Perspex: mostly see-through, with a clear reflection of the sky. */
const canopyMaterial = new MeshStandardMaterial({ color: '#9fc4cc', transparent: true, opacity: 0.3, roughness: 0.04, metalness: 0.5, depthWrite: false, envMapIntensity: 2 });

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

  /** A new instance whose moving parts are separate children, found by name. */
  create(name: ModelName, livery?: string): Object3D {
    const root = new Object3D();
    for (const [part, geometry] of this.geometries(name, livery)) {
      const mesh = new Mesh(geometry, part === 'Canopy' ? canopyMaterial : modelMaterial);
      mesh.name = part;
      // Control surfaces are too small for their missing shadow to be noticed.
      mesh.castShadow = !(name in AIRCRAFT_SPECS) || part === 'Body' || part.startsWith('Prop');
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
        this.source(name).children.map((node) => [node.name, bakeColours(node, livery ? new Color(livery) : null, name in AIRCRAFT_SPECS, name in LANDMARK_BOXES ? FLOODLIGHT : 0)]),
      );
      this.baked.set(key, geometries);
    }
    return geometries;
  }
}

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
    const skin = CAMOUFLAGED.has(material.name) ? CAMOUFLAGE_ROUGHNESS : BARE.has(material.name) ? BARE_METAL_ROUGHNESS : PAINT_ROUGHNESS;
    const roughness = glass ? GLASS_ROUGHNESS : polished ? skin : BUILDING_ROUGHNESS;
    const glow = material.name.startsWith(LAMP) ? 1 : floodlight;
    const finish = Float32Array.from({ length: (colours.length / 3) * 2 }, (_, i) => (i % 2 === 0 ? roughness : glow));
    geometry.setAttribute('aFinish', new BufferAttribute(finish, 2));
    pieces.push(geometry);
  });
  return mergeGeometries(pieces);
};

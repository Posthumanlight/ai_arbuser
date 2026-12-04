import { Box3, Group, Mesh, MeshLambertMaterial, SkinnedMesh, Texture, type AnimationClip, type Material, type Object3D } from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { SKELETON_FAMILIES, type ClipMeta, type SkinnedVisual } from '@arena/shared';
import { findNeutralTimes } from './neutralTimes';
import { upperBodyClip } from './upperBody';

/** What a loaded GLB gives (GLTFLoader's `{ scene, animations }`). */
export interface GltfLike {
  readonly scene: Object3D;
  readonly animations: readonly AnimationClip[];
}

/** Fetches and parses a GLB. */
export type GltfLoad = (url: string) => Promise<GltfLike>;

/** One loaded visual, shared by every unit that wears it (never added to a scene itself). */
export interface UnitModelTemplate {
  readonly id: string;
  readonly def: SkinnedVisual;
  readonly scene: Object3D;
  /** The skinned mesh (the first one, Meshy characters have one). */
  readonly mesh: SkinnedMesh;
  /** Its swapped material (Lambert with the GLB's base-colour map). */
  readonly material: MeshLambertMaterial;
  /** Every clip of the GLB by name (source names, untrimmed: `range` applies at runtime). */
  readonly clips: ReadonlyMap<string, AnimationClip>;
  /** Upper-body copies (`upperBodyClip`) of every action clip (attack variants, casts) not marked `layer: 'full'`, by source name. */
  readonly upperClips: ReadonlyMap<string, AnimationClip>;
  readonly clipDurations: ReadonlyMap<string, number>;
  /**
   * The neutral moments (seconds of the source clip, ascending) a stopping unit's looping clip may hand over to idle
   * at: the data `ClipMeta.exitTimes` of the clip when given, else detected once from the feet
   * (`findNeutralTimes`) on first use, else empty (no feet, or no gait).
   */
  exitTimes(clip: string): readonly number[];
  /** Bind-pose height in world units (`def.scale` applied), for bars and VFX anchors. */
  readonly height: number;
}

/** One unit's instance of a template. */
export interface UnitModel {
  /** World transform: the caller sets the sim position and facing here. */
  readonly root: Object3D;
  readonly mesh: SkinnedMesh;
  /** This unit's own material (fades alone with `applyFade`; shares the template's texture). */
  readonly material: MeshLambertMaterial;
  readonly template: UnitModelTemplate;
  /** Frees this unit's material and bone texture (geometry, texture and clips belong to the template). */
  dispose(): void;
}

const templates = new Map<string, Promise<UnitModelTemplate>>();

/**
 * Loads a skinned visual's GLB once per visual id (concurrent calls share the promise; a failed load is
 * forgotten so a later call retries). `load` defaults to three's GLTFLoader with the meshopt decoder,
 * imported lazily so neither is in the main bundle until the first skinned unit appears.
 */
export function loadUnitModel(def: SkinnedVisual, url: string, load: GltfLoad = loadGltf): Promise<UnitModelTemplate> {
  const cached = templates.get(def.id);
  if (cached) return cached;
  const pending = load(url).then((gltf) => buildTemplate(def, gltf));
  templates.set(def.id, pending);
  pending.catch(() => {
    if (templates.get(def.id) === pending) templates.delete(def.id);
  });
  return pending;
}

/** Drops every cached template, disposing the loaded ones' GPU resources. */
export function clearUnitModelCache(): void {
  for (const p of templates.values()) p.then(disposeTemplate, () => undefined);
  templates.clear();
}

/**
 * Prepares a loaded GLB as a template: materials swapped for `MeshLambertMaterial({ map })` (the old ones
 * disposed, their maps kept), clips indexed by name, upper-body clips built, bind-pose height measured.
 */
export function buildTemplate(def: SkinnedVisual, gltf: GltfLike): UnitModelTemplate {
  const scene = gltf.scene;
  const swapped = new Map<Material, MeshLambertMaterial>();
  const lambert = (m: Material): MeshLambertMaterial => {
    let l = swapped.get(m);
    if (!l) {
      l = new MeshLambertMaterial({ map: mapOf(m), name: m.name });
      swapped.set(m, l);
    }
    return l;
  };
  const skinned: SkinnedMesh[] = [];
  scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.material = Array.isArray(o.material) ? o.material.map(lambert) : lambert(o.material);
    if (o instanceof SkinnedMesh) skinned.push(o);
  });
  for (const old of swapped.keys()) old.dispose();
  const mesh = skinned[0];
  if (!mesh) throw new Error(`${def.id}: the GLB has no skinned mesh`);
  const material = firstMaterial(mesh);

  const clips = new Map(gltf.animations.map((c) => [c.name, c] as const));
  const upperClips = new Map<string, AnimationClip>();
  for (const meta of upperMetas(def)) {
    for (const name of meta.variants ?? [meta.clip]) {
      const clip = clips.get(name);
      const upper = clip && !upperClips.has(name) ? upperBodyClip(clip, scene, SKELETON_FAMILIES[def.family].upperBodyRoot) : null;
      if (upper) upperClips.set(name, upper);
    }
  }

  scene.updateMatrixWorld(true);
  for (const s of skinned) s.skeleton.update();
  const box = new Box3().setFromObject(mesh);
  const height = box.isEmpty() ? 0 : (box.max.y - box.min.y) * def.scale;

  const feet = SKELETON_FAMILIES[def.family].feet;
  const detected = new Map<string, readonly number[]>();
  const exitTimes = (name: string): readonly number[] => {
    const data = Object.values(def.clips).find((m) => m.clip === name && m.exitTimes !== undefined)?.exitTimes;
    if (data) return data;
    let times = detected.get(name);
    if (!times) {
      const clip = clips.get(name);
      times = clip ? findNeutralTimes(scene, clip, feet) : [];
      detected.set(name, times);
    }
    return times;
  };

  return {
    id: def.id,
    def,
    scene,
    mesh,
    material,
    clips,
    upperClips,
    clipDurations: new Map(gltf.animations.map((c) => [c.name, c.duration] as const)),
    exitTimes,
    height,
  };
}

/**
 * A unit's own copy of a template: the skeleton is cloned (SkeletonUtils), geometry and texture are shared,
 * and each material is cloned so the unit fades alone (no extra draw call: still one mesh). The model sits
 * under an inner group carrying `def.scale` and `def.yawOffset`, so `root` takes the plain sim pose.
 */
export function instantiate(template: UnitModelTemplate): UnitModel {
  const inner = cloneSkinned(template.scene);
  const own = new Map<Material, MeshLambertMaterial>();
  const perUnit = (m: Material): Material => {
    if (!(m instanceof MeshLambertMaterial)) return m;
    let c = own.get(m);
    if (!c) {
      c = m.clone();
      own.set(m, c);
    }
    return c;
  };
  const skinned: SkinnedMesh[] = [];
  inner.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.material = Array.isArray(o.material) ? o.material.map(perUnit) : perUnit(o.material);
    if (o instanceof SkinnedMesh) {
      o.frustumCulled = false; // animated poses leave the bind-pose bounds
      skinned.push(o);
    }
  });
  const mesh = skinned[0];
  if (!mesh) throw new Error(`${template.id}: the template has no skinned mesh`);
  inner.scale.setScalar(template.def.scale);
  inner.rotation.y = template.def.yawOffset;
  const root = new Group();
  root.name = template.id;
  root.add(inner);
  return {
    root,
    mesh,
    material: firstMaterial(mesh),
    template,
    dispose() {
      for (const m of own.values()) m.dispose();
      for (const s of skinned) s.skeleton.dispose();
    },
  };
}

async function loadGltf(url: string): Promise<GltfLike> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('three/examples/jsm/libs/meshopt_decoder.module.js'),
  ]);
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  return { scene: gltf.scene, animations: gltf.animations };
}

/** Every clip an action can play (the attack role and every action), unless it is forced full body. */
function upperMetas(def: SkinnedVisual): ClipMeta[] {
  return [def.clips.attack, ...Object.values(def.actions)].filter((m): m is ClipMeta => m !== undefined && m.layer !== 'full');
}

function mapOf(m: Material): Texture | null {
  return 'map' in m && m.map instanceof Texture ? m.map : null;
}

function firstMaterial(mesh: SkinnedMesh): MeshLambertMaterial {
  const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (!(m instanceof MeshLambertMaterial)) throw new Error(`${mesh.name}: expected a Lambert material`);
  return m;
}

function disposeTemplate(t: UnitModelTemplate): void {
  t.scene.traverse((o) => {
    if (o instanceof Mesh) o.geometry.dispose();
  });
  t.material.map?.dispose();
  t.material.dispose();
}

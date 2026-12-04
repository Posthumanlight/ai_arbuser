import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Document } from '@gltf-transform/core';
import { CHARACTER_VISUAL_ID, visualDef, type SkinnedVisual } from '@arena/shared';
import { clipMetas, clipNames } from './clips';
import { rootJoint, rootXZ, xzSpread } from './inPlace';
import { sourceGlbs, TEXTURE_MAX_SIZE } from './process';

/** Hero budgets a processed character must fit (docs/architecture/systems/rendering-animation.md). */
export const CHARACTER_BUDGET = {
  maxBytes: 1_500_000,
  maxTriangles: 8000,
  maxJoints: 30,
  maxTextureSize: TEXTURE_MAX_SIZE,
  /** Largest hips X/Z spread of a loop clip, in world units. */
  inPlaceTolerance: 0.02,
} as const;

/** Fields every `provenance.json` carries. */
const PROVENANCE_FIELDS = ['id', 'generator', 'licence', 'rig', 'clips', 'prompt', 'source'] as const;
const REQUIRED_EXTENSIONS = ['EXT_meshopt_compression', 'EXT_texture_webp'] as const;

function clipDurations(doc: Document): Map<string, number> {
  const durations = new Map<string, number>();
  for (const anim of doc.getRoot().listAnimations()) {
    let end = 0;
    for (const sampler of anim.listSamplers()) end = Math.max(end, sampler.getInput()?.getMax([0])[0] ?? 0);
    durations.set(anim.getName(), end);
  }
  return durations;
}

function triangleCount(doc: Document): number {
  let triangles = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const count = prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION')?.getCount() ?? 0;
      triangles += count / 3;
    }
  }
  return triangles;
}

function clipErrors(doc: Document, def: SkinnedVisual): string[] {
  const errors: string[] = [];
  const durations = clipDurations(doc);
  // 1e-3 s: keyframe times are float32, so a range ending exactly at the clip end may read back a hair short.
  const past = (t: number, clip: string) => t > (durations.get(clip) ?? 0) + 1e-3;
  for (const meta of clipMetas(def)) {
    for (const clip of clipNames(meta)) {
      if (!durations.has(clip)) {
        errors.push(`clip '${clip}' is missing from the model`);
        continue;
      }
      const duration = (durations.get(clip) ?? 0).toFixed(3);
      if (meta.range && past(meta.range[1], clip)) errors.push(`${clip}: range [${meta.range.join(', ')}] ends past the clip end (${duration} s)`);
      const late = meta.exitTimes?.find((t) => past(t, clip));
      if (late !== undefined) errors.push(`${clip}: exitTime ${late} is past the clip end (${duration} s)`);
      const hitTime = meta.variantHitTimes?.[clip] ?? meta.hitTime;
      if (hitTime !== undefined && past(hitTime, clip)) errors.push(`${clip}: hitTime ${hitTime} is past the clip end (${duration} s)`);
      if (meta.loop) {
        const keys = rootXZ(doc, clip);
        const spread = keys ? xzSpread(keys) : 0;
        if (spread >= CHARACTER_BUDGET.inPlaceTolerance) errors.push(`${clip}: loop clip not in place (hips X/Z spread ${spread.toFixed(3)} u)`);
      }
    }
  }
  return errors;
}

/** Checks a processed character against its visual and the hero budgets; returns the errors (empty = valid). */
export function validateCharacter(doc: Document, def: SkinnedVisual, bytes: Uint8Array): string[] {
  const errors: string[] = [];
  const root = doc.getRoot();
  if (bytes.byteLength > CHARACTER_BUDGET.maxBytes) errors.push(`${bytes.byteLength} bytes > ${CHARACTER_BUDGET.maxBytes} bytes`);
  const triangles = triangleCount(doc);
  if (triangles > CHARACTER_BUDGET.maxTriangles) errors.push(`${triangles} triangles > ${CHARACTER_BUDGET.maxTriangles}`);
  const skins = root.listSkins();
  if (skins.length !== 1) errors.push(`expected one skin, found ${skins.length}`);
  for (const skin of skins) {
    const joints = skin.listJoints().length;
    if (joints > CHARACTER_BUDGET.maxJoints) errors.push(`${joints} joints > ${CHARACTER_BUDGET.maxJoints}`);
  }
  if (!rootJoint(doc)) errors.push('no root joint');
  const prefixed = root.listNodes().filter((n) => n.getName().includes(':'));
  if (prefixed.length > 0) errors.push(`bone names keep a prefix: ${prefixed.map((n) => n.getName()).join(', ')}`);
  for (const texture of root.listTextures()) {
    const name = texture.getName() || texture.getURI() || 'texture';
    if (texture.getMimeType() !== 'image/webp') errors.push(`${name}: ${texture.getMimeType()}, expected image/webp`);
    const size = texture.getSize();
    if (!size || Math.max(...size) > CHARACTER_BUDGET.maxTextureSize) errors.push(`${name}: size ${size?.join('×') ?? '?'} > ${CHARACTER_BUDGET.maxTextureSize}`);
  }
  const used = new Set(root.listExtensionsUsed().map((e) => e.extensionName));
  for (const ext of REQUIRED_EXTENSIONS) if (!used.has(ext)) errors.push(`${ext} is not used`);
  return [...errors, ...clipErrors(doc, def)];
}

async function provenanceErrors(dir: string, id: string, glbs: readonly string[]): Promise<string[]> {
  let text: string;
  try {
    text = await readFile(join(dir, 'provenance.json'), 'utf8');
  } catch {
    return [`${id}: provenance.json is missing`];
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [`${id}: provenance.json is not valid JSON`];
  }
  if (typeof data !== 'object' || data === null) return [`${id}: provenance.json is not an object`];
  const record = data as Record<string, unknown>;
  const errors: string[] = [];
  for (const field of PROVENANCE_FIELDS) {
    if (typeof record[field] !== 'string' || record[field] === '') errors.push(`${id}: provenance.json lacks '${field}'`);
  }
  if (typeof record['id'] === 'string' && record['id'] !== id) errors.push(`${id}: provenance.json id '${record['id']}' differs from the folder`);
  if (typeof record['source'] === 'string' && !glbs.includes(record['source'])) errors.push(`${id}: provenance.json source '${record['source']}' is not in the folder`);
  return errors;
}

/** Checks a source folder `assets/models/characters/<id>/`: id convention, a skinned VisualDef, one .glb, provenance. */
export async function validateSource(dir: string): Promise<string[]> {
  const id = basename(dir);
  const errors: string[] = [];
  if (!CHARACTER_VISUAL_ID.test(id)) errors.push(`${id}: folder name breaks the c<N>_<slug> convention`);
  const def = visualDef(id);
  if (!def) errors.push(`${id}: no VisualDef for folder '${id}'`);
  else if (def.kind !== 'skinned') errors.push(`${id}: VisualDef '${id}' is not skinned`);
  const glbs = await sourceGlbs(dir);
  if (glbs.length !== 1) errors.push(`${id}: expected exactly one .glb, found ${glbs.length}`);
  return [...errors, ...(await provenanceErrors(dir, id, glbs))];
}

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Document, Node } from '@gltf-transform/core';
import { visualDef, type ClipMeta, type SkinnedVisual } from '@arena/shared';
import { findNeutralTimes, naturalGroundSpeed } from '@arena/visuals';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder as ThreeMeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createIO, readGlb, processCharacter } from './process';
import { validateCharacter, validateSource } from './validate';

const SOURCE_DIR = fileURLToPath(new URL('../../../assets/models/characters/c1_innae', import.meta.url));
const IN_PLACE_TOLERANCE = 0.02;

const innae = visualDef('c1_innae');
if (innae?.kind !== 'skinned') throw new Error('c1_innae must be a skinned visual');
const INNAE_VISUAL: SkinnedVisual = innae;

let bytes: Uint8Array;
let doc: Document;

beforeAll(async () => {
  bytes = await processCharacter(SOURCE_DIR, INNAE_VISUAL);
  doc = await readGlb(bytes);
}, 120_000);

const metas = (def: SkinnedVisual): ClipMeta[] => [...Object.values(def.clips), ...Object.values(def.actions)];
const hipsOf = (d: Document): Node => {
  const hips = d.getRoot().listNodes().find((n) => n.getName() === 'Hips');
  if (!hips) throw new Error('no Hips node');
  return hips;
};

/** Hips X/Z keys of one clip in world units: Armature-space keys times the parent's world scale (the Armature's 0.01). */
function hipsXZ(d: Document, clip: string): Array<[number, number]> {
  const hips = hipsOf(d);
  const parent = hips.getParentNode();
  const m = parent ? parent.getWorldMatrix() : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const scale = Math.hypot(m[0] ?? 1, m[1] ?? 0, m[2] ?? 0);
  const anim = d.getRoot().listAnimations().find((a) => a.getName() === clip);
  const channel = anim?.listChannels().find((c) => c.getTargetNode() === hips && c.getTargetPath() === 'translation');
  const out = channel?.getSampler()?.getOutput();
  if (!out) throw new Error(`no hips translation in ${clip}`);
  const v = [0, 0, 0];
  return Array.from({ length: out.getCount() }, (_, i) => {
    out.getElement(i, v);
    return [(v[0] ?? 0) * scale, (v[2] ?? 0) * scale];
  });
}
const spread = (keys: Array<[number, number]>): number => {
  const xs = keys.map((k) => k[0]);
  const zs = keys.map((k) => k[1]);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
};

/** extensionsUsed from the GLB's JSON chunk (what a loader sees, independent of the gltf-transform reader). */
function extensionsUsed(glb: Uint8Array): string[] {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as { extensionsUsed?: string[] };
  return json.extensionsUsed ?? [];
}

describe('processCharacter (c1_innae)', () => {
  it('strips the mixamorig: prefix from every node', () => {
    const names = doc.getRoot().listNodes().map((n) => n.getName());
    expect(names.filter((n) => n.startsWith('mixamorig:'))).toEqual([]);
    expect(names).toContain('Hips');
    expect(names).toContain('headfront');
  });

  it('keeps every clip the visual names, including attack variants', () => {
    const clips = new Set(doc.getRoot().listAnimations().map((a) => a.getName()));
    for (const meta of metas(INNAE_VISUAL)) {
      for (const name of [meta.clip, ...(meta.variants ?? [])]) expect(clips.has(name), name).toBe(true);
    }
  });

  it('keeps loop clips in place: hips X/Z spread < 0.02 world units', () => {
    const loops = metas(INNAE_VISUAL).filter((m) => m.loop);
    expect(loops.length).toBeGreaterThan(0);
    for (const meta of loops) expect(spread(hipsXZ(doc, meta.clip)), meta.clip).toBeLessThan(IN_PLACE_TOLERANCE);
  });

  it('starts every non-keepRoot clip with the hips at X/Z 0', () => {
    for (const meta of metas(INNAE_VISUAL).filter((m) => !m.keepRoot)) {
      const [x, z] = hipsXZ(doc, meta.clip)[0] ?? [NaN, NaN];
      expect(Math.abs(x), meta.clip).toBeLessThan(1e-3);
      expect(Math.abs(z), meta.clip).toBeLessThan(1e-3);
    }
  });

  it('keeps the root motion of keepRoot clips (falling_down still moves)', () => {
    expect(INNAE_VISUAL.clips.death?.keepRoot).toBe(true);
    expect(spread(hipsXZ(doc, 'falling_down'))).toBeGreaterThan(0.3);
  });

  it('uses EXT_meshopt_compression and WebP textures', () => {
    const used = extensionsUsed(bytes);
    expect(used).toContain('EXT_meshopt_compression');
    expect(used).toContain('EXT_texture_webp');
  });

  it('fits the hero budgets: triangles <= 8000, joints <= 30, texture <= 1024 WebP, <= 1.5 MB', () => {
    let triangles = 0;
    for (const mesh of doc.getRoot().listMeshes()) {
      for (const prim of mesh.listPrimitives()) triangles += (prim.getIndices()?.getCount() ?? 0) / 3;
    }
    expect(triangles).toBeGreaterThan(0);
    expect(triangles).toBeLessThanOrEqual(8000);
    const joints = doc.getRoot().listSkins().map((s) => s.listJoints().length);
    expect(joints.length).toBe(1);
    expect(Math.max(...joints)).toBeLessThanOrEqual(30);
    const textures = doc.getRoot().listTextures();
    expect(textures.length).toBeGreaterThan(0);
    for (const t of textures) {
      expect(t.getMimeType()).toBe('image/webp');
      const [w, h] = t.getSize() ?? [Infinity, Infinity];
      expect(Math.max(w, h)).toBeLessThanOrEqual(1024);
    }
    expect(bytes.byteLength).toBeLessThanOrEqual(1_500_000);
  });

  it('is deterministic: processing twice gives identical bytes', async () => {
    const again = await processCharacter(SOURCE_DIR, INNAE_VISUAL);
    expect(Buffer.from(again).equals(Buffer.from(bytes))).toBe(true);
  }, 120_000);
});

describe('validateCharacter', () => {
  it('passes the processed c1_innae', () => {
    expect(validateCharacter(doc, INNAE_VISUAL, bytes)).toEqual([]);
  });

  it('reports a missing clip, a range past the clip end and an oversized file', () => {
    const bad: SkinnedVisual = {
      ...INNAE_VISUAL,
      clips: { ...INNAE_VISUAL.clips, hit: { clip: 'Gunshot_Reaction', loop: false, range: [0, 99] } },
      actions: { ...INNAE_VISUAL.actions, 'cast.E': { clip: 'No_Such_Clip', loop: false } },
    };
    const errors = validateCharacter(doc, bad, new Uint8Array(2_000_000));
    expect(errors.some((e) => /No_Such_Clip/.test(e))).toBe(true);
    expect(errors.some((e) => /Gunshot_Reaction.*range/.test(e))).toBe(true);
    expect(errors.some((e) => /bytes/.test(e))).toBe(true);
  });

  it('reports an exitTime past the clip end (the registry cannot know clip lengths)', () => {
    const run = INNAE_VISUAL.clips.run!;
    const ok: SkinnedVisual = { ...INNAE_VISUAL, clips: { ...INNAE_VISUAL.clips, run: { ...run, exitTimes: [0.1, 0.5] } } };
    const bad: SkinnedVisual = { ...INNAE_VISUAL, clips: { ...INNAE_VISUAL.clips, run: { ...run, exitTimes: [0.1, 99] } } };
    expect(validateCharacter(doc, ok, bytes).filter((e) => /exitTime/.test(e))).toEqual([]);
    expect(validateCharacter(doc, bad, bytes).some((e) => /Walking.*exitTime 99/.test(e))).toBe(true);
  });
});

describe('validateSource', () => {
  let tmp: string;
  beforeAll(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'model-pipeline-'));
  });
  afterAll(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it('passes the real c1_innae folder', async () => {
    expect(await validateSource(SOURCE_DIR)).toEqual([]);
  });

  it('reports a missing provenance.json', async () => {
    const dir = join(tmp, 'c1_innae');
    await mkdir(dir);
    await writeFile(join(dir, 'model.glb'), new Uint8Array(4));
    const errors = await validateSource(dir);
    expect(errors.some((e) => /provenance\.json/.test(e))).toBe(true);
  });

  it('reports a folder whose name has no VisualDef', async () => {
    const dir = join(tmp, 'c9_nobody');
    await mkdir(dir);
    await writeFile(join(dir, 'model.glb'), new Uint8Array(4));
    await writeFile(join(dir, 'provenance.json'), '{}');
    const errors = await validateSource(dir);
    expect(errors.some((e) => /c9_nobody/.test(e) && /VisualDef/.test(e))).toBe(true);
  });
});

/**
 * The processed bytes as three loads them in the client (GLTFLoader + MeshoptDecoder). Image decoding (WebP) does not
 * exist in Node, so the textures are dropped from a copy of the document before it is written: the geometry, skin and
 * clips are exactly the shipped ones.
 */
async function loadWithThree(glb: Uint8Array): Promise<{ scene: import('three').Object3D; animations: import('three').AnimationClip[] }> {
  const io = await createIO();
  const copy = await io.readBinary(glb);
  for (const t of copy.getRoot().listTextures()) t.dispose();
  const bare = await io.writeBinary(copy);
  const buffer = bare.buffer.slice(bare.byteOffset, bare.byteOffset + bare.byteLength) as ArrayBuffer;
  return new Promise((resolve, reject) => {
    new GLTFLoader().setMeshoptDecoder(ThreeMeshoptDecoder).parse(buffer, '', (g) => resolve({ scene: g.scene, animations: g.animations }), reject);
  });
}

describe('locomotion stride (c1_innae)', () => {
  it('the data run.speed matches the Walking clip measured on the processed GLB within 10 %', async () => {
    const run = INNAE_VISUAL.clips.run;
    expect(run?.clip).toBe('Walking');
    const gltf = await loadWithThree(bytes);
    const clip = gltf.animations.find((c) => c.name === run!.clip);
    expect(clip).toBeDefined();
    const measured = naturalGroundSpeed(INNAE_VISUAL, gltf.scene, clip!);
    expect(measured).not.toBeNull();
    console.info(`Walking natural speed: ${measured}`);
    expect(run!.speed).toBeGreaterThan(0);
    expect(Math.abs(run!.speed! - measured!) / measured!).toBeLessThanOrEqual(0.1);
  }, 60_000);

  it('the real Walking clip has exactly two neutral (feet passing) times per cycle, inside the clip', async () => {
    const run = INNAE_VISUAL.clips.run!;
    const gltf = await loadWithThree(bytes);
    const clip = gltf.animations.find((c) => c.name === run.clip)!;
    const times = findNeutralTimes(gltf.scene, clip, ['LeftFoot', 'RightFoot']);
    console.info(`Walking (${clip.duration.toFixed(4)} s) neutral times: ${times.map((t) => t.toFixed(4)).join(', ')}`);
    expect(times).toHaveLength(2);
    for (const t of times) {
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThan(clip.duration);
    }
    // the two passes are about half a cycle apart
    expect(Math.abs((times[1]! - times[0]!) / clip.duration - 0.5)).toBeLessThan(0.15);
  }, 60_000);
});

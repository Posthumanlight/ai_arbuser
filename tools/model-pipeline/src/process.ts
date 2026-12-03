import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Logger, NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, resample, textureCompress } from '@gltf-transform/functions';
import type { SkinnedVisual } from '@arena/shared';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { makeInPlace } from './inPlace';

/** Longest texture side of a processed character (the hero texture budget). */
export const TEXTURE_MAX_SIZE = 1024;
/** Rig bone-name prefixes stripped from node names (`mixamorig:Hips` → `Hips`). */
const BONE_PREFIX = /^mixamorig\d*:/;

/** A glTF I/O with every extension and the meshopt codec registered. */
export async function createIO(): Promise<NodeIO> {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
  return new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
}

export async function readGlb(bytes: Uint8Array): Promise<Document> {
  const doc = await (await createIO()).readBinary(bytes);
  return doc.setLogger(new Logger(Logger.Verbosity.WARN));
}

/** The `.glb` files in a character folder (a valid folder has exactly one). */
export async function sourceGlbs(dir: string): Promise<string[]> {
  const files = await readdir(dir);
  return files.filter((f) => f.toLowerCase().endsWith('.glb')).sort();
}

export function renameBones(doc: Document): void {
  for (const node of doc.getRoot().listNodes()) node.setName(node.getName().replace(BONE_PREFIX, ''));
}

/**
 * Source folder → served GLB bytes. Steps, in order: strip the bone prefix → clips in place → resample (lossless
 * keyframe dedup) → texture to WebP, at most 1024² → meshopt (reorder + quantize with KHR_mesh_quantization +
 * EXT_meshopt_compression). Clip `range`s are not trimmed here: the animation controller applies them at runtime.
 */
export async function processCharacter(dir: string, def: SkinnedVisual): Promise<Uint8Array> {
  const [glb, ...extra] = await sourceGlbs(dir);
  if (!glb || extra.length > 0) throw new Error(`${dir}: expected exactly one .glb source`);
  const io = await createIO();
  const doc = (await io.read(join(dir, glb))).setLogger(new Logger(Logger.Verbosity.WARN));
  renameBones(doc);
  makeInPlace(doc, def);
  await doc.transform(
    resample(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [TEXTURE_MAX_SIZE, TEXTURE_MAX_SIZE] }),
    meshopt({ encoder: MeshoptEncoder }),
  );
  return io.writeBinary(doc);
}

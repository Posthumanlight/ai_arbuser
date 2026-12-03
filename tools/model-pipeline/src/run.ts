// `npm run assets`: processes every character source folder into the client's served models and validates the result.
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VISUAL_DEFS, visualDef } from '@arena/shared';
import { processCharacter, readGlb, sourceGlbs } from './process';
import { validateCharacter, validateSource } from './validate';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCES = join(ROOT, 'assets/models/characters');
const PUBLIC = join(ROOT, 'apps/client/public');

async function processFolder(id: string): Promise<string[]> {
  const dir = join(SOURCES, id);
  const sourceErrors = await validateSource(dir);
  const def = visualDef(id);
  if (sourceErrors.length > 0 || def?.kind !== 'skinned') return sourceErrors;
  const bytes = await processCharacter(dir, def);
  const doc = await readGlb(bytes);
  const errors = validateCharacter(doc, def, bytes).map((e) => `${id}: ${e}`);
  if (errors.length > 0) return errors;
  const out = join(PUBLIC, def.model);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, bytes);
  const [glb = ''] = await sourceGlbs(dir);
  const sourceBytes = (await stat(join(dir, glb))).size;
  const triangles = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + (p.getIndices()?.getCount() ?? 0) / 3, 0);
  const joints = doc.getRoot().listSkins()[0]?.listJoints().length ?? 0;
  const textures = doc.getRoot().listTextures().map((t) => `${t.getSize()?.join('×') ?? '?'} ${t.getMimeType()}`);
  console.log(`${id}: ${sourceBytes} → ${bytes.byteLength} bytes, ${triangles} triangles, ${joints} joints, ${textures.join(', ')}, ${doc.getRoot().listAnimations().length} clips → ${def.model}`);
  return [];
}

async function main(): Promise<number> {
  const folders = (await readdir(SOURCES, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const errors: string[] = [];
  for (const def of VISUAL_DEFS) {
    if (def.kind === 'skinned' && !folders.includes(def.id)) errors.push(`${def.id}: skinned VisualDef without a source folder in assets/models/characters`);
  }
  for (const id of folders) errors.push(...(await processFolder(id)));
  for (const e of errors) console.error(`model-pipeline: ${e}`);
  return errors.length > 0 ? 1 : 0;
}

process.exitCode = await main();

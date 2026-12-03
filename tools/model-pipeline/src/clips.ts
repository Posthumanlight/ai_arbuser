import type { ClipMeta, SkinnedVisual } from '@arena/shared';

/** Every clip entry of a visual: its state clips and its action clips. */
export function clipMetas(def: SkinnedVisual): ClipMeta[] {
  return [...Object.values(def.clips), ...Object.values(def.actions)];
}

/** The clip names one entry plays: its clip and any attack variants. */
export function clipNames(meta: ClipMeta): string[] {
  return [...new Set([meta.clip, ...(meta.variants ?? [])])];
}

/** Names of the clips some entry plays looped, and of the clips some entry keeps the root motion of. */
export function clipFlags(def: SkinnedVisual): { loops: Set<string>; keepRoot: Set<string> } {
  const loops = new Set<string>();
  const keepRoot = new Set<string>();
  for (const meta of clipMetas(def)) {
    for (const name of clipNames(meta)) {
      if (meta.loop) loops.add(name);
      if (meta.keepRoot) keepRoot.add(name);
    }
  }
  return { loops, keepRoot };
}

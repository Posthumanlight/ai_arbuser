import { INNAE_VISUAL } from './c1_innae';
import type { BlendParams, ClipMeta, PlaceholderVisual, SkinnedVisual, VisualDef } from './types';

/**
 * Dead-blend defaults for every full-body switch (M8.3). DRAFT, tuned in the clip gallery: a quarter-second eased
 * blend, and a frozen pose whose bone velocity halves every 80 ms (it coasts at most `v·0.08/ln2` ≈ 0.115·v).
 */
export const DEFAULT_BLEND: BlendParams = { seconds: 0.25, decayHalfLife: 0.08 };

/** The one resolution of blend params for a switch into `meta`: the clip's override, else the visual's, else `DEFAULT_BLEND`. */
export function blendFor(def: SkinnedVisual, meta: ClipMeta | undefined): BlendParams {
  return meta?.blend ?? def.blend ?? DEFAULT_BLEND;
}

/** Grey-box looks (the instanced figurine), one per placeholder visual id units use. */
const PLACEHOLDER_VISUALS: readonly PlaceholderVisual[] = [
  { id: 'placeholder.unit', kind: 'placeholder', body: 0xb5b9c0 },
  { id: 'placeholder.innae', kind: 'placeholder', body: 0x9e1f3c },
  { id: 'placeholder.chaser', kind: 'placeholder', body: 0xb5b9c0 },
  { id: 'placeholder.boss', kind: 'placeholder', body: 0xb5b9c0 },
];

/** The single visual table: what every unit def's `visual` id looks like and how it animates. */
export const VISUAL_DEFS: readonly VisualDef[] = [...PLACEHOLDER_VISUALS, INNAE_VISUAL];

const BY_ID: ReadonlyMap<string, VisualDef> = new Map(VISUAL_DEFS.map((v) => [v.id, v]));

export function visualDef(id: string): VisualDef | undefined {
  return BY_ID.get(id);
}

export * from './types';
export * from './families';

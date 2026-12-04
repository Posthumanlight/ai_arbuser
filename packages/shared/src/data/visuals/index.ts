import { INNAE_VISUAL } from './c1_innae';
import type { PlaceholderVisual, VisualDef } from './types';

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

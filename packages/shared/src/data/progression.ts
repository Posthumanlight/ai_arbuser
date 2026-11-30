/** Team XP curve (progression.md). Draft values; the team level is uncapped. */
export const PROGRESSION = {
  xpToNext: { base: 100, perLevel: 60 },
} as const;

/** XP needed to go from `level` to `level + 1`. */
export function xpToNext(level: number): number {
  return PROGRESSION.xpToNext.base + PROGRESSION.xpToNext.perLevel * level;
}

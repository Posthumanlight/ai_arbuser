import { visualDef } from '@arena/shared';

/**
 * What a synced `visual` id looks like with the grey-box placeholder mesh. Read from the shared `VISUAL_DEFS`
 * (the single visual table, ADR 0012), so a new look is a new data row and never a check on a hero or unit id.
 */
export interface UnitLook {
  /** Body tint (sRGB hex), multiplied into the shared body material per instance. */
  readonly body: number;
}

export const DEFAULT_LOOK: UnitLook = { body: 0xb5b9c0 };

/** The look of a visual id; unknown (or not yet synced) ids get the default. A skinned visual uses its placeholder tint. */
export function unitLook(visualId: string | undefined): UnitLook {
  const def = visualId !== undefined ? visualDef(visualId) : undefined;
  if (!def) return DEFAULT_LOOK;
  return { body: def.kind === 'skinned' ? def.placeholderBody : def.body };
}

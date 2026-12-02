/**
 * Client-side visual table (client.md): what each synced `visual` id looks like with the grey-box
 * placeholder mesh. Data, keyed by the unit def's `visual`, so a new look is a new row and never a check on
 * a hero or unit id. Replaced by the skinned-model ViewFactory (ADR 0012) when real models land.
 */
export interface UnitLook {
  /** Body tint (sRGB hex), multiplied into the shared body material per instance. */
  readonly body: number;
}

export const DEFAULT_LOOK: UnitLook = { body: 0xb5b9c0 };

/** One row per shipped visual id (a test checks every unit def has one). */
export const UNIT_LOOKS: Readonly<Record<string, UnitLook>> = {
  'placeholder.unit': DEFAULT_LOOK,
  /** Innae: a deep crimson, the vampire. */
  'placeholder.innae': { body: 0x9e1f3c },
  'placeholder.chaser': DEFAULT_LOOK,
  'placeholder.boss': DEFAULT_LOOK,
};

/** The look of a visual id; unknown (or not yet synced) ids get the default. */
export function unitLook(visualId: string | undefined): UnitLook {
  return (visualId !== undefined ? UNIT_LOOKS[visualId] : undefined) ?? DEFAULT_LOOK;
}

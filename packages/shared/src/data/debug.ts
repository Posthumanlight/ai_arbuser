import type { Modifier } from '../sim/stats/modifiers';

/**
 * Dev-only stat modifiers the debug keys apply to the sender's own hero (M3 "debug stat play").
 * Each key press adds one stack (source `debug:<preset>:<n>`). Draft values.
 */
export const DEBUG_MOD_PRESETS = {
  haste: { stat: 'moveSpeed', op: 'pctAdd', value: 0.2 },
  surge: { stat: 'moveSpeed', op: 'pctMul', value: 0.2 },
  slow: { stat: 'moveSpeed', op: 'pctMul', value: -0.3 },
} as const satisfies Record<string, Omit<Modifier, 'source'>>;

export type DebugModPreset = keyof typeof DEBUG_MOD_PRESETS;

/** Most stacks of one preset at a time. */
export const DEBUG_MOD_MAX_STACKS = 5;

/** `debug:hurt` sets hp and mana to this fraction of their max. */
export const DEBUG_HURT_FRACTION = 0.3;

/** Source prefix of every debug modifier (clearing removes all of them). */
export const DEBUG_SOURCE_PREFIX = 'debug:';

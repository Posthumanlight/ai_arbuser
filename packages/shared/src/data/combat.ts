/** Combat tuning (combat.md). Draft values. */

/** Damage types and their mitigation stat (physical: armor, magic: magicResist, true: none). */
export type DamageType = 'physical' | 'magic' | 'true';

/** Demo rule until Prep exists (M4): a dead hero comes back after this many seconds. */
export const RESPAWN_SECONDS = 5;

/** Effect recursion guard: a request deeper than this is skipped (abilities.md). */
export const EFFECT_DEPTH_LIMIT = 4;

/** Most effect requests resolved per tick; the rest is dropped and counted. */
export const EFFECT_BUDGET_PER_TICK = 2000;

/**
 * Basic-attack styles (rendering-animation.md): a status may declare one (`StatusDef.attackStyle`); the swing's
 * `ActionView.style` carries its index so a visual can map `attack.<style>` to its own clip. `default` is index 0.
 */
export const ATTACK_STYLES = ['default', 'empowered'] as const;
export type AttackStyle = (typeof ATTACK_STYLES)[number];

/** Wire index (u8) of a style. */
export function attackStyleIndex(style: AttackStyle): number {
  return ATTACK_STYLES.indexOf(style);
}

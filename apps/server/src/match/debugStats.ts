import {
  DEBUG_HURT_FRACTION,
  DEBUG_MOD_MAX_STACKS,
  DEBUG_MOD_PRESETS,
  Health,
  Mana,
  STAT_KEYS,
  Statuses,
  Team,
  TeamProgress,
  isHeroTeam,
  type DebugModPreset,
  type EntityId,
  type HeroStatsData,
  type Simulation,
  type StatBreakdown,
  type StatKey,
} from '@arena/shared';

/** Dev-only "debug stat play" (M3): stat modifiers, team level and hurt for the sender's own hero. */

const PRESETS: ReadonlySet<string> = new Set(Object.keys(DEBUG_MOD_PRESETS));

const sourceOf = (preset: DebugModPreset, n: number): string => `debug:${preset}:${n}`;

/** Validates a `debug:modifier` payload: `{ preset }` naming a DEBUG_MOD_PRESETS key, else null. */
export function parseModPreset(raw: unknown): DebugModPreset | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const preset = (raw as { preset?: unknown }).preset;
  return typeof preset === 'string' && PRESETS.has(preset) ? (preset as DebugModPreset) : null;
}

/** Adds one stack of `preset` (lowest free stack index). False when the hero already has the maximum. */
export function addDebugModifier(sim: Simulation, hero: EntityId, preset: DebugModPreset): boolean {
  const used = new Set(sim.stats.modifiers(hero).map((m) => m.source));
  for (let n = 0; n < DEBUG_MOD_MAX_STACKS; n++) {
    const source = sourceOf(preset, n);
    if (used.has(source)) continue;
    sim.stats.addModifier(hero, { ...DEBUG_MOD_PRESETS[preset], source });
    return true;
  }
  return false;
}

/** Removes every debug modifier from the hero; returns how many were removed (0 when there were none). */
export function clearDebugModifiers(sim: Simulation, hero: EntityId): number {
  let removed = 0;
  for (const preset of PRESETS as ReadonlySet<DebugModPreset>) {
    for (let n = 0; n < DEBUG_MOD_MAX_STACKS; n++) removed += sim.stats.removeBySource(hero, sourceOf(preset, n));
  }
  return removed;
}

/** Grants exactly the XP missing for the next level of the hero's team. */
export function grantDebugLevel(sim: Simulation, hero: EntityId): void {
  const team = sim.world.get(hero, Team)?.team;
  if (team === undefined || !isHeroTeam(team)) return;
  sim.progress.grantTeamXp(team, sim.progress.xpToLevelUp(team));
}

/**
 * Sets the hero's hp and mana to DEBUG_HURT_FRACTION of max. Dev-only direct component writes: there is
 * no damage pipeline yet, and this must not become one.
 */
export function hurtHero(sim: Simulation, hero: EntityId): void {
  const h = sim.world.get(hero, Health);
  if (h) h.hp = sim.stats.get(hero, 'maxHp') * DEBUG_HURT_FRACTION;
  const m = sim.world.get(hero, Mana);
  if (m) m.mp = sim.stats.get(hero, 'maxMana') * DEBUG_HURT_FRACTION;
}

/** The own hero's numbers for the dev stat panel (`debug:heroStats`); `traces` are its last traced hits. */
export function buildHeroStats(sim: Simulation, hero: EntityId, traces: readonly string[] = []): HeroStatsData {
  const finals = {} as Record<StatKey, number>;
  for (const k of STAT_KEYS) finals[k] = sim.stats.get(hero, k);
  const moveSpeed: StatBreakdown = { base: 0, flat: 0, addSum: 0, mulProd: 1, final: 0 };
  sim.stats.breakdown(hero, 'moveSpeed', moveSpeed);
  const team = sim.world.get(hero, Team)?.team;
  const p = team !== undefined && isHeroTeam(team) ? sim.world.getOrThrow(sim.progress.teamEntity(team), TeamProgress) : { xp: 0, level: 1, xpToNext: 0 };
  return {
    level: p.level,
    xp: p.xp,
    xpToNext: p.xpToNext,
    hp: sim.world.get(hero, Health)?.hp ?? 0,
    mp: sim.world.get(hero, Mana)?.mp ?? 0,
    finals,
    moveSpeed,
    modifiers: sim.stats.modifiers(hero).map((m) => ({ ...m })),
    statuses: (sim.world.get(hero, Statuses)?.list ?? []).map((s) => ({ statusId: s.statusId, expiresAt: s.expiresAt, source: s.source })),
    traces: [...traces],
  };
}

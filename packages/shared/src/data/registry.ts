import { NavGrid } from '../sim/movement/navGrid';
import type { AbilityDef } from '../sim/abilities/types';
import type { EffectDef } from '../sim/effects/types';
import type { TargetSelector } from '../sim/targeting/types';
import type { ArenaMapDef } from './maps/types';
import type { UnitDef } from './units/types';
import { STAT_KEYS, type StatKey } from '../sim/stats/stats';
import { ABILITY_DEFS } from './abilities';
import { isDecreasing, type Scalar } from './scalar';
import { STAT_CLAMPS } from './stats';

const KNOWN_STATS: ReadonlySet<string> = new Set(STAT_KEYS);

/** Every base/growth key is a known stat with a finite value; base values already lie inside their clamp. */
function validateStats(u: UnitDef, errors: string[]): void {
  for (const [block, values] of [['base', u.stats.base], ['growth', u.stats.growth ?? {}]] as const) {
    for (const [k, v] of Object.entries(values)) {
      if (!KNOWN_STATS.has(k)) {
        errors.push(`${u.id}: unknown stat '${k}' in ${block}`);
        continue;
      }
      if (!Number.isFinite(v)) {
        errors.push(`${u.id}: ${block} stat ${k} is not finite`);
        continue;
      }
      const c = STAT_CLAMPS[k as StatKey];
      if (block === 'base' && (v < c.min || v > c.max)) errors.push(`${u.id}: base stat ${k} = ${v} is outside its clamp [${c.min}, ${c.max}]`);
    }
  }
}

/** A Scalar uses known stats and finite numbers, and a decreasing one sets `min` (levels are uncapped). */
function validateScalar(where: string, s: Scalar, errors: string[]): void {
  for (const v of [s.base, s.perLevel, s.min, s.max]) if (v !== undefined && !Number.isFinite(v)) errors.push(`${where}: scalar value is not finite`);
  if (s.ratios) {
    for (const [k, v] of Object.entries(s.ratios)) {
      if (!KNOWN_STATS.has(k)) errors.push(`${where}: unknown stat '${k}' in scalar ratios`);
      else if (!Number.isFinite(v)) errors.push(`${where}: scalar ratio ${k} is not finite`);
    }
  }
  if (isDecreasing(s) && s.min === undefined) errors.push(`${where}: a decreasing scalar needs a min`);
}

function validateSelector(where: string, s: TargetSelector, errors: string[]): void {
  if (s.kind === 'circle') validateScalar(`${where}.radius`, s.radius, errors);
  else if (s.kind === 'cone') validateScalar(`${where}.range`, s.range, errors);
  else if (s.kind === 'line') validateScalar(`${where}.length`, s.length, errors);
}

function validateEffects(where: string, effects: readonly EffectDef[], errors: string[]): void {
  effects.forEach((e, i) => {
    const at = `${where}.effects[${i}]`;
    switch (e.type) {
      case 'damage':
        validateScalar(`${at}.amount`, e.amount, errors);
        break;
      case 'spawnProjectile':
        if (!(e.speed > 0 && e.radius > 0)) errors.push(`${at}: projectile speed and radius must be positive`);
        validateScalar(`${at}.range`, e.range, errors);
        validateEffects(`${at}.onHit`, e.onHit, errors);
        break;
      case 'select':
        validateSelector(`${at}.selector`, e.selector, errors);
        validateEffects(at, e.effects, errors);
        break;
    }
  });
}

function validateAbility(a: AbilityDef, errors: string[]): void {
  validateScalar(`${a.id}.range`, a.range, errors);
  validateScalar(`${a.id}.cooldown`, a.cooldown, errors);
  if (a.cost) validateScalar(`${a.id}.cost`, a.cost, errors);
  if (a.castTime !== undefined && !(a.castTime >= 0)) errors.push(`${a.id}: castTime must be ≥ 0`);
  if (a.targeting.kind === 'unit') errors.push(`${a.id}: unit targeting is not supported yet (M4: none, direction, point)`);
  validateEffects(a.id, a.effects, errors);
}

export interface DataRegistry {
  unit(id: string): UnitDef;
  units(): readonly UnitDef[];
  ability(id: string): AbilityDef;
  abilities(): readonly AbilityDef[];
  map(): ArenaMapDef;
}

/** Validates all content once at load; throws one error listing every problem. */
export function buildRegistry(raw: { units: readonly UnitDef[]; map: ArenaMapDef; abilities?: readonly AbilityDef[] }): DataRegistry {
  const errors: string[] = [];
  const abilities = raw.abilities ?? ABILITY_DEFS;
  const abilityById = new Map<string, AbilityDef>();
  for (const a of abilities) {
    if (abilityById.has(a.id)) errors.push(`${a.id}: duplicate ability id`);
    validateAbility(a, errors);
    abilityById.set(a.id, a);
  }
  const byId = new Map<string, UnitDef>();
  for (const u of raw.units) {
    if (byId.has(u.id)) errors.push(`${u.id}: duplicate unit id`);
    if (!(Number.isFinite(u.radius) && u.radius > 0)) errors.push(`${u.id}: radius must be a positive finite number`);
    if (u.radius > raw.map.navClearance + 1e-9) {
      errors.push(`${u.id}: radius ${u.radius} exceeds the map's navClearance ${raw.map.navClearance} (paths would not fit it)`);
    }
    validateStats(u, errors);
    if (u.attack && !(u.attack.windupFrac > 0 && u.attack.windupFrac < 1)) errors.push(`${u.id}: attack windupFrac must be in (0, 1)`);
    for (const [slot, id] of Object.entries(u.abilities ?? {})) {
      if (id !== undefined && !abilityById.has(id)) errors.push(`${u.id}: unknown ability '${id}' in slot ${slot}`);
    }
    if (u.bounty && !(u.bounty.xp >= 0)) errors.push(`${u.id}: bounty xp must be ≥ 0`);
    byId.set(u.id, u);
  }
  const grid = new NavGrid(raw.map);
  for (const z of raw.map.zones) {
    for (const p of z.spawnPoints) {
      const c = grid.worldToCell(p.x, p.y);
      if (grid.zoneAt(c.cx, c.cy) !== z.id) errors.push(`map: spawn point (${p.x}, ${p.y}) is not walkable in zone ${z.id}`);
    }
  }
  if (errors.length > 0) throw new Error(`Invalid game data:\n- ${errors.join('\n- ')}`);

  return {
    unit(id) {
      const u = byId.get(id);
      if (!u) throw new Error(`Unknown unit '${id}'`);
      return u;
    },
    units: () => raw.units,
    ability(id) {
      const a = abilityById.get(id);
      if (!a) throw new Error(`Unknown ability '${id}'`);
      return a;
    },
    abilities: () => abilities,
    map: () => raw.map,
  };
}

import { NavGrid } from '../sim/movement/navGrid';
import { CASTABLE_SLOTS, type AbilityDef } from '../sim/abilities/types';
import type { EffectDef } from '../sim/effects/types';
import type { TargetSelector } from '../sim/targeting/types';
import type { ArenaMapDef } from './maps/types';
import type { UnitDef } from './units/types';
import { STAT_KEYS, type StatKey } from '../sim/stats/stats';
import { ABILITY_DEFS } from './abilities';
import { ECONOMY } from './economy';
import { ITEM_DEFS } from './items';
import type { ItemDef } from './items/types';
import { RESOURCE_DEFS } from './resources';
import type { ResourceDef } from './resources/types';
import { STATUS_DEFS } from './statuses';
import { STATUS_TAGS, type StatusDef, type StatusModifierDef } from './statuses/types';
import { TRIGGER_TYPES } from '../sim/triggers/types';
import { INVENTORY_SYNC_FIELDS } from '../sim/items/inventory';
import { POS_SYNC_RANGE } from '../net/sync';
import { shapeBounds, shapesOverlap } from './maps/shapes';
import type { RoundDef } from './rounds';
import { isDecreasing, SELF_RATIO_KEYS, type Scalar } from './scalar';
import { STAT_CLAMPS } from './stats';
import { ATTACK_STYLES } from './combat';
import { VISUAL_DEFS } from './visuals';
import { CHARACTER_VISUAL_ID, characterModelPath, type BlendParams, type ClipMeta, type VisualDef } from './visuals/types';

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

const TRIGGERS: ReadonlySet<string> = new Set(TRIGGER_TYPES);
const TAGS: ReadonlySet<string> = new Set(STATUS_TAGS);
const STYLES: ReadonlySet<string> = new Set(ATTACK_STYLES);
/** Valid keys of a skinned visual's `actions` (`ActionKey`). */
const ACTION_KEYS: ReadonlySet<string> = new Set([
  'attack',
  'cast',
  ...ATTACK_STYLES.map((s) => `attack.${s}`),
  ...CASTABLE_SLOTS.map((s) => `cast.${s}`),
]);
const SELF_RATIOS: ReadonlySet<string> = new Set(SELF_RATIO_KEYS);
/** Slots that hold abilities and cooldowns (`reduceCooldown` targets): every slot but the passive. */
const COOLDOWN_SLOTS: ReadonlySet<string> = new Set(CASTABLE_SLOTS);

/** Shared state of one validation pass: collected errors and the known status ids (for applyStatus). */
interface Check {
  readonly errors: string[];
  readonly statusIds: ReadonlySet<string>;
  readonly resourceIds: ReadonlySet<string>;
}

function validateRatios(where: string, field: string, r: Partial<Record<string, number>> | undefined, errors: string[]): void {
  if (!r) return;
  for (const [k, v] of Object.entries(r)) {
    if (!KNOWN_STATS.has(k)) errors.push(`${where}: unknown stat '${k}' in scalar ${field}`);
    else if (!Number.isFinite(v)) errors.push(`${where}: scalar ${field} ${k} is not finite`);
  }
}

/**
 * A Scalar uses known stats and finite numbers, and a decreasing one sets `min` (levels are uncapped).
 * `targetRatios` need a target, so only damage amounts may use them (`allow: 'target'`); `selfRatios` need a
 * status holder, so only status modifiers may use them (`allow: 'self'`).
 */
function validateScalar(where: string, s: Scalar, errors: string[], allow?: 'target' | 'self'): void {
  for (const v of [s.base, s.perLevel, s.min, s.max]) if (v !== undefined && !Number.isFinite(v)) errors.push(`${where}: scalar value is not finite`);
  validateRatios(where, 'ratios', s.ratios, errors);
  validateRatios(where, 'targetRatios', s.targetRatios, errors);
  if (s.targetRatios && allow !== 'target') errors.push(`${where}: targetRatios are only allowed in damage amounts`);
  if (s.selfRatios) {
    if (allow !== 'self') errors.push(`${where}: selfRatios are only allowed in status modifiers`);
    for (const [k, v] of Object.entries(s.selfRatios)) {
      if (!SELF_RATIOS.has(k)) errors.push(`${where}: unknown self ratio '${k}'`);
      else if (!Number.isFinite(v)) errors.push(`${where}: scalar selfRatios ${k} is not finite`);
    }
  }
  if (isDecreasing(s) && s.min === undefined) errors.push(`${where}: a decreasing scalar needs a min`);
}

function validateSelector(where: string, s: TargetSelector, errors: string[]): void {
  if (s.kind === 'circle') validateScalar(`${where}.radius`, s.radius, errors);
  else if (s.kind === 'cone') validateScalar(`${where}.range`, s.range, errors);
  else if (s.kind === 'line') validateScalar(`${where}.length`, s.length, errors);
}

/** One recursive walk for every effect tree: abilities, status pulses and trigger effects (DRY). */
function validateEffects(where: string, effects: readonly EffectDef[], c: Check): void {
  const errors = c.errors;
  effects.forEach((e, i) => {
    const at = `${where}.effects[${i}]`;
    switch (e.type) {
      case 'damage':
        validateScalar(`${at}.amount`, e.amount, errors, 'target');
        break;
      case 'heal':
        validateScalar(`${at}.amount`, e.amount, errors);
        break;
      case 'spawnProjectile':
        if (!(e.speed > 0 && e.radius > 0)) errors.push(`${at}: projectile speed and radius must be positive`);
        validateScalar(`${at}.range`, e.range, errors);
        validateEffects(`${at}.onHit`, e.onHit, c);
        break;
      case 'select':
        validateSelector(`${at}.selector`, e.selector, errors);
        validateEffects(at, e.effects, c);
        break;
      case 'applyStatus':
      case 'removeStatus':
        if (!c.statusIds.has(e.status)) errors.push(`${at}: unknown status '${e.status}'`);
        break;
      case 'reduceCooldown':
        if (!COOLDOWN_SLOTS.has(e.slot)) errors.push(`${at}: reduceCooldown slot '${String(e.slot)}' has no cooldown`);
        if (!(e.seconds > 0 && Number.isFinite(e.seconds))) errors.push(`${at}: reduceCooldown seconds must be positive`);
        break;
      case 'resetAttack':
        break;
      case 'dash':
        if (!(e.speed > 0 && Number.isFinite(e.speed))) errors.push(`${at}: dash speed must be positive`);
        if (!(e.width > 0 && Number.isFinite(e.width))) errors.push(`${at}: dash width must be positive`);
        validateScalar(`${at}.range`, e.range, errors);
        validateEffects(`${at}.onPass`, e.onPass, c);
        break;
      default: {
        const never: never = e;
        errors.push(`${at}: unknown effect type ${String((never as { type?: unknown }).type)}`);
      }
    }
  });
}

function validateAbility(a: AbilityDef, c: Check): void {
  const errors = c.errors;
  validateScalar(`${a.id}.range`, a.range, errors);
  validateScalar(`${a.id}.cooldown`, a.cooldown, errors);
  if (a.cost) {
    validateScalar(`${a.id}.cost`, a.cost.amount, errors);
    if (!c.resourceIds.has(a.cost.resource)) errors.push(`${a.id}: cost names unknown resource '${a.cost.resource}'`);
  }
  if (a.castTime !== undefined && !(a.castTime >= 0)) errors.push(`${a.id}: castTime must be ≥ 0`);
  if (a.targeting.kind === 'unit') errors.push(`${a.id}: unit targeting is not supported yet (M4: none, direction, point)`);
  validateEffects(a.id, a.effects, c);
}

/**
 * Item and status modifiers: known stats, each (stat, op) once (a dynamic one is replaced by that key).
 * Only statuses may give a Scalar value (it reads the holder's HP state).
 */
function validateModifiers(where: string, mods: readonly StatusModifierDef[] | undefined, errors: string[]): void {
  const seen = new Set<string>();
  for (const m of mods ?? []) {
    if (!KNOWN_STATS.has(m.stat)) errors.push(`${where}: unknown stat '${m.stat}' in modifiers`);
    else if (typeof m.value === 'number') {
      if (!Number.isFinite(m.value)) errors.push(`${where}: modifier ${m.stat} is not finite`);
    } else validateScalar(`${where}.modifiers.${m.stat}`, m.value, errors, 'self');
    const key = `${m.stat}/${m.op}`;
    if (seen.has(key)) errors.push(`${where}: modifier ${m.stat} (${m.op}) is listed twice`);
    seen.add(key);
  }
}

function validateStatus(s: StatusDef, c: Check): void {
  const errors = c.errors;
  if (!s.name) errors.push(`${s.id}: status needs a name`);
  if (!s.permanent && !(s.duration !== undefined && Number.isFinite(s.duration) && s.duration > 0)) errors.push(`${s.id}: a timed status needs a positive duration`);
  validateModifiers(s.id, s.modifiers, errors);
  for (const tag of s.tags ?? []) if (!TAGS.has(tag)) errors.push(`${s.id}: unknown tag '${String(tag)}'`);
  if (s.attackStyle !== undefined && !STYLES.has(s.attackStyle)) errors.push(`${s.id}: unknown attackStyle '${String(s.attackStyle)}'`);
  if (s.periodic) {
    if (!(Number.isFinite(s.periodic.interval) && s.periodic.interval > 0)) errors.push(`${s.id}: periodic interval must be > 0`);
    validateEffects(`${s.id}.periodic`, s.periodic.effects, c);
  }
  (s.triggers ?? []).forEach((t, i) => {
    const at = `${s.id}.triggers[${i}]`;
    if (!TRIGGERS.has(t.on)) errors.push(`${at}: unknown trigger type '${String(t.on)}'`);
    if (t.chance !== undefined && !(t.chance > 0 && t.chance <= 1)) errors.push(`${at}: chance must be in (0, 1]`);
    if (t.internalCooldown !== undefined && !(t.internalCooldown >= 0)) errors.push(`${at}: internalCooldown must be ≥ 0`);
    validateEffects(at, t.effects, c);
  });
}

/** Items: known components (at most ECONOMY.maxComponents), cost covers them, known stats, permanent passive, no recipe cycle. */
function validateItems(items: readonly ItemDef[], statuses: ReadonlyMap<string, StatusDef>, errors: string[]): Map<string, ItemDef> {
  const byId = new Map<string, ItemDef>();
  for (const it of items) {
    if (byId.has(it.id)) errors.push(`${it.id}: duplicate item id`);
    byId.set(it.id, it);
  }
  for (const it of items) {
    if (!it.name) errors.push(`${it.id}: item needs a name`);
    if (!(Number.isInteger(it.cost) && it.cost > 0)) errors.push(`${it.id}: cost must be a positive integer`);
    validateModifiers(it.id, it.modifiers, errors);
    const comps = it.components ?? [];
    if (it.tier === 'advanced' && comps.length === 0) errors.push(`${it.id}: an advanced item needs components`);
    if (it.tier === 'component' && comps.length > 0) errors.push(`${it.id}: a component cannot have components`);
    if (comps.length > ECONOMY.maxComponents) errors.push(`${it.id}: at most ${ECONOMY.maxComponents} components`);
    let total = 0;
    let known = true;
    for (const cid of comps) {
      const cdef = byId.get(cid);
      if (!cdef) {
        errors.push(`${it.id}: unknown component '${cid}'`);
        known = false;
      } else total += cdef.cost;
    }
    if (known && comps.length > 0 && it.cost < total) errors.push(`${it.id}: cost ${it.cost} is below its components' total ${total}`);
    if (it.passive !== undefined) {
      const p = statuses.get(it.passive);
      if (!p) errors.push(`${it.id}: unknown passive status '${it.passive}'`);
      else if (!p.permanent) errors.push(`${it.id}: passive '${it.passive}' must be permanent`);
    }
  }
  // Recipe cycles (DFS over component edges).
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string, path: readonly string[]): void => {
    const s = state.get(id);
    if (s === 'done') return;
    if (s === 'visiting') {
      errors.push(`recipe cycle: ${[...path, id].join(' → ')}`);
      return;
    }
    state.set(id, 'visiting');
    for (const cid of byId.get(id)?.components ?? []) if (byId.has(cid)) visit(cid, [...path, id]);
    state.set(id, 'done');
  };
  for (const it of items) visit(it.id, []);
  return byId;
}

/**
 * Rounds: known creep and boss units, spawn indexes that every arena has, positive counts, intervals and
 * delays; boss rounds name a boss; exactly the last round is final (when there are rounds at all).
 */
function validateRounds(rounds: readonly RoundDef[], units: ReadonlyMap<string, UnitDef>, arenas: readonly { readonly spawnPoints: readonly unknown[] }[], errors: string[]): void {
  if (rounds.length === 0) return;
  const spawnCount = arenas.length > 0 ? Math.min(...arenas.map((z) => z.spawnPoints.length)) : 0;
  const spawnOk = (where: string, i: number): void => {
    if (!(Number.isInteger(i) && i >= 0 && i < spawnCount)) errors.push(`${where}: spawn index ${i} is outside the arena's ${spawnCount} spawn points`);
  };
  rounds.forEach((r, ri) => {
    const at = `rounds[${ri}]`;
    if (r.chunks.length === 0) errors.push(`${at}: needs at least one chunk`);
    r.chunks.forEach((c, ci) => {
      const cat = `${at}.chunks[${ci}]`;
      if (!(c.delay > 0)) errors.push(`${cat}: delay must be > 0`);
      if (c.groups.length === 0) errors.push(`${cat}: needs at least one group`);
      c.groups.forEach((g, gi) => {
        const gat = `${cat}.groups[${gi}]`;
        if (!units.has(g.creep)) errors.push(`${gat}: unknown creep '${g.creep}'`);
        if (!(Number.isInteger(g.count) && g.count > 0)) errors.push(`${gat}: count must be a positive integer`);
        if (!(g.interval > 0)) errors.push(`${gat}: interval must be > 0`);
        spawnOk(gat, g.spawn);
      });
    });
    if (r.kind === 'boss') {
      if (!r.boss) errors.push(`${at}: a boss round needs a boss`);
      else {
        if (!units.has(r.boss.unit)) errors.push(`${at}: unknown boss '${r.boss.unit}'`);
        spawnOk(`${at}.boss`, r.boss.spawn);
      }
    }
    const isLast = ri === rounds.length - 1;
    if (isLast && !r.final) errors.push(`${at}: the last round must be final`);
    if (!isLast && r.final) errors.push(`${at}: only the last round may be final`);
  });
}

const REQUIRED_CLIPS = ['idle', 'run', 'death'] as const;

/** A clip's timing data: finite non-negative hitTime(s), a positive speed, a range with `0 <= start < end`. */
function validateClip(where: string, m: ClipMeta, errors: string[]): void {
  if (!m.clip) errors.push(`${where}: clip needs a name`);
  const times = [m.hitTime, ...Object.values(m.variantHitTimes ?? {})];
  for (const t of times) if (t !== undefined && !(Number.isFinite(t) && t >= 0)) errors.push(`${where}: hitTime must be a finite number ≥ 0`);
  if (m.fit === 'windup' && m.hitTime === undefined) errors.push(`${where}: a windup-fit clip needs hitTime`);
  if (m.speed !== undefined && !(Number.isFinite(m.speed) && m.speed > 0)) errors.push(`${where}: speed must be positive`);
  if (m.maxTimeScale !== undefined && !(Number.isFinite(m.maxTimeScale) && m.maxTimeScale >= 1)) errors.push(`${where}: maxTimeScale must be ≥ 1`);
  if (m.range) {
    const [a, b] = m.range;
    if (!(Number.isFinite(a) && Number.isFinite(b) && a >= 0 && a < b)) errors.push(`${where}: range must satisfy 0 ≤ start < end`);
    if (m.loop) errors.push(`${where}: a looping clip may not have a range (LoopRepeat wraps at the clip end; trim the clip in the pipeline)`);
  }
  for (const v of Object.keys(m.variantHitTimes ?? {})) if (!(m.variants ?? []).includes(v)) errors.push(`${where}: variantHitTimes names '${v}', which is not a variant`);
  if (m.blend) validateBlend(where, m.blend, errors);
}

/** Dead-blend params: `0 < seconds <= 1` (longer reads as lag), `decayHalfLife > 0`. */
function validateBlend(where: string, b: BlendParams, errors: string[]): void {
  if (!(Number.isFinite(b.seconds) && b.seconds > 0 && b.seconds <= 1)) errors.push(`${where}: blend.seconds must satisfy 0 < seconds ≤ 1`);
  if (!(Number.isFinite(b.decayHalfLife) && b.decayHalfLife > 0)) errors.push(`${where}: blend.decayHalfLife must be > 0`);
}

/**
 * Visuals: unique ids; a skinned one uses the character id pattern and its model path, has a positive scale, an
 * optional walkBelow (≥ 0), an optional blend (also per clip), the idle/run/death clips, a hitTime on its attack and valid clip timing. (The range lying inside the
 * clip is checked by the asset pipeline, which knows clip lengths.)
 */
function validateVisuals(visuals: readonly VisualDef[], errors: string[]): Map<string, VisualDef> {
  const byId = new Map<string, VisualDef>();
  for (const v of visuals) {
    if (byId.has(v.id)) errors.push(`${v.id}: duplicate visual id`);
    byId.set(v.id, v);
    if (v.turnTime !== undefined && !(Number.isFinite(v.turnTime) && v.turnTime > 0)) errors.push(`${v.id}: turnTime must be > 0`);
    if (v.kind === 'placeholder') continue;
    if (!CHARACTER_VISUAL_ID.test(v.id)) errors.push(`${v.id}: a skinned visual id must match CHARACTER_VISUAL_ID (c<N>_<slug>)`);
    if (v.model !== characterModelPath(v.id)) errors.push(`${v.id}: model must be '${characterModelPath(v.id)}'`);
    if (!(Number.isFinite(v.scale) && v.scale > 0)) errors.push(`${v.id}: scale must be positive`);
    if (!Number.isFinite(v.yawOffset)) errors.push(`${v.id}: yawOffset must be finite`);
    if (v.walkBelow !== undefined && !(Number.isFinite(v.walkBelow) && v.walkBelow >= 0)) errors.push(`${v.id}: walkBelow must be ≥ 0`);
    if (v.blend) validateBlend(v.id, v.blend, errors);
    for (const role of REQUIRED_CLIPS) if (!v.clips[role]) errors.push(`${v.id}: missing the '${role}' clip`);
    if (v.clips.attack && v.clips.attack.hitTime === undefined) errors.push(`${v.id}: the attack clip needs hitTime`);
    if (v.actions.attack && v.actions.attack.hitTime === undefined) errors.push(`${v.id}: the attack action needs hitTime`);
    if (v.clips.death?.range) errors.push(`${v.id}.clips.death: the death clip may not have a range (the held pose is seeked; trim the clip in the pipeline)`);
    for (const [role, m] of Object.entries(v.clips)) if (m) validateClip(`${v.id}.clips.${role}`, m, errors);
    for (const [key, m] of Object.entries(v.actions)) {
      if (!ACTION_KEYS.has(key)) errors.push(`${v.id}.actions.${key}: unknown action key`);
      if (m) validateClip(`${v.id}.actions.${key}`, m, errors);
    }
  }
  return byId;
}

export interface DataRegistry {
  unit(id: string): UnitDef;
  units(): readonly UnitDef[];
  /** Selectable heroes (hero select), in data order. */
  heroes(): readonly UnitDef[];
  ability(id: string): AbilityDef;
  abilities(): readonly AbilityDef[];
  item(id: string): ItemDef;
  /** The item, or undefined for an unknown id (client input). */
  findItem(id: string): ItemDef | undefined;
  items(): readonly ItemDef[];
  status(id: string): StatusDef;
  statuses(): readonly StatusDef[];
  resources(): readonly ResourceDef[];
  /** The match round table; empty for sandbox and unit-test registries. */
  rounds(): readonly RoundDef[];
  map(): ArenaMapDef;
}

/** Validates all content once at load; throws one error listing every problem. */
export function buildRegistry(raw: {
  units: readonly UnitDef[];
  map: ArenaMapDef;
  abilities?: readonly AbilityDef[];
  items?: readonly ItemDef[];
  statuses?: readonly StatusDef[];
  /** Hero resource kinds (ADR 0014). Omitted: RESOURCE_DEFS. */
  resources?: readonly ResourceDef[];
  /** Match rounds (server matches pass ROUNDS). Omitted: none (sandbox). */
  rounds?: readonly RoundDef[];
  /** Visual table (what units look like, ADR 0012). Omitted: VISUAL_DEFS. */
  visuals?: readonly VisualDef[];
}): DataRegistry {
  const errors: string[] = [];
  const visualById = validateVisuals(raw.visuals ?? VISUAL_DEFS, errors);
  const abilities = raw.abilities ?? ABILITY_DEFS;
  const items = raw.items ?? ITEM_DEFS;
  const statuses = raw.statuses ?? STATUS_DEFS;
  const statusById = new Map<string, StatusDef>();
  for (const s of statuses) {
    if (statusById.has(s.id)) errors.push(`${s.id}: duplicate status id`);
    statusById.set(s.id, s);
  }
  const resources = raw.resources ?? RESOURCE_DEFS;
  const resourceIds = new Set<string>();
  for (const r of resources) {
    if (resourceIds.has(r.id)) errors.push(`${r.id}: duplicate resource id`);
    resourceIds.add(r.id);
  }
  const check: Check = { errors, statusIds: new Set(statusById.keys()), resourceIds };
  for (const s of statuses) validateStatus(s, check);
  const itemById = validateItems(items, statusById, errors);
  if (ECONOMY.inventorySlots > INVENTORY_SYNC_FIELDS) errors.push(`economy: inventorySlots ${ECONOMY.inventorySlots} exceeds the ${INVENTORY_SYNC_FIELDS} synced Inventory fields`);
  const abilityById = new Map<string, AbilityDef>();
  for (const a of abilities) {
    if (abilityById.has(a.id)) errors.push(`${a.id}: duplicate ability id`);
    validateAbility(a, check);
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
    if (!visualById.has(u.visual)) errors.push(`${u.id}: unknown visual '${u.visual}'`);
    if (u.attack && !(u.attack.windupFrac > 0 && u.attack.windupFrac < 1)) errors.push(`${u.id}: attack windupFrac must be in (0, 1)`);
    for (const [slot, id] of Object.entries(u.abilities ?? {})) {
      if (id === undefined) continue;
      if (!COOLDOWN_SLOTS.has(slot)) errors.push(`${u.id}: slot ${slot} holds no ability (a passive is a status in \`passives\`)`);
      if (!abilityById.has(id)) errors.push(`${u.id}: unknown ability '${id}' in slot ${slot}`);
    }
    for (const id of u.passives ?? []) {
      const p = statusById.get(id);
      if (!p) errors.push(`${u.id}: unknown passive status '${id}'`);
      else if (!p.permanent) errors.push(`${u.id}: passive '${id}' must be permanent`);
    }
    if (u.resource) {
      if (!resourceIds.has(u.resource.id)) errors.push(`${u.id}: unknown resource '${u.resource.id}'`);
      validateScalar(`${u.id}.resource.max`, u.resource.max, errors);
      if (u.resource.regen) validateScalar(`${u.id}.resource.regen`, u.resource.regen, errors);
    }
    for (const [slot, id] of Object.entries(u.abilities ?? {})) {
      const cost = id === undefined ? undefined : abilityById.get(id)?.cost;
      if (cost && cost.resource !== u.resource?.id) errors.push(`${u.id}: ability '${id}' in slot ${slot} costs resource '${cost.resource}' the unit does not declare`);
    }
    if (u.selectable && u.kind !== 'hero') errors.push(`${u.id}: only a hero can be selectable`);
    if (u.selectable && !u.name?.trim()) errors.push(`${u.id}: a selectable hero needs a display name`);
    if (u.bounty && !(u.bounty.xp >= 0)) errors.push(`${u.id}: bounty xp must be ≥ 0`);
    if (u.bounty?.gold !== undefined && !(Number.isInteger(u.bounty.gold) && u.bounty.gold >= 0)) errors.push(`${u.id}: bounty gold must be a non-negative integer`);
    byId.set(u.id, u);
  }
  const heroes = raw.units.filter((u) => u.selectable === true);
  const zoneIds = new Set<string>();
  raw.map.zones.forEach((z, i) => {
    if (zoneIds.has(z.id)) errors.push(`map: duplicate zone id ${z.id}`);
    zoneIds.add(z.id);
    const b = shapeBounds(z.shape);
    if (Math.max(Math.abs(b.x0), Math.abs(b.x1), Math.abs(b.y0), Math.abs(b.y1)) > POS_SYNC_RANGE) errors.push(`map: zone ${z.id} leaves the sync range ±${POS_SYNC_RANGE}`);
    for (let j = 0; j < i; j++) if (shapesOverlap(raw.map.zones[j]!.shape, z.shape)) errors.push(`map: zones ${raw.map.zones[j]!.id} and ${z.id} overlap`);
  });
  const rounds = raw.rounds ?? [];
  validateRounds(rounds, byId, raw.map.zones.filter((z) => z.id !== 'pvp'), errors);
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
    heroes: () => heroes,
    ability(id) {
      const a = abilityById.get(id);
      if (!a) throw new Error(`Unknown ability '${id}'`);
      return a;
    },
    abilities: () => abilities,
    item(id) {
      const it = itemById.get(id);
      if (!it) throw new Error(`Unknown item '${id}'`);
      return it;
    },
    findItem: (id) => itemById.get(id),
    items: () => items,
    status(id) {
      const s = statusById.get(id);
      if (!s) throw new Error(`Unknown status '${id}'`);
      return s;
    },
    statuses: () => statuses,
    resources: () => resources,
    rounds: () => rounds,
    map: () => raw.map,
  };
}

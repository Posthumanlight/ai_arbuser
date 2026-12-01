import type { EntityId, World } from '../../ecs';
import { STAT_CLAMPS } from '../../data/stats';
import { Team, Health, Modifiers, Stats, UnitKind, UnitStats } from '../components/core';
import { computeStat } from './computeStat';
import type { Modifier } from './modifiers';
import { STAT_KEYS, statIndex, type StatKey } from './stats';

/** Where units read their level from (progression.md): a hero has its team's level, everything else 1. */
export interface LevelSource {
  levelOf(e: EntityId): number;
}

/** What systems, AI and effect handlers get (ISP): read final stats only. */
export interface ReadonlyStats {
  get(e: EntityId, k: StatKey): number;
  /** Fastest final moveSpeed among living units (bounds avoidance reach). */
  maxMoveSpeed(): number;
}

/** One stat's formula inputs and result, for tooltips and the debug panel. */
export interface StatBreakdown {
  base: number;
  flat: number;
  addSum: number;
  mulProd: number;
  final: number;
}

/** Current value after its max changed from `oldMax` to `newMax`. */
function followMax(cur: number, oldMax: number, newMax: number): number {
  return newMax > oldMax ? cur + (newMax - oldMax) : Math.min(cur, newMax);
}

const N = STAT_KEYS.length;
const CLAMPS = STAT_KEYS.map((k) => STAT_CLAMPS[k]);
const MOVE_SPEED = statIndex('moveSpeed');
const MAX_HP = statIndex('maxHp');
const ATTACK_RANGE = statIndex('attackRange');

/**
 * The only writer of final stats (stats-modifiers.md). Modifiers are added and removed by source and
 * mark the unit dirty; StatRecomputeSystem recomputes dirty units in the `stats` phase.
 * final = clamp((base + Σflat) × (1 + Σ%add) × Π(1 + %mul)), base = def base + growth × (level − 1) for heroes.
 */
export class StatService implements ReadonlyStats {
  private readonly flat = new Float64Array(N);
  private readonly add = new Float64Array(N);
  private readonly mul = new Float64Array(N);
  private maxSpeed = 0;
  private maxDirty = true;

  constructor(
    private readonly world: World,
    private readonly levels: LevelSource,
  ) {}

  get(e: EntityId, k: StatKey): number {
    return this.world.getOrThrow(e, Stats).final[statIndex(k)]!;
  }

  maxMoveSpeed(): number {
    if (this.maxDirty) {
      let max = 0;
      for (const e of this.world.query(Stats).entities) max = Math.max(max, this.world.getOrThrow(e, Stats).final[MOVE_SPEED]!);
      this.maxSpeed = max;
      this.maxDirty = false;
    }
    return this.maxSpeed;
  }

  addModifier(e: EntityId, m: Modifier): void {
    this.world.getOrThrow(e, Modifiers).list.push(m);
    this.markDirty(e);
  }

  /**
   * Sets the value of `e`'s modifier with `m`'s (source, stat, op), adding it when absent (dynamic status
   * modifiers, status-effects.md). Marks the unit dirty only when the value actually changes.
   */
  replaceModifier(e: EntityId, m: Modifier): void {
    const list = this.world.getOrThrow(e, Modifiers).list;
    for (let i = 0; i < list.length; i++) {
      const cur = list[i]!;
      if (cur.source !== m.source || cur.stat !== m.stat || cur.op !== m.op) continue;
      if (cur.value === m.value) return;
      list[i] = m;
      this.markDirty(e);
      return;
    }
    this.addModifier(e, m);
  }

  /** Removes every modifier of `source` on `e`; returns how many were removed (0: no-op). */
  removeBySource(e: EntityId, source: string): number {
    const list = this.world.get(e, Modifiers)?.list;
    if (!list) return 0;
    let removed = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i]!.source !== source) continue;
      list[i] = list[list.length - 1]!;
      list.pop();
      removed++;
    }
    if (removed > 0) this.markDirty(e);
    return removed;
  }

  /** A copy of the final stats now (effects snapshot their source at cast/attack time). */
  snapshot(e: EntityId): Float32Array {
    return this.world.getOrThrow(e, Stats).final.slice();
  }

  modifiers(e: EntityId): readonly Modifier[] {
    return this.world.get(e, Modifiers)?.list ?? [];
  }

  markDirty(e: EntityId): void {
    const s = this.world.get(e, Stats);
    if (s) s.dirty = true;
  }

  /** A team level-up changes every hero's base. */
  /** A team levelled up: its heroes' growth changes (every hero when no team is given). */
  markHeroesDirty(team?: string): void {
    for (const e of this.world.query(Stats, UnitKind).entities) {
      if (this.world.getOrThrow(e, UnitKind).kind !== 'hero') continue;
      if (team !== undefined && this.world.get(e, Team)?.team !== team) continue;
      this.world.getOrThrow(e, Stats).dirty = true;
    }
  }

  /** The cached max speed must be rescanned (a unit left the world). */
  invalidateMax(): void {
    this.maxDirty = true;
  }

  /** Recomputes every final of `e` in one pass over its modifiers (no allocation). */
  recompute(e: EntityId): void {
    const s = this.world.getOrThrow(e, Stats);
    this.accumulate(e);
    const level = this.levelOf(e);
    const oldSpeed = s.final[MOVE_SPEED];
    const oldMaxHp = s.final[MAX_HP]!;
    for (let i = 0; i < N; i++) {
      s.final[i] = computeStat(s.base[i]! + s.growth[i]! * (level - 1), this.flat[i]!, this.add[i]!, this.mul[i]!, CLAMPS[i]!);
    }
    s.dirty = false;
    if (s.final[MOVE_SPEED] !== oldSpeed) this.maxDirty = true;
    // Max-change rule: a higher max adds the difference (buying HP heals), a lower max clamps.
    const h = this.world.get(e, Health);
    if (h) h.hp = followMax(h.hp, oldMaxHp, s.final[MAX_HP]!);
    const view = this.world.get(e, UnitStats);
    if (view) {
      view.maxHp = s.final[MAX_HP]!;
      view.moveSpeed = s.final[MOVE_SPEED]!;
      view.attackRange = s.final[ATTACK_RANGE]!;
    }
  }

  breakdown(e: EntityId, k: StatKey, out: StatBreakdown): void {
    const s = this.world.getOrThrow(e, Stats);
    const i = statIndex(k);
    this.accumulate(e);
    out.base = s.base[i]! + s.growth[i]! * (this.levelOf(e) - 1);
    out.flat = this.flat[i]!;
    out.addSum = this.add[i]!;
    out.mulProd = this.mul[i]!;
    out.final = s.final[i]!;
  }

  private levelOf(e: EntityId): number {
    return this.levels.levelOf(e);
  }

  private accumulate(e: EntityId): void {
    this.flat.fill(0);
    this.add.fill(0);
    this.mul.fill(1);
    const list = this.world.get(e, Modifiers)?.list;
    if (!list) return;
    for (const m of list) {
      const i = statIndex(m.stat);
      if (m.op === 'flat') this.flat[i] = this.flat[i]! + m.value;
      else if (m.op === 'pctAdd') this.add[i] = this.add[i]! + m.value;
      else this.mul[i] = this.mul[i]! * (1 + m.value);
    }
  }
}

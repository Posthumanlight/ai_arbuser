import { defineComponent, type EntityId, type World } from '../../ecs';
import type { DataRegistry } from '../../data/registry';
import type { StatusTag } from '../../data/statuses/types';
import type { StatusInstance } from './statuses';

export interface CcFlagsData {
  /** False while an `untargetable` status is held: no selection, auto-acquire, AI or projectile finds the unit. */
  targetable: boolean;
  /** True while a `phasing` status is held: unit collision is ignored both ways (pillars and zone edges still block). */
  phasing: boolean;
}

/**
 * What the unit's status tags currently allow (status-effects.md). Written only by CcFlagsSystem (the one
 * fold of status tags); read by `canInteract` (via TargetEnv.targetable), movement and AI. Synced, so the
 * client's prediction and target assist follow the same flags.
 */
export const CcFlags = defineComponent<CcFlagsData>('ccFlags', { sync: { fields: { targetable: 'bool', phasing: 'bool' } } });

export const defaultCcFlags = (): CcFlagsData => ({ targetable: true, phasing: false });

/**
 * How many units hold `phasing`, as of the last CcFlagsSystem run (the only writer). Flags change only in
 * that run and units spawn solid, so 0 means no unit is phasing: hot paths skip their per-unit lookups.
 */
export interface CcFlagCounts {
  phasing: number;
}

/** What each tag does to the flags. Mapped over StatusTag, so a new tag without a fold is a compile error. */
const TAG_FOLD: { readonly [T in StatusTag]: (f: CcFlagsData) => void } = {
  untargetable: (f) => {
    f.targetable = false;
  },
  phasing: (f) => {
    f.phasing = true;
  },
};

/** Folds the tags of every held status into `out` (reset to the defaults first). */
export function foldCcFlags(list: readonly StatusInstance[], data: Pick<DataRegistry, 'status'>, out: CcFlagsData): void {
  out.targetable = true;
  out.phasing = false;
  for (const inst of list) {
    const tags = data.status(inst.statusId).tags;
    if (tags) for (const tag of tags) TAG_FOLD[tag](out);
  }
}

/** Whether others may select `e` (units without flags, such as test fixtures, are targetable). */
export function isTargetable(world: World, e: EntityId): boolean {
  return world.get(e, CcFlags)?.targetable !== false;
}

/** Whether `e` ignores unit collision (and is ignored by it). */
export function isPhasing(world: World, e: EntityId): boolean {
  return world.get(e, CcFlags)?.phasing === true;
}

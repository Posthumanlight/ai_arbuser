import type { StatKey } from './stats';

/** `flat` adds to the base; `pctAdd` values sum; `pctMul` values compound (see computeStat). */
export type ModOp = 'flat' | 'pctAdd' | 'pctMul';

/**
 * One stat change from one source. `source` groups modifiers for removal:
 * `item:<slot>`, `status:<instanceId>`, `scaling`, `debug:<preset>:<n>`, …
 */
export interface Modifier {
  readonly stat: StatKey;
  readonly op: ModOp;
  readonly value: number;
  readonly source: string;
}

import { BASTION_PLATE, CINDER_CODEX } from './advanced';
import { MANA_PRISM, PLATED_VEST, QUICKENED_BAND, RUNED_WARHAMMER, SWIFTSTEP_GREAVES, VITAL_CRYSTAL } from './components';
import type { ItemDef } from './types';

/** The shop catalog, in display order (explicit list, no glob magic). */
export const ITEM_DEFS: readonly ItemDef[] = [
  RUNED_WARHAMMER,
  QUICKENED_BAND,
  PLATED_VEST,
  VITAL_CRYSTAL,
  SWIFTSTEP_GREAVES,
  MANA_PRISM,
  BASTION_PLATE,
  CINDER_CODEX,
];

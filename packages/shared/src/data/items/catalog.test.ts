import { describe, expect, it } from 'vitest';
import { ITEM_DEFS } from './index';
import { STATUS_DEFS } from '../statuses';

const item = (id: string) => ITEM_DEFS.find((i) => i.id === id)!;
const status = (id: string) => STATUS_DEFS.find((s) => s.id === id)!;

describe('item catalog', () => {
  it('has the seven draft items (no Mana Prism), each named', () => {
    expect(ITEM_DEFS.map((i) => i.id).sort()).toEqual(
      [
        'item.bastion-plate',
        'item.cinder-codex',
        'item.plated-vest',
        'item.quickened-band',
        'item.runed-warhammer',
        'item.swiftstep-greaves',
        'item.vital-crystal',
      ].sort(),
    );
    for (const i of ITEM_DEFS) expect(i.name.length).toBeGreaterThan(0);
  });
  it('Cinder Codex: 1100, built from Vital Crystal + Runed Warhammer, passive item.cinder-codex', () => {
    const c = item('item.cinder-codex');
    expect(c.cost).toBe(1100);
    expect([...(c.components ?? [])].sort()).toEqual(['item.runed-warhammer', 'item.vital-crystal']);
    expect(c.modifiers).toEqual([
      { stat: 'maxHp', op: 'flat', value: 150 },
      { stat: 'attackDamage', op: 'flat', value: 12 },
      { stat: 'abilityHaste', op: 'flat', value: 15 },
    ]);
    expect(c.passive).toBe('item.cinder-codex');
  });
  it('Cinder burn: true damage, 10% target max HP every 1 s for 5 s, refresh per source', () => {
    const b = status('status.cinder-burn');
    expect(b).toMatchObject({ duration: 5, stacking: 'refresh', perSource: true });
    expect(b.periodic?.interval).toBe(1);
    expect(b.periodic?.effects).toEqual([{ type: 'damage', damageType: 'true', amount: { targetRatios: { maxHp: 0.1 } } }]);
  });
  it('Codex passive: on ability damage dealt to an enemy, apply the burn to the target', () => {
    const p = status('item.cinder-codex');
    expect(p.permanent).toBe(true);
    expect(p.triggers).toEqual([
      { on: 'onDamageDealt', filter: { otherTeam: 'enemy', originKind: 'ability' }, effects: [{ type: 'applyStatus', status: 'status.cinder-burn', to: 'target' }] },
    ]);
  });
});

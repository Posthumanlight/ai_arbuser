import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { CHASER_UNIT } from '../../data/units/chaser';
import type { UnitDef } from '../../data/units/types';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { Collider, Position } from '../components/core';
import type { PlayerId } from '../intents/types';
import type { Modifier } from '../stats/modifiers';

const TICKS = 20; // 1 s
/** A chaser body and stats without a brain, so tests can steer it directly. */
const WALKER: UnitDef = { ...CHASER_UNIT, id: 'unit.walker', brain: undefined };

const A = 'a' as PlayerId;
const B = 'b' as PlayerId;
const mod = (op: Modifier['op'], value: number, source: string): Modifier => ({ stat: 'moveSpeed', op, value, source });

/** Two heroes 10 apart on y, both walking +x for one second; B gets `mods`. Returns [distA, distB]. */
function race(mods: readonly Modifier[], t: TestWorld = createTestWorld()): [number, number] {
  const a = t.spawn({ x: -10, y: -5 }, { owner: A });
  const b = t.spawn({ x: -10, y: 5 }, { owner: B });
  for (const m of mods) t.sim.stats.addModifier(b, m);
  t.step(); // stats phase applies the modifiers before anyone moves
  const a0 = t.pos(a).x;
  const b0 = t.pos(b).x;
  t.intent(A, { type: 'moveDir', dx: 1, dy: 0 });
  t.intent(B, { type: 'moveDir', dx: 1, dy: 0 });
  t.step(TICKS); // intents are ingested and applied on the first of these ticks
  return [t.pos(a).x - a0, t.pos(b).x - b0];
}

function maxOverlap(t: TestWorld, ids: readonly EntityId[]): number {
  let worst = 0;
  for (let i = 0; i < ids.length; i++) {
    const a = t.sim.world.getOrThrow(ids[i]!, Position);
    const ra = t.sim.world.getOrThrow(ids[i]!, Collider).radius;
    for (let j = i + 1; j < ids.length; j++) {
      const b = t.sim.world.getOrThrow(ids[j]!, Position);
      const rb = t.sim.world.getOrThrow(ids[j]!, Collider).radius;
      worst = Math.max(worst, ra + rb - Math.hypot(a.x - b.x, a.y - b.y));
    }
  }
  return worst;
}

describe('movement uses computed moveSpeed', () => {
  it('%add haste scales distance', () => {
    const [da, db] = race([mod('pctAdd', 0.2, 'haste:1')]);
    expect(da).toBeCloseTo(5, 1);
    expect(db / da).toBeCloseTo(1.2, 2);
  });

  it('%mul surges compound', () => {
    const [da, db] = race([mod('pctMul', 0.2, 'surge:1'), mod('pctMul', 0.2, 'surge:2')]);
    expect(db / da).toBeCloseTo(1.44, 2);
  });

  it('slowed walker falls behind', () => {
    const t = createTestWorld({ units: [WALKER] });
    const a = t.sim.spawnUnit(WALKER.id, { at: { x: -10, y: -5 }, zone: 'arena', team: 'enemies' });
    const b = t.sim.spawnUnit(WALKER.id, { at: { x: -10, y: 5 }, zone: 'arena', team: 'enemies' });
    t.sim.stats.addModifier(b, mod('pctMul', -0.3, 'slow:1'));
    t.step();
    const a0 = t.pos(a).x;
    const b0 = t.pos(b).x;
    t.sim.services.ai.push(a, { type: 'moveDir', dx: 1, dy: 0 });
    t.sim.services.ai.push(b, { type: 'moveDir', dx: 1, dy: 0 });
    t.step(TICKS);
    const da = t.pos(a).x - a0;
    expect(da).toBeCloseTo(4, 1);
    expect((t.pos(b).x - b0) / da).toBeCloseTo(0.7, 2);
  });

  it('removing the modifier restores speed', () => {
    const t = createTestWorld();
    race([mod('pctAdd', 0.5, 'haste:1')], t);
    const [b] = [...t.sim.world.query(Position).entities].filter((e) => t.sim.stats.modifiers(e).length > 0);
    expect(t.sim.stats.removeBySource(b!, 'haste:1')).toBe(1);
    t.step();
    expect(t.sim.stats.get(b!, 'moveSpeed')).toBe(5);
    const b0 = t.pos(b!).x;
    t.step(TICKS);
    expect(t.pos(b!).x - b0).toBeCloseTo(5, 1);
  });

  it('stacked surges clamp at 9 and bound the reach', () => {
    const t = createTestWorld();
    const mods = [1, 2, 3, 4, 5].map((n) => mod('pctMul', 0.2, `surge:${n}`));
    const [, db] = race(mods, t);
    const fast = [...t.sim.world.query(Position).entities].find((e) => t.sim.stats.modifiers(e).length === 5)!;
    expect(t.sim.stats.get(fast, 'moveSpeed')).toBe(9);
    expect(t.sim.stats.maxMoveSpeed()).toBe(9);
    expect(db).toBeCloseTo(9, 1);
  });

  it('no overlap with a hasted crowd', () => {
    const t = createTestWorld();
    const ids: EntityId[] = [];
    for (let c = 0; c < 3; c++) {
      for (let r = 0; r < 5; r++) {
        const y = (r - 2) * 1.1;
        const left = `l${c}_${r}` as PlayerId;
        const right = `r${c}_${r}` as PlayerId;
        const l = t.spawn({ x: -9 - c * 1.6, y }, { owner: left });
        const rr = t.spawn({ x: 9 + c * 1.6, y }, { owner: right });
        t.sim.stats.addModifier(l, mod('pctAdd', 0.5, 'haste'));
        ids.push(l, rr);
        t.intent(left, { type: 'moveTo', x: 9 + c * 1.6, y });
        t.intent(right, { type: 'moveTo', x: -9 - c * 1.6, y });
      }
    }
    for (let k = 0; k < 200; k++) {
      t.step();
      expect(maxOverlap(t, ids)).toBeLessThanOrEqual(1e-6);
    }
  });
});

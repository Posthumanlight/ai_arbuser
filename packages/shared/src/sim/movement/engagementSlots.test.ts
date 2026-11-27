import { describe, expect, it } from 'vitest';
import { SLOT_TUNING } from '../../data/movement';
import { createTestWorld } from '../../testing/createTestWorld';
import { EngagementSlots } from './engagementSlots';

describe('EngagementSlots', () => {
  it('claims are exclusive and stable, waiting attackers use an outer ring, release frees the slot', () => {
    const t = createTestWorld();
    const w = t.sim.world;
    const target = t.spawn({ x: 0, y: 0 });
    const slots = new EngagementSlots(SLOT_TUNING);
    // Hero r 0.5 + attacker r 0.5: ring 0 capacity follows from the ring geometry (7 at the spec gap of 0.2).
    const ringRadius = 1 + SLOT_TUNING.gap;
    const capacity = Math.floor(Math.PI / Math.asin(0.5 / ringRadius));
    const as = Array.from({ length: capacity }, (_, i) => {
      const a = ((i + 0.1) / capacity) * Math.PI * 2;
      return t.spawn({ x: Math.cos(a) * 1.3, y: Math.sin(a) * 1.3 });
    });
    const first = as.map((a) => {
      expect(slots.claim(target, a, 0.5, w)).toBe(0);
      return { ...slots.slot };
    });
    expect(new Set(first.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`)).size).toBe(capacity);
    expect(slots.claim(target, as[0]!, 0.5, w)).toBe(0);
    expect(slots.slot).toEqual(first[0]);
    const extra = t.spawn({ x: 8, y: 8 });
    expect(slots.claim(target, extra, 0.5, w)).toBe(1);
    expect(Math.hypot(slots.slot.x, slots.slot.y)).toBeGreaterThan(Math.hypot(first[0]!.x, first[0]!.y) + 0.5);
    slots.release(as[3]!);
    expect(slots.claim(target, extra, 0.5, w)).toBe(0);
    expect(slots.slot).toEqual(first[3]);
  });
});

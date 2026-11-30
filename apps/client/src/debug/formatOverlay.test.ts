import { describe, expect, it } from 'vitest';
import { formatOverlay } from './formatOverlay';

describe('formatOverlay', () => {
  it('renders fps/tick/units, then draws/KB/s/move, then team level, then status', () => {
    const text = formatOverlay({ fps: 59.6, tick: 12, entities: 7, status: 'connected', drawCalls: 4, bytesPerSecond: 2560, movementMs: 1.234, level: 2, xp: 50, xpToNext: 220 });
    expect(text).toBe('fps 60  tick 12  units 7\ndraws 4  KB/s 2.5  move 1.23 ms\nteam Lv 2  xp 50/220\nconnected');
  });

  it('formatOverlay shows team level', () => {
    const text = formatOverlay({ fps: 60, tick: 1, entities: 1, status: '', drawCalls: 8, bytesPerSecond: 0, movementMs: 0, level: 2, xp: 50, xpToNext: 220 });
    expect(text).toContain('Lv 2  xp 50/220');
  });
});

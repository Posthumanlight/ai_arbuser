import { describe, expect, it } from 'vitest';
import { LOBBY_SLOTS, Lobby } from './lobby';

describe('Lobby (pure)', () => {
  it('12 slots, 3 per team; the first joiner is host', () => {
    const l = new Lobby();
    expect(LOBBY_SLOTS).toBe(12);
    l.join('a');
    l.join('b');
    expect(l.host()).toBe('a');
    expect(l.view()).toEqual({ slots: Array<string>(12).fill(''), host: 'a' });
  });

  it('a free slot can be taken; a taken one cannot; re-picking moves you', () => {
    const l = new Lobby();
    l.join('a');
    l.join('b');
    expect(l.pick('a', 0)).toBe(true);
    expect(l.pick('b', 0)).toBe(false);
    expect(l.pick('a', 4)).toBe(true);
    expect(l.view().slots[0]).toBe('');
    expect(l.view().slots[4]).toBe('a');
    expect(l.pick('b', 12)).toBe(false);
    expect(l.pick('b', -1)).toBe(false);
    expect(l.pick('stranger', 1)).toBe(false);
  });

  it('rosters group slot holders by team (slot / 3); players without a slot are left out', () => {
    const l = new Lobby();
    for (const id of ['a', 'b', 'c', 'd']) l.join(id);
    l.pick('a', 0);
    l.pick('b', 2);
    l.pick('c', 3);
    expect(l.rosters()).toEqual({ team1: ['a', 'b'], team2: ['c'] });
  });

  it('only the host can start, and only once someone has a slot; one player is enough', () => {
    const l = new Lobby();
    l.join('a');
    l.join('b');
    expect(l.canStart('a')).toBe(false);
    l.pick('b', 5);
    expect(l.canStart('b')).toBe(false);
    expect(l.canStart('a')).toBe(true);
  });

  it('when the host leaves, the next joiner becomes host and the slot frees', () => {
    const l = new Lobby();
    l.join('a');
    l.join('b');
    l.join('c');
    l.pick('a', 0);
    l.leave('a');
    expect(l.host()).toBe('b');
    expect(l.view().slots[0]).toBe('');
    l.leave('b');
    l.leave('c');
    expect(l.host()).toBeNull();
  });

  it('isFull when all 12 slots are taken', () => {
    const l = new Lobby();
    for (let i = 0; i < 12; i++) {
      l.join(`p${i}`);
      l.pick(`p${i}`, i);
    }
    expect(l.isFull()).toBe(true);
  });
});

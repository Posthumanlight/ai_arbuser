import { describe, expect, it } from 'vitest';
import { LOBBY_SLOTS, Lobby, parseHero } from './lobby';

const HEROES = ['unit.dummy', 'unit.innae'];
const DEFAULT = 'unit.dummy';

describe('Lobby (pure)', () => {
  it('12 slots, 3 per team; the first joiner is host', () => {
    const l = new Lobby(HEROES, DEFAULT);
    expect(LOBBY_SLOTS).toBe(12);
    l.join('a');
    l.join('b');
    expect(l.host()).toBe('a');
    expect(l.view()).toEqual({ slots: Array<string>(12).fill(''), heroes: Array<string>(12).fill(''), host: 'a' });
  });

  it('a free slot can be taken; a taken one cannot; re-picking moves you', () => {
    const l = new Lobby(HEROES, DEFAULT);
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
    const l = new Lobby(HEROES, DEFAULT);
    for (const id of ['a', 'b', 'c', 'd']) l.join(id);
    l.pick('a', 0);
    l.pick('b', 2);
    l.pick('c', 3);
    expect(l.rosters()).toEqual({
      team1: [{ player: 'a', heroId: DEFAULT }, { player: 'b', heroId: DEFAULT }],
      team2: [{ player: 'c', heroId: DEFAULT }],
    });
  });

  it('only the host can start, and only once someone has a slot; one player is enough', () => {
    const l = new Lobby(HEROES, DEFAULT);
    l.join('a');
    l.join('b');
    expect(l.canStart('a')).toBe(false);
    l.pick('b', 5);
    expect(l.canStart('b')).toBe(false);
    expect(l.canStart('a')).toBe(true);
  });

  it('when the host leaves, the next joiner becomes host and the slot frees', () => {
    const l = new Lobby(HEROES, DEFAULT);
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
    const l = new Lobby(HEROES, DEFAULT);
    for (let i = 0; i < 12; i++) {
      l.join(`p${i}`);
      l.pick(`p${i}`, i);
    }
    expect(l.isFull()).toBe(true);
  });
});

describe('Lobby hero select', () => {
  it('a hero is set per player, defaults to the default hero, and shows per slot', () => {
    const l = new Lobby(HEROES, DEFAULT);
    l.join('a');
    l.join('b');
    l.pick('a', 0);
    l.pick('b', 4);
    expect(l.view().heroes[0]).toBe(DEFAULT);
    expect(l.setHero('b', 'unit.innae')).toBe(true);
    expect(l.view().heroes[4]).toBe('unit.innae');
    expect(l.view().heroes[0]).toBe(DEFAULT);
    expect(l.view().heroes[1]).toBe('');
  });

  it('duplicates are allowed, and the hero follows the player to a new slot', () => {
    const l = new Lobby(HEROES, DEFAULT);
    l.join('a');
    l.join('b');
    l.pick('a', 0);
    l.pick('b', 1);
    l.setHero('a', 'unit.innae');
    l.setHero('b', 'unit.innae');
    l.pick('a', 7);
    expect(l.view().heroes[7]).toBe('unit.innae');
    expect(l.view().heroes[1]).toBe('unit.innae');
    expect(l.view().heroes[0]).toBe('');
  });

  it('an unknown hero or a stranger is refused and nothing changes', () => {
    const l = new Lobby(HEROES, DEFAULT);
    l.join('a');
    l.pick('a', 0);
    expect(l.setHero('a', 'unit.nope')).toBe(false);
    expect(l.setHero('a', 'unit.chaser')).toBe(false);
    expect(l.setHero('stranger', 'unit.innae')).toBe(false);
    expect(l.view().heroes[0]).toBe(DEFAULT);
  });

  it('a hero picked before a slot is kept; rosters carry each hero', () => {
    const l = new Lobby(HEROES, DEFAULT);
    l.join('a');
    l.join('b');
    l.setHero('a', 'unit.innae');
    l.pick('a', 0);
    l.pick('b', 1);
    expect(l.rosters()).toEqual({ team1: [{ player: 'a', heroId: 'unit.innae' }, { player: 'b', heroId: DEFAULT }] });
  });

  it('parseHero accepts { heroId: string } only', () => {
    expect(parseHero({ heroId: 'unit.innae' })).toBe('unit.innae');
    for (const bad of [null, 5, 'unit.innae', {}, { heroId: 5 }, { heroId: '' }, { heroId: 'x'.repeat(200) }]) expect(parseHero(bad)).toBeNull();
  });
});

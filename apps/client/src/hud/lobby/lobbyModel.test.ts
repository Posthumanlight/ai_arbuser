import { describe, expect, it } from 'vitest';
import { DEFAULT_HERO_ID, HERO_DEFS } from '@arena/shared';
import { activeTeamsOf, lobbyView } from './lobbyModel';

const slots = (taken: Record<number, string>) => Array.from({ length: 12 }, (_, i) => taken[i] ?? '');

describe('lobbyView', () => {
  it('4 teams of 3 slots, with occupants, my slot and the free ones', () => {
    const v = lobbyView({ slots: slots({ 0: 'me', 4: 'bob' }), host: 'me', phase: 'waiting' }, 'me');
    expect(v.teams.map((t) => t.team)).toEqual(['team1', 'team2', 'team3', 'team4']);
    expect(v.teams[0]!.slots[0]).toMatchObject({ slot: 0, occupant: 'me', mine: true, free: false });
    expect(v.teams[1]!.slots[1]).toMatchObject({ slot: 4, occupant: 'bob', mine: false, free: false });
    expect(v.teams[3]!.slots[2]).toMatchObject({ slot: 11, occupant: null, mine: false, free: true, hero: null });
    expect(v.mySlot).toBe(0);
    expect(v.isHost).toBe(true);
    expect(v.canStart).toBe(true);
    expect(v.open).toBe(true);
  });

  it('a non-host cannot start; nobody can start before anyone has a slot', () => {
    expect(lobbyView({ slots: slots({ 0: 'host' }), host: 'host', phase: 'waiting' }, 'me')).toMatchObject({ isHost: false, canStart: false, mySlot: null });
    expect(lobbyView({ slots: slots({}), host: 'me', phase: 'waiting' }, 'me').canStart).toBe(false);
  });

  it('the lobby closes once the match is playing (or in a sandbox), and before any state', () => {
    expect(lobbyView({ slots: slots({ 0: 'me' }), host: 'me', phase: 'playing' }, 'me').open).toBe(false);
    expect(lobbyView({ slots: slots({}), host: '', phase: 'sandbox' }, 'me').open).toBe(false);
    expect(lobbyView(null, 'me').open).toBe(false);
  });

  it('activeTeamsOf: teams with at least one slot holder', () => {
    expect(activeTeamsOf(slots({ 1: 'a', 9: 'b' }))).toEqual(['team1', 'team4']);
  });

  it('each held slot shows its hero name (from lobby:state heroes; an older state without heroes shows the default)', () => {
    const heroes = Array.from({ length: 12 }, (_, i) => (i === 0 ? 'unit.innae' : i === 4 ? DEFAULT_HERO_ID : ''));
    const v = lobbyView({ slots: slots({ 0: 'me', 4: 'bob' }), heroes, host: 'me', phase: 'waiting' }, 'me');
    expect(v.teams[0]!.slots[0]!.hero).toBe('Innae');
    expect(v.teams[1]!.slots[1]!.hero).toBe(HERO_DEFS.find((h) => h.id === DEFAULT_HERO_ID)!.name);
    expect(v.teams[0]!.slots[1]!.hero).toBeNull(); // free
    expect(lobbyView({ slots: slots({ 0: 'me' }), host: 'me', phase: 'waiting' }, 'me').teams[0]!.slots[0]!.hero).toBe(HERO_DEFS.find((h) => h.id === DEFAULT_HERO_ID)!.name);
  });

  it('the hero picker lists every selectable hero by name, mine highlighted (the hero of my slot, else my last pick, else the default)', () => {
    const heroes = Array.from({ length: 12 }, (_, i) => (i === 2 ? 'unit.innae' : ''));
    const v = lobbyView({ slots: slots({ 2: 'me' }), heroes, host: 'x', phase: 'waiting' }, 'me');
    expect(v.heroes.map((h) => h.id)).toEqual(HERO_DEFS.filter((h) => h.selectable).map((h) => h.id));
    expect(v.heroes.find((h) => h.id === 'unit.innae')).toEqual({ id: 'unit.innae', name: 'Innae', mine: true });
    expect(v.heroes.filter((h) => h.mine)).toHaveLength(1);
    // No slot yet: the local pick (the server keeps it for when I take one), else the default.
    expect(lobbyView({ slots: slots({}), heroes: slots({}), host: 'x', phase: 'waiting' }, 'me', 'unit.innae').heroes.find((h) => h.mine)!.id).toBe('unit.innae');
    expect(lobbyView({ slots: slots({}), heroes: slots({}), host: 'x', phase: 'waiting' }, 'me').heroes.find((h) => h.mine)!.id).toBe(DEFAULT_HERO_ID);
    for (const h of v.heroes) expect(h.name.length).toBeGreaterThan(0);
  });
});

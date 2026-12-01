import { describe, expect, it } from 'vitest';
import { activeTeamsOf, lobbyView } from './lobbyModel';

const slots = (taken: Record<number, string>) => Array.from({ length: 12 }, (_, i) => taken[i] ?? '');

describe('lobbyView', () => {
  it('4 teams of 3 slots, with occupants, my slot and the free ones', () => {
    const v = lobbyView({ slots: slots({ 0: 'me', 4: 'bob' }), host: 'me', phase: 'waiting' }, 'me');
    expect(v.teams.map((t) => t.team)).toEqual(['team1', 'team2', 'team3', 'team4']);
    expect(v.teams[0]!.slots[0]).toEqual({ slot: 0, occupant: 'me', mine: true, free: false });
    expect(v.teams[1]!.slots[1]).toEqual({ slot: 4, occupant: 'bob', mine: false, free: false });
    expect(v.teams[3]!.slots[2]).toEqual({ slot: 11, occupant: null, mine: false, free: true });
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
});

import { describe, expect, it } from 'vitest';
import { matchView, type MatchMirror } from './matchModel';

type Comp = Record<string, unknown>;
function mirror(entities: Record<string, Comp>, own?: string): MatchMirror {
  const map = new Map(Object.entries(entities).map(([id, components]) => [id, { components }]));
  return { entities: map, ownEntity: () => (own ? map.get(own) : undefined) };
}
const team = (t: string, level: number, total: number, outcome = 'fighting', alive = 0, place = 0) => ({
  teamProgress: { team: t, xp: 10, level, xpToNext: 160 },
  teamWave: { outcome, alive },
  teamScore: { total, place },
});

describe('matchView', () => {
  it('phase, round of 12, countdown from phaseEndsAt and the tick', () => {
    const m = mirror({ m: { matchState: { phase: 'wave', round: 3, phaseEndsAt: 400 } } });
    const v = matchView(m, 'me', ['team1'], 340);
    expect(v).toMatchObject({ phase: 'wave', round: 3, rounds: 12 });
    expect(v.secondsLeft).toBeCloseTo(3);
  });

  it('own team, level and XP from its TeamProgress; dead from the own hero', () => {
    const m = mirror({ a: team('team1', 2, 0), b: team('team2', 5, 0), me: { team: { team: 'team2' }, dead: { respawnAt: 0 } } }, 'me');
    const v = matchView(m, 'me', ['team1', 'team2'], 0);
    expect(v).toMatchObject({ ownTeam: 'team2', level: 5, xp: 10, xpToNext: 160, dead: true });
  });

  it('standings: active teams only, best score first, with outcome, creeps left and mine', () => {
    const m = mirror({ a: team('team1', 1, 40, 'cleared'), b: team('team2', 1, 90, 'fighting', 7), c: team('team3', 1, 0, 'idle'), me: { team: { team: 'team1' } } }, 'me');
    const v = matchView(m, 'me', ['team1', 'team2'], 0);
    expect(v.standings).toEqual([
      { team: 'team2', total: 90, outcome: 'fighting', alive: 7, mine: false },
      { team: 'team1', total: 40, outcome: 'cleared', alive: 0, mine: true },
    ]);
    expect(v.placings).toBeNull();
  });

  it('placings at the end, by synced place', () => {
    const m = mirror({ m: { matchState: { phase: 'end', round: 12, phaseEndsAt: 0 } }, a: team('team1', 1, 40, 'cleared', 0, 2), b: team('team2', 1, 90, 'cleared', 0, 1) });
    expect(matchView(m, 'me', ['team1', 'team2'], 0).placings).toEqual(['team2', 'team1']);
  });

  it('before any match state: sandbox defaults', () => {
    expect(matchView(mirror({}), 'me', [], 0)).toMatchObject({ phase: 'sandbox', round: 0, secondsLeft: 0, standings: [] });
  });
});

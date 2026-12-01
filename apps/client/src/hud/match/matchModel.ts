import { ROUNDS, TICK_RATE, type HeroTeamId } from '@arena/shared';

/** The part of the StateMirror the match HUD reads (ISP). */
export interface MatchMirror {
  readonly entities: ReadonlyMap<string, { readonly components: Record<string, unknown> }>;
  ownEntity(sessionId: string): { readonly components: Record<string, unknown> } | undefined;
}

export interface Standing {
  readonly team: HeroTeamId;
  readonly total: number;
  readonly outcome: string;
  readonly alive: number;
  readonly mine: boolean;
}

export interface MatchView {
  readonly phase: string;
  readonly round: number;
  readonly rounds: number;
  readonly secondsLeft: number;
  readonly ownTeam: string | null;
  readonly level: number;
  readonly xp: number;
  readonly xpToNext: number;
  readonly dead: boolean;
  /** Active teams, best score first. */
  readonly standings: readonly Standing[];
  /** Final placings (best first) once the match has ended, else null. */
  readonly placings: readonly HeroTeamId[] | null;
}

interface TeamEntity {
  progress: { team?: string; xp?: number; level?: number; xpToNext?: number };
  wave: { outcome?: string; alive?: number };
  score: { total?: number; place?: number };
}

/**
 * Pure match HUD model from the mirror (match-flow.md): the global phase, round and countdown (MatchState),
 * the own team's level (its TeamProgress), and the standings of the active teams (TeamScore / TeamWave on
 * each team entity). Ranking by the synced total; the server's placings (TeamScore.place) at the end.
 */
export function matchView(mirror: MatchMirror, sessionId: string, active: readonly HeroTeamId[], tick: number): MatchView {
  let state: { phase?: string; round?: number; phaseEndsAt?: number } = {};
  const teams = new Map<string, TeamEntity>();
  for (const me of mirror.entities.values()) {
    const c = me.components;
    if (c.matchState) state = c.matchState as typeof state;
    const progress = c.teamProgress as TeamEntity['progress'] | undefined;
    if (progress?.team) {
      teams.set(progress.team, { progress, wave: (c.teamWave ?? {}) as TeamEntity['wave'], score: (c.teamScore ?? {}) as TeamEntity['score'] });
    }
  }
  const own = mirror.ownEntity(sessionId)?.components;
  const ownTeam = (own?.team as { team?: string } | undefined)?.team ?? null;
  const mineT = ownTeam !== null ? teams.get(ownTeam) : undefined;
  const standings = active
    .map((team) => {
      const t = teams.get(team);
      return { team, total: t?.score.total ?? 0, outcome: t?.wave.outcome ?? 'idle', alive: t?.wave.alive ?? 0, mine: team === ownTeam };
    })
    .sort((a, b) => b.total - a.total);
  const phase = state.phase ?? 'sandbox';
  const placed = active.filter((t) => (teams.get(t)?.score.place ?? 0) > 0);
  const placings = phase === 'end' ? [...placed].sort((a, b) => teams.get(a)!.score.place! - teams.get(b)!.score.place!) : null;
  const endsAt = state.phaseEndsAt ?? 0;
  return {
    phase,
    round: state.round ?? 0,
    rounds: ROUNDS.length,
    secondsLeft: endsAt > 0 ? Math.max(0, (endsAt - tick) / TICK_RATE) : 0,
    ownTeam,
    level: mineT?.progress.level ?? 1,
    xp: mineT?.progress.xp ?? 0,
    xpToNext: mineT?.progress.xpToNext ?? 0,
    dead: own?.dead !== undefined,
    standings,
    placings,
  };
}

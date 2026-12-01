import { HERO_TEAMS, type HeroTeamId } from '../../data/teams';

export interface TeamStanding {
  readonly team: HeroTeamId;
  readonly total: number;
  readonly level: number;
  /** Tick of the team's last round clear (0 = never). */
  readonly lastClearAt: number;
}

/**
 * Final placings (match-flow.md#winning-team-score-race), best first: higher team score, then higher team level,
 * then the earlier last clear (a team that never cleared ranks after one that did), then team order.
 * Pure: the server ranks with it, and the client can rank the same synced numbers.
 */
export function rankTeams(teams: readonly TeamStanding[]): HeroTeamId[] {
  const lastClear = (t: TeamStanding) => (t.lastClearAt > 0 ? t.lastClearAt : Number.POSITIVE_INFINITY);
  return [...teams]
    .sort((a, b) => b.total - a.total || b.level - a.level || lastClear(a) - lastClear(b) || HERO_TEAMS.indexOf(a.team) - HERO_TEAMS.indexOf(b.team))
    .map((t) => t.team);
}

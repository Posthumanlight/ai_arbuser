import type { ZoneId } from './maps/types';

/** The four player teams of a match (ADR 0013). Order = slot order and arena order. */
export const HERO_TEAMS = ['team1', 'team2', 'team3', 'team4'] as const;
export type HeroTeamId = (typeof HERO_TEAMS)[number];

/** The hero every player gets until hero select exists (M6). */
export const DEFAULT_HERO_ID = 'unit.dummy';

/** Players per team. */
export const TEAM_SIZE = 3;

/** Each team's own arena zone in MATCH_MAP: `team3` → `arena3`. */
export function teamArena(team: HeroTeamId): ZoneId {
  return `arena${team.slice(4)}`;
}

/** True for a player team (not creeps or neutrals). */
export function isHeroTeam(team: string): team is HeroTeamId {
  return (HERO_TEAMS as readonly string[]).includes(team);
}

import type { EntityId, World } from '../../ecs';
import { xpToNext } from '../../data/progression';
import { isHeroTeam, type HeroTeamId } from '../../data/teams';
import { Team, UnitKind } from '../components/core';
import type { EventSink } from '../events';
import type { LevelSource, StatService } from '../stats/statService';
import { TeamProgress } from './teamProgress';

/**
 * Team XP and the uncapped team level, **one per team** (ADR 0008 as amended by ADR 0013). The single entry
 * point for XP: a level-up marks that team's heroes' stats dirty (growth × (level − 1)) and emits
 * `teamLevelUp { team, level }`. It is also the LevelSource: a hero's level is its team's level.
 */
export class ProgressService implements LevelSource {
  constructor(
    private readonly world: World,
    private readonly events: EventSink,
    private readonly stats: StatService,
    private readonly teams: ReadonlyMap<HeroTeamId, EntityId>,
  ) {}

  /** The entity holding a team's state (progress; match wave and score later). */
  teamEntity(team: HeroTeamId): EntityId {
    const e = this.teams.get(team);
    if (e === undefined) throw new Error(`no team entity for ${team}`);
    return e;
  }

  teamLevel(team: HeroTeamId): number {
    return this.progress(team).level;
  }

  /** A hero's level is its team's level; every other unit is level 1. */
  levelOf(e: EntityId): number {
    if (this.world.get(e, UnitKind)?.kind !== 'hero') return 1;
    const team = this.world.get(e, Team)?.team;
    return team !== undefined && isHeroTeam(team) ? this.teamLevel(team) : 1;
  }

  /** XP still missing for the team's next level. */
  xpToLevelUp(team: HeroTeamId): number {
    const p = this.progress(team);
    return p.xpToNext - p.xp;
  }

  grantTeamXp(team: HeroTeamId, amount: number): void {
    if (!(amount > 0)) return;
    const p = this.progress(team);
    p.xp += amount;
    let gained = false;
    while (p.xp >= p.xpToNext) {
      p.xp -= p.xpToNext;
      p.level += 1;
      p.xpToNext = xpToNext(p.level);
      gained = true;
      this.events.emit({ type: 'teamLevelUp', team, level: p.level });
    }
    if (gained) this.stats.markHeroesDirty(team);
  }

  private progress(team: HeroTeamId): { xp: number; level: number; xpToNext: number } {
    return this.world.getOrThrow(this.teamEntity(team), TeamProgress);
  }
}

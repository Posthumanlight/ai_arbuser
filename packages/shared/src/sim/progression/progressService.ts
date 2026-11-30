import type { EntityId, World } from '../../ecs';
import { xpToNext } from '../../data/progression';
import type { EventSink } from '../events';
import type { LevelSource, StatService } from '../stats/statService';
import { TeamProgress } from './teamProgress';

/**
 * Team XP and the shared, uncapped team level (ADR 0008). The single entry point for XP:
 * a level-up marks every hero's stats dirty (growth × (level − 1)) and emits `teamLevelUp`.
 */
export class ProgressService implements LevelSource {
  constructor(
    private readonly world: World,
    private readonly events: EventSink,
    private readonly stats: StatService,
    private readonly matchEntity: EntityId,
  ) {}

  teamLevel(): number {
    return this.progress().level;
  }

  /** XP still missing for the next level. */
  xpToLevelUp(): number {
    const p = this.progress();
    return p.xpToNext - p.xp;
  }

  grantTeamXp(amount: number): void {
    if (!(amount > 0)) return;
    const p = this.progress();
    p.xp += amount;
    let gained = false;
    while (p.xp >= p.xpToNext) {
      p.xp -= p.xpToNext;
      p.level += 1;
      p.xpToNext = xpToNext(p.level);
      gained = true;
      this.events.emit({ type: 'teamLevelUp', level: p.level });
    }
    if (gained) this.stats.markHeroesDirty();
  }

  private progress(): { xp: number; level: number; xpToNext: number } {
    return this.world.getOrThrow(this.matchEntity, TeamProgress);
  }
}

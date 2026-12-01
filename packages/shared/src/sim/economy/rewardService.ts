import type { EntityId, World } from '../../ecs';
import type { DataRegistry } from '../../data/registry';
import { Team, UnitKind } from '../components/core';
import { isHeroTeam, type HeroTeamId } from '../../data/teams';
import { WAVES } from '../../data/waves';
import type { EventSink } from '../events';
import type { ProgressService } from '../progression/progressService';
import { Wallet } from './wallet';

/** Why gold was granted (goldGained). */
export type GoldReason = 'kill' | 'sell' | 'debug' | 'round';

/**
 * The single entry point for XP and gold (progression.md). Kill bounties, shop refunds and debug grants all
 * go through here, so every grant emits one observable event.
 */
export class RewardService {
  constructor(
    private readonly world: World,
    private readonly data: DataRegistry,
    private readonly progress: ProgressService,
    private readonly events: EventSink,
  ) {}

  grantTeamXp(team: HeroTeamId, amount: number): void {
    this.progress.grantTeamXp(team, amount);
  }

  /** Adds whole gold to a unit's wallet (no-op without one, or for a non-positive amount). */
  grantGold(unit: EntityId, amount: number, reason: GoldReason): void {
    const w = this.world.get(unit, Wallet);
    const n = Math.floor(amount);
    if (!w || !(n > 0)) return;
    w.gold += n;
    this.events.emit({ type: 'goldGained', unit, amount: n, reason });
  }

  /** A team cleared round `round`: gold to each of its heroes (dead or absent too), XP to the team (data/waves.ts). */
  roundClear(team: HeroTeamId, round: number): void {
    const rc = WAVES.roundClear;
    for (const e of this.world.query(UnitKind, Team).entities) {
      if (this.world.getOrThrow(e, UnitKind).kind === 'hero' && this.world.getOrThrow(e, Team).team === team) this.grantGold(e, rc.gold + rc.goldPerRound * round, 'round');
    }
    this.grantTeamXp(team, rc.xp + rc.xpPerRound * round);
  }

  /**
   * The victim's bounty: team XP when the killer is on a player team, and its gold to the killer's
   * wallet. A killer that left the world earns nothing (its team is unknown).
   */
  onKill(victim: EntityId, killer: EntityId | null): void {
    if (killer === null) return;
    const kind = this.world.get(victim, UnitKind);
    const bounty = kind ? this.data.unit(kind.defId).bounty : undefined;
    const team = this.world.get(killer, Team)?.team;
    if (!bounty || team === undefined || !isHeroTeam(team)) return;
    this.grantTeamXp(team, bounty.xp);
    if (bounty.gold) this.grantGold(killer, bounty.gold, 'kill');
  }
}

import type { EntityId, World } from '../../ecs';
import type { DataRegistry } from '../../data/registry';
import { Team, UnitKind } from '../components/core';
import type { EventSink } from '../events';
import type { ProgressService } from '../progression/progressService';
import { Wallet } from './wallet';

/** Why gold was granted (goldGained). */
export type GoldReason = 'kill' | 'sell' | 'debug';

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

  grantTeamXp(amount: number): void {
    this.progress.grantTeamXp(amount);
  }

  /** Adds whole gold to a unit's wallet (no-op without one, or for a non-positive amount). */
  grantGold(unit: EntityId, amount: number, reason: GoldReason): void {
    const w = this.world.get(unit, Wallet);
    const n = Math.floor(amount);
    if (!w || !(n > 0)) return;
    w.gold += n;
    this.events.emit({ type: 'goldGained', unit, amount: n, reason });
  }

  /**
   * The victim's bounty: team XP when the killer is on the heroes' team, and its gold to the killer's
   * wallet. A killer that left the world earns nothing (its team is unknown).
   */
  onKill(victim: EntityId, killer: EntityId | null): void {
    if (killer === null) return;
    const kind = this.world.get(victim, UnitKind);
    const bounty = kind ? this.data.unit(kind.defId).bounty : undefined;
    if (!bounty || this.world.get(killer, Team)?.team !== 'heroes') return;
    this.grantTeamXp(bounty.xp);
    if (bounty.gold) this.grantGold(killer, bounty.gold, 'kill');
  }
}

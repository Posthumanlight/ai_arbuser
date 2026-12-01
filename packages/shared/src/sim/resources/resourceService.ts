import type { EntityId, World } from '../../ecs';
import type { DataRegistry } from '../../data/registry';
import { HeroResource, UnitKind } from '../components/core';
import type { LevelSource, ReadonlyStats } from '../stats/statService';
import { evaluateResource } from './heroResource';

/**
 * The only writer of hero resources (ADR 0014): creates the component from the unit def, checks and pays
 * costs, regenerates (phase `stats`) and resets on revive. Units whose def declares no resource have none.
 */
export class ResourceService {
  constructor(
    private readonly world: World,
    private readonly data: DataRegistry,
    private readonly stats: ReadonlyStats,
    private readonly levels: LevelSource,
  ) {}

  private defOf(e: EntityId) {
    const kind = this.world.get(e, UnitKind);
    return kind ? this.data.unit(kind.defId).resource : undefined;
  }

  /** Adds the component when the unit's def declares a resource (spawn). */
  init(e: EntityId): void {
    const def = this.defOf(e);
    if (!def) return;
    const { max } = evaluateResource(def, this.levels.levelOf(e), (k) => this.stats.get(e, k));
    this.world.add(e, HeroResource, { id: def.id, cur: def.start === 'full' ? max : 0, max });
  }

  /** Back to the def's start value (revive). */
  reset(e: EntityId): void {
    const r = this.world.get(e, HeroResource);
    const def = this.defOf(e);
    if (!r || !def) return;
    r.max = evaluateResource(def, this.levels.levelOf(e), (k) => this.stats.get(e, k)).max;
    r.cur = def.start === 'full' ? r.max : 0;
  }

  canPay(e: EntityId, id: string, n: number): boolean {
    const r = this.world.get(e, HeroResource);
    return r !== undefined && r.id === id && r.cur >= n;
  }

  /** Deducts `n` of resource `id`; callers check `canPay` first (a no-op when the unit lacks it). */
  pay(e: EntityId, id: string, n: number): void {
    const r = this.world.get(e, HeroResource);
    if (r && r.id === id && n > 0) r.cur = Math.max(0, r.cur - n);
  }

  /** Re-evaluates every max (level and stats can change it) and regenerates `dt` seconds, never above max. */
  regen(dt: number): void {
    for (const e of this.world.query(HeroResource).entities) {
      const r = this.world.getOrThrow(e, HeroResource);
      const def = this.defOf(e);
      if (!def) continue;
      const v = evaluateResource(def, this.levels.levelOf(e), (k) => this.stats.get(e, k));
      r.max = v.max;
      r.cur = Math.min(v.max, r.cur + v.regen * dt);
    }
  }
}

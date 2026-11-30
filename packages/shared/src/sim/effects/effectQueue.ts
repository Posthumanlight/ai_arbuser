import type { EffectContext } from './context';
import type { EffectDef } from './types';

export interface EffectRequest {
  readonly effect: EffectDef;
  readonly ctx: EffectContext;
}

/**
 * FIFO of effect requests (abilities.md). Every producer (attacks, casts, projectiles, nested effects)
 * enqueues; EffectResolveSystem drains it in the `effects` phase. Requests enqueued while draining are
 * resolved in the same tick, behind the ones already waiting.
 */
export class EffectQueue {
  private items: EffectRequest[] = [];
  private head = 0;
  /** Requests resolved in the last drain. */
  resolved = 0;
  /** Requests dropped over the per-tick budget (cumulative). */
  dropped = 0;
  /** Requests skipped for exceeding the depth limit (cumulative). */
  depthSkipped = 0;

  enqueue(effect: EffectDef, ctx: EffectContext): void {
    this.items.push({ effect, ctx });
  }

  get pending(): number {
    return this.items.length - this.head;
  }

  /** Next request, or undefined when empty. */
  shift(): EffectRequest | undefined {
    const r = this.items[this.head];
    if (r === undefined) return undefined;
    this.head++;
    return r;
  }

  /** Drops everything still queued (counted in `dropped`) and resets the storage. */
  clear(countAsDropped: boolean): void {
    if (countAsDropped) this.dropped += this.pending;
    this.items.length = 0;
    this.head = 0;
  }
}

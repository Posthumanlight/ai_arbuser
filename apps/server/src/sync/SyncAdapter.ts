import type { Schema } from '@colyseus/schema';
import type { ComponentType, EntityId, WireType, World } from '@arena/shared';
import type { MatchStateLike, NetEntityLike, NetSchemas } from './buildNetSchemas';

type Writable = Record<string, unknown>;

/** Integer wire types: the sim keeps floats (hp regen), the wire keeps whole numbers. */
const INTEGER_WIRES: ReadonlySet<WireType> = new Set<WireType>(['u8', 'u16', 'u32']);

/**
 * Projects synced sim components into Colyseus state after each tick (ADR 0001).
 * Assigns only changed values, so Colyseus' delta encoding stays minimal.
 */
export class SyncAdapter {
  private readonly synced: readonly ComponentType<object>[];
  /** Per synced component: its field names, and which of them round to integers on the wire. */
  private readonly fields = new Map<string, { names: string[]; integer: boolean[] }>();
  private readonly seen = new Set<string>();
  private readonly stale: string[] = [];
  /**
   * Last raw value assigned per wire child. Quantized fields read back the dequantized value, so
   * comparing against the child would re-write them every tick.
   */
  private readonly lastWritten = new WeakMap<object, Writable>();

  constructor(
    private readonly world: World,
    components: readonly ComponentType<object>[],
    private readonly schemas: NetSchemas,
    private readonly state: MatchStateLike,
  ) {
    this.synced = components.filter((c) => c.sync);
    for (const c of this.synced) {
      const entries = Object.entries(c.sync!.fields) as [string, WireType][];
      this.fields.set(c.name, { names: entries.map(([f]) => f), integer: entries.map(([, w]) => INTEGER_WIRES.has(w)) });
    }
  }

  /** Returns the number of field writes performed (0 when nothing changed). */
  apply(tick: number): number {
    let writes = 0;
    if (this.state.tick !== tick) this.state.tick = tick;
    this.seen.clear();
    const entities = this.state.entities;

    for (const c of this.synced) {
      const Cls = this.schemas.components.get(c.name)!;
      const { names, integer } = this.fields.get(c.name)!;
      for (const e of this.world.query(c).entities) {
        const key = String(e);
        this.seen.add(key);
        let ne = entities.get(key) as (Schema & NetEntityLike) | undefined;
        if (!ne) {
          ne = new this.schemas.NetEntity() as Schema & NetEntityLike;
          entities.set(key, ne);
        }
        const neW = ne as unknown as Writable;
        let child = neW[c.name] as Writable | undefined;
        if (!child) {
          child = new Cls() as unknown as Writable;
          neW[c.name] = child;
          this.lastWritten.set(child, {});
        }
        let last = this.lastWritten.get(child);
        if (!last) {
          last = {};
          this.lastWritten.set(child, last);
        }
        const value = this.world.get(e, c) as Writable;
        for (let i = 0; i < names.length; i++) {
          const f = names[i]!;
          // Compare what goes on the wire: a fractional change that rounds to the same integer writes nothing.
          const v = integer[i] ? Math.round(value[f] as number) : value[f];
          if (last[f] !== v) {
            last[f] = v;
            child[f] = v;
            writes++;
          }
        }
      }
    }

    // Clear component children the entity no longer has; collect entities that are gone.
    this.stale.length = 0;
    entities.forEach((ne, key) => {
      if (!this.seen.has(key)) {
        this.stale.push(key);
        return;
      }
      const id = Number(key) as EntityId;
      const neW = ne as unknown as Writable;
      for (const c of this.synced) if (neW[c.name] !== undefined && !this.world.has(id, c)) neW[c.name] = undefined;
    });
    for (const key of this.stale) entities.delete(key);
    return writes;
  }
}

import type { EntityId, World } from '../../ecs';
import { Collider, Position } from '../components/core';
import { isActive } from '../combat/life';

const OFFSET = 32768;

/**
 * Uniform hash grid over unit positions. Rebuilt wholesale (cheap below ~500 units). It holds every active
 * unit, phasing ones included: it is also the targeting broadphase, and a phasing unit can still be
 * targeted. Collision skips phasing units in worldEnv.neighbours instead.
 */
export class SpatialHash {
  private readonly buckets = new Map<number, EntityId[]>();
  private readonly used: EntityId[][] = [];
  /** Largest collider radius seen in the last rebuild. */
  maxRadius = 0;

  constructor(private readonly bucketSize = 2) {}

  private key(bx: number, by: number): number {
    return (bx + OFFSET) * 65536 + (by + OFFSET);
  }

  rebuild(world: World): void {
    for (const list of this.used) list.length = 0;
    this.maxRadius = 0;
    for (const e of world.query(Position, Collider).entities) {
      if (!isActive(world, e)) continue; // dead heroes neither block nor get found
      const p = world.getOrThrow(e, Position);
      const r = world.getOrThrow(e, Collider).radius;
      if (r > this.maxRadius) this.maxRadius = r;
      const k = this.key(Math.floor(p.x / this.bucketSize), Math.floor(p.y / this.bucketSize));
      let list = this.buckets.get(k);
      if (!list) {
        list = [];
        this.buckets.set(k, list);
        this.used.push(list);
      }
      list.push(e);
    }
  }

  /** Candidates whose bucket overlaps the circle's bounding box (callers do the exact test). */
  queryCircle(x: number, y: number, r: number, out: EntityId[]): number {
    out.length = 0;
    const s = this.bucketSize;
    const x0 = Math.floor((x - r) / s);
    const x1 = Math.floor((x + r) / s);
    const y0 = Math.floor((y - r) / s);
    const y1 = Math.floor((y + r) / s);
    for (let bx = x0; bx <= x1; bx++) {
      for (let by = y0; by <= y1; by++) {
        const list = this.buckets.get(this.key(bx, by));
        if (list) for (const e of list) out.push(e);
      }
    }
    return out.length;
  }
}

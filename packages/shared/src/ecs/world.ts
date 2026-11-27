import type { ComponentType, EntityId, Query } from './types';

/** Sparse set: dense arrays in insertion order (swap-remove keeps it deterministic). */
class Store<T> {
  readonly dense: EntityId[] = [];
  readonly values: T[] = [];
  private readonly index = new Map<EntityId, number>();

  has(e: EntityId): boolean {
    return this.index.has(e);
  }

  get(e: EntityId): T | undefined {
    const i = this.index.get(e);
    return i === undefined ? undefined : this.values[i];
  }

  set(e: EntityId, v: T): void {
    const i = this.index.get(e);
    if (i !== undefined) {
      this.values[i] = v;
      return;
    }
    this.index.set(e, this.dense.length);
    this.dense.push(e);
    this.values.push(v);
  }

  delete(e: EntityId): boolean {
    const i = this.index.get(e);
    if (i === undefined) return false;
    const last = this.dense.length - 1;
    const lastEntity = this.dense[last]!;
    this.dense[i] = lastEntity;
    this.values[i] = this.values[last]!;
    this.index.set(lastEntity, i);
    this.dense.pop();
    this.values.pop();
    this.index.delete(e);
    return true;
  }
}

class CachedQuery implements Query {
  dirty = true;
  private cache: EntityId[] = [];

  constructor(
    readonly components: readonly ComponentType<unknown>[],
    private readonly stores: (c: ComponentType<unknown>) => Store<unknown>,
  ) {}

  get entities(): readonly EntityId[] {
    if (this.dirty) {
      this.rebuild();
      this.dirty = false;
    }
    return this.cache;
  }

  private rebuild(): void {
    const stores = this.components.map(this.stores);
    let smallest = stores[0]!;
    for (const s of stores) if (s.dense.length < smallest.dense.length) smallest = s;
    const out: EntityId[] = [];
    for (const e of smallest.dense) {
      if (stores.every((s) => s.has(e))) out.push(e);
    }
    this.cache = out;
  }
}

interface QueryNode {
  next: Map<ComponentType<unknown>, QueryNode>;
  query: CachedQuery | null;
}

type PendingOp =
  | { kind: 'add'; e: EntityId; c: ComponentType<unknown>; v: unknown }
  | { kind: 'remove'; e: EntityId; c: ComponentType<unknown> }
  | { kind: 'destroy'; e: EntityId };

/**
 * Minimal ECS world (ADR 0002). Structural changes (add/remove/destroy) are deferred until
 * flush(); field mutation of existing components is immediate.
 */
export class World {
  private nextId = 1;
  private readonly living = new Set<EntityId>();
  private readonly stores = new Map<ComponentType<unknown>, Store<unknown>>();
  private readonly queryRoot: QueryNode = { next: new Map(), query: null };
  private readonly allQueries: CachedQuery[] = [];
  private pending: PendingOp[] = [];

  create(): EntityId {
    const e = this.nextId++ as EntityId;
    this.living.add(e);
    return e;
  }

  destroy(e: EntityId): void {
    this.pending.push({ kind: 'destroy', e });
  }

  alive(e: EntityId): boolean {
    return this.living.has(e);
  }

  add<T>(e: EntityId, c: ComponentType<T>, v: T): void {
    this.pending.push({ kind: 'add', e, c: c as ComponentType<unknown>, v });
  }

  remove(e: EntityId, c: ComponentType<unknown>): void {
    this.pending.push({ kind: 'remove', e, c });
  }

  get<T>(e: EntityId, c: ComponentType<T>): T | undefined {
    return (this.stores.get(c as ComponentType<unknown>) as Store<T> | undefined)?.get(e);
  }

  getOrThrow<T>(e: EntityId, c: ComponentType<T>): T {
    const v = this.get(e, c);
    if (v === undefined) throw new Error(`Entity ${e} has no component '${c.name}'`);
    return v;
  }

  has(e: EntityId, c: ComponentType<unknown>): boolean {
    return this.stores.get(c)?.has(e) ?? false;
  }

  /**
   * Cached query handle. Looked up by component identity through a trie (no string keys, no
   * per-call allocation on a hit). Component order matters: (A, B) and (B, A) are distinct handles.
   */
  query(a: ComponentType<unknown>, b?: ComponentType<unknown>, c?: ComponentType<unknown>, d?: ComponentType<unknown>, e?: ComponentType<unknown>): Query {
    let node = this.queryRoot;
    node = this.child(node, a);
    if (b) node = this.child(node, b);
    if (c) node = this.child(node, c);
    if (d) node = this.child(node, d);
    if (e) node = this.child(node, e);
    if (!node.query) {
      const cs: ComponentType<unknown>[] = [a];
      for (const x of [b, c, d, e]) if (x) cs.push(x);
      node.query = new CachedQuery(cs, (comp) => this.store(comp));
      this.allQueries.push(node.query);
    }
    return node.query;
  }

  private child(node: QueryNode, c: ComponentType<unknown>): QueryNode {
    let n = node.next.get(c);
    if (!n) {
      n = { next: new Map(), query: null };
      node.next.set(c, n);
    }
    return n;
  }

  /** Apply deferred structural changes, in the order they were requested. */
  flush(): void {
    if (this.pending.length === 0) return;
    const ops = this.pending;
    this.pending = [];
    for (const op of ops) {
      switch (op.kind) {
        case 'add':
          if (!this.living.has(op.e)) break;
          this.store(op.c).set(op.e, op.v);
          this.invalidate(op.c);
          break;
        case 'remove':
          if (this.store(op.c).delete(op.e)) this.invalidate(op.c);
          break;
        case 'destroy':
          for (const [c, s] of this.stores) if (s.delete(op.e)) this.invalidate(c);
          this.living.delete(op.e);
          break;
      }
    }
  }

  private store(c: ComponentType<unknown>): Store<unknown> {
    let s = this.stores.get(c);
    if (!s) {
      s = new Store();
      this.stores.set(c, s);
    }
    return s;
  }

  private invalidate(c: ComponentType<unknown>): void {
    for (const q of this.allQueries) if (q.components.includes(c)) q.dirty = true;
  }
}

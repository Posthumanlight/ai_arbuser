/** Entity handle. Monotonic and never reused within a World. */
export type EntityId = number & { readonly __brand: 'EntityId' };

/** Wire encodings a synced component field can use (see docs/architecture/networking.md). */
export type WireType = 'f32' | 'u8' | 'u16' | 'u32' | 'str' | 'bool' | 'pos16' | 'angle8';

/** Declares which fields of a component are replicated to clients, and to whom. */
export interface SyncSpec<T> {
  readonly fields: { readonly [K in keyof T]?: WireType };
  readonly to?: 'all' | 'owner';
}

/** A component type: a name (stable, used by sync + client mirror) and an optional sync spec. */
export interface ComponentType<T> {
  readonly name: string;
  readonly sync?: SyncSpec<T>;
  /** Phantom field carrying T for inference. Never set at runtime. */
  readonly __t?: T;
}

export interface Query {
  /** Entities having every component of the query, in deterministic order. Do not mutate. */
  readonly entities: readonly EntityId[];
}

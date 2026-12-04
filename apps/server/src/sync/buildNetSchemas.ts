import { schema, t, type MapSchema, type Schema } from '@colyseus/schema';
import { POS_SYNC_RANGE, type AbilityCooldownsData, type ComponentType, type WireType } from '@arena/shared';

/** A synced component on the wire: plain fields only. */
export type NetComponentLike = Schema & Record<string, unknown>;

/** Client/server view of one entity: one optional child per synced component name. */
export interface NetEntityLike {
  [componentName: string]: (Record<string, unknown> & { [field: string]: unknown }) | undefined;
  position?: { x: number; y: number } & Record<string, unknown>;
  facing?: { angle: number } & Record<string, unknown>;
  collider?: { radius: number } & Record<string, unknown>;
  zone?: { zone: string } & Record<string, unknown>;
  owner?: { player: string } & Record<string, unknown>;
  unitKind?: { kind: string; defId: string } & Record<string, unknown>;
  visual?: { visualId: string } & Record<string, unknown>;
  team?: { team: string } & Record<string, unknown>;
  unitStats?: { maxHp: number; moveSpeed: number; attackRange: number } & Record<string, unknown>;
  dead?: { respawnAt: number } & Record<string, unknown>;
  ccFlags?: { targetable: boolean; phasing: boolean } & Record<string, unknown>;
  actionView?: { action: number; slot: number; seq: number; startTick: number; hitTick: number; style: number } & Record<string, unknown>;
  abilityCooldowns?: AbilityCooldownsData & Record<string, unknown>;
  projectileView?: { radius: number } & Record<string, unknown>;
  health?: { hp: number } & Record<string, unknown>;
  heroResource?: { id: string; cur: number; max: number } & Record<string, unknown>;
  wallet?: { gold: number } & Record<string, unknown>;
  inventory?: { s0: string; s1: string; s2: string; s3: string; s4: string; s5: string } & Record<string, unknown>;
  /** Only on the match singleton (no position). */
  teamProgress?: { xp: number; level: number; xpToNext: number } & Record<string, unknown>;
}

export interface MatchStateLike {
  tick: number;
  entities: MapSchema<Schema & NetEntityLike>;
}

type SchemaClass = new () => Schema;

export interface NetSchemas {
  readonly components: ReadonlyMap<string, SchemaClass>;
  readonly NetEntity: SchemaClass;
  readonly MatchState: SchemaClass;
}

/** World coordinates the `pos16` encoding covers (shared: the registry checks every zone fits). */
const POS_RANGE = POS_SYNC_RANGE;

const WIRE: Record<WireType, () => ReturnType<typeof t.float32>> = {
  f32: () => t.float32(),
  u8: () => t.uint8(),
  u16: () => t.uint16(),
  u32: () => t.uint32(),
  str: () => t.string() as never,
  bool: () => t.boolean() as never,
  pos16: () => t.quantized({ min: -POS_RANGE, max: POS_RANGE, bits: 16 }) as never,
  angle8: () => t.angle({ bits: 8 }) as never,
};

/**
 * Builds Colyseus Schema classes at runtime from the components' sync specs (ADR 0001).
 * Clients decode through Colyseus reflection, so no generated code exists on either side.
 */
export function buildNetSchemas(components: readonly ComponentType<object>[], o: { filtered?: boolean } = {}): NetSchemas {
  const classes = new Map<string, SchemaClass>();
  const entityFields: Record<string, unknown> = {};
  for (const c of components) {
    if (!c.sync) continue;
    const fields: Record<string, unknown> = {};
    for (const [field, wire] of Object.entries(c.sync.fields) as [string, WireType][]) fields[field] = WIRE[wire]();
    const cls = schema(fields as never, `C_${c.name}`) as unknown as SchemaClass;
    classes.set(c.name, cls);
    entityFields[c.name] = t.ref(cls as never).optional();
  }
  const NetEntity = schema(entityFields as never, 'NetEntity') as unknown as SchemaClass;
  // `filtered` (rooms): entities are filtered per client (StateView, ViewManager); only those added to a client's
  // view are sent. Unfiltered: everything goes to everyone (plain encoder tests).
  const entities = o.filtered ? t.map(NetEntity as never).view() : t.map(NetEntity as never);
  const MatchState = schema({ tick: t.uint32(), entities } as never, 'MatchState') as unknown as SchemaClass;
  return { components: classes, NetEntity, MatchState };
}

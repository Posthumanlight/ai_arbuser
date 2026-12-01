import { CHASER_UNIT, DEBUG_MAX_CHASERS, Position, TRAINING_POST_UNIT, PathState, UnitKind, Zone, type EntityId, type Simulation, type Vec2 } from '@arena/shared';

/** Payload of `debug:vizData`. Bounded: see the caps below. */
export interface VizData {
  path: Vec2[];
  flow: { x: number; y: number; dx: number; dy: number }[];
  slots: Vec2[];
  /** EMA of the server's sim step time in ms (movement dominates it in M2). */
  movementMs: number;
}

const FLOW_STEP = 2;
const MAX_FLOW = 400;
const MAX_SLOTS = 200;
const MAX_PATH = 64;
/** Chasers are scattered on a sunflower spiral so each spawn's free-spot search stays shallow. */
const SPAWN_SPREAD_RADIUS = 14;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** The sandbox arena: where debug tools act when the sender has no hero. */
const SANDBOX_ZONE = 'arena';

/** The zone the sender's hero stands in (debug tools act there), and its centre. */
function zoneOf(sim: Simulation, hero: EntityId | undefined): { zone: string; cx: number; cy: number } {
  const zone = (hero !== undefined ? sim.world.get(hero, Zone)?.zone : undefined) ?? SANDBOX_ZONE;
  const shape = sim.services.zones.get(zone);
  const c = shape?.kind === 'circle' ? { cx: shape.cx, cy: shape.cy } : shape ? { cx: shape.x + shape.w / 2, cy: shape.y + shape.h / 2 } : { cx: 0, cy: 0 };
  return { zone, ...c };
}

export const isDebugEnabled = (): boolean => process.env.ARENA_DEBUG === '1';

/** Validates a `debug:spawnChasers` payload: integer n in 1..DEBUG_MAX_CHASERS, else null. */
export function parseSpawnCount(raw: unknown): number | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const n = (raw as { n?: unknown }).n;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= DEBUG_MAX_CHASERS ? n : null;
}

/** Spawns `n` chasers spread over the sender's arena (not wave members: they never count toward a wave). */
export function spawnChasers(sim: Simulation, n: number, hero?: EntityId): void {
  const { zone, cx, cy } = zoneOf(sim, hero);
  for (let i = 0; i < n; i++) {
    const r = SPAWN_SPREAD_RADIUS * Math.sqrt((i + 0.5) / n);
    const at = { x: cx + Math.cos(i * GOLDEN_ANGLE) * r, y: cy + Math.sin(i * GOLDEN_ANGLE) * r };
    sim.spawnUnit(CHASER_UNIT.id, { at, zone, team: 'enemies' });
  }
}

/** Offsets (east of the hero) of the posts `debug:spawnPosts` places. */
const POST_OFFSETS = [4, 6];

/** Two still, harmless targets in a row east of `hero` (deterministic e2e targets). */
export function spawnPosts(sim: Simulation, hero: EntityId): EntityId[] {
  const p = sim.world.get(hero, Position);
  if (!p) return [];
  const { zone } = zoneOf(sim, hero);
  return POST_OFFSETS.map((dx) => sim.spawnUnit(TRAINING_POST_UNIT.id, { at: { x: p.x + dx, y: p.y }, zone, team: 'enemies' }));
}

export function clearChasers(sim: Simulation): void {
  const doomed: EntityId[] = [];
  for (const e of sim.world.query(UnitKind).entities) {
    const id = sim.world.getOrThrow(e, UnitKind).defId;
    if (id === CHASER_UNIT.id || id === TRAINING_POST_UNIT.id) doomed.push(e);
  }
  for (const e of doomed) sim.despawn(e);
}

/** Snapshot for one viewer's hero: remaining waypoints, a downsampled flow field, claimed slot positions. */
export function buildVizData(sim: Simulation, hero: EntityId | undefined, movementMs: number): VizData {
  const path: Vec2[] = [];
  const ps = hero === undefined ? undefined : sim.world.get(hero, PathState);
  if (ps) for (let i = ps.index; i < ps.points.length && path.length < MAX_PATH; i++) path.push({ x: ps.points[i]!.x, y: ps.points[i]!.y });

  const flow: VizData['flow'] = [];
  const vizZone = zoneOf(sim, hero).zone;
  const field = sim.services.flow.field(vizZone);
  const shape = sim.services.zones.get(vizZone);
  if (field && shape) {
    const [x0, y0, x1, y1] = shape.kind === 'circle' ? [shape.cx - shape.r, shape.cy - shape.r, shape.cx + shape.r, shape.cy + shape.r] : [shape.x, shape.y, shape.x + shape.w, shape.y + shape.h];
    const d: Vec2 = { x: 0, y: 0 };
    for (let y = y0; y <= y1 && flow.length < MAX_FLOW; y += FLOW_STEP) {
      for (let x = x0; x <= x1 && flow.length < MAX_FLOW; x += FLOW_STEP) {
        if (field.sample(x, y, d)) flow.push({ x, y, dx: d.x, dy: d.y });
      }
    }
  }

  const slots: Vec2[] = [];
  sim.services.slots.forEachClaimedSlot(sim.world, (x, y) => {
    if (slots.length < MAX_SLOTS) slots.push({ x, y });
  });
  return { path, flow, slots, movementMs };
}

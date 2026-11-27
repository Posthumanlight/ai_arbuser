import type { EntityId, World } from '../../ecs';
import type { SlotTuning } from '../../data/movement';
import type { Vec2 } from '../../math/vec2';
import { Collider, Position } from '../components/core';

interface Ring {
  readonly index: number;
  readonly radius: number;
  /** Radius of the lane an attacker walks around the target to reach a slot on the far side. */
  readonly lane: number;
  readonly count: number;
  /** Attacker per slot (-1 = free). */
  readonly owner: (EntityId | -1)[];
}

interface Claim {
  readonly target: EntityId;
  ring: number;
  slot: number;
}

/**
 * Melee attackers claim distinct slots on rings around a target so they spread out instead of piling
 * up (movement.md layer 4). Slots are stored as angles, so they follow the target for free.
 * Ring layout is fixed by the first claimant's radius (one attacker size per target is the v1 case).
 * Allocation-free once a target's rings exist: results go through the shared `slot` scratch vector.
 */
export class EngagementSlots {
  private readonly rings = new Map<EntityId, Ring[]>();
  private readonly claims = new Map<EntityId, Claim>();
  /** Dense key lists so purge can loop without iterators or closures. */
  private readonly attackers: EntityId[] = [];
  private readonly targets: EntityId[] = [];
  /** Position of the slot returned by the last `claim` (valid until the next call). */
  readonly slot: Vec2 = { x: 0, y: 0 };
  /** Where to walk now: the slot itself, or a lane point toward it when it lies on the far side of the target. */
  readonly aim: Vec2 = { x: 0, y: 0 };

  constructor(readonly tuning: SlotTuning) {}

  /**
   * Claims (or keeps) a slot for `attacker` and writes its world position to `this.slot`.
   * Returns the ring index (0 = engagement ring), or -1 when every ring is full (or the ids are dead).
   */
  claim(target: EntityId, attacker: EntityId, attackerR: number, world: World): number {
    const ring = this.claimSlot(target, attacker, attackerR, world);
    if (ring < 0) return ring;
    const tp = world.getOrThrow(target, Position);
    const ap = world.getOrThrow(attacker, Position);
    this.aimToward(tp, ap, this.rings.get(target)![ring]!.lane);
    return ring;
  }

  private aimToward(tp: Vec2, ap: Vec2, lane: number): void {
    const slot = this.slot;
    this.aim.x = slot.x;
    this.aim.y = slot.y;
    const ax = ap.x - tp.x;
    const ay = ap.y - tp.y;
    const sx = slot.x - tp.x;
    const sy = slot.y - tp.y;
    const la = Math.hypot(ax, ay);
    const ls = Math.hypot(sx, sy);
    if (la < 1e-6 || ls < 1e-6 || (ax * sx + ay * sy) / (la * ls) > this.tuning.detourCos) return;
    const a0 = Math.atan2(ay, ax);
    let diff = Math.atan2(sy, sx) - a0;
    diff -= Math.round(diff / (2 * Math.PI)) * 2 * Math.PI;
    const a = a0 + Math.max(-this.tuning.detourStep, Math.min(this.tuning.detourStep, diff));
    this.aim.x = tp.x + Math.cos(a) * lane;
    this.aim.y = tp.y + Math.sin(a) * lane;
  }

  private claimSlot(target: EntityId, attacker: EntityId, attackerR: number, world: World): number {
    const tp = world.get(target, Position);
    const ap = world.get(attacker, Position);
    if (!tp || !ap) return -1;
    const existing = this.claims.get(attacker);
    if (existing && existing.target !== target) this.release(attacker);
    const rings = this.ringsFor(target, attackerR, world);
    if (!rings) return -1;
    const held = this.claims.get(attacker);
    // A first-ring attacker keeps its slot unless it is still far from it and another slot is clearly nearer.
    let maxD = Infinity;
    if (held?.ring === 0) {
      slotPoint(rings[0]!, held.slot, tp, this.slot);
      const own = Math.hypot(this.slot.x - ap.x, this.slot.y - ap.y);
      if (own < this.tuning.stealMinDistance) return 0;
      maxD = own - this.tuning.stealMargin;
    }

    // A waiting attacker moves inward as soon as a nearer ring has a free slot.
    const limit = held ? Math.max(held.ring, 1) : rings.length;
    for (let r = 0; r < limit; r++) {
      const idx = nearestClaimable(rings[r]!, tp, ap, r === 0 ? world : null, attacker, this.tuning, maxD);
      if (idx < 0) continue;
      const victim = rings[r]!.owner[idx]!;
      if (victim !== -1) this.release(victim);
      this.release(attacker);
      rings[r]!.owner[idx] = attacker;
      this.claims.set(attacker, { target, ring: r, slot: idx });
      this.attackers.push(attacker);
      slotPoint(rings[r]!, idx, tp, this.slot);
      return r;
    }
    if (!held) return -1;
    slotPoint(rings[held.ring]!, held.slot, tp, this.slot);
    return held.ring;
  }

  /** Calls `visit` with the world position of every currently claimed slot (debug visualisation). */
  forEachClaimedSlot(world: World, visit: (x: number, y: number) => void): void {
    const out: Vec2 = { x: 0, y: 0 };
    for (const a of this.attackers) {
      const c = this.claims.get(a);
      const tp = c && world.get(c.target, Position);
      const ring = c && this.rings.get(c.target)?.[c.ring];
      if (!c || !tp || !ring) continue;
      slotPoint(ring, c.slot, tp, out);
      visit(out.x, out.y);
    }
  }

  release(attacker: EntityId): void {
    const c = this.claims.get(attacker);
    if (!c) return;
    const rings = this.rings.get(c.target);
    if (rings) rings[c.ring]!.owner[c.slot] = -1;
    this.claims.delete(attacker);
    swapRemove(this.attackers, attacker);
  }

  /** Drops claims whose attacker or target died, or whose attacker no longer follows that target. */
  purge(world: World, stillFollows: (attacker: EntityId, target: EntityId) => boolean): void {
    for (let i = this.attackers.length - 1; i >= 0; i--) {
      const a = this.attackers[i]!;
      const c = this.claims.get(a)!;
      if (!world.alive(a) || !world.alive(c.target) || !stillFollows(a, c.target)) this.release(a);
    }
    for (let i = this.targets.length - 1; i >= 0; i--) {
      const t = this.targets[i]!;
      if (world.alive(t)) continue;
      this.rings.delete(t);
      swapRemove(this.targets, t);
    }
  }

  private ringsFor(target: EntityId, attackerR: number, world: World): Ring[] | null {
    const existing = this.rings.get(target);
    if (existing) return existing;
    const targetR = world.get(target, Collider)?.radius;
    if (targetR === undefined) return null;
    const diameter = 2 * attackerR;
    const rings: Ring[] = [];
    for (let k = 0; k < this.tuning.rings; k++) {
      const radius = targetR + attackerR + this.tuning.gap + k * diameter * this.tuning.ringSpacing;
      const count = Math.max(1, Math.floor(Math.PI / Math.asin(Math.min(1, diameter / (2 * radius)))));
      const lane = k === 0 ? radius + (diameter * this.tuning.ringSpacing) / 2 : radius;
      rings.push({ index: k, radius, lane, count, owner: new Array<EntityId | -1>(count).fill(-1) });
    }
    this.rings.set(target, rings);
    this.targets.push(target);
    return rings;
  }
}

function swapRemove(list: EntityId[], e: EntityId): void {
  const i = list.indexOf(e);
  if (i < 0) return;
  list[i] = list[list.length - 1]!;
  list.pop();
}

/** Odd rings are rotated half a slot so waiting attackers sit in the gaps of the ring inside. */
function slotAngle(ring: Ring, slot: number): number {
  return ((slot + (ring.index % 2) * 0.5) / ring.count) * Math.PI * 2;
}

function slotPoint(ring: Ring, slot: number, tp: Vec2, out: Vec2): void {
  const a = slotAngle(ring, slot);
  out.x = tp.x + Math.cos(a) * ring.radius;
  out.y = tp.y + Math.sin(a) * ring.radius;
}

/**
 * Slot of `ring` nearest to the attacker that is free or, when `world` is given, held by an attacker that
 * is still far from it and clearly farther than we are. -1 when none.
 */
function nearestClaimable(ring: Ring, tp: Vec2, ap: Vec2, world: World | null, self: EntityId, tuning: SlotTuning, maxD: number): number {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < ring.count; i++) {
    const a = slotAngle(ring, i);
    const sx = tp.x + Math.cos(a) * ring.radius;
    const sy = tp.y + Math.sin(a) * ring.radius;
    const d = Math.hypot(sx - ap.x, sy - ap.y);
    const holder = ring.owner[i]!;
    if (holder !== -1) {
      const hp = world && holder !== self ? world.get(holder, Position) : undefined;
      if (!hp) continue;
      const hd = Math.hypot(sx - hp.x, sy - hp.y);
      if (hd < tuning.stealMinDistance || hd - d < tuning.stealMargin) continue;
    }
    if (d < bestD && d <= maxD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

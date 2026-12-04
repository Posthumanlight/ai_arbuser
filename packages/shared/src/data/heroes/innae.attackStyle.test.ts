import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { ACTION_ATTACK, ACTION_CAST, ActionView } from '../../sim/combat/actionView';
import { AttackState } from '../../sim/combat/autoAttack';
import { Position } from '../../sim/components/core';
import { hashWorld } from '../../sim/hash';
import type { PlayerId } from '../../sim/intents/types';
import { Statuses } from '../../sim/status/statuses';
import { createTestWorld, type TestWorld } from '../../testing/createTestWorld';
import { OPEN_ARENA_MAP } from '../../testing/fixtures';
import { attackStyleIndex } from '../combat';
import { CHASER_UNIT } from '../units/chaser';
import type { UnitDef } from '../units/types';
import { INNAE_FLAY_STATUS, INNAE_UNIT } from './innae';

/** Attack styles (rendering-animation.md): a status declares one, the swing's ActionView carries its index. */
const P = 'p' as PlayerId;
const POST: UnitDef = { ...CHASER_UNIT, id: 'unit.style-post', brain: undefined, attack: undefined, stats: { base: { ...CHASER_UNIT.stats.base, maxHp: 500_000, armor: 0 } } };
const EMPOWERED = attackStyleIndex('empowered');

function rig(withPost = true): { t: TestWorld; innae: EntityId; target: EntityId | null } {
  const t = createTestWorld({ units: [INNAE_UNIT, POST], map: OPEN_ARENA_MAP });
  const innae = t.spawn({ x: 0, y: 0 }, { owner: P, defId: INNAE_UNIT.id });
  const target = withPost ? t.sim.spawnUnit(POST.id, { at: { x: 1.5, y: 0 }, zone: 'arena', team: 'enemies' }) : null;
  t.step();
  return { t, innae, target };
}
const view = (t: TestWorld, e: EntityId) => t.sim.world.getOrThrow(e, ActionView);
const holdsFlay = (t: TestWorld, e: EntityId) => t.sim.world.getOrThrow(e, Statuses).list.some((s) => s.statusId === INNAE_FLAY_STATUS.id);
/** Steps until a swing with a new seq starts; returns that view's style. */
function nextSwingStyle(t: TestWorld, e: EntityId, max = 200): number {
  const seq = view(t, e).seq;
  for (let i = 0; i < max; i++) {
    t.step();
    const v = view(t, e);
    if (v.action === ACTION_ATTACK && v.seq !== seq) return v.style;
  }
  throw new Error('no new swing started');
}
function untilPhase(t: TestWorld, e: EntityId, phase: 'idle' | 'windup' | 'recovery', max = 200): void {
  for (let i = 0; i < max && t.sim.world.getOrThrow(e, AttackState).phase !== phase; i++) t.step();
}

describe('Innae attack styles', () => {
  it('declares the empowered style on Flay only', () => {
    expect(INNAE_FLAY_STATUS.attackStyle).toBe('empowered');
  });

  it('plain swings are default; after E the next swing is empowered and the one after the hit is default again', () => {
    const { t, innae } = rig();
    expect(nextSwingStyle(t, innae)).toBe(0);
    untilPhase(t, innae, 'recovery'); // E during a windup would be consumed by that swing's own hit
    t.intent(P, { type: 'cast', slot: 'E', x: 0, y: 0 });
    expect(nextSwingStyle(t, innae)).toBe(EMPOWERED);
    untilPhase(t, innae, 'recovery'); // the hit landed, which consumed Flay
    expect(holdsFlay(t, innae)).toBe(false);
    expect(view(t, innae).style).toBe(EMPOWERED); // the view keeps the swing until the next one
    expect(nextSwingStyle(t, innae)).toBe(0);
  });

  it('an unused Flay expiring leaves the next swing default', () => {
    const { t, innae } = rig(false);
    t.intent(P, { type: 'cast', slot: 'E', x: 0, y: 0 });
    t.step(2);
    expect(holdsFlay(t, innae)).toBe(true);
    t.step(Math.ceil((INNAE_FLAY_STATUS.duration ?? 0) * 20) + 2);
    expect(holdsFlay(t, innae)).toBe(false);
    t.sim.spawnUnit(POST.id, { at: { x: 1.5, y: 0 }, zone: 'arena', team: 'enemies' });
    expect(nextSwingStyle(t, innae)).toBe(0);
  });

  it('a windup cancelled before the hit keeps the style for the next swing', () => {
    const { t, innae, target } = rig();
    expect(nextSwingStyle(t, innae)).toBe(0);
    untilPhase(t, innae, 'recovery');
    t.intent(P, { type: 'cast', slot: 'E', x: 0, y: 0 });
    untilPhase(t, innae, 'windup');
    expect(view(t, innae).style).toBe(EMPOWERED);
    const pos = t.sim.world.getOrThrow(target!, Position);
    pos.x = 30; // out of range: the windup is cancelled, nothing is consumed
    t.step(3);
    expect(t.sim.world.getOrThrow(innae, AttackState).phase).not.toBe('windup');
    expect(holdsFlay(t, innae)).toBe(true);
    pos.x = 1.5;
    expect(nextSwingStyle(t, innae)).toBe(EMPOWERED);
  });

  it('casts carry style 0', () => {
    const { t, innae } = rig();
    expect(nextSwingStyle(t, innae)).toBe(0);
    untilPhase(t, innae, 'recovery');
    t.intent(P, { type: 'cast', slot: 'E', x: 0, y: 0 });
    expect(nextSwingStyle(t, innae)).toBe(EMPOWERED); // style 1 on the view
    t.intent(P, { type: 'cast', slot: 'Q', x: -4, y: 0 });
    t.step(3);
    expect(view(t, innae).action).toBe(ACTION_CAST);
    expect(view(t, innae).style).toBe(0);
  });

  describe('E cast during a windup (re-assert)', () => {
    /** First swing in windup (view = plain attack), then E cast on the next step. */
    function castMidWindup() {
      const { t, innae, target } = rig();
      for (let i = 0; i < 200 && view(t, innae).action !== ACTION_ATTACK; i++) t.step();
      const s = t.sim.world.getOrThrow(innae, AttackState);
      const { startTick, hitTick } = { startTick: view(t, innae).startTick, hitTick: view(t, innae).hitTick };
      expect(s.phase).toBe('windup');
      t.intent(P, { type: 'cast', slot: 'E', x: 0, y: 0 });
      return { t, innae, target, s, startTick, hitTick };
    }

    it('(a) the swing is an attack view again within a tick, same timing, empowered style', () => {
      const { t, innae, startTick, hitTick } = castMidWindup();
      const seq = view(t, innae).seq;
      t.step(); // the cast view may show for its own tick
      t.step();
      const v = view(t, innae);
      expect(v.action).toBe(ACTION_ATTACK);
      expect(v.startTick).toBe(startTick);
      expect(v.hitTick).toBe(hitTick);
      expect(v.style).toBe(EMPOWERED);
      expect(v.seq).not.toBe(seq);
    });

    it('(b) the hit lands empowered and the following swing is default', () => {
      const { t, innae, s } = castMidWindup();
      untilPhase(t, innae, 'recovery');
      expect(holdsFlay(t, innae)).toBe(false); // consumed by this hit
      expect(view(t, innae).action).toBe(ACTION_ATTACK);
      expect(view(t, innae).style).toBe(EMPOWERED);
      expect(s.phase).toBe('recovery');
      expect(nextSwingStyle(t, innae)).toBe(0);
    });

    it('(e) a W cast during a windup (no style change) keeps its cast view for the rest of the windup', () => {
      const { t, innae } = rig();
      for (let i = 0; i < 200 && view(t, innae).action !== ACTION_ATTACK; i++) t.step();
      const as = t.sim.world.getOrThrow(innae, AttackState);
      expect(as.phase).toBe('windup');
      t.intent(P, { type: 'cast', slot: 'W', x: 5, y: 0 });
      t.step();
      expect(view(t, innae).action).toBe(ACTION_CAST);
      const seq = view(t, innae).seq;
      while (as.phase === 'windup' && t.sim.tick + 1 < as.phaseEndsAt) {
        t.step();
        if (as.phase !== 'windup') break;
        expect(view(t, innae).action).toBe(ACTION_CAST);
        expect(view(t, innae).seq).toBe(seq);
      }
    });

    it('(f) a style that changes twice in one windup re-asserts each time', () => {
      const { t, innae, startTick, hitTick } = castMidWindup(); // Flay on: empowered
      t.step(2);
      expect(view(t, innae)).toMatchObject({ action: ACTION_ATTACK, style: EMPOWERED, startTick, hitTick });
      const seq1 = view(t, innae).seq;
      t.sim.services.statuses.removeStatus(innae, INNAE_FLAY_STATUS.id, 'removed'); // back to default
      t.step();
      expect(view(t, innae)).toMatchObject({ action: ACTION_ATTACK, style: 0, startTick, hitTick });
      expect(view(t, innae).seq).not.toBe(seq1);
    });

    it('(c) a cast during recovery is not overwritten', () => {
      const { t, innae } = rig();
      expect(nextSwingStyle(t, innae)).toBe(0);
      untilPhase(t, innae, 'recovery');
      t.intent(P, { type: 'cast', slot: 'Q', x: -4, y: 0 });
      t.step(3);
      expect(view(t, innae).action).toBe(ACTION_CAST);
    });

    it('(d) deterministic hash with the E cast mid-windup', () => {
      const play = (): string[] => {
        const { t, innae } = rig();
        const out: string[] = [];
        for (let i = 0; i < 60; i++) {
          if (i === 3) t.intent(P, { type: 'cast', slot: 'E', x: 0, y: 0 });
          t.step();
          out.push(hashWorld(t.sim.world, t.sim.tick));
        }
        expect(view(t, innae).style).toBeGreaterThanOrEqual(0);
        return out;
      };
      expect(play()).toEqual(play());
    });
  });

  describe('E cast offset sweep across a windup', () => {
    interface Probe { preFlay: boolean; consumedHere: boolean; consumedStepStyle: number; consumedStepAction: number; recovery: Array<[number, number]> }
    /** Casts E `offset` ticks into the first windup, then records what the swing that consumes Flay shows. */
    function probe(offset: number, attackSpeed: number): Probe | null {
      const unit: UnitDef = { ...INNAE_UNIT, stats: { ...INNAE_UNIT.stats, base: { ...INNAE_UNIT.stats.base, attackSpeed } } };
      const t = createTestWorld({ units: [unit, POST], map: OPEN_ARENA_MAP });
      const innae = t.spawn({ x: 0, y: 0 }, { owner: P, defId: INNAE_UNIT.id });
      t.sim.spawnUnit(POST.id, { at: { x: 1.5, y: 0 }, zone: 'arena', team: 'enemies' });
      t.step();
      const s = t.sim.world.getOrThrow(innae, AttackState);
      for (let i = 0; i < 200 && s.phase !== 'windup'; i++) t.step();
      for (let i = 0; i < offset; i++) t.step();
      if (s.phase !== 'windup') return null;
      t.intent(P, { type: 'cast', slot: 'E', x: 0, y: 0 });
      for (let i = 0; i < 80; i++) {
        const hitStep = s.phase === 'windup' && t.sim.tick + 1 >= s.phaseEndsAt;
        const before = holdsFlay(t, innae);
        t.step();
        if (hitStep) {
          const consumedHere = before || !holdsFlay(t, innae);
          if (!consumedHere) return null;
          const out: Probe = { preFlay: before, consumedHere, consumedStepStyle: view(t, innae).style, consumedStepAction: view(t, innae).action, recovery: [] };
          while ((s.phase as string) === 'recovery') {
            out.recovery.push([view(t, innae).action, view(t, innae).style]);
            t.step();
          }
          return out;
        }
      }
      return null;
    }

    for (const attackSpeed of [0.85, 3.0]) {
      it(`attack speed ${attackSpeed}: a swing that finds Flay at its hit tick shows attack + empowered through hit and recovery`, () => {
        let checked = 0;
        for (let offset = 0; offset <= 12; offset++) {
          const r = probe(offset, attackSpeed);
          if (!r || !r.preFlay) continue;
          checked++;
          expect({ offset, action: r.consumedStepAction, style: r.consumedStepStyle }).toEqual({ offset, action: ACTION_ATTACK, style: EMPOWERED });
          expect(r.recovery.length).toBeGreaterThan(0);
          for (const [action, style] of r.recovery) expect({ offset, action, style }).toEqual({ offset, action: ACTION_ATTACK, style: EMPOWERED });
        }
        expect(checked).toBeGreaterThan(0);
      });
    }

    it('pins the accepted edge: E resolving in the very tick of the hit is consumed with the cast view showing', () => {
      let pinned = 0;
      for (const attackSpeed of [0.85, 3.0]) {
        for (let offset = 0; offset <= 12; offset++) {
          const r = probe(offset, attackSpeed);
          if (!r || r.preFlay) continue;
          pinned++;
          expect(r.consumedStepAction).toBe(ACTION_CAST);
          expect(r.consumedStepStyle).toBe(0);
        }
      }
      expect(pinned).toBeGreaterThan(0);
    });
  });

  it('the world hash is deterministic and sees the style', () => {
    const play = (): string[] => {
      const { t, innae } = rig();
      const out: string[] = [];
      for (let i = 0; i < 40; i++) {
        if (i === 12) t.intent(P, { type: 'cast', slot: 'E', x: 0, y: 0 });
        t.step();
        out.push(hashWorld(t.sim.world, t.sim.tick));
      }
      expect(view(t, innae).style).toBeGreaterThanOrEqual(0);
      return out;
    };
    expect(play()).toEqual(play());
  });
});

import { describe, expect, it } from 'vitest';
import { TICK_RATE, visualDef, type SkinnedVisual } from '@arena/shared';
import { decide, type AnimInput } from './animationCore';

/** A fixed clip map (decoupled from the DRAFT numbers in the shipped data). */
const DEF: SkinnedVisual = {
  id: 'c9_fixture',
  kind: 'skinned',
  model: 'models/characters/c9_fixture.glb',
  family: 'humanoid',
  scale: 1,
  yawOffset: 0,
  placeholderBody: 0,
  walkBelow: 0.4,
  clips: {
    idle: { clip: 'Idle', loop: true },
    run: { clip: 'Run', loop: true, speed: 5 },
    walk: { clip: 'Walk', loop: true },
    attack: {
      clip: 'SlashA',
      loop: false,
      fit: 'windup',
      hitTime: 0.5,
      variants: ['SlashA', 'SlashB'],
      variantHitTimes: { SlashA: 0.5, SlashB: 0.35 },
    },
    hit: { clip: 'Flinch', loop: false, range: [0.2, 0.7] },
    death: { clip: 'Fall', loop: false, keepRoot: true },
  },
  actions: {
    'cast.Q': { clip: 'DashSlash', loop: false, fit: 'dash' },
    'cast.W': { clip: 'Slash', loop: false, range: [0.6, 1.8] },
    'cast.E': { clip: 'Skill', loop: false },
    'cast.R': { clip: 'Spell', loop: false, layer: 'upper' },
  },
};

const DURATIONS: ReadonlyMap<string, number> = new Map([
  ['Idle', 2],
  ['Run', 0.8],
  ['Walk', 1.1],
  ['SlashA', 1.5],
  ['SlashB', 1.0],
  ['Flinch', 3],
  ['Fall', 2.5],
  ['DashSlash', 2.2],
  ['Slash', 3.17],
  ['Skill', 1.6],
  ['Spell', 2.4],
]);

const MOVE = 5;
const base = (over: Partial<AnimInput> = {}): AnimInput => ({
  nowTick: 100,
  speed: 0,
  moveSpeed: MOVE,
  dead: false,
  action: null,
  dash: null,
  hurt: false,
  ...over,
});

/** An attack at `attackSpeed` swinging from tick 100 (windup = TICK_RATE / as × 0.3 ticks, as in the sim). */
const swing = (attackSpeed: number, seq = 0) => {
  const windupTicks = (TICK_RATE / attackSpeed) * 0.3;
  return { kind: 'attack' as const, seq, startTick: 100, hitTick: 100 + windupTicks };
};

describe('decide: attack styles and the shipped Innae clip map', () => {
  const innae = visualDef('c1_innae');
  if (innae?.kind !== 'skinned') throw new Error('c1_innae must be skinned');
  const D: ReadonlyMap<string, number> = new Map([...DURATIONS, ['Right_Hand_Sword_Slash', 1.5], ['Left_Hook_from_Guard', 1], ['Charged_Slash', 2.2], ['Charged_Spell_Cast', 2.2], ['Skill_01', 2], ['Idle_11', 2], ['Walking', 1], ['falling_down', 2], ['Left_Slash', 3.17], ['Gunshot_Reaction', 3]]);
  const hit = innae.actions['attack.empowered']!.hitTime!;

  it('empowered picks attack.empowered, Charged_Slash fitted so the strike lands on hitTick (attack speeds 0.85 and 3)', () => {
    for (const as of [0.85, 3]) {
      const a = { ...swing(as), style: 'empowered' as const };
      const d = decide(innae, D, base({ action: a }));
      expect(d.action).toMatchObject({ key: 'attack.empowered', clip: 'Charged_Slash' });
      const windup = (a.hitTick - a.startTick) / TICK_RATE;
      expect(d.action!.timeScale).toBeCloseTo(hit / windup, 9);
      // At hitTick the clip is at hitTime.
      const atHit = decide(innae, D, base({ action: a, nowTick: a.hitTick - 1e-6 }));
      expect(atHit.action!.time).toBeCloseTo(hit, 3);
    }
  });

  it('default (or no style) plays the plain attack; an unmapped style falls back to it', () => {
    expect(decide(DEF, DURATIONS, base({ action: { ...swing(1), style: 'default' } })).action?.key).toBe('attack');
    expect(decide(DEF, DURATIONS, base({ action: swing(1) })).action?.key).toBe('attack');
    expect(decide(DEF, DURATIONS, base({ action: { ...swing(1), style: 'empowered' } })).action?.key).toBe('attack'); // DEF maps no attack.empowered
  });

  it('the style clip honours the attack variants rule: styled clip is its own single clip', () => {
    const d = decide(innae, D, base({ action: { ...swing(1, 3), style: 'empowered' } }));
    expect(d.action?.clip).toBe('Charged_Slash');
  });

  it('Innae cast E has no action; Q is Charged_Spell_Cast fitted to the dash; R is Skill_01', () => {
    const cast = (slot: 'Q' | 'E' | 'R') => ({ kind: 'cast' as const, slot, seq: 1, startTick: 100, hitTick: 100 });
    expect(decide(innae, D, base({ action: cast('E') })).action).toBeNull();
    const q = decide(innae, D, base({ action: cast('Q'), dash: { startTick: 100, durationTicks: 11 } }));
    expect(q.action).toMatchObject({ key: 'cast.Q', clip: 'Charged_Spell_Cast' });
    expect(q.action!.timeScale).toBeCloseTo(2.2 / (11 / TICK_RATE), 9);
    expect(decide(innae, D, base({ action: cast('R') })).action).toMatchObject({ key: 'cast.R', clip: 'Skill_01' });
  });
});

describe('decide: priority', () => {
  it('dead shows death whatever the action, the dash or the speed', () => {
    const d = decide(DEF, DURATIONS, base({ dead: true, speed: 4, action: swing(1), dash: { startTick: 99, durationTicks: 10 }, hurt: true }));
    expect(d.base.role).toBe('death');
    expect(d.action).toBeNull();
  });

  it('death seeks to now - deadSinceTick and holds the last frame', () => {
    expect(decide(DEF, DURATIONS, base({ dead: true, deadSinceTick: 90, nowTick: 100 })).base.time).toBeCloseTo(0.5, 9);
    expect(decide(DEF, DURATIONS, base({ dead: true, deadSinceTick: 0, nowTick: 1000 })).base.time).toBeCloseTo(2.5, 9);
    // Unknown death tick: the controller plays it from the start.
    expect(decide(DEF, DURATIONS, base({ dead: true })).base.time).toBeUndefined();
  });

  it('an action active at nowTick beats a dash, and a dash beats locomotion', () => {
    const dash = { startTick: 98, durationTicks: 10 };
    const acting = decide(DEF, DURATIONS, base({ nowTick: 101, speed: 12, dash, action: { kind: 'cast', slot: 'E', seq: 1, startTick: 100, hitTick: 100 } }));
    expect(acting.action?.key).toBe('cast.E');
    expect(acting.action?.layer).toBe('full');
    // The dash alone: run, never idle or walk (the interpolated speed lags at the dash start).
    const dashing = decide(DEF, DURATIONS, base({ speed: 0, dash }));
    expect(dashing.action).toBeNull();
    expect(dashing.base.role).toBe('run');
    expect(decide(DEF, DURATIONS, base({ speed: 0.5, dash })).base.role).toBe('run');
  });
});

describe('decide: locomotion', () => {
  it('speed 0 idles, below walkBelow × moveSpeed walks, otherwise runs scaled to the run clip speed', () => {
    expect(decide(DEF, DURATIONS, base({ speed: 0 })).base).toMatchObject({ role: 'idle', timeScale: 1 });
    expect(decide(DEF, DURATIONS, base({ speed: 0.4 * MOVE - 0.01 })).base.role).toBe('walk');
    const run = decide(DEF, DURATIONS, base({ speed: 0.4 * MOVE })).base;
    expect(run.role).toBe('run');
    expect(run.timeScale).toBeCloseTo((0.4 * MOVE) / 5, 9);
    expect(decide(DEF, DURATIONS, base({ speed: 7.5 })).base.timeScale).toBeCloseTo(1.5, 9);
  });

  it('a visual without a walk clip runs instead', () => {
    const noWalk: SkinnedVisual = { ...DEF, clips: { ...DEF.clips, walk: undefined } };
    expect(decide(noWalk, DURATIONS, base({ speed: 1 })).base.role).toBe('run');
  });

  describe('without walkBelow (one locomotion clip)', () => {
    const { walkBelow: _w, ...rest } = DEF;
    const ONE: SkinnedVisual = { ...rest, clips: { ...DEF.clips, run: { clip: 'Run', loop: true, speed: 2, maxTimeScale: 2.5 } } };
    const at = (speed: number, over: Partial<AnimInput> = {}) => decide(ONE, DURATIONS, base({ speed, ...over })).base;

    it('every moving speed is the run role (no walk flip, even with a walk clip in the data)', () => {
      for (const s of [0.5, 1.5, 4]) expect(at(s).role).toBe('run');
    });

    it('timeScale = speed / run.speed below the cap, maxTimeScale above it', () => {
      expect(at(1.5).timeScale).toBeCloseTo(0.75, 9);
      expect(at(4).timeScale).toBeCloseTo(2, 9);
      expect(at(8).timeScale).toBe(2.5);
    });

    it('speed 0 idles with a finite timeScale', () => {
      const b = at(0);
      expect(b.role).toBe('idle');
      expect(Number.isFinite(b.timeScale)).toBe(true);
    });

    it('a dash plays run at >= 1x', () => {
      const dash = { startTick: 100, durationTicks: 10 };
      expect(at(0.5, { dash })).toMatchObject({ role: 'run' });
      expect(at(0.5, { dash }).timeScale).toBeGreaterThanOrEqual(1);
      expect(at(0, { dash }).timeScale).toBeGreaterThanOrEqual(1);
    });
  });
});

describe('decide: attack timing', () => {
  for (const as of [0.2, 0.85, 3.0]) {
    it(`attack speed ${as}: hitTime / timeScale is the windup within one frame, and the clip is at hitTime on hitTick`, () => {
      for (const seq of [0, 1]) {
        const action = swing(as, seq);
        const d = decide(DEF, DURATIONS, base({ nowTick: action.startTick, action }));
        const hitTime = seq === 0 ? 0.5 : 0.35;
        expect(d.action?.clip).toBe(seq === 0 ? 'SlashA' : 'SlashB');
        expect(Number.isFinite(d.action!.timeScale)).toBe(true);
        expect(Math.abs(hitTime / d.action!.timeScale - (action.hitTick - action.startTick) / TICK_RATE)).toBeLessThan(1 / 60);
        const atHit = decide(DEF, DURATIONS, base({ nowTick: action.hitTick, action }));
        expect(Math.abs(atHit.action!.time - hitTime)).toBeLessThan(1 / 60);
      }
    });
  }

  it('the variant is seq % variants (deterministic on every client)', () => {
    const clipOf = (seq: number) => decide(DEF, DURATIONS, base({ action: swing(1, seq) })).action?.clip;
    expect([0, 1, 2, 3, 255].map(clipOf)).toEqual(['SlashA', 'SlashB', 'SlashA', 'SlashB', 'SlashB']);
  });

  it('an instant attack (hitTick === startTick) is not fitted: timeScale 1', () => {
    const d = decide(DEF, DURATIONS, base({ action: { kind: 'attack', seq: 0, startTick: 100, hitTick: 100 } }));
    expect(d.action?.timeScale).toBe(1);
    expect(d.action?.time).toBe(0);
  });
});

describe('decide: resume and end', () => {
  it('time at startTick + k is k / TICK_RATE × timeScale plus the range start', () => {
    for (const k of [0, 1, 7, 15.5]) {
      const action = { kind: 'cast' as const, slot: 'W' as const, seq: 3, startTick: 100, hitTick: 100 };
      const d = decide(DEF, DURATIONS, base({ nowTick: 100 + k, action }));
      expect(d.action?.key).toBe('cast.W');
      expect(d.action!.time).toBeCloseTo(0.6 + (k / TICK_RATE) * d.action!.timeScale, 9);
    }
    const attack = swing(0.85);
    const a = decide(DEF, DURATIONS, base({ nowTick: 104, action: attack }));
    expect(a.action!.time).toBeCloseTo((4 / TICK_RATE) * a.action!.timeScale, 9);
  });

  it('a stale action (past its range end or clip end) or one not started yet shows locomotion', () => {
    const w = { kind: 'cast' as const, slot: 'W' as const, seq: 3, startTick: 100, hitTick: 100 };
    // W plays 1.2 s of its range at timeScale 1: ticks [100, 124).
    expect(decide(DEF, DURATIONS, base({ nowTick: 123.9, action: w })).action).not.toBeNull();
    expect(decide(DEF, DURATIONS, base({ nowTick: 124, action: w })).action).toBeNull();
    expect(decide(DEF, DURATIONS, base({ nowTick: 99, action: w })).action).toBeNull();
    // An attack ends with its scaled clip: SlashA (1.5 s) at attack speed 3 (timeScale 5) lasts 0.3 s = 6 ticks.
    const fast = swing(3);
    expect(decide(DEF, DURATIONS, base({ nowTick: 105.9, action: fast })).action).not.toBeNull();
    const after = decide(DEF, DURATIONS, base({ nowTick: 106, speed: 3, action: fast }));
    expect(after.action).toBeNull();
    expect(after.base.role).toBe('run');
  });

  it('an action whose clip is unknown is ignored', () => {
    const d = decide(DEF, new Map(), base({ action: { kind: 'cast', slot: 'E', seq: 0, startTick: 100, hitTick: 100 } }));
    expect(d.action).toBeNull();
  });
});

describe('decide: abilities', () => {
  it('Q fits its clip from the cast to the end of the dash, and ends with the dash', () => {
    const action = { kind: 'cast' as const, slot: 'Q' as const, seq: 1, startTick: 100, hitTick: 100 };
    const dash = { startTick: 102, durationTicks: 8 }; // lead 2 + 8 ticks = 0.5 s
    const start = decide(DEF, DURATIONS, base({ nowTick: 100, action, dash }));
    expect(start.action?.key).toBe('cast.Q');
    expect(start.action?.layer).toBe('full');
    expect(start.action!.timeScale).toBeCloseTo(2.2 / 0.5, 9);
    expect(decide(DEF, DURATIONS, base({ nowTick: 109.99, action, dash, speed: 15 })).action!.time).toBeCloseTo(2.2, 2);
    expect(decide(DEF, DURATIONS, base({ nowTick: 110, action, dash })).action).toBeNull();
    // Once the dash is over (its view is gone) the dash-fitted clip is over too.
    expect(decide(DEF, DURATIONS, base({ nowTick: 105, action, dash: null })).action).toBeNull();
  });

  it('R while moving plays on the upper body over the run; standing it is full body', () => {
    const action = { kind: 'cast' as const, slot: 'R' as const, seq: 4, startTick: 100, hitTick: 100 };
    const moving = decide(DEF, DURATIONS, base({ nowTick: 101, action, speed: 4 }));
    expect(moving.action).toMatchObject({ key: 'cast.R', clip: 'Spell', layer: 'upper' });
    expect(moving.base.role).toBe('run');
    expect(decide(DEF, DURATIONS, base({ nowTick: 101, action, speed: 0 })).action?.layer).toBe('full');
  });

  it('a slot without its own action falls back to the generic cast, then to nothing', () => {
    const generic: SkinnedVisual = { ...DEF, actions: { cast: { clip: 'Skill', loop: false } } };
    const action = { kind: 'cast' as const, slot: 'W' as const, seq: 0, startTick: 100, hitTick: 100 };
    expect(decide(generic, DURATIONS, base({ action })).action).toMatchObject({ key: 'cast', clip: 'Skill' });
    expect(decide({ ...DEF, actions: {} }, DURATIONS, base({ action })).action).toBeNull();
  });
});

describe('decide: action layer (full body standing, upper body while moving)', () => {
  const w = { kind: 'cast' as const, slot: 'W' as const, seq: 3, startTick: 100, hitTick: 100 };
  it('an attack and a W cast while moving play on the upper body over the run', () => {
    for (const action of [swing(0.85), w]) {
      const d = decide(DEF, DURATIONS, base({ nowTick: 101, speed: 4, action }));
      expect(d.action?.layer, action.kind).toBe('upper');
      expect(d.base.role, action.kind).toBe('run');
    }
  });

  it('the same actions standing play full body', () => {
    for (const action of [swing(0.85), w]) {
      expect(decide(DEF, DURATIONS, base({ nowTick: 101, speed: 0, action })).action?.layer, action.kind).toBe('full');
    }
  });

  it("layer 'full' keeps an action full body even while moving", () => {
    const fullW: SkinnedVisual = { ...DEF, actions: { ...DEF.actions, 'cast.W': { clip: 'Slash', loop: false, range: [0.6, 1.8], layer: 'full' } } };
    expect(decide(fullW, DURATIONS, base({ nowTick: 101, speed: 4, action: w })).action?.layer).toBe('full');
  });
});

describe('decide: hit reaction', () => {
  it('hurt while idle plays hit from its range start; ignored while moving or acting', () => {
    const idle = decide(DEF, DURATIONS, base({ hurt: true }));
    expect(idle.base).toMatchObject({ role: 'hit', time: 0.2 });
    expect(decide(DEF, DURATIONS, base({ hurt: true, speed: 3 })).base.role).toBe('run');
    const acting = decide(DEF, DURATIONS, base({ hurt: true, action: swing(1) }));
    expect(acting.base.role).toBe('idle');
    expect(acting.action?.key).toBe('attack');
  });
});

describe('decide: shipped data', () => {
  it("Innae's every role and action resolves against her clip names", () => {
    const innae = visualDef('c1_innae');
    if (innae?.kind !== 'skinned') throw new Error('c1_innae must be a skinned visual');
    const names = new Set<string>();
    for (const m of [...Object.values(innae.clips), ...Object.values(innae.actions)]) {
      if (!m) continue;
      names.add(m.clip);
      for (const v of m.variants ?? []) names.add(v);
    }
    const durations = new Map([...names].map((n) => [n, 2] as const));
    // E (Flay) has no cast clip: it shows as the empowered auto-attack instead.
    for (const slot of ['Q', 'W', 'R'] as const) {
      const action = { kind: 'cast' as const, slot, seq: 0, startTick: 100, hitTick: 100 };
      const dash = slot === 'Q' ? { startTick: 102, durationTicks: 6 } : null;
      expect(decide(innae, durations, base({ action, dash })).action?.key, slot).toBe(`cast.${slot}`);
    }
    expect(decide(innae, durations, base({ action: { ...swing(0.85), style: 'empowered' as const } })).action?.key).toBe('attack.empowered');
    expect(decide(innae, durations, base({ action: swing(0.85) })).action?.key).toBe('attack');
  });
});

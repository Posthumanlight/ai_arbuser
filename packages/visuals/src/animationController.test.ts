import { AnimationClip, Bone, LoopOnce, LoopRepeat, Object3D, Quaternion, QuaternionKeyframeTrack, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { TICK_RATE, type SkinnedVisual } from '@arena/shared';
import { AnimationController, type ActionLike, type MixerLike } from './animationController';
import { CROSSFADE_SECONDS, type AnimInput } from './animationCore';
import { upperBodyClip } from './upperBody';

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
    attack: { clip: 'SlashA', loop: false, fit: 'windup', hitTime: 0.5, variants: ['SlashA', 'SlashB'], variantHitTimes: { SlashB: 0.35 } },
    hit: { clip: 'Flinch', loop: false, range: [0.2, 0.7] },
    death: { clip: 'Fall', loop: false, keepRoot: true },
  },
  actions: {
    'cast.E': { clip: 'Skill', loop: false },
    'cast.R': { clip: 'Spell', loop: false, layer: 'upper' },
  },
};

const LENGTHS: Readonly<Record<string, number>> = { Idle: 2, Run: 0.8, Walk: 1.1, SlashA: 1.5, SlashB: 1, Flinch: 3, Fall: 2.5, Skill: 1.6, Spell: 2.4 };

class FakeAction implements ActionLike {
  time = 0;
  timeScale = 1;
  clampWhenFinished = false;
  weight = 1;
  loop = -1;
  playing = false;
  constructor(
    readonly clip: AnimationClip,
    private readonly log: string[],
  ) {}
  getClip(): AnimationClip {
    return this.clip;
  }
  reset(): this {
    this.time = 0;
    this.log.push(`reset ${this.clip.name}`);
    return this;
  }
  play(): this {
    this.playing = true;
    return this;
  }
  stop(): this {
    this.playing = false;
    this.log.push(`stop ${this.clip.name}`);
    return this;
  }
  setLoop(mode: number): this {
    this.loop = mode;
    return this;
  }
  setEffectiveWeight(w: number): this {
    this.weight = w;
    return this;
  }
  fadeIn(d: number): this {
    this.log.push(`fadeIn ${this.clip.name} ${d}`);
    return this;
  }
  fadeOut(d: number): this {
    this.log.push(`fadeOut ${this.clip.name} ${d}`);
    return this;
  }
  crossFadeTo(other: FakeAction, d: number, warp: boolean): this {
    this.log.push(`crossFade ${this.clip.name}->${other.clip.name} ${d}${warp ? ' warp' : ''}`);
    return this;
  }
}

class FakeMixer implements MixerLike {
  readonly log: string[] = [];
  readonly actions = new Map<AnimationClip, FakeAction>();
  clipAction(clip: AnimationClip): FakeAction {
    let a = this.actions.get(clip);
    if (!a) this.actions.set(clip, (a = new FakeAction(clip, this.log)));
    return a;
  }
  update(dt: number): this {
    for (const a of this.actions.values()) if (a.playing) a.time += dt * a.timeScale;
    return this;
  }
  stopAllAction(): this {
    this.log.push('stopAll');
    return this;
  }
  uncacheRoot(): void {
    this.log.push('uncacheRoot');
  }
  named(name: string): FakeAction {
    for (const a of this.actions.values()) if (a.clip.name === name) return a;
    throw new Error(`no action ${name}`);
  }
}

function setup(exitTimes?: Readonly<Record<string, readonly number[]>>) {
  const clips = new Map(Object.entries(LENGTHS).map(([n, d]) => [n, new AnimationClip(n, d, [])] as const));
  const upperClips = new Map([['Spell', new AnimationClip('Spell.upper', LENGTHS.Spell!, [])]]);
  const clipDurations = new Map(Object.entries(LENGTHS));
  const mixer = new FakeMixer();
  const model = { root: new Object3D(), template: { clips, upperClips, clipDurations, ...(exitTimes ? { exitTimes: (c: string) => exitTimes[c] ?? [] } : {}) } };
  const ctl = new AnimationController(model, DEF, mixer);
  return { ctl, mixer };
}

const input = (over: Partial<AnimInput> = {}): AnimInput => ({
  nowTick: 100,
  speed: 0,
  moveSpeed: 5,
  dead: false,
  action: null,
  dash: null,
  hurt: false,
  ...over,
});

const DT = 1 / 60;

describe('AnimationController (fake mixer)', () => {
  it('starts on the base role, then a role change crossfades (0.1 s) and run follows the speed', () => {
    const { ctl, mixer } = setup();
    ctl.update(input(), DT);
    expect(mixer.named('Idle').playing).toBe(true);
    expect(mixer.named('Idle').loop).toBe(LoopRepeat);
    expect(ctl.debug).toEqual({ role: 'idle', action: null, clip: 'Idle', timeScale: 1, actionClip: null, actionTimeScale: null }); // clip and tempo too (the e2e reads them)
    mixer.log.length = 0;
    ctl.update(input({ speed: 7.5 }), DT);
    expect(CROSSFADE_SECONDS).toBe(0.1);
    expect(mixer.log).toContain('crossFade Idle->Run 0.1');
    expect(mixer.named('Run').timeScale).toBeCloseTo(1.5, 9);
    ctl.update(input({ speed: 5 }), DT);
    expect(mixer.named('Run').timeScale).toBeCloseTo(1, 9);
    expect(ctl.debug.role).toBe('run');
  });

  it('death crossfades in and clamps on its last frame (clampWhenFinished), whatever comes after', () => {
    const { ctl, mixer } = setup();
    ctl.update(input({ speed: 5 }), DT);
    mixer.log.length = 0;
    ctl.update(input({ dead: true }), DT);
    const fall = mixer.named('Fall');
    expect(mixer.log).toContain('crossFade Run->Fall 0.1');
    expect(fall.clampWhenFinished).toBe(true);
    expect(fall.loop).toBe(LoopOnce);
    mixer.log.length = 0;
    ctl.update(input({ dead: true, action: { kind: 'attack', seq: 1, startTick: 100, hitTick: 104 } }), DT);
    expect(mixer.log.filter((l) => l.startsWith('crossFade') || l.startsWith('reset'))).toEqual([]);
    expect(ctl.debug).toMatchObject({ role: 'death', action: null });
  });

  it('death seeks to the time since the death tick (a reconnect shows the fallen pose)', () => {
    const { ctl, mixer } = setup();
    ctl.update(input({ dead: true, deadSinceTick: 0, nowTick: 400 }), DT);
    expect(mixer.named('Fall').time).toBeCloseTo(2.5 + DT, 9); // seeked to the clamp end, then one mixer step
  });

  it('an attack crossfades in fitted to the windup, seeks on start, and crossfades back when it ends', () => {
    const { ctl, mixer } = setup();
    ctl.update(input(), DT);
    mixer.log.length = 0;
    const action = { kind: 'attack' as const, seq: 0, startTick: 100, hitTick: 106 }; // windup 0.3 s
    ctl.update(input({ nowTick: 101, action }), DT);
    const slash = mixer.named('SlashA');
    expect(mixer.log).toEqual(['reset SlashA', 'crossFade Idle->SlashA 0.1']);
    expect(slash.timeScale).toBeCloseTo(0.5 / 0.3, 9);
    expect(slash.clampWhenFinished).toBe(true);
    expect(slash.time).toBeCloseTo((1 / TICK_RATE) * slash.timeScale + DT * slash.timeScale, 9);
    expect(ctl.debug).toMatchObject({ role: 'idle', action: 'attack' });
    // The next swing (seq 1) is the other variant.
    mixer.log.length = 0;
    ctl.update(input({ nowTick: 120, action: { kind: 'attack', seq: 1, startTick: 120, hitTick: 126 } }), DT);
    expect(mixer.log).toContain('crossFade SlashA->SlashB 0.1');
    // Stale (SlashB is 1 s at timeScale 0.35 / 0.3): back to the base role.
    mixer.log.length = 0;
    ctl.update(input({ nowTick: 140, action: { kind: 'attack', seq: 1, startTick: 120, hitTick: 126 } }), DT);
    expect(mixer.log).toContain('crossFade SlashB->Idle 0.1');
    expect(ctl.debug.action).toBeNull();
  });

  it('a late join mid-action seeks to now - startTick', () => {
    const { ctl, mixer } = setup();
    ctl.update(input({ nowTick: 110, action: { kind: 'cast', slot: 'E', seq: 7, startTick: 100, hitTick: 100 } }), 0);
    expect(mixer.named('Skill').time).toBeCloseTo(0.5, 9);
  });

  it('re-seeks an action that drifted from the sim clock, not one that is on time', () => {
    const { ctl, mixer } = setup();
    const action = { kind: 'cast' as const, slot: 'E' as const, seq: 7, startTick: 100, hitTick: 100 };
    ctl.update(input({ nowTick: 100, action }), 0);
    const skill = mixer.named('Skill');
    skill.time = 0.001;
    ctl.update(input({ nowTick: 100, action }), 0);
    expect(skill.time).toBe(0.001);
    ctl.update(input({ nowTick: 110, action }), 0);
    expect(skill.time).toBeCloseTo(0.5, 9);
  });

  it('R while running plays the upper-body clip over the run (the run keeps playing), then fades out', () => {
    const { ctl, mixer } = setup();
    ctl.update(input({ speed: 5 }), DT);
    mixer.log.length = 0;
    const action = { kind: 'cast' as const, slot: 'R' as const, seq: 2, startTick: 100, hitTick: 100 };
    ctl.update(input({ speed: 5, nowTick: 100, action }), DT);
    const upper = mixer.named('Spell.upper');
    expect(mixer.log).toEqual(['reset Spell.upper', 'fadeIn Spell.upper 0.1']);
    expect(upper.weight).toBeGreaterThan(1);
    expect(upper.clampWhenFinished).toBe(true);
    expect(mixer.named('Run').playing).toBe(true);
    expect(ctl.debug).toMatchObject({ role: 'run', action: 'cast.R' });
    mixer.log.length = 0;
    ctl.update(input({ speed: 5, nowTick: 200, action }), DT);
    expect(mixer.log).toContain('fadeOut Spell.upper 0.1');
  });

  it('a hit flinch plays its range once while idle, then returns to idle', () => {
    const { ctl, mixer } = setup();
    ctl.update(input(), DT);
    mixer.log.length = 0;
    ctl.update(input({ hurt: true }), 0);
    expect(mixer.log).toContain('crossFade Idle->Flinch 0.1');
    expect(mixer.named('Flinch').time).toBeCloseTo(0.2, 9);
    mixer.log.length = 0;
    for (let i = 0; i < 20; i++) ctl.update(input(), 0.02); // 0.4 s of the 0.5 s range
    expect(mixer.log.filter((l) => l.startsWith('crossFade'))).toEqual([]);
    expect(ctl.debug.role).toBe('hit');
    for (let i = 0; i < 6; i++) ctl.update(input(), 0.02);
    expect(mixer.log).toContain('crossFade Flinch->Idle 0.1');
    // Moving cuts the flinch short.
    ctl.update(input({ hurt: true }), 0);
    mixer.log.length = 0;
    ctl.update(input({ speed: 5 }), DT);
    expect(mixer.log).toContain('crossFade Flinch->Run 0.1');
  });

  it('dispose stops every action and uncaches the root', () => {
    const { ctl, mixer } = setup();
    ctl.update(input(), DT);
    ctl.dispose();
    expect(mixer.log).toContain('stopAll');
    expect(mixer.log).toContain('uncacheRoot');
  });
});

describe('AnimationController (three AnimationMixer)', () => {
  it('an upper-body action owns the spine while the legs keep the run', () => {
    const root = new Object3D();
    const bone = (name: string, parent: Object3D) => {
      const b = new Bone();
      b.name = name;
      parent.add(b);
      return b;
    };
    const hips = bone('Hips', root);
    const spine = bone('Spine', hips);
    const leg = bone('LeftUpLeg', hips);
    const rot = (axis: Vector3, angle: number) => new Quaternion().setFromAxisAngle(axis, angle);
    const hold = (name: string, q: Quaternion) => new QuaternionKeyframeTrack(`${name}.quaternion`, [0, 3], [...q.toArray(), ...q.toArray()]);
    const X = new Vector3(1, 0, 0);
    const Z = new Vector3(0, 0, 1);
    const run = new AnimationClip('Run', 0.8, [hold('Spine', rot(X, 0.5)), hold('LeftUpLeg', rot(X, 1))]);
    const spell = new AnimationClip('Spell', 2.4, [hold('Spine', rot(Z, 1)), hold('LeftUpLeg', rot(Z, 1))]);
    const idle = new AnimationClip('Idle', 2, [hold('Spine', new Quaternion()), hold('LeftUpLeg', new Quaternion())]);
    const clips = new Map([run, spell, idle].map((c) => [c.name, c] as const));
    const upperClips = new Map([['Spell', upperBodyClip(spell, root)!]]);
    const clipDurations = new Map([...clips.values()].map((c) => [c.name, c.duration] as const));
    const ctl = new AnimationController({ root, template: { clips, upperClips, clipDurations } }, DEF);

    let tick = 80;
    const step = (over: Partial<AnimInput>, frames: number) => {
      for (let i = 0; i < frames; i++) {
        tick += TICK_RATE * DT;
        ctl.update(input({ nowTick: tick, speed: 5, ...over }), DT);
      }
    };
    step({}, 30); // run, past the crossfade
    expect(spine.quaternion.angleTo(rot(X, 0.5))).toBeLessThan(1e-3);
    const action = { kind: 'cast' as const, slot: 'R' as const, seq: 1, startTick: tick, hitTick: tick };
    step({ action }, 30);
    expect(ctl.debug).toMatchObject({ role: 'run', action: 'cast.R' });
    expect(spine.quaternion.angleTo(rot(Z, 1))).toBeLessThan(0.05);
    expect(leg.quaternion.angleTo(rot(X, 1))).toBeLessThan(1e-3);
    ctl.dispose();
  });
});

describe('AnimationController neutral stop (deferred locomotion to idle)', () => {
  const EXITS = { Run: [0.3, 0.7] }; // Run is 0.8 s long at speed 5 -> timeScale 1

  /** Runs until the Run clip is at least `at` seconds in (a few frames past the crossfade), then returns. */
  function runTo(at: number) {
    const s = setup(EXITS);
    s.ctl.update(input({ speed: 5 }), DT);
    while (s.mixer.named('Run').time < at) s.ctl.update(input({ speed: 5 }), DT);
    s.mixer.log.length = 0;
    return s;
  }

  it('keeps the walk until the next exit time, then crossfades to idle', () => {
    const { ctl, mixer } = runTo(0.1);
    let frames = 0;
    let at = -1;
    while (frames++ < 120 && !mixer.log.includes('crossFade Run->Idle 0.1')) {
      at = mixer.named('Run').time;
      ctl.update(input({ speed: 0 }), DT);
      if (!mixer.log.includes('crossFade Run->Idle 0.1')) expect(ctl.debug).toMatchObject({ role: 'run', clip: 'Run' });
    }
    expect(mixer.log).toContain('crossFade Run->Idle 0.1');
    expect(at).toBeGreaterThan(0.3 - 2 * DT); // the fade began at the exit time (within a frame), not at the stop
    expect(at).toBeLessThan(0.3 + 2 * DT);
    expect(mixer.log.filter((l) => l.startsWith('reset Run'))).toEqual([]);
  });

  it('wraps: stopping just before the clip end waits for an exit time past the wrap', () => {
    const s = setup({ Run: [0.05] });
    s.ctl.update(input({ speed: 5 }), DT);
    while (s.mixer.named('Run').time < 0.72) s.ctl.update(input({ speed: 5 }), DT);
    s.mixer.log.length = 0;
    // 0.8 - 0.72 + 0.05 = 0.13 s away, under the half-cycle cap (0.4)
    for (let i = 0; i < 4; i++) s.ctl.update(input({ speed: 0 }), DT);
    expect(s.mixer.log).not.toContain('crossFade Run->Idle 0.1');
    for (let i = 0; i < 20; i++) s.ctl.update(input({ speed: 0 }), DT);
    expect(s.mixer.log).toContain('crossFade Run->Idle 0.1');
  });

  it('moving again during the wait continues the walk: no crossfade, no restart', () => {
    const { ctl, mixer } = runTo(0.1);
    for (let i = 0; i < 3; i++) ctl.update(input({ speed: 0 }), DT);
    const t = mixer.named('Run').time;
    ctl.update(input({ speed: 5 }), DT);
    for (let i = 0; i < 60; i++) ctl.update(input({ speed: 5 }), DT);
    expect(mixer.log.filter((l) => l.startsWith('crossFade') || l.startsWith('reset'))).toEqual([]);
    expect(mixer.named('Run').time).toBeGreaterThan(t);
    // a later stop waits again (the pending wait did not leak)
    mixer.log.length = 0;
    ctl.update(input({ speed: 0 }), DT);
    expect(mixer.log).not.toContain('crossFade Run->Idle 0.1');
  });

  it('holds the walk at her cruise tempo during the wait: groundTimeScale at moveSpeed, floored at 1 (not the decayed speed)', () => {
    for (const [moveSpeed, expected] of [[7.5, 1.5], [10, 2], [2.5, 1]] as const) {
      const { ctl, mixer } = runTo(0.05);
      ctl.update(input({ speed: moveSpeed, moveSpeed }), DT);
      ctl.update(input({ speed: moveSpeed * 0.5, moveSpeed }), DT); // the speed decays as she stops: still the run clip, half its tempo
      ctl.update(input({ speed: 0, moveSpeed }), DT);
      expect(mixer.named('Run').timeScale).toBeCloseTo(expected, 9);
      expect(ctl.debug.timeScale).toBeCloseTo(expected, 9);
    }
  });

  it('the wait is at most half a cycle at the held tempo in real time (cruise 1x: 0.4 s; cruise 2x: 0.2 s)', () => {
    for (const [moveSpeed, tempo] of [[5, 1], [10, 2]] as const) {
      const { ctl, mixer } = runTo(0.05);
      ctl.update(input({ speed: 0.05, moveSpeed }), DT);
      let frames = 0;
      while (frames++ < 120 && !mixer.log.includes('crossFade Run->Idle 0.1')) ctl.update(input({ speed: 0, moveSpeed }), DT);
      expect(mixer.log).toContain('crossFade Run->Idle 0.1');
      expect(frames * DT).toBeLessThanOrEqual(0.4 / tempo + 2 * DT); // half of the 0.8 s clip at the held tempo
      expect(mixer.named('Run').timeScale).toBeGreaterThanOrEqual(1);
    }
  });

  it('an action, a hit or death during the wait act immediately (no deferral)', () => {
    const cases: Array<[string, Partial<AnimInput>, string]> = [
      ['action', { action: { kind: 'attack', seq: 0, startTick: 100, hitTick: 106 } }, 'crossFade Run->SlashA 0.1'],
      ['hit', { hurt: true }, 'crossFade Run->Flinch 0.1'],
      ['death', { dead: true }, 'crossFade Run->Fall 0.1'],
    ];
    for (const [, over, expected] of cases) {
      const { ctl, mixer } = runTo(0.1);
      ctl.update(input({ speed: 0 }), DT);
      expect(mixer.log).not.toContain('crossFade Run->Idle 0.1');
      mixer.log.length = 0;
      ctl.update(input({ speed: 0, nowTick: 101, ...over }), DT);
      expect(mixer.log).toContain(expected);
    }
  });

  it('a dash during the wait keeps the run going without an idle crossfade', () => {
    const { ctl, mixer } = runTo(0.1);
    ctl.update(input({ speed: 0 }), DT);
    ctl.update(input({ speed: 0, dash: { startTick: 100, durationTicks: 10 } }), DT);
    expect(mixer.log.filter((l) => l.startsWith('crossFade'))).toEqual([]);
    expect(ctl.debug.role).toBe('run');
  });

  it('crossfades at once when the clip has no exit times (or the template cannot say)', () => {
    for (const s of [setup(), setup({ Run: [] })]) {
      s.ctl.update(input({ speed: 5 }), DT);
      s.mixer.log.length = 0;
      s.ctl.update(input({ speed: 0 }), DT);
      expect(s.mixer.log).toContain('crossFade Run->Idle 0.1');
    }
  });

  it('crossfades at once when an exit time is exactly now', () => {
    const s = setup({ Run: [0] });
    s.ctl.update(input({ speed: 5 }), 0); // time stays 0
    s.mixer.log.length = 0;
    s.ctl.update(input({ speed: 0 }), DT);
    expect(s.mixer.log).toContain('crossFade Run->Idle 0.1');
  });
});

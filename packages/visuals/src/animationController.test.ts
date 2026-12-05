import { AnimationClip, Bone, LoopOnce, LoopRepeat, Object3D, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BLEND, TICK_RATE, blendFor, type BlendParams, type SkinnedVisual } from '@arena/shared';
import { AnimationController, type ActionLike, type AnimatedModel, type BlenderLike, type MixerLike } from './animationController';
import { UPPER_FADE_SECONDS, type AnimInput } from './animationCore';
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

/** DEF with blend tunables at every level: the visual, and overrides for blending into idle, death and the E cast. */
const VISUAL_BLEND: BlendParams = { seconds: 0.3, decayHalfLife: 0.05 };
const IDLE_BLEND: BlendParams = { seconds: 0.2, decayHalfLife: 0.1 };
const FALL_BLEND: BlendParams = { seconds: 0.4, decayHalfLife: 0.06 };
const SKILL_BLEND: BlendParams = { seconds: 0.15, decayHalfLife: 0.03 };
const TUNED: SkinnedVisual = {
  ...DEF,
  blend: VISUAL_BLEND,
  clips: { ...DEF.clips, idle: { ...DEF.clips.idle!, blend: IDLE_BLEND }, death: { ...DEF.clips.death!, blend: FALL_BLEND } },
  actions: { ...DEF.actions, 'cast.E': { ...DEF.actions['cast.E']!, blend: SKILL_BLEND } },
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
  /** Not part of `ActionLike` any more: logged so a test would see it if the controller still crossfaded. */
  crossFadeTo(other: FakeAction, d: number): this {
    this.log.push(`crossFade ${this.clip.name}->${other.clip.name} ${d}`);
    return this;
  }
}

class FakeMixer implements MixerLike {
  readonly log: string[] = [];
  readonly actions = new Map<AnimationClip, FakeAction>();
  constructor(private readonly trace: string[]) {}
  clipAction(clip: AnimationClip): FakeAction {
    let a = this.actions.get(clip);
    if (!a) this.actions.set(clip, (a = new FakeAction(clip, this.log)));
    return a;
  }
  update(dt: number): this {
    this.trace.push('update');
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

/** Records what the controller asks of its blender (and when, in the shared frame trace). */
class SpyBlender implements BlenderLike {
  readonly begins: BlendParams[] = [];
  resets = 0;
  progress: number | null = null;
  constructor(private readonly trace: string[]) {}
  begin(p: BlendParams): void {
    this.begins.push(p);
    this.progress = 0;
    this.trace.push('begin');
  }
  apply(): void {
    this.trace.push('apply');
  }
  capture(): void {
    this.trace.push('capture');
  }
  restore(): void {
    this.trace.push('restore');
  }
  reset(): void {
    this.resets++;
    this.progress = null;
    this.trace.push('reset');
  }
}

function setup(def: SkinnedVisual = DEF) {
  const clips = new Map(Object.entries(LENGTHS).map(([n, d]) => [n, new AnimationClip(n, d, [])] as const));
  const upperClips = new Map([['Spell', new AnimationClip('Spell.upper', LENGTHS.Spell!, [])]]);
  const clipDurations = new Map(Object.entries(LENGTHS));
  const trace: string[] = [];
  const mixer = new FakeMixer(trace);
  const blender = new SpyBlender(trace);
  const model = { root: new Object3D(), template: { clips, upperClips, clipDurations } };
  const ctl = new AnimationController(model, def, mixer, blender);
  return { ctl, mixer, blender, trace };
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
const fades = (log: readonly string[]) => log.filter((l) => l.startsWith('crossFade') || l.startsWith('fade'));

describe('AnimationController (fake mixer, spy blender)', () => {
  it('starts on the base role without a blend; a role change stops the old clip at once and dead-blends into the new one', () => {
    const { ctl, mixer, blender } = setup();
    ctl.update(input(), DT);
    expect(mixer.named('Idle').playing).toBe(true);
    expect(mixer.named('Idle').loop).toBe(LoopRepeat);
    expect(blender.begins).toEqual([]);
    expect(ctl.debug).toEqual({ role: 'idle', action: null, clip: 'Idle', timeScale: 1, actionClip: null, actionTimeScale: null, blending: null }); // the e2e reads these
    mixer.log.length = 0;
    ctl.update(input({ speed: 7.5 }), DT);
    expect(mixer.log).toEqual(['reset Run', 'stop Idle']); // no crossFadeTo: the old clip stops in this very frame
    expect(mixer.named('Idle').playing).toBe(false);
    expect(mixer.named('Run').weight).toBe(1);
    expect(blender.begins).toEqual([DEFAULT_BLEND]);
    expect(mixer.named('Run').timeScale).toBeCloseTo(1.5, 9);
    ctl.update(input({ speed: 5 }), DT);
    expect(mixer.named('Run').timeScale).toBeCloseTo(1, 9);
    expect(ctl.debug.role).toBe('run');
    expect(blender.begins).toHaveLength(1);
  });

  it('every full-body switch (locomotion, stop, action, action end, hit, death) begins with blendFor(def, meta of the next clip)', () => {
    const { ctl, mixer, blender } = setup(TUNED);
    ctl.update(input(), DT);
    const steps: Array<[string, Partial<AnimInput>, string, BlendParams]> = [
      ['idle -> run', { speed: 5 }, 'stop Idle', VISUAL_BLEND],
      ['run -> idle', { speed: 0 }, 'stop Run', IDLE_BLEND],
      ['idle -> attack', { nowTick: 101, action: { kind: 'attack', seq: 0, startTick: 100, hitTick: 106 } }, 'stop Idle', VISUAL_BLEND],
      ['attack -> cast E', { nowTick: 121, action: { kind: 'cast', slot: 'E', seq: 1, startTick: 120, hitTick: 120 } }, 'stop SlashA', SKILL_BLEND],
      ['cast E ends -> idle', { nowTick: 160, action: { kind: 'cast', slot: 'E', seq: 1, startTick: 120, hitTick: 120 } }, 'stop Skill', IDLE_BLEND],
      ['idle -> hit', { nowTick: 161, hurt: true }, 'stop Idle', VISUAL_BLEND],
      ['hit -> death', { nowTick: 162, dead: true }, 'stop Flinch', FALL_BLEND],
    ];
    for (const [name, over, stopped, params] of steps) {
      mixer.log.length = 0;
      const before = blender.begins.length;
      ctl.update(input(over), DT);
      expect(mixer.log, name).toContain(stopped);
      expect(fades(mixer.log), name).toEqual([]);
      expect(blender.begins.length, name).toBe(before + 1);
      expect(blender.begins.at(-1), name).toEqual(params);
    }
    // The resolution is blendFor's (clip override > visual > default), not the controller's own.
    expect(blender.begins).toEqual([
      blendFor(TUNED, TUNED.clips.run),
      blendFor(TUNED, TUNED.clips.idle),
      blendFor(TUNED, TUNED.clips.attack),
      blendFor(TUNED, TUNED.actions['cast.E']),
      blendFor(TUNED, TUNED.clips.idle),
      blendFor(TUNED, TUNED.clips.hit),
      blendFor(TUNED, TUNED.clips.death),
    ]);
    expect(blendFor(DEF, DEF.clips.idle)).toEqual(DEFAULT_BLEND);
  });

  it('locomotion -> idle switches in the same frame decide() returns idle (no deferred stop)', () => {
    const { ctl, mixer, blender } = setup();
    for (let i = 0; i < 20; i++) ctl.update(input({ speed: 5 }), DT);
    mixer.log.length = 0;
    ctl.update(input({ speed: 0 }), DT);
    expect(ctl.debug).toMatchObject({ role: 'idle', clip: 'Idle', timeScale: 1 });
    expect(mixer.named('Idle').playing).toBe(true);
    expect(mixer.named('Run').playing).toBe(false);
    expect(mixer.log).toEqual(['reset Idle', 'stop Run']);
    expect(blender.begins).toEqual([DEFAULT_BLEND]); // the stop (the first run had nothing to blend from)
    for (let i = 0; i < 30; i++) ctl.update(input({ speed: 0 }), DT);
    expect(blender.begins).toHaveLength(1);
  });

  it('frame order: restore -> begin (on a switch) -> mixer.update -> apply -> capture; debug.blending is the blend progress', () => {
    const { ctl, blender, trace } = setup();
    ctl.update(input(), DT);
    expect(trace).toEqual(['restore', 'update', 'apply', 'capture']);
    expect(ctl.debug.blending).toBeNull();
    trace.length = 0;
    ctl.update(input({ speed: 5 }), DT);
    expect(trace).toEqual(['restore', 'begin', 'update', 'apply', 'capture']);
    expect(ctl.debug.blending).toBe(0);
    blender.progress = 0.5;
    ctl.update(input({ speed: 5 }), DT);
    expect(ctl.debug.blending).toBe(0.5);
    blender.progress = null;
    ctl.update(input({ speed: 5 }), DT);
    expect(ctl.debug.blending).toBeNull();
  });

  it('death stops the old clip at once, dead-blends in and clamps on its last frame (clampWhenFinished), whatever comes after', () => {
    const { ctl, mixer, blender } = setup();
    ctl.update(input({ speed: 5 }), DT);
    mixer.log.length = 0;
    ctl.update(input({ dead: true }), DT);
    const fall = mixer.named('Fall');
    expect(mixer.log).toEqual(['reset Fall', 'stop Run']);
    expect(blender.begins).toEqual([DEFAULT_BLEND]);
    expect(fall.clampWhenFinished).toBe(true);
    expect(fall.loop).toBe(LoopOnce);
    mixer.log.length = 0;
    for (let i = 0; i < 200; i++) ctl.update(input({ dead: true, hurt: i % 2 === 0, speed: 3, action: { kind: 'attack', seq: 1, startTick: 100, hitTick: 104 } }), DT);
    expect(mixer.log).toEqual([]); // nothing restarts, stops or fades
    expect(blender.begins).toHaveLength(1);
    expect(blender.resets).toBe(0);
    expect(fall.playing).toBe(true);
    expect(ctl.debug).toMatchObject({ role: 'death', action: null });
  });

  it('death seeks to the time since the death tick (a reconnect shows the fallen pose)', () => {
    const { ctl, mixer, blender } = setup();
    ctl.update(input({ dead: true, deadSinceTick: 0, nowTick: 400 }), DT);
    expect(mixer.named('Fall').time).toBeCloseTo(2.5 + DT, 9); // seeked to the clamp end, then one mixer step
    expect(blender.begins).toEqual([]); // the first pose: nothing to blend from
  });

  it('an attack stops the base at once, fitted to the windup and seeked on start, and blends back when it ends', () => {
    const { ctl, mixer, blender } = setup();
    ctl.update(input(), DT);
    mixer.log.length = 0;
    const action = { kind: 'attack' as const, seq: 0, startTick: 100, hitTick: 106 }; // windup 0.3 s
    ctl.update(input({ nowTick: 101, action }), DT);
    const slash = mixer.named('SlashA');
    expect(mixer.log).toEqual(['reset SlashA', 'stop Idle']);
    expect(slash.timeScale).toBeCloseTo(0.5 / 0.3, 9);
    expect(slash.clampWhenFinished).toBe(true);
    expect(slash.time).toBeCloseTo((1 / TICK_RATE) * slash.timeScale + DT * slash.timeScale, 9);
    expect(ctl.debug).toMatchObject({ role: 'idle', action: 'attack' });
    // The next swing (seq 1) is the other variant.
    mixer.log.length = 0;
    ctl.update(input({ nowTick: 120, action: { kind: 'attack', seq: 1, startTick: 120, hitTick: 126 } }), DT);
    expect(mixer.log).toEqual(['reset SlashB', 'stop SlashA']);
    // Stale (SlashB is 1 s at timeScale 0.35 / 0.3): back to the base role.
    mixer.log.length = 0;
    ctl.update(input({ nowTick: 140, action: { kind: 'attack', seq: 1, startTick: 120, hitTick: 126 } }), DT);
    expect(mixer.log).toEqual(['reset Idle', 'stop SlashB']);
    expect(ctl.debug.action).toBeNull();
    expect(blender.begins).toHaveLength(3);
  });

  it('a late join mid-action seeks to now - startTick', () => {
    const { ctl, mixer } = setup();
    ctl.update(input({ nowTick: 110, action: { kind: 'cast', slot: 'E', seq: 7, startTick: 100, hitTick: 100 } }), 0);
    expect(mixer.named('Skill').time).toBeCloseTo(0.5, 9);
  });

  it('re-seeks an action that drifted from the sim clock, not one that is on time; a re-seek resets the blender (velocity guard)', () => {
    const { ctl, mixer, blender } = setup();
    const action = { kind: 'cast' as const, slot: 'E' as const, seq: 7, startTick: 100, hitTick: 100 };
    ctl.update(input({ nowTick: 100, action }), 0);
    const skill = mixer.named('Skill');
    skill.time = 0.001;
    ctl.update(input({ nowTick: 100, action }), 0);
    expect(skill.time).toBe(0.001);
    expect(blender.resets).toBe(0);
    ctl.update(input({ nowTick: 110, action }), 0);
    expect(skill.time).toBeCloseTo(0.5, 9);
    expect(blender.resets).toBe(1);
  });

  it('R while running plays the upper-body clip over the run with the unchanged fades (no dead blend), then fades out', () => {
    const { ctl, mixer, blender } = setup();
    ctl.update(input({ speed: 5 }), DT);
    mixer.log.length = 0;
    const action = { kind: 'cast' as const, slot: 'R' as const, seq: 2, startTick: 100, hitTick: 100 };
    ctl.update(input({ speed: 5, nowTick: 100, action }), DT);
    const upper = mixer.named('Spell.upper');
    expect(UPPER_FADE_SECONDS).toBe(0.1);
    expect(mixer.log).toEqual(['reset Spell.upper', 'fadeIn Spell.upper 0.1']);
    expect(upper.weight).toBeGreaterThan(1);
    expect(upper.clampWhenFinished).toBe(true);
    expect(mixer.named('Run').playing).toBe(true);
    expect(ctl.debug).toMatchObject({ role: 'run', action: 'cast.R' });
    mixer.log.length = 0;
    ctl.update(input({ speed: 5, nowTick: 200, action }), DT);
    expect(mixer.log).toEqual(['fadeOut Spell.upper 0.1']);
    for (let i = 0; i < 8; i++) ctl.update(input({ speed: 5, nowTick: 200, action }), DT);
    expect(mixer.log).toContain('stop Spell.upper'); // retired once its fade is over
    expect(mixer.named('Run').playing).toBe(true);
    expect(blender.begins).toEqual([]); // the upper layer never dead-blends; the run was the first full clip
  });

  it('a retiring upper action is stopped before the frame\'s mixer.update, so no stale pose is left for the next restore', () => {
    const { ctl, mixer, trace } = setup();
    ctl.update(input({ speed: 5 }), DT);
    const action = { kind: 'cast' as const, slot: 'R' as const, seq: 2, startTick: 100, hitTick: 100 };
    ctl.update(input({ speed: 5, nowTick: 100, action }), DT);
    const upper = mixer.named('Spell.upper');
    const realStop = upper.stop.bind(upper);
    upper.stop = () => {
      trace.push('stop upper');
      return realStop();
    };
    for (let i = 0; i < 12; i++) ctl.update(input({ speed: 5, nowTick: 200, action }), DT);
    const at = trace.indexOf('stop upper');
    expect(at, 'the upper action was retired').toBeGreaterThanOrEqual(0);
    const frameStart = trace.lastIndexOf('restore', at);
    expect(trace.slice(frameStart, at), 'no mixer.update between the frame start and the stop').not.toContain('update');
    expect(trace.slice(at, at + 4)).toContain('update'); // the same frame still updates the mixer, after the stop
  });

  it('a hit flinch plays its range once while idle (the latch holds), then returns to idle', () => {
    const { ctl, mixer, blender } = setup();
    ctl.update(input(), DT);
    mixer.log.length = 0;
    ctl.update(input({ hurt: true }), 0);
    expect(mixer.log).toEqual(['reset Flinch', 'stop Idle']);
    expect(mixer.named('Flinch').time).toBeCloseTo(0.2, 9);
    expect(blender.begins).toHaveLength(1);
    mixer.log.length = 0;
    for (let i = 0; i < 20; i++) ctl.update(input(), 0.02); // 0.4 s of the 0.5 s range
    expect(mixer.log).toEqual([]);
    expect(ctl.debug.role).toBe('hit');
    expect(blender.begins).toHaveLength(1);
    for (let i = 0; i < 6; i++) ctl.update(input(), 0.02);
    expect(mixer.log).toEqual(['reset Idle', 'stop Flinch']);
    expect(blender.begins).toHaveLength(2);
    // Moving cuts the flinch short.
    ctl.update(input({ hurt: true }), 0);
    mixer.log.length = 0;
    ctl.update(input({ speed: 5 }), DT);
    expect(mixer.log).toEqual(['reset Run', 'stop Flinch']);
    expect(blender.begins).toHaveLength(4);
  });

  it('a switch during an active blend begins again (stop, then attack 0.05 s later), without a reset', () => {
    const { ctl, blender } = setup();
    for (let i = 0; i < 10; i++) ctl.update(input({ speed: 5 }), DT);
    ctl.update(input({ speed: 0 }), DT);
    for (let i = 0; i < 3; i++) ctl.update(input({ speed: 0 }), DT);
    ctl.update(input({ nowTick: 101, action: { kind: 'attack', seq: 0, startTick: 100, hitTick: 106 } }), DT);
    expect(blender.begins).toHaveLength(2); // the stop, then the attack (the first run had nothing to blend from)
    expect(blender.resets).toBe(0);
  });

  it('dispose mid-blend resets the blender, stops every action and uncaches the root; later updates do nothing', () => {
    const { ctl, mixer, blender, trace } = setup();
    ctl.update(input({ speed: 5 }), DT);
    ctl.update(input({ speed: 0 }), DT);
    expect(ctl.debug.blending).not.toBeNull();
    ctl.dispose();
    expect(mixer.log).toContain('stopAll');
    expect(mixer.log).toContain('uncacheRoot');
    expect(blender.resets).toBe(1);
    expect(ctl.debug.blending).toBeNull();
    const logged = mixer.log.length;
    trace.length = 0;
    ctl.update(input({ speed: 5 }), DT);
    ctl.update(input({ dead: true }), DT);
    expect(trace).toEqual([]); // no restore/apply/capture: no bone writes
    expect(mixer.log).toHaveLength(logged);
    ctl.dispose(); // idempotent
    expect(blender.resets).toBe(1);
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
    step({}, 30); // run, past the blend
    expect(spine.quaternion.angleTo(rot(X, 0.5))).toBeLessThan(1e-3);
    const action = { kind: 'cast' as const, slot: 'R' as const, seq: 1, startTick: tick, hitTick: tick };
    step({ action }, 30);
    expect(ctl.debug).toMatchObject({ role: 'run', action: 'cast.R' });
    expect(spine.quaternion.angleTo(rot(Z, 1))).toBeLessThan(0.05);
    expect(leg.quaternion.angleTo(rot(X, 1))).toBeLessThan(1e-3);
    ctl.dispose();
  });
});

describe('AnimationController dead blend (three AnimationMixer + DeadBlender, tiny rig)', () => {
  const X = new Vector3(1, 0, 0);
  const Y = new Vector3(0, 1, 0);
  const Z = new Vector3(0, 0, 1);
  const rot = (axis: Vector3, angle: number) => new Quaternion().setFromAxisAngle(axis, angle);
  /** The arm's bind pose: Idle does not animate the arm, so after a stop it must come back here. */
  const ARM_REST = rot(Y, 0.3);
  const HIPS_REST = new Vector3(0, 1, 0);
  const IDLE_LEG = rot(X, 0.2);
  const SLASH_LEG = rot(X, 0.9);

  const RIG_DEF: SkinnedVisual = {
    id: 'c9_rig',
    kind: 'skinned',
    model: 'models/characters/c9_rig.glb',
    family: 'humanoid',
    scale: 1,
    yawOffset: 0,
    placeholderBody: 0,
    clips: {
      idle: { clip: 'Idle', loop: true },
      run: { clip: 'Walk', loop: true, speed: 1 },
      attack: { clip: 'Slash', loop: false, fit: 'windup', hitTime: 0.5 },
    },
    actions: {},
  };

  /** Hips (bobbing) -> Leg (swinging about X) and Arm (swinging about Z): Walk animates all three, Idle is a still pose without the arm. */
  function rig() {
    const root = new Object3D();
    const hips = new Bone();
    hips.name = 'Hips';
    hips.position.copy(HIPS_REST);
    root.add(hips);
    const leg = new Bone();
    leg.name = 'Leg';
    leg.position.set(0, -0.5, 0);
    hips.add(leg);
    const arm = new Bone();
    arm.name = 'Arm';
    arm.position.set(0.3, 0.4, 0);
    arm.quaternion.copy(ARM_REST);
    hips.add(arm);

    const times = Array.from({ length: 31 }, (_, i) => i / 30);
    const walk = new AnimationClip('Walk', 1, [
      new QuaternionKeyframeTrack('Leg.quaternion', times, times.flatMap((t) => rot(X, 0.6 * Math.sin(2 * Math.PI * t)).toArray())),
      new QuaternionKeyframeTrack('Arm.quaternion', times, times.flatMap((t) => rot(Z, 0.5 * Math.sin(2 * Math.PI * t)).toArray())),
      new VectorKeyframeTrack('Hips.position', times, times.flatMap((t) => [0, 1 + 0.05 * Math.sin(4 * Math.PI * t), 0])),
    ]);
    const still = (name: string, q: Quaternion) => new QuaternionKeyframeTrack(`${name}.quaternion`, [0, 2], [...q.toArray(), ...q.toArray()]);
    const hipsStill = new VectorKeyframeTrack('Hips.position', [0, 2], [...HIPS_REST.toArray(), ...HIPS_REST.toArray()]);
    const idle = new AnimationClip('Idle', 2, [still('Leg', IDLE_LEG), hipsStill.clone()]);
    const slash = new AnimationClip('Slash', 1, [still('Leg', SLASH_LEG), still('Arm', rot(Z, 0.4)), hipsStill.clone()]);
    const clips = new Map([walk, idle, slash].map((c) => [c.name, c] as const));
    const model: AnimatedModel = { root, template: { clips, upperClips: new Map(), clipDurations: new Map([...clips.values()].map((c) => [c.name, c.duration] as const)) } };
    return { model, hips, leg, arm };
  }

  /** Distance of the rig from the still idle pose, per bone (radians or units). */
  const offIdle = (r: ReturnType<typeof rig>) => ({
    leg: r.leg.quaternion.angleTo(IDLE_LEG),
    arm: r.arm.quaternion.angleTo(ARM_REST),
    hips: r.hips.position.distanceTo(HIPS_REST),
  });

  function walkThenStop(walkSeconds: number) {
    const r = rig();
    const ctl = new AnimationController(r.model, RIG_DEF);
    const frames = Math.round(walkSeconds / DT);
    for (let i = 0; i < frames; i++) ctl.update(input({ speed: 1, moveSpeed: 1 }), DT);
    expect(ctl.debug.role).toBe('run');
    return { r, ctl };
  }

  // Stop points across the cycle: legs swinging toward idle, away from it, and at the far end of the swing.
  for (const walkSeconds of [0.4, 0.1, 0.25, 0.75]) {
    it(`walk -> idle (stopped ${walkSeconds} s in): idle at once, then every bone approaches the idle pose monotonically after the coast and reaches it by seconds`, () => {
      const { r, ctl } = walkThenStop(walkSeconds);
      const { seconds, decayHalfLife } = blendFor(RIG_DEF, RIG_DEF.clips.idle);
      ctl.update(input({ speed: 0, moveSpeed: 1 }), DT);
      expect(ctl.debug.role).toBe('idle'); // the same frame the sim stopped
      expect(ctl.debug.blending).not.toBeNull();
      const coastEnd = 2 * decayHalfLife;
      let t = DT;
      let prev = offIdle(r);
      let doneAt: number | null = null;
      for (let i = 0; i < 120; i++) {
        ctl.update(input({ speed: 0, moveSpeed: 1 }), DT);
        t += DT;
        const now = offIdle(r);
        if (t > coastEnd) {
          for (const k of ['leg', 'arm', 'hips'] as const) expect(now[k], `${k} at ${t.toFixed(3)} s`).toBeLessThanOrEqual(prev[k] + 1e-6);
        }
        if (doneAt === null && ctl.debug.blending === null) doneAt = t;
        if (doneAt !== null) {
          // Reached and held: no bone keeps oscillating or drifting after the blend.
          expect(now.leg, `leg at ${t.toFixed(3)} s`).toBeLessThan(1e-3);
          expect(now.arm, `arm at ${t.toFixed(3)} s`).toBeLessThan(1e-3);
          expect(now.hips, `hips at ${t.toFixed(3)} s`).toBeLessThan(1e-6);
        }
        prev = now;
      }
      expect(doneAt).not.toBeNull();
      expect(doneAt!).toBeLessThanOrEqual(seconds + DT + 1e-9);
      ctl.dispose();
    });
  }

  it('a bone the new clip does not animate settles to its bind pose (what three leaves it at), not the frozen walk pose', () => {
    const { r, ctl } = walkThenStop(0.25); // the arm is at its widest swing (0.5 rad about Z)
    expect(r.arm.quaternion.angleTo(ARM_REST)).toBeGreaterThan(0.4);
    for (let i = 0; i < 30; i++) ctl.update(input({ speed: 0, moveSpeed: 1 }), DT);
    expect(r.arm.quaternion.angleTo(ARM_REST)).toBeLessThan(1e-6);
    ctl.dispose();
  });

  it('stop, then attack 0.05 s later: the picture stays continuous across the second switch (Review Focus 2)', () => {
    const { r, ctl } = walkThenStop(0.4);
    let tick = 100;
    const frame = (over: Partial<AnimInput>) => {
      tick += TICK_RATE * DT;
      ctl.update(input({ nowTick: tick, speed: 0, moveSpeed: 1, ...over }), DT);
    };
    const legBefore = r.leg.quaternion.clone();
    let worst = 0;
    const track = () => {
      worst = Math.max(worst, r.leg.quaternion.angleTo(legBefore));
      legBefore.copy(r.leg.quaternion);
    };
    for (let i = 0; i < 3; i++) {
      frame({});
      track();
    }
    const action = { kind: 'attack' as const, seq: 0, startTick: tick, hitTick: tick + 6 };
    for (let i = 0; i < 30; i++) {
      frame({ action });
      track();
    }
    expect(ctl.debug.action).toBe('attack');
    // A cut would jump ~0.5-0.7 rad (idle 0.2 / slash 0.9 vs the walk pose); a 0.25 s smoothstep over 0.7 rad peaks near 0.07 rad/frame.
    expect(worst).toBeLessThan(0.15);
    expect(r.leg.quaternion.angleTo(SLASH_LEG)).toBeLessThan(1e-3); // and the slash pose is reached
    ctl.dispose();
  });

  it('dispose mid-blend: no bone writes afterwards (Review Focus 5)', () => {
    const { r, ctl } = walkThenStop(0.4);
    ctl.update(input({ speed: 0, moveSpeed: 1 }), DT);
    ctl.update(input({ speed: 0, moveSpeed: 1 }), DT);
    expect(ctl.debug.blending).not.toBeNull();
    ctl.dispose();
    const snap = () => [...r.hips.position.toArray(), ...r.leg.quaternion.toArray(), ...r.arm.quaternion.toArray()];
    const before = snap();
    for (let i = 0; i < 10; i++) ctl.update(input({ speed: i % 2, moveSpeed: 1, dead: i > 5 }), DT);
    expect(snap()).toEqual(before);
    expect(ctl.debug.blending).toBeNull();
  });
});

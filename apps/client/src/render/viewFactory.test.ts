import {
  AnimationClip,
  Bone,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  QuaternionKeyframeTrack,
  Scene,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
  type Object3D,
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import { visualDef, type SkinnedVisual } from '@arena/shared';
import { AnimationController, buildTemplate, type AnimInput, type MixerLike, type UnitModelTemplate } from '@arena/visuals';
import { UNTARGETABLE_OPACITY } from './bodyViews';
import { createUnitViews, type UnitViewsOptions } from './viewFactory';

const INNAE = visualDef('c1_innae') as SkinnedVisual;

/** A tiny skinned GLB stand-in with Innae's clip names (two bones: Hips → Spine). */
function template(): UnitModelTemplate {
  const hips = new Bone();
  hips.name = 'Hips';
  const spine = new Bone();
  spine.name = 'Spine';
  spine.position.y = 1;
  hips.add(spine);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 1.7, 0, 0.5, 0, 0], 3));
  geo.setAttribute('skinIndex', new Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0], 4));
  geo.setAttribute('skinWeight', new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  const mesh = new SkinnedMesh(geo, new MeshStandardMaterial());
  const scene = new Group();
  scene.add(hips, mesh);
  scene.updateMatrixWorld(true);
  mesh.bind(new Skeleton([hips, spine]));
  const q = (n: string) => new QuaternionKeyframeTrack(`${n}.quaternion`, [0], [0, 0, 0, 1]);
  const names = ['Idle_11', 'Running', 'Walking', 'Right_Hand_Sword_Slash', 'Left_Hook_from_Guard', 'Charged_Slash', 'Left_Slash', 'Skill_01', 'Charged_Spell_Cast', 'Gunshot_Reaction', 'falling_down'];
  return buildTemplate(INNAE, { scene, animations: names.map((n) => new AnimationClip(n, 1.5, [q('Hips'), q('Spine')])) });
}

function deferred<T>(): { promise: Promise<T>; resolve(v: T): void; reject(e: unknown): void } {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const skinnedRoots = (scene: Scene): Object3D[] => scene.children.filter((c) => !(c instanceof InstancedMesh));

/** A mixer that records disposal (the controller's `dispose` = stopAllAction + uncacheRoot). */
function spyMixer(): MixerLike & { stopped: number; uncached: Object3D[] } {
  const m = {
    stopped: 0,
    uncached: [] as Object3D[],
    clipAction(): never {
      throw new Error('not animated in this test');
    },
    update() {},
    stopAllAction() {
      m.stopped++;
    },
    uncacheRoot(root: Object3D) {
      m.uncached.push(root);
    },
  };
  return m;
}

const views = (scene: Scene, opts: Partial<UnitViewsOptions> & Pick<UnitViewsOptions, 'load'>) => createUnitViews(scene, 4, { warn: () => {}, ...opts });

const idle = (patch: Partial<AnimInput> = {}): AnimInput => ({ nowTick: 0, speed: 0, moveSpeed: 4, dead: false, action: null, dash: null, hurt: false, ...patch });

describe('viewFactory (unit views: one ring batch, a placeholder or a skinned body per visual)', () => {
  it('a skinned visual shows the placeholder until the load resolves, then the skinned body', async () => {
    const scene = new Scene();
    const d = deferred<UnitModelTemplate>();
    const v = views(scene, { load: () => d.promise });
    v.add('h', 'c1_innae', 'own');
    v.add('c', 'placeholder.chaser', 'enemy');
    v.setPose('h', 3, 4, 0);
    expect(v.kindOf('h')).toBe('placeholder');
    expect(v.placeholders.has('h')).toBe(true);
    expect(skinnedRoots(scene)).toHaveLength(0);

    d.resolve(template());
    await flush();
    expect(v.kindOf('h')).toBe('skinned');
    expect(v.placeholders.has('h')).toBe(false); // the placeholder body is gone for that unit
    expect(v.kindOf('c')).toBe('placeholder');
    const root = v.skinned.rootOf('h')!;
    expect(skinnedRoots(scene)).toEqual([root]);
    expect(root.position.toArray()).toEqual([3, 0, 4]); // the last pose is applied on attach
    expect(v.debugOf('h')).toMatchObject({ kind: 'skinned' });
    expect(v.debugOf('c')).toEqual({ kind: 'placeholder' });
    expect(v.debugOf('nope')).toBeNull();
    v.dispose();
  });

  it('a load failure keeps the placeholder, logs once and never throws', async () => {
    const scene = new Scene();
    const warn = vi.fn();
    const load = vi.fn(() => Promise.reject(new Error('404')));
    const v = views(scene, { load, warn });
    v.add('a', 'c1_innae', 'own');
    v.add('b', 'c1_innae', 'ally');
    await flush();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/c1_innae/);
    expect(v.kindOf('a')).toBe('placeholder');
    expect(v.kindOf('b')).toBe('placeholder');
    expect(v.skinned.count).toBe(0);
    // A unit added later with the failed visual stays a placeholder without another load.
    const calls = load.mock.calls.length;
    v.add('c', 'c1_innae', 'enemy');
    await flush();
    expect(load.mock.calls.length).toBe(calls);
    expect(v.kindOf('c')).toBe('placeholder');
    expect(warn).toHaveBeenCalledTimes(1);
    v.dispose();
  });

  it('removing before the load resolves: no attach, nothing leaked', async () => {
    const scene = new Scene();
    const d = deferred<UnitModelTemplate>();
    const controller = vi.fn((model: ConstructorParameters<typeof AnimationController>[0], def: SkinnedVisual) => new AnimationController(model, def, spyMixer()));
    const v = views(scene, { load: () => d.promise, controller });
    v.add('h', 'c1_innae', 'own');
    v.remove('h');
    d.resolve(template());
    await flush();
    expect(controller).not.toHaveBeenCalled();
    expect(skinnedRoots(scene)).toHaveLength(0);
    expect(v.skinned.count).toBe(0);
    expect(v.kindOf('h')).toBeNull();
    expect(v.rings.has('h')).toBe(false);
    expect(v.placeholders.has('h')).toBe(false);
    v.dispose();
  });

  it('remove disposes the mixer (stopAllAction / uncacheRoot) and the cloned material', async () => {
    const scene = new Scene();
    const mixer = spyMixer();
    const v = views(scene, { load: () => Promise.resolve(template()), controller: (model, def) => new AnimationController(model, def, mixer) });
    v.add('h', 'c1_innae', 'own');
    await flush();
    const root = v.skinned.rootOf('h')!;
    const material = v.skinned.modelOf('h')!.material;
    let disposed = false;
    material.addEventListener('dispose', () => (disposed = true));
    v.remove('h');
    expect(mixer.stopped).toBe(1);
    expect(mixer.uncached).toEqual([root]);
    expect(disposed).toBe(true);
    expect(root.parent).toBeNull();
    expect(skinnedRoots(scene)).toHaveLength(0);
    v.dispose();
  });

  it('every unit has a ring (placeholder, pending and attached skinned), all in one batch', async () => {
    const scene = new Scene();
    const d = deferred<UnitModelTemplate>();
    const v = views(scene, { load: () => d.promise });
    v.add('p', 'placeholder.unit', 'ally');
    v.add('h', 'c1_innae', 'own');
    expect(v.rings.has('p') && v.rings.has('h')).toBe(true);
    d.resolve(template());
    await flush();
    v.add('h2', 'c1_innae', 'enemy');
    await flush();
    for (const id of ['p', 'h', 'h2']) expect(v.rings.has(id), id).toBe(true);
    expect(v.rings.count).toBe(3);
    expect(v.rings.drawCalls).toBe(1);
    v.dispose();
  });

  it('draw calls: placeholders stay O(1) (1 ring batch + 3 body parts), each attached skinned unit adds 1', async () => {
    const scene = new Scene();
    const v = views(scene, { load: () => Promise.resolve(template()) });
    for (let i = 0; i < 50; i++) v.add(`c${i}`, 'placeholder.chaser', 'enemy');
    expect(v.drawCalls()).toBe(4);
    v.add('h', 'c1_innae', 'own');
    await flush();
    expect(v.drawCalls()).toBe(4); // attached but not posed yet: not drawn
    v.setPose('h', 1, 1, 0);
    expect(v.drawCalls()).toBe(5);
    v.hide('h');
    expect(v.drawCalls()).toBe(4);
    v.dispose();
  });

  it('yawOffset is applied: a facing of 0 renders the model forward (+Z in model space) along world +x', async () => {
    const scene = new Scene();
    const v = views(scene, { load: () => Promise.resolve(template()) });
    v.add('h', 'c1_innae', 'own');
    await flush();
    const forward = (facing: number): Vector3 => {
      v.setPose('h', 0, 0, facing);
      const root = v.skinned.rootOf('h')!;
      root.updateMatrixWorld(true);
      const mesh = v.skinned.modelOf('h')!.mesh;
      return new Vector3(0, 0, 1).transformDirection(new Matrix4().copy(mesh.matrixWorld));
    };
    const f0 = forward(0);
    expect(f0.x).toBeCloseTo(1, 6);
    expect(f0.z).toBeCloseTo(0, 6);
    const f90 = forward(Math.PI / 2); // sim +y is world +z
    expect(f90.x).toBeCloseTo(0, 6);
    expect(f90.z).toBeCloseTo(1, 6);
    v.dispose();
  });

  it('a dead skinned unit keeps its body (the death clip plays) but loses its ring; opacity fades its own material only', async () => {
    const scene = new Scene();
    const v = views(scene, { load: () => Promise.resolve(template()) });
    v.add('h', 'c1_innae', 'own');
    v.add('h2', 'c1_innae', 'ally');
    await flush();
    v.setPose('h', 1, 1, 0);
    v.setAnim('h', idle({ dead: true, deadSinceTick: 0 }));
    v.update(0.016);
    expect(v.rings.isShown('h')).toBe(false);
    expect(v.skinned.rootOf('h')!.visible).toBe(true);
    expect(v.debugOf('h')).toEqual({ kind: 'skinned', role: 'death', action: null });

    v.setOpacity('h', UNTARGETABLE_OPACITY);
    expect(v.skinned.modelOf('h')!.material.opacity).toBeCloseTo(UNTARGETABLE_OPACITY, 6);
    expect(v.skinned.modelOf('h')!.material.alphaHash).toBe(true);
    expect(v.skinned.modelOf('h2')!.material.opacity).toBe(1);
    v.dispose();
  });

  it('context loss disposes the skinned bodies; restore re-instantiates them at their last pose', async () => {
    const scene = new Scene();
    const mixers: ReturnType<typeof spyMixer>[] = [];
    const v = views(scene, {
      load: () => Promise.resolve(template()),
      controller: (model, def) => {
        const m = spyMixer();
        mixers.push(m);
        return new AnimationController(model, def, m);
      },
    });
    v.add('h', 'c1_innae', 'own');
    await flush();
    v.setPose('h', 5, 6, 0);
    v.setOpacity('h', UNTARGETABLE_OPACITY);
    const before = v.skinned.modelOf('h')!;
    let disposed = false;
    before.material.addEventListener('dispose', () => (disposed = true));

    v.contextLost();
    expect(disposed).toBe(true);
    expect(mixers[0]!.stopped).toBe(1);
    expect(skinnedRoots(scene)).toHaveLength(0);
    expect(() => v.update(0.016)).not.toThrow();
    v.setPose('h', 7, 8, 0); // poses keep arriving while the context is lost

    v.contextRestored();
    const after = v.skinned.modelOf('h')!;
    expect(after).not.toBe(before);
    expect(skinnedRoots(scene)).toEqual([after.root]);
    expect(after.root.position.toArray()).toEqual([7, 0, 8]);
    expect(after.material.opacity).toBeCloseTo(UNTARGETABLE_OPACITY, 6);
    expect(v.kindOf('h')).toBe('skinned');
    expect(mixers).toHaveLength(2);
    v.dispose();
  });
});

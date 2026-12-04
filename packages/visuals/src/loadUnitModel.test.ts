import {
  AnimationClip,
  Bone,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  MeshLambertMaterial,
  MeshStandardMaterial,
  QuaternionKeyframeTrack,
  Skeleton,
  SkinnedMesh,
  Texture,
  Uint16BufferAttribute,
  VectorKeyframeTrack,
} from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import type { SkinnedVisual } from '@arena/shared';
import { buildTemplate, clearUnitModelCache, instantiate, loadUnitModel, type GltfLike } from './loadUnitModel';

const DEF: SkinnedVisual = {
  id: 'c9_fixture',
  kind: 'skinned',
  model: 'models/characters/c9_fixture.glb',
  family: 'humanoid',
  scale: 2,
  yawOffset: Math.PI / 2,
  placeholderBody: 0,
  walkBelow: 0.4,
  clips: { idle: { clip: 'Idle', loop: true } },
  actions: { 'cast.R': { clip: 'Spell', loop: false, layer: 'upper' } },
};

function gltf(): GltfLike & { map: Texture; material: MeshStandardMaterial } {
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
  const map = new Texture();
  const material = new MeshStandardMaterial({ map });
  const mesh = new SkinnedMesh(geo, material);
  mesh.name = 'Body';
  const scene = new Group();
  scene.add(hips, mesh);
  scene.updateMatrixWorld(true); // bind inverses come from the bones' world matrices
  mesh.bind(new Skeleton([hips, spine]));
  const q = (n: string) => new QuaternionKeyframeTrack(`${n}.quaternion`, [0], [0, 0, 0, 1]);
  return { scene, animations: [new AnimationClip('Idle', 2, [q('Hips'), q('Spine')]), new AnimationClip('Spell', 2.4, [q('Hips'), q('Spine')])], map, material };
}

afterEach(() => clearUnitModelCache());

describe('buildTemplate', () => {
  it('swaps the material for a Lambert one with the same map and disposes the old one', () => {
    const src = gltf();
    let disposed = false;
    src.material.addEventListener('dispose', () => (disposed = true));
    const t = buildTemplate(DEF, src);
    expect(t.material).toBeInstanceOf(MeshLambertMaterial);
    expect(t.material.map).toBe(src.map);
    expect(t.mesh.material).toBe(t.material);
    expect(disposed).toBe(true);
  });

  it('indexes clips and durations by name and builds upper-body clips for action metas', () => {
    const t = buildTemplate(DEF, gltf());
    expect([...t.clips.keys()]).toEqual(['Idle', 'Spell']);
    expect(t.clipDurations.get('Spell')).toBe(2.4);
    expect([...t.upperClips.keys()]).toEqual(['Spell']);
    expect(t.upperClips.get('Spell')!.tracks.map((tr) => tr.name)).toEqual(['Spine.quaternion']);
    expect(t.height).toBeCloseTo(1.7 * DEF.scale, 6);
  });

  it('builds upper-body clips for every action clip (attack variants, casts) but not for full-layer ones or base roles', () => {
    const def: SkinnedVisual = {
      ...DEF,
      clips: { idle: { clip: 'Idle', loop: true }, attack: { clip: 'SlashA', loop: false, hitTime: 0.5, variants: ['SlashA', 'SlashB'] } },
      actions: { 'cast.W': { clip: 'Spell', loop: false }, 'cast.E': { clip: 'Skill', loop: false, layer: 'full' } },
    };
    const src = gltf();
    const q = (n: string) => new QuaternionKeyframeTrack(`${n}.quaternion`, [0], [0, 0, 0, 1]);
    const extra = ['SlashA', 'SlashB', 'Skill'].map((n) => new AnimationClip(n, 1, [q('Hips'), q('Spine')]));
    const t = buildTemplate(def, { scene: src.scene, animations: [...src.animations, ...extra] });
    expect([...t.upperClips.keys()].sort()).toEqual(['SlashA', 'SlashB', 'Spell']);
  });

  it('rejects a GLB without a skinned mesh', () => {
    expect(() => buildTemplate(DEF, { scene: new Group(), animations: [] })).toThrow(/skinned mesh/);
  });
});

/** The fixture rig with two foot bones swinging in anti-phase along z (feet pass at 0 and half the period) as a 'Walk' clip. */
function walkingGltf(): GltfLike {
  const g = gltf();
  const hips = g.scene.getObjectByName('Hips')!;
  for (const n of ['LeftFoot', 'RightFoot']) {
    const b = new Bone();
    b.name = n;
    hips.add(b);
  }
  const track = (n: string, phase: number) => {
    const times = Array.from({ length: 25 }, (_, i) => (i / 24) * 1.2);
    return new VectorKeyframeTrack(`${n}.position`, times, times.flatMap((t) => [0, 0.05, 0.3 * Math.sin(2 * Math.PI * (t / 1.2 + phase))]));
  };
  return { scene: g.scene, animations: [...g.animations, new AnimationClip('Walk', 1.2, [track('LeftFoot', 0), track('RightFoot', 0.5)])] };
}

const WALK_DEF: SkinnedVisual = { ...DEF, clips: { idle: { clip: 'Idle', loop: true }, run: { clip: 'Walk', loop: true } } };

describe('template.exitTimes', () => {
  it('detects the neutral times from the feet, once per template', () => {
    const t = buildTemplate(WALK_DEF, walkingGltf());
    const times = t.exitTimes('Walk');
    expect(times).toHaveLength(2);
    expect(Math.abs(times[0]!)).toBeLessThan(0.03);
    expect(Math.abs(times[1]! - 0.6)).toBeLessThan(0.03);
    expect(t.exitTimes('Walk')).toBe(times);
  });

  it('data exitTimes override detection', () => {
    const def: SkinnedVisual = { ...WALK_DEF, clips: { ...WALK_DEF.clips, run: { clip: 'Walk', loop: true, exitTimes: [0.2, 0.9] } } };
    expect(buildTemplate(def, walkingGltf()).exitTimes('Walk')).toEqual([0.2, 0.9]);
  });

  it('a visual with data exitTimes but no feet uses them without throwing; without data and feet it is empty', () => {
    const def: SkinnedVisual = { ...DEF, clips: { idle: { clip: 'Idle', loop: true, exitTimes: [0.5] } } };
    const t = buildTemplate(def, gltf());
    expect(t.exitTimes('Idle')).toEqual([0.5]);
    expect(buildTemplate(DEF, gltf()).exitTimes('Idle')).toEqual([]);
    expect(buildTemplate(DEF, gltf()).exitTimes('Nope')).toEqual([]);
  });

  it('detection leaves the template pose untouched', () => {
    const t = buildTemplate(WALK_DEF, walkingGltf());
    const before = t.scene.getObjectByName('LeftFoot')!.position.clone();
    t.exitTimes('Walk');
    expect(t.scene.getObjectByName('LeftFoot')!.position.equals(before)).toBe(true);
  });
});

describe('instantiate', () => {
  it('clones the skeleton per unit, with its own material (fades per unit) on the shared map', () => {
    const t = buildTemplate(DEF, gltf());
    const a = instantiate(t);
    const b = instantiate(t);
    expect(a.mesh).not.toBe(t.mesh);
    expect(a.mesh.skeleton.bones[0]).not.toBe(b.mesh.skeleton.bones[0]);
    expect(a.mesh.skeleton.bones[0]!.name).toBe('Hips');
    expect(a.material).not.toBe(b.material);
    expect(a.material.map).toBe(t.material.map);
    expect(a.mesh.material).toBe(a.material);
    expect(a.template).toBe(t);
    const inner = a.root.children[0]!;
    expect(inner.scale.x).toBe(2);
    expect(inner.rotation.y).toBeCloseTo(Math.PI / 2, 9);
    a.dispose();
  });
});

describe('loadUnitModel', () => {
  it('loads each visual id once (one cached template) and retries after a failure', async () => {
    const calls: string[] = [];
    const load = async (url: string) => {
      calls.push(url);
      return gltf();
    };
    const [a, b] = await Promise.all([loadUnitModel(DEF, 'm.glb', load), loadUnitModel(DEF, 'm.glb', load)]);
    expect(a).toBe(b);
    expect(calls).toEqual(['m.glb']);
    await loadUnitModel({ ...DEF, id: 'c8_other' }, 'o.glb', load);
    expect(calls).toEqual(['m.glb', 'o.glb']);

    const failing = async (): Promise<GltfLike> => {
      throw new Error('404');
    };
    const def3 = { ...DEF, id: 'c7_broken' };
    await expect(loadUnitModel(def3, 'x.glb', failing)).rejects.toThrow('404');
    await expect(loadUnitModel(def3, 'x.glb', load)).resolves.toBeDefined();
  });
});

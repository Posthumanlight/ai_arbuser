import { AnimationClip, Bone, BufferGeometry, Float32BufferAttribute, Group, MeshLambertMaterial, MeshStandardMaterial, PerspectiveCamera, Scene, Skeleton, SkinnedMesh, Texture, Uint16BufferAttribute, type Object3D, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { visualDef, type SkinnedVisual } from '@arena/shared';
import { buildTemplate } from '@arena/visuals';
import { UNTARGETABLE_OPACITY } from './bodyViews';
import { createModelWarmer } from './warmUnitModel';

function template() {
  const hips = new Bone();
  hips.name = 'Hips';
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 1.7, 0, 0.5, 0, 0], 3));
  geo.setAttribute('skinIndex', new Uint16BufferAttribute(new Array(12).fill(0), 4));
  geo.setAttribute('skinWeight', new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  const mesh = new SkinnedMesh(geo, new MeshStandardMaterial({ map: new Texture() }));
  const scene = new Group();
  scene.add(hips, mesh);
  scene.updateMatrixWorld(true);
  mesh.bind(new Skeleton([hips]));
  return buildTemplate(visualDef('c1_innae') as SkinnedVisual, { scene, animations: [new AnimationClip('Idle_11', 1, [])] });
}

describe('createModelWarmer (GPU warm-up before the first unit attaches)', () => {
  it('uploads the texture and compiles the plain and the faded program on throwaway instances; keeps their materials (three keeps the programs), frees their bone textures', async () => {
    const t = template();
    const textures: Texture[] = [];
    const compiled: { root: Object3D; target: Scene | null; alphaHash: boolean; opacity: number; material: MeshLambertMaterial }[] = [];
    const renderer = {
      initTexture: (tex: Texture) => textures.push(tex),
      compileAsync: (root: Object3D, _camera: unknown, target: Scene | null) => {
        let material: MeshLambertMaterial | null = null;
        root.traverse((o) => {
          if (o instanceof SkinnedMesh) material = o.material as MeshLambertMaterial;
        });
        const m = material as unknown as MeshLambertMaterial;
        m.addEventListener('dispose', () => freed.push(m));
        root.traverse((o) => {
          if (o instanceof SkinnedMesh) {
            const sk = o.skeleton;
            const dispose = sk.dispose.bind(sk);
            sk.dispose = () => {
              skeletonsFreed++;
              dispose();
            };
          }
        });
        compiled.push({ root, target, alphaHash: m.alphaHash, opacity: m.opacity, material: m });
        return Promise.resolve();
      },
    } as unknown as WebGLRenderer;
    const freed: MeshLambertMaterial[] = [];
    let skeletonsFreed = 0;
    const scene = new Scene();
    await createModelWarmer(renderer, new PerspectiveCamera(), scene, () => Promise.resolve())(t);
    expect(textures).toEqual([t.material.map]);
    expect(compiled).toHaveLength(2);
    expect(compiled.every((c) => c.target === scene)).toBe(true); // the game scene's lights
    expect(compiled.map((c) => c.alphaHash)).toEqual([false, true]);
    expect(compiled[1]!.opacity).toBeCloseTo(UNTARGETABLE_OPACITY, 6);
    // Disposing the last material of a program makes three delete the program, and the first real unit would
    // compile it again in a game frame: the warm-up materials stay alive; their bone textures are freed.
    expect(freed).toEqual([]);
    expect(skeletonsFreed).toBe(2);
    expect(compiled.every((c) => c.material !== t.material)).toBe(true);
    expect(compiled.every((c) => c.root.parent === null)).toBe(true);
  });

  it('draws each instance in the game scene for two frames, one after the other (the first draw builds the GPU pipeline), tiny, then removes them', async () => {
    const t = template();
    const renderer = { initTexture: () => undefined, compileAsync: () => Promise.resolve() } as unknown as WebGLRenderer;
    const scene = new Scene();
    const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 200);
    camera.position.set(40, 20, 15); // looking far from the origin
    camera.lookAt(40, 0, 0);
    camera.updateMatrixWorld();
    const seen: number[] = [];
    let frames = 0;
    const nextFrame = (): Promise<void> => {
      frames++;
      seen.push(scene.children.length); // what the frame loop would draw this frame
      for (const c of scene.children) {
        expect(c.scale.x).toBeLessThan(0.1); // a few pixels at most
        // In view, so it really rasterises (drivers build the pixel stage at the first drawn pixel).
        const ndc = c.position.clone().project(camera);
        expect(Math.abs(ndc.x)).toBeLessThan(1);
        expect(Math.abs(ndc.y)).toBeLessThan(1);
        expect(Math.abs(ndc.z)).toBeLessThan(1);
        let culled = false;
        c.traverse((o) => {
          if (o instanceof SkinnedMesh && o.frustumCulled) culled = true;
        });
        expect(culled).toBe(false); // drawn even off-camera
      }
      return Promise.resolve();
    };
    await createModelWarmer(renderer, camera, scene, nextFrame)(t);
    // One program per frame pair (plain, then faded): two smaller first-draw stalls instead of one big one.
    expect(frames).toBe(4);
    expect(seen).toEqual([1, 1, 1, 1]);
    expect(scene.children).toHaveLength(0);
  });

  it('frees the throwaway instances even when compiling fails', async () => {
    const t = template();
    const disposed: unknown[] = [];
    const renderer = {
      initTexture: () => undefined,
      compileAsync: (root: Object3D) => {
        root.traverse((o) => {
          if (o instanceof SkinnedMesh) (o.material as MeshLambertMaterial).addEventListener('dispose', () => disposed.push(o));
        });
        return Promise.reject(new Error('context lost'));
      },
    } as unknown as WebGLRenderer;
    await expect(createModelWarmer(renderer, new PerspectiveCamera(), new Scene())(t)).rejects.toThrow('context lost');
    expect(disposed).toHaveLength(1); // the plain instance's material (the faded one never got to compile)
  });
});

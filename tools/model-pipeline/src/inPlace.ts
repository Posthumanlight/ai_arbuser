import type { AnimationChannel, Document, Node } from '@gltf-transform/core';
import type { SkinnedVisual } from '@arena/shared';
import { clipFlags } from './clips';

/** The skin's root joint (the hips of a humanoid): the joint whose parent is not a joint. */
export function rootJoint(doc: Document): Node | undefined {
  const skin = doc.getRoot().listSkins()[0];
  if (!skin) return undefined;
  const joints = new Set(skin.listJoints());
  return skin.listJoints().find((j) => {
    const parent = j.getParentNode();
    return !parent || !joints.has(parent);
  });
}

function rootTranslation(doc: Document, clip: string): AnimationChannel | undefined {
  const root = rootJoint(doc);
  const anim = doc.getRoot().listAnimations().find((a) => a.getName() === clip);
  return anim?.listChannels().find((c) => c.getTargetNode() === root && c.getTargetPath() === 'translation');
}

/** Uniform world scale of the root joint's parent (the Mixamo Armature's 0.01), turning its keys into world units. */
function parentWorldScale(node: Node): number {
  const parent = node.getParentNode();
  if (!parent) return 1;
  const m = parent.getWorldMatrix();
  return Math.hypot(m[0], m[1], m[2]);
}

/** The root joint's X/Z translation keys of one clip, in world units; undefined when the clip has no such track. */
export function rootXZ(doc: Document, clip: string): Array<[number, number]> | undefined {
  const root = rootJoint(doc);
  const out = rootTranslation(doc, clip)?.getSampler()?.getOutput();
  if (!root || !out) return undefined;
  const scale = parentWorldScale(root);
  const v = [0, 0, 0];
  return Array.from({ length: out.getCount() }, (_, i) => {
    out.getElement(i, v);
    return [(v[0] ?? 0) * scale, (v[2] ?? 0) * scale];
  });
}

/** Largest X or Z extent of a key list (world units). */
export function xzSpread(keys: ReadonlyArray<readonly [number, number]>): number {
  if (keys.length === 0) return 0;
  const xs = keys.map((k) => k[0]);
  const zs = keys.map((k) => k[1]);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
}

/**
 * Puts clips in place, since the sim moves the unit:
 * - every clip without `keepRoot`: the frame-0 X/Z of the root translation is subtracted from every key (Y untouched),
 *   so the clip starts on the unit's origin;
 * - loop clips additionally drop the remaining X/Z sway (hips pinned over the origin), as frame-0 subtraction alone
 *   leaves Running/Walking swaying 6-8 cm and Boxing_Practice wandering 1.4 m.
 * `keepRoot` clips (death falls) keep their root motion untouched.
 */
export function makeInPlace(doc: Document, def: SkinnedVisual): void {
  const { loops, keepRoot } = clipFlags(def);
  for (const anim of doc.getRoot().listAnimations()) {
    const name = anim.getName();
    if (keepRoot.has(name)) continue;
    const channel = rootTranslation(doc, name);
    const sampler = channel?.getSampler();
    if (!sampler) continue;
    if (sampler.getInterpolation() === 'CUBICSPLINE') throw new Error(`${name}: CUBICSPLINE root translation is not supported`);
    // Own the output accessor, so editing it never touches another clip sharing it.
    const shared = sampler.getOutput();
    if (!shared) continue;
    const out = shared.clone();
    sampler.setOutput(out);
    if (shared.listParents().length <= 1) shared.dispose();
    const keys = out.getArray();
    if (!keys) continue;
    const x0 = keys[0] ?? 0;
    const z0 = keys[2] ?? 0;
    const pin = loops.has(name);
    for (let i = 0; i + 2 < keys.length; i += 3) {
      keys[i] = pin ? 0 : (keys[i] ?? 0) - x0;
      keys[i + 2] = pin ? 0 : (keys[i + 2] ?? 0) - z0;
    }
    out.setArray(keys);
  }
}

import type { BufferAttribute, InstancedBufferAttribute, Material } from 'three';

/**
 * The one hashed-alpha fade (untargetable units, CLAUDE.md "one hashed-alpha fade helper"). Alpha is drawn
 * with `alphaHash` (a stable stipple): every unit stays in the opaque pass with correct depth, so a faded
 * unit inside a crowd hides nothing behind it and no draw call or sorting is added. Opacity 1 is never
 * discarded. Two forms share it:
 * - per-unit materials (skinned models): `applyFade(material, opacity)` sets the material opacity;
 * - instanced batches (placeholder bodies): `makeInstanceFadeable` multiplies alpha by the per-instance
 *   `INSTANCE_OPACITY_ATTR` attribute, written with `applyInstanceFade`.
 */
export function fadeOpacity(opacity: number): number {
  return Math.min(1, Math.max(0, opacity));
}

/** Per-instance opacity attribute (one float per instance) read by `makeInstanceFadeable` materials. */
export const INSTANCE_OPACITY_ATTR = 'instanceOpacity';

/** Fades a per-unit material (its own instance, never a shared one) to `opacity` in [0, 1]. */
export function applyFade(material: Material, opacity: number): void {
  if (!material.alphaHash) {
    material.alphaHash = true;
    material.needsUpdate = true; // one recompile; later fades only change the opacity uniform
  }
  material.opacity = fadeOpacity(opacity);
}

/** Makes a shared instanced material's alpha follow the per-instance `INSTANCE_OPACITY_ATTR`. */
export function makeInstanceFadeable<M extends Material>(material: M): M {
  material.alphaHash = true;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float ${INSTANCE_OPACITY_ATTR};\nvarying float vInstanceOpacity;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvInstanceOpacity = ${INSTANCE_OPACITY_ATTR};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vInstanceOpacity;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vInstanceOpacity;');
  };
  material.customProgramCacheKey = () => 'unit-instance-opacity';
  return material;
}

/** Writes instance `index`'s opacity (clamped to [0, 1]); the caller flags the attribute for upload. */
export function applyInstanceFade(attribute: InstancedBufferAttribute | BufferAttribute, index: number, opacity: number): void {
  attribute.setX(index, fadeOpacity(opacity));
}

import { InstancedBufferAttribute, MeshLambertMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { applyFade, applyInstanceFade, INSTANCE_OPACITY_ATTR, makeInstanceFadeable } from './fade';

describe('hashed-alpha fade (one helper for instanced and per-unit materials)', () => {
  it('applyFade: a per-unit material fades with hashed alpha in the opaque pass, clamped to [0, 1]', () => {
    const m = new MeshLambertMaterial();
    applyFade(m, 0.5);
    expect(m.alphaHash).toBe(true);
    expect(m.transparent).toBe(false);
    expect(m.opacity).toBe(0.5);
    const version = m.version;
    applyFade(m, 1.7);
    expect(m.opacity).toBe(1);
    expect(m.version).toBe(version); // no recompile once hashed
    applyFade(m, -1);
    expect(m.opacity).toBe(0);
  });

  it('makeInstanceFadeable: alpha × the per-instance attribute, one shared program', () => {
    const m = makeInstanceFadeable(new MeshLambertMaterial());
    expect(m.alphaHash).toBe(true);
    expect(m.customProgramCacheKey()).toBe('unit-instance-opacity');
    const shader = { vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>' };
    // @ts-expect-error a minimal shader stub (only the two sources are patched)
    m.onBeforeCompile(shader, undefined);
    expect(shader.vertexShader).toContain(`attribute float ${INSTANCE_OPACITY_ATTR};`);
    expect(shader.fragmentShader).toContain('diffuseColor.a *= vInstanceOpacity;');
  });

  it('applyInstanceFade writes one clamped instance value', () => {
    const attr = new InstancedBufferAttribute(new Float32Array(3).fill(1), 1);
    applyInstanceFade(attr, 1, 0.5);
    applyInstanceFade(attr, 2, 3);
    expect([attr.getX(0), attr.getX(1), attr.getX(2)]).toEqual([1, 0.5, 1]);
  });
});

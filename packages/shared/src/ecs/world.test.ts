import { describe, expect, it } from 'vitest';
import { defineComponent, World } from './index';

const A = defineComponent<{ v: number }>('a');
const B = defineComponent<{ s: string }>('b');

function scripted(): number[] {
  const w = new World();
  const ids = [w.create(), w.create(), w.create(), w.create()];
  for (const id of ids) w.add(id, A, { v: id });
  w.flush();
  w.remove(ids[1]!, A);
  w.destroy(ids[2]!);
  const extra = w.create();
  w.add(extra, A, { v: 99 });
  w.flush();
  return [...w.query(A).entities];
}

describe('World', () => {
  it('add is invisible until flush', () => {
    const w = new World();
    const e = w.create();
    w.add(e, A, { v: 1 });
    expect(w.has(e, A)).toBe(false);
    expect(w.query(A).entities).toEqual([]);
    w.flush();
    expect(w.has(e, A)).toBe(true);
    expect(w.get(e, A)).toEqual({ v: 1 });
  });

  it('query returns entities having all components', () => {
    const w = new World();
    const ab = w.create();
    const a = w.create();
    w.add(ab, A, { v: 1 });
    w.add(ab, B, { s: 'x' });
    w.add(a, A, { v: 2 });
    w.flush();
    expect(w.query(A, B).entities).toEqual([ab]);
    expect([...w.query(A).entities].sort()).toEqual([ab, a].sort());
  });

  it('iteration order is identical for identical operation sequences', () => {
    expect(scripted()).toEqual(scripted());
  });

  it('destroy removes from every store and alive() becomes false after flush', () => {
    const w = new World();
    const e = w.create();
    w.add(e, A, { v: 1 });
    w.add(e, B, { s: 'y' });
    w.flush();
    w.destroy(e);
    expect(w.alive(e)).toBe(true);
    w.flush();
    expect(w.alive(e)).toBe(false);
    expect(w.has(e, A)).toBe(false);
    expect(w.has(e, B)).toBe(false);
    expect(w.query(A).entities).toEqual([]);
  });

  it('ids are never reused', () => {
    const w = new World();
    const first = w.create();
    w.destroy(first);
    w.flush();
    const second = w.create();
    expect(second).toBeGreaterThan(first);
  });

  it('mutating a component value is immediately visible', () => {
    const w = new World();
    const e = w.create();
    w.add(e, A, { v: 1 });
    w.flush();
    w.getOrThrow(e, A).v = 5;
    expect(w.get(e, A)?.v).toBe(5);
  });

  it('query cache updates after remove', () => {
    const w = new World();
    const e = w.create();
    w.add(e, A, { v: 1 });
    w.flush();
    const q = w.query(A);
    expect(q.entities).toEqual([e]);
    w.remove(e, A);
    w.flush();
    expect(w.query(A).entities).toEqual([]);
  });

  it('query returns the identical handle for the same component set', () => {
    const w = new World();
    expect(w.query(A)).toBe(w.query(A));
    expect(w.query(A, B)).toBe(w.query(A, B));
    expect(w.query(A)).not.toBe(w.query(A, B));
  });

  it('getOrThrow throws for a missing component', () => {
    const w = new World();
    const e = w.create();
    expect(() => w.getOrThrow(e, A)).toThrow(/a/);
  });
});

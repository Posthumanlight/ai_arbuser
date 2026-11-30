import { sanitizeMoveInput, type Intent, type MoveInputLike } from '@arena/shared';
import { describe, expect, it } from 'vitest';
import { InputAdapter } from './inputAdapter';

const frame = (f: Partial<MoveInputLike> = {}): MoveInputLike => ({ dx: 0, dy: 0, tx: 0, ty: 0, clickSeq: 0, cmd: 0, target: 0, ...f });

/** Feeds real (non-idle) frames and returns what the adapter produced for each. */
function feed(adapter: InputAdapter, frames: MoveInputLike[]): (Intent | null)[] {
  return frames.map((f) => adapter.update(f, false));
}

describe('InputAdapter', () => {
  it('stick → moveDir every real frame while held; release → stop', () => {
    const a = new InputAdapter();
    expect(feed(a, [frame({ dx: 1 }), frame({ dx: 0.5, dy: 0.5 }), frame()])).toEqual([
      { type: 'moveDir', dx: 1, dy: 0 },
      { type: 'moveDir', dx: 0.5, dy: 0.5 },
      { type: 'stop' },
    ]);
  });

  it('clickSeq change → moveTo(tx, ty); an unchanged clickSeq does nothing', () => {
    const a = new InputAdapter();
    expect(feed(a, [frame({ tx: 3, ty: -2, clickSeq: 1 }), frame({ tx: 3, ty: -2, clickSeq: 1 }), frame({ tx: 7, ty: 1, clickSeq: 2 })])).toEqual([
      { type: 'moveTo', x: 3, y: -2 },
      null,
      { type: 'moveTo', x: 7, y: 1 },
    ]);
  });

  it('clickSeq wrap-around still counts as a click', () => {
    const a = new InputAdapter();
    feed(a, [frame({ clickSeq: 65535 })]);
    expect(a.update(frame({ tx: 1, ty: 1, clickSeq: 0 }), false)).toEqual({ type: 'moveTo', x: 1, y: 1 });
  });

  it('idle ticks without a held stick produce nothing (a click move keeps going)', () => {
    const a = new InputAdapter();
    feed(a, [frame({ tx: 3, ty: 0, clickSeq: 1 })]);
    for (let i = 0; i < 20; i++) expect(a.update(frame({ tx: 3, ty: 0, clickSeq: 1 }), true)).toBeNull();
    expect(a.update(undefined, true)).toBeNull();
  });

  it('joystick auto-releases after 5 idle ticks', () => {
    const a = new InputAdapter(5);
    const held = frame({ dx: 1 });
    expect(a.update(held, false)).toEqual({ type: 'moveDir', dx: 1, dy: 0 });
    // The idle policy repeats the last frame; the adapter must not treat it as a fresh input.
    for (let i = 1; i <= 4; i++) expect(a.update(held, true), `idle tick ${i}`).toBeNull();
    expect(a.update(held, true)).toEqual({ type: 'stop' });
    for (let i = 0; i < 10; i++) expect(a.update(held, true)).toBeNull();
    // Packets resume with the stick still held → moving again.
    expect(a.update(held, false)).toEqual({ type: 'moveDir', dx: 1, dy: 0 });
  });

  it('a real frame resets the idle countdown', () => {
    const a = new InputAdapter(5);
    const held = frame({ dx: 0, dy: -1 });
    a.update(held, false);
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 4; i++) expect(a.update(held, true)).toBeNull();
      expect(a.update(held, false)).toEqual({ type: 'moveDir', dx: 0, dy: -1 });
    }
  });

  it('input precedence', () => {
    const a = new InputAdapter();
    // 1. The stick overrides an active click move.
    expect(a.update(frame({ tx: 9, ty: 9, clickSeq: 1 }), false)).toEqual({ type: 'moveTo', x: 9, y: 9 });
    expect(a.update(frame({ dx: -1, tx: 9, ty: 9, clickSeq: 1 }), false)).toEqual({ type: 'moveDir', dx: -1, dy: 0 });
    // 2. A click during a hold is ignored (the stick keeps steering)…
    expect(a.update(frame({ dx: -1, tx: 4, ty: 4, clickSeq: 2 }), false)).toEqual({ type: 'moveDir', dx: -1, dy: 0 });
    // …and is not replayed on release: releasing the stick stops the unit.
    expect(a.update(frame({ tx: 4, ty: 4, clickSeq: 2 }), false)).toEqual({ type: 'stop' });
    // 3. After release, clicks work again.
    expect(a.update(frame({ tx: 5, ty: 6, clickSeq: 3 }), false)).toEqual({ type: 'moveTo', x: 5, y: 6 });
    // 4. A moveTo that starts in the same frame as the release wins over the release's stop.
    expect(a.update(frame({ dy: 1, tx: 5, ty: 6, clickSeq: 3 }), false)).toEqual({ type: 'moveDir', dx: 0, dy: 1 });
    expect(a.update(frame({ tx: -2, ty: 8, clickSeq: 4 }), false)).toEqual({ type: 'moveTo', x: -2, y: 8 });
    // …and the stick is no longer held, so idling never auto-stops that move.
    for (let i = 0; i < 10; i++) expect(a.update(frame({ tx: -2, ty: 8, clickSeq: 4 }), true)).toBeNull();
  });
});

describe('sanitizeMoveInput', () => {
  it('clamps every field to MOVE_INPUT_FIELDS', () => {
    const f = frame({ dx: 5, dy: -7, tx: 5000, ty: -5000 });
    sanitizeMoveInput(f);
    expect(f).toEqual(frame({ dx: 1, dy: -1, tx: 1000, ty: -1000 }));
  });

  it('non-finite values become 0 (never the range minimum, which would steer the unit)', () => {
    const f = frame({ dx: Number.NaN, dy: Number.POSITIVE_INFINITY, tx: Number.NaN, ty: Number.NEGATIVE_INFINITY });
    sanitizeMoveInput(f);
    expect(f).toEqual(frame());
  });
});

describe('InputAdapter attack commands (M4)', () => {
  it('attackUnit → attack { target }, attackMove → attackMove { x, y }', () => {
    const a = new InputAdapter();
    expect(feed(a, [frame({ clickSeq: 1, cmd: 2, target: 42 }), frame({ clickSeq: 2, cmd: 1, tx: 5, ty: -1 })])).toEqual([
      { type: 'attack', target: 42 },
      { type: 'attackMove', x: 5, y: -1 },
    ]);
  });

  it('latest command wins', () => {
    const a = new InputAdapter();
    expect(feed(a, [frame({ clickSeq: 1, cmd: 2, target: 42 }), frame({ clickSeq: 2, cmd: 0, tx: 3, ty: 0 })])).toEqual([
      { type: 'attack', target: 42 },
      { type: 'moveTo', x: 3, y: 0 },
    ]);
    expect(feed(a, [frame({ clickSeq: 3, cmd: 0, tx: 1, ty: 1 }), frame({ clickSeq: 4, cmd: 2, target: 7 })])).toEqual([
      { type: 'moveTo', x: 1, y: 1 },
      { type: 'attack', target: 7 },
    ]);
  });
});

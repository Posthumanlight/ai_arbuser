import { describe, expect, it } from 'vitest';
import { readMoveFrame, sanitizeMoveInput, type MoveFrameTrack, type MoveInputLike } from './moveInput';

const frame = (f: Partial<MoveInputLike>): MoveInputLike => ({ dx: 0, dy: 0, tx: 0, ty: 0, clickSeq: 0, cmd: 0, target: 0, ...f });

describe('readMoveFrame (one real frame → action; shared by the server adapter and client prediction)', () => {
  it('stick → moveDir every frame; release → stop; idle zero frames → none', () => {
    const t: MoveFrameTrack = { stickHeld: false, lastClickSeq: 0 };
    expect(readMoveFrame(frame({}), t)).toBe('none');
    expect(readMoveFrame(frame({ dx: 1 }), t)).toBe('moveDir');
    expect(readMoveFrame(frame({ dy: -0.5 }), t)).toBe('moveDir');
    expect(t.stickHeld).toBe(true);
    expect(readMoveFrame(frame({}), t)).toBe('stop');
    expect(readMoveFrame(frame({}), t)).toBe('none');
  });

  it('a changed clickSeq → moveTo, unless the stick is held (dropped, not deferred); a click in the release frame wins', () => {
    const t: MoveFrameTrack = { stickHeld: false, lastClickSeq: 0 };
    expect(readMoveFrame(frame({ clickSeq: 1, tx: 3 }), t)).toBe('moveTo');
    expect(readMoveFrame(frame({ clickSeq: 1, tx: 3 }), t)).toBe('none');
    expect(readMoveFrame(frame({ dx: 1, clickSeq: 2 }), t)).toBe('moveDir');
    expect(readMoveFrame(frame({ clickSeq: 2 }), t)).toBe('stop'); // the held-stick click is not replayed
    readMoveFrame(frame({ dx: 1, clickSeq: 2 }), t);
    expect(readMoveFrame(frame({ clickSeq: 3 }), t)).toBe('moveTo');
    expect(t.lastClickSeq).toBe(3);
  });
});

describe('MoveInput attack commands (M4)', () => {
  it('sanitize clamps cmd and target to integers in range', () => {
    const f = frame({ cmd: 7, target: -5 });
    sanitizeMoveInput(f);
    expect([f.cmd, f.target]).toEqual([2, 0]);
    const g = frame({ cmd: 1.6, target: Number.NaN });
    sanitizeMoveInput(g);
    expect([g.cmd, g.target]).toEqual([2, 0]);
    const h = frame({ target: 12.4 });
    sanitizeMoveInput(h);
    expect(h.target).toBe(12);
  });

  it('a clickSeq change with cmd 2 → attackUnit, with cmd 1 → attackMove, with cmd 0 → moveTo', () => {
    const t: MoveFrameTrack = { stickHeld: false, lastClickSeq: 0 };
    expect(readMoveFrame(frame({ clickSeq: 1, cmd: 2, target: 9 }), t)).toBe('attackUnit');
    expect(readMoveFrame(frame({ clickSeq: 2, cmd: 1, tx: 4 }), t)).toBe('attackMove');
    expect(readMoveFrame(frame({ clickSeq: 3, cmd: 0, tx: 4 }), t)).toBe('moveTo');
    expect(readMoveFrame(frame({ clickSeq: 3, cmd: 2 }), t)).toBe('none'); // no new click
  });
});

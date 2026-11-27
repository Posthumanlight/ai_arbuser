import { describe, expect, it } from 'vitest';
import { readMoveFrame, type MoveFrameTrack, type MoveInputLike } from './moveInput';

const frame = (f: Partial<MoveInputLike>): MoveInputLike => ({ dx: 0, dy: 0, tx: 0, ty: 0, clickSeq: 0, ...f });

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

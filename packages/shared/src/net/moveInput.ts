/**
 * Movement input sent on the Colyseus input channel (`room.input()`), one frame per tick while
 * the player steers. The server's InputAdapter turns frame changes into sim Intents.
 *
 * - `dx, dy`: joystick vector (0, 0 = not held). Non-zero overrides any click move.
 * - `tx, ty, clickSeq`: click commands. A changed `clickSeq` (uint16, wraps) means a new command:
 * - `cmd` picks it (ADR 0011): 0 move to (tx, ty), 1 attack-move to (tx, ty), 2 attack unit `target` (entity id).
 */
export interface MoveInputLike {
  dx: number;
  dy: number;
  tx: number;
  ty: number;
  clickSeq: number;
  cmd: number;
  target: number;
}

/** Sanitize ranges per numeric field (the whole map fits well inside ±1000). */
/** Click command kinds carried in `cmd`. */
export const MOVE_CMD = { move: 0, attackMove: 1, attackUnit: 2 } as const;

export const MOVE_INPUT_FIELDS = { dx: [-1, 1], dy: [-1, 1], tx: [-1000, 1000], ty: [-1000, 1000], cmd: [0, 2], target: [0, 2 ** 31 - 1] } as const;

/** Fields that must be whole numbers on the wire (uint8 / uint32). */
const INTEGER_FIELDS: ReadonlySet<string> = new Set(['cmd', 'target']);

const FIELD_NAMES = Object.keys(MOVE_INPUT_FIELDS) as (keyof typeof MOVE_INPUT_FIELDS)[];

/**
 * In-place clamp to MOVE_INPUT_FIELDS. Non-finite values become 0 — not the range minimum
 * (Colyseus' map-form sanitizer sends NaN to `min`, which would steer a unit to −1 / −1000).
 * Never rejects: a malformed frame becomes a harmless one.
 */
export function sanitizeMoveInput(input: MoveInputLike): void {
  for (const k of FIELD_NAMES) {
    const v = input[k];
    const [min, max] = MOVE_INPUT_FIELDS[k];
    const clamped = Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 0;
    input[k] = INTEGER_FIELDS.has(k) ? Math.round(clamped) : clamped;
  }
}

/** Per-player state needed to read the next frame (InputAdapter on the server, the predicted hero on the client). */
export interface MoveFrameTrack {
  stickHeld: boolean;
  lastClickSeq: number;
}

/** What one real (non-idle) frame asks for; the caller builds the Intent from the frame's fields. */
export type MoveFrameAction = 'none' | 'moveDir' | 'moveTo' | 'attackMove' | 'attackUnit' | 'stop';

/**
 * Reads one real MoveInput frame (review focus 2), updating `track`. Shared by the server's InputAdapter
 * and the client's prediction so both turn a frame into the same command:
 * - stick non-zero → moveDir (every frame); it overrides a click move;
 * - stick back to zero → stop, unless a click lands in that same frame (then moveTo);
 * - `clickSeq` changed → moveTo(tx, ty), unless the stick is held: such a click is dropped, not deferred.
 * Allocation-free (the client runs it on every predicted and replayed step).
 */
export function readMoveFrame(frame: MoveInputLike, track: MoveFrameTrack): MoveFrameAction {
  const clicked = frame.clickSeq !== track.lastClickSeq;
  track.lastClickSeq = frame.clickSeq;
  if (frame.dx !== 0 || frame.dy !== 0) {
    track.stickHeld = true;
    return 'moveDir';
  }
  const released = track.stickHeld;
  track.stickHeld = false;
  if (clicked) return frame.cmd === MOVE_CMD.attackUnit ? 'attackUnit' : frame.cmd === MOVE_CMD.attackMove ? 'attackMove' : 'moveTo';
  return released ? 'stop' : 'none';
}

/**
 * Zero every field. Needed on the client: `room.input()` builds its instance from the server's
 * reflection, which carries no defaults, so fields start `undefined`.
 */
export function zeroMoveInput(input: MoveInputLike): void {
  input.dx = 0;
  input.dy = 0;
  input.tx = 0;
  input.ty = 0;
  input.clickSeq = 0;
  input.cmd = 0;
  input.target = 0;
}

/**
 * Most MoveInput frames the server lets queue per player. The server consumes one frame per tick;
 * on a reliable stream a jitter burst (or a server stall) would otherwise leave a standing queue,
 * i.e. permanent extra input latency. Beyond this many, the server collapses to the newest frame:
 * MoveInput is state-like (the newest frame carries every field, clickSeq included), so nothing is
 * lost, and the skipped frames are still acked. 2 frames (100 ms) absorbs ordinary jitter without
 * desyncing the client's per-input prediction.
 */
export const MOVE_INPUT_MAX_BACKLOG = 2;

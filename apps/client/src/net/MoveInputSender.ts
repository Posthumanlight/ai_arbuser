import { MOVE_CMD, sanitizeMoveInput, zeroMoveInput, type MoveInputLike } from '@arena/shared';

/** The slice of the SDK's `InputHandle` this sender needs (`room.input()`). */
export interface MoveInputHandle {
  readonly data: MoveInputLike;
  send(): number;
}

/** What the input devices drive (joystick → stick, right-click → click target). */
export interface MoveCommandSink {
  setStick(dx: number, dy: number): void;
  click(x: number, y: number): void;
}

/**
 * Stages movement commands into the Colyseus input channel's MoveInput frame. It never decides WHEN
 * to send: the Prediction pacer calls `sendStep()` once per fixed sim step (20 Hz, always, so the
 * predicted steps and the server-consumed frames stay 1:1), and SimReconciler predicts each send.
 *
 * - the stick is sent on every step while held (dx/dy, zero when released);
 * - a click is sent once as tx/ty with a bumped `clickSeq` (uint16, wraps); the latest click between
 *   two steps wins.
 * Values are clamped like the server's sanitizer and rounded to float32 (their wire type) before
 * sending, so the client predicts with exactly the numbers the server decodes.
 */
export class MoveInputSender implements MoveCommandSink {
  private stickX = 0;
  private stickY = 0;
  private clickX = 0;
  private clickY = 0;
  private clickPending = false;
  private clickCmd: number = MOVE_CMD.move;
  private clickTarget = 0;
  private sentStickHeld = false;
  private disposed = false;

  constructor(private readonly handle: MoveInputHandle) {
    zeroMoveInput(handle.data);
  }

  setStick(dx: number, dy: number): void {
    this.stickX = dx;
    this.stickY = dy;
  }

  click(x: number, y: number): void {
    this.stage(MOVE_CMD.move, x, y, 0);
  }

  /** Focus an enemy unit (walk into range and attack it); same ordered channel as moves (ADR 0011). */
  attackUnit(target: number): void {
    this.stage(MOVE_CMD.attackUnit, this.clickX, this.clickY, target);
  }

  /** Walk to (x, y), engaging enemies that come into range on the way. */
  attackMove(x: number, y: number): void {
    this.stage(MOVE_CMD.attackMove, x, y, 0);
  }

  private stage(cmd: number, x: number, y: number, target: number): void {
    this.clickCmd = cmd;
    this.clickX = x;
    this.clickY = y;
    this.clickTarget = target;
    this.clickPending = true;
  }

  /** The stick was pressed or released, or a click is pending, since the last step: worth sending now. */
  get hasEdge(): boolean {
    return this.clickPending || (this.stickX !== 0 || this.stickY !== 0) !== this.sentStickHeld;
  }

  /** Stages the current command and sends one frame. Returns the input seq (0 when nothing was sent). */
  sendStep(): number {
    if (this.disposed) return 0;
    const d = this.handle.data;
    d.dx = this.stickX;
    d.dy = this.stickY;
    if (this.clickPending) {
      d.tx = this.clickX;
      d.ty = this.clickY;
      d.cmd = this.clickCmd;
      d.target = this.clickTarget;
      d.clickSeq = (d.clickSeq + 1) & 0xffff;
      this.clickPending = false;
    }
    sanitizeMoveInput(d);
    d.dx = Math.fround(d.dx);
    d.dy = Math.fround(d.dy);
    d.tx = Math.fround(d.tx);
    d.ty = Math.fround(d.ty);
    this.sentStickHeld = d.dx !== 0 || d.dy !== 0;
    return this.handle.send();
  }

  /** Later steps send nothing. */
  dispose(): void {
    this.disposed = true;
    this.clickPending = false;
  }
}

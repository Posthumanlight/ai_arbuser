import { readMoveFrame, type EntityId, type Intent, type MoveFrameTrack, type MoveInputLike } from '@arena/shared';

/** Ticks without a packet before a held joystick counts as released (250 ms at 20 Hz). */
export const JOYSTICK_IDLE_RELEASE_TICKS = 5;

/**
 * Per-player translator from MoveInput frames (consumed one per tick) to sim Intents. Keeps the
 * sim free of input-channel concepts; one instance per session.
 *
 * Rules (review focus 2 and 3): a real frame is read by the shared `readMoveFrame` (the client's
 * prediction reads frames with the same function). On top of that, the idle rule lives here:
 * `idleReleaseTicks` consecutive idle ticks (no packet) with the stick held → stop. A click move
 * never times out: it needs no packets to continue.
 */
export class InputAdapter {
  private readonly track: MoveFrameTrack = { stickHeld: false, lastClickSeq: 0 };
  private idleTicks = 0;

  constructor(private readonly idleReleaseTicks = JOYSTICK_IDLE_RELEASE_TICKS) {}

  /**
   * @param latest the frame consumed this tick (on an idle tick: the repeated last frame, or undefined)
   * @param wasIdle true when no new input arrived this tick — `latest` then carries no new information
   */
  update(latest: MoveInputLike | undefined, wasIdle: boolean): Intent | null {
    if (wasIdle || latest === undefined) {
      if (!this.track.stickHeld) return null;
      if (++this.idleTicks < this.idleReleaseTicks) return null;
      this.track.stickHeld = false;
      return { type: 'stop' };
    }
    this.idleTicks = 0;
    switch (readMoveFrame(latest, this.track)) {
      case 'moveDir':
        return { type: 'moveDir', dx: latest.dx, dy: latest.dy };
      case 'moveTo':
        return { type: 'moveTo', x: latest.tx, y: latest.ty };
      case 'attackMove':
        return { type: 'attackMove', x: latest.tx, y: latest.ty };
      case 'attackUnit':
        return { type: 'attack', target: latest.target as EntityId };
      case 'stop':
        return { type: 'stop' };
      case 'none':
        return null;
    }
  }
}

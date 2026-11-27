import type { Vec2 } from '@arena/shared';

/** Any input device that picks a ground point to move to (desktop right-click; touch uses the Joystick instead). */
export interface InputSource {
  attach(el: HTMLElement): void;
  detach(): void;
  onMoveTarget(cb: (at: Vec2) => void): void;
}

/** Shared helper for sources: fan out to subscribers. */
export class MoveTargetEmitter {
  private readonly listeners: ((at: Vec2) => void)[] = [];
  on(cb: (at: Vec2) => void): void {
    this.listeners.push(cb);
  }
  emit(at: Vec2): void {
    for (const l of this.listeners) l(at);
  }
}

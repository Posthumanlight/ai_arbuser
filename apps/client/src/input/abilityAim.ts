import type { Vec2 } from '@arena/shared';

export type AimState =
  | { readonly kind: 'none' }
  /** Dragging: `dir` is the unit aim direction in screen space; `cancel` while back over the button. */
  | { readonly kind: 'aiming'; readonly dirX: number; readonly dirY: number; readonly cancel: boolean }
  | { readonly kind: 'cast'; readonly dirX: number; readonly dirY: number }
  | { readonly kind: 'quickcast' }
  | { readonly kind: 'cancelled' };

const NONE: AimState = { kind: 'none' };

/**
 * The mobile ability button gesture (controls-ux.md), as a pure state machine over pointer positions
 * in screen pixels. Dragging out of the button aims (screen direction from the button centre); releasing
 * outside casts; releasing back over the button cancels; a press that never leaves the button quick-casts.
 * Screen right = sim +x and screen down = sim +y (fixed camera yaw), so the direction maps straight to the sim.
 */
export function createAbilityAim(center: Vec2, buttonRadiusPx: number) {
  let pressed = false;
  let left = false;
  let dirX = 1;
  let dirY = 0;

  const over = (p: Vec2): boolean => Math.hypot(p.x - center.x, p.y - center.y) <= buttonRadiusPx;
  const aimAt = (p: Vec2): void => {
    const dx = p.x - center.x;
    const dy = p.y - center.y;
    const len = Math.hypot(dx, dy);
    if (len > 0) {
      dirX = dx / len;
      dirY = dy / len;
    }
  };

  return {
    down(_p: Vec2): AimState {
      pressed = true;
      left = false;
      return NONE;
    },
    move(p: Vec2): AimState {
      if (!pressed) return NONE;
      if (!over(p)) left = true;
      if (!left) return NONE;
      aimAt(p);
      return { kind: 'aiming', dirX, dirY, cancel: over(p) };
    },
    up(p: Vec2): AimState {
      if (!pressed) return NONE;
      pressed = false;
      if (!over(p)) left = true;
      if (!left) return { kind: 'quickcast' };
      if (over(p)) return { kind: 'cancelled' };
      aimAt(p);
      return { kind: 'cast', dirX, dirY };
    },
    /** The pointer was lost (pointercancel, tab hidden): nothing is cast. */
    reset(): void {
      pressed = false;
      left = false;
    },
  };
}

import type { Camera } from 'three';
import type { Vec2 } from '@arena/shared';
import { MoveTargetEmitter, type InputSource } from './InputSource';
import { screenToSim, toNdc } from './screenToSim';

const LEFT_BUTTON = 0;
const RIGHT_BUTTON = 2;

/**
 * Desktop mouse (controls-ux.md): right-click picks a ground point (move, or attack the enemy under it),
 * left-click picks a ground point (used by attack-move), and the cursor's ground point is tracked for the
 * Q/W/E/R smart-cast keys. Suppresses the context menu. Deliberately no keyboard movement (M2 owner decision).
 */
export class MouseKeyboardInput implements InputSource {
  private el: HTMLElement | null = null;
  private readonly right = new MoveTargetEmitter();
  private readonly left = new MoveTargetEmitter();
  /** Last cursor position in client pixels (re-projected on demand: the camera follows the hero). */
  private hoverX = 0;
  private hoverY = 0;
  private hasHover = false;

  constructor(private readonly camera: () => Camera) {}

  private toSim(e: PointerEvent): Vec2 | null {
    return this.el ? screenToSim(this.camera(), toNdc(this.el, e.clientX, e.clientY)) : null;
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse' || !this.el) return;
    if (e.button !== RIGHT_BUTTON && e.button !== LEFT_BUTTON) return;
    const p = this.toSim(e);
    if (!p) return;
    if (e.button === RIGHT_BUTTON) {
      e.preventDefault();
      this.right.emit(p);
    } else this.left.emit(p);
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') return;
    this.hoverX = e.clientX;
    this.hoverY = e.clientY;
    this.hasHover = true;
  };

  private readonly onContextMenu = (e: Event): void => e.preventDefault();

  attach(el: HTMLElement): void {
    this.el = el;
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('contextmenu', this.onContextMenu);
  }

  detach(): void {
    this.el?.removeEventListener('pointerdown', this.onPointerDown);
    this.el?.removeEventListener('pointermove', this.onPointerMove);
    this.el?.removeEventListener('contextmenu', this.onContextMenu);
    this.el = null;
  }

  /** Right-click ground points. */
  onMoveTarget(cb: (at: Vec2) => void): void {
    this.right.on(cb);
  }

  /** Left-click ground points. */
  onLeftClick(cb: (at: Vec2) => void): void {
    this.left.on(cb);
  }

  /** The ground point under the cursor now, through the current camera (null before the mouse moved over the canvas). */
  cursor(): Vec2 | null {
    if (!this.hasHover || !this.el) return null;
    return screenToSim(this.camera(), toNdc(this.el, this.hoverX, this.hoverY));
  }
}

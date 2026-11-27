import type { Camera } from 'three';
import type { Vec2 } from '@arena/shared';
import { MoveTargetEmitter, type InputSource } from './InputSource';
import { screenToSim, toNdc } from './screenToSim';

const RIGHT_BUTTON = 2;

/**
 * Desktop: right-click the ground to move (controls-ux.md); the point is sent as tx/ty/clickSeq.
 * Suppresses the context menu. Deliberately no keyboard movement (M2 owner decision: right-click only).
 */
export class MouseKeyboardInput implements InputSource {
  private el: HTMLElement | null = null;
  private readonly emitter = new MoveTargetEmitter();

  constructor(private readonly camera: () => Camera) {}

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse' || e.button !== RIGHT_BUTTON || !this.el) return;
    e.preventDefault();
    const p = screenToSim(this.camera(), toNdc(this.el, e.clientX, e.clientY));
    if (p) this.emitter.emit(p);
  };

  private readonly onContextMenu = (e: Event): void => e.preventDefault();

  attach(el: HTMLElement): void {
    this.el = el;
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('contextmenu', this.onContextMenu);
  }

  detach(): void {
    this.el?.removeEventListener('pointerdown', this.onPointerDown);
    this.el?.removeEventListener('contextmenu', this.onContextMenu);
    this.el = null;
  }

  onMoveTarget(cb: (at: Vec2) => void): void {
    this.emitter.on(cb);
  }
}

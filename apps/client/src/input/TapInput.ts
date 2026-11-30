import type { Camera } from 'three';
import type { Vec2 } from '@arena/shared';
import { JOYSTICK_RADIUS_PX } from './Joystick';
import { classifyGesture } from './gesture';
import { screenToSim, toNdc } from './screenToSim';

/**
 * Mobile taps (finger or pen) anywhere on the canvas: a short touch that never left the joystick dead
 * zone reports its ground point (tap-to-focus an enemy). It never moves the unit by itself: the M2 rule
 * "no tap-to-move" stands; what a tap means is decided by the subscriber.
 */
export class TapInput {
  private el: HTMLElement | null = null;
  private readonly down = new Map<number, { x: number; y: number; at: number; travel: number }>();
  private readonly listeners: ((at: Vec2) => void)[] = [];

  constructor(
    private readonly camera: () => Camera,
    private readonly now: () => number = () => performance.now(),
  ) {}

  onTap(cb: (at: Vec2) => void): void {
    this.listeners.push(cb);
  }

  attach(el: HTMLElement): void {
    this.el = el;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onCancel);
  }

  detach(): void {
    this.el?.removeEventListener('pointerdown', this.onDown);
    this.el?.removeEventListener('pointermove', this.onMove);
    this.el?.removeEventListener('pointerup', this.onUp);
    this.el?.removeEventListener('pointercancel', this.onCancel);
    this.el = null;
    this.down.clear();
  }

  private readonly onDown = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    this.down.set(e.pointerId, { x: e.clientX, y: e.clientY, at: this.now(), travel: 0 });
  };

  private readonly onMove = (e: PointerEvent): void => {
    const d = this.down.get(e.pointerId);
    if (d) d.travel = Math.max(d.travel, Math.hypot(e.clientX - d.x, e.clientY - d.y));
  };

  private readonly onUp = (e: PointerEvent): void => {
    const d = this.down.get(e.pointerId);
    this.down.delete(e.pointerId);
    if (!d || !this.el) return;
    const travel = Math.max(d.travel, Math.hypot(e.clientX - d.x, e.clientY - d.y));
    if (classifyGesture({ durationMs: this.now() - d.at, travelFrac: travel / JOYSTICK_RADIUS_PX }) !== 'tap') return;
    const p = screenToSim(this.camera(), toNdc(this.el, d.x, d.y));
    if (p) for (const l of this.listeners) l(p);
  };

  private readonly onCancel = (e: PointerEvent): void => {
    this.down.delete(e.pointerId);
  };
}

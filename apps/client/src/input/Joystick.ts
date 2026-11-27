import { joystickVector } from './joystickMath';

/** Max knob travel from the touch point; the stick reaches full length here. */
export const JOYSTICK_RADIUS_PX = 64;
/** Knob radius (touch target ≥ 44 px, mobile-first rules). */
export const JOYSTICK_KNOB_RADIUS_PX = 44;
/** Fraction of the radius inside which the stick reads as released. */
export const JOYSTICK_DEAD_ZONE = 0.1;
/** The stick starts only from touches in this left fraction of the element (the right is for abilities). */
export const JOYSTICK_ZONE_FRACTION = 0.5;

/** Visual of the floating stick, in client (viewport) pixels. */
export interface JoystickView {
  show(x: number, y: number): void;
  /** Knob offset from the base centre, already clamped to the travel radius. */
  move(dx: number, dy: number): void;
  hide(): void;
  dispose(): void;
}

/**
 * Mobile movement: a floating virtual joystick. A finger (or pen) landing on the left half of the
 * element places the stick there; dragging steers; lifting (`pointerup`) or a cancelled touch
 * (`pointercancel`) releases it, as does the tab going hidden. Emits the stick vector in screen
 * space (+y down), which with the fixed camera yaw is the sim direction (screen right = +x, down = +y).
 * Touches never pick a ground point: there is no tap-to-move.
 */
export class Joystick {
  private el: HTMLElement | null = null;
  private view: JoystickView | null = null;
  private active: number | null = null;
  private readonly origin = { x: 0, y: 0 };
  private readonly current = { x: 0, y: 0 };
  private readonly listeners: ((x: number, y: number) => void)[] = [];

  constructor(private readonly createView: (el: HTMLElement) => JoystickView = createDomJoystickView) {}

  onStick(cb: (x: number, y: number) => void): void {
    this.listeners.push(cb);
  }

  attach(el: HTMLElement): void {
    this.el = el;
    this.view = this.createView(el);
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onEnd);
    el.addEventListener('pointercancel', this.onEnd);
    el.ownerDocument?.addEventListener('visibilitychange', this.onVisibility);
  }

  detach(): void {
    this.release();
    const el = this.el;
    if (el) {
      el.removeEventListener('pointerdown', this.onDown);
      el.removeEventListener('pointermove', this.onMove);
      el.removeEventListener('pointerup', this.onEnd);
      el.removeEventListener('pointercancel', this.onEnd);
      el.ownerDocument?.removeEventListener('visibilitychange', this.onVisibility);
    }
    this.view?.dispose();
    this.view = null;
    this.el = null;
  }

  private readonly onDown = (e: PointerEvent): void => {
    if (!isFinger(e) || this.active !== null || !this.el) return;
    const r = this.el.getBoundingClientRect();
    if (e.clientX - r.left > r.width * JOYSTICK_ZONE_FRACTION) return;
    e.preventDefault();
    this.active = e.pointerId;
    this.origin.x = this.current.x = e.clientX;
    this.origin.y = this.current.y = e.clientY;
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or already-ended pointers cannot be captured; the stick still works without it.
    }
    this.view?.show(e.clientX, e.clientY);
    this.view?.move(0, 0);
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.active) return;
    this.current.x = e.clientX;
    this.current.y = e.clientY;
    const v = joystickVector(this.origin, this.current, JOYSTICK_RADIUS_PX, JOYSTICK_DEAD_ZONE);
    const dx = this.current.x - this.origin.x;
    const dy = this.current.y - this.origin.y;
    const len = Math.hypot(dx, dy);
    const k = len > JOYSTICK_RADIUS_PX ? JOYSTICK_RADIUS_PX / len : 1;
    this.view?.move(dx * k, dy * k);
    this.emit(v.x, v.y);
  };

  private readonly onEnd = (e: PointerEvent): void => {
    if (e.pointerId === this.active) this.release();
  };

  private readonly onVisibility = (): void => {
    if (this.el?.ownerDocument?.visibilityState === 'hidden') this.release();
  };

  private release(): void {
    if (this.active === null) return;
    this.active = null;
    this.view?.hide();
    this.emit(0, 0);
  }

  private emit(x: number, y: number): void {
    for (const l of this.listeners) l(x, y);
  }
}

const isFinger = (e: PointerEvent): boolean => e.pointerType === 'touch' || e.pointerType === 'pen';

/** Plain-DOM stick: a translucent base ring and a knob, fixed-positioned, never intercepting input. */
export function createDomJoystickView(el: HTMLElement): JoystickView {
  const doc = el.ownerDocument;
  const parent = el.parentElement ?? doc.body;
  const circle = (radius: number, css: Partial<CSSStyleDeclaration>): HTMLDivElement => {
    const d = doc.createElement('div');
    Object.assign(d.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: `${radius * 2}px`,
      height: `${radius * 2}px`,
      marginLeft: `${-radius}px`,
      marginTop: `${-radius}px`,
      borderRadius: '50%',
      pointerEvents: 'none',
      display: 'none',
      zIndex: '20',
      ...css,
    });
    parent.appendChild(d);
    return d;
  };
  const base = circle(JOYSTICK_RADIUS_PX + JOYSTICK_KNOB_RADIUS_PX / 2, { border: '2px solid rgba(255,255,255,0.35)', background: 'rgba(0,0,0,0.15)' });
  const knob = circle(JOYSTICK_KNOB_RADIUS_PX, { background: 'rgba(255,255,255,0.45)' });
  base.dataset.testid = 'joystick-base';
  knob.dataset.testid = 'joystick-knob';
  let ox = 0;
  let oy = 0;
  return {
    show(x, y) {
      ox = x;
      oy = y;
      base.style.transform = `translate(${x}px, ${y}px)`;
      base.style.display = 'block';
      knob.style.display = 'block';
    },
    move(dx, dy) {
      knob.style.transform = `translate(${ox + dx}px, ${oy + dy}px)`;
    },
    hide() {
      base.style.display = 'none';
      knob.style.display = 'none';
    },
    dispose() {
      base.remove();
      knob.remove();
    },
  };
}

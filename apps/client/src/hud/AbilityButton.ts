import type { Vec2 } from '@arena/shared';
import { createAbilityAim } from '../input/abilityAim';

/** On-screen ability button size (≥ 44 px touch target; controls-ux.md: ~64 px). */
export const ABILITY_BUTTON_PX = 64;

export interface AbilityButtonHandlers {
  /** While dragging: the aim direction (sim space), or null when not aiming; `cancel` while back over the button. */
  onAim(dir: Vec2 | null, cancel: boolean): void;
  /** Released after dragging out: cast along `dir` (sim space unit vector). */
  onCast(dir: Vec2): void;
  /** Pressed without dragging out: cast with aim assist. */
  onQuickCast(): void;
}

/**
 * The Q button (plain DOM until the Preact HUD), bottom-right inside the safe area. Touch-first gesture
 * (abilityAim): drag out to aim, release to cast, release back over the button to cancel, tap to
 * quick-cast. A mouse click behaves like a tap. Screen directions map to the sim directly (fixed yaw).
 */
export class AbilityButton {
  readonly el: HTMLButtonElement;
  private readonly sweep: HTMLDivElement;
  private aim: ReturnType<typeof createAbilityAim> | null = null;
  private pointer: number | null = null;

  constructor(parent: HTMLElement, label: string, private readonly handlers: AbilityButtonHandlers) {
    const b = document.createElement('button');
    b.textContent = label;
    b.setAttribute('aria-label', `Ability ${label}`);
    b.dataset.testid = `ability-${label}`;
    Object.assign(b.style, {
      position: 'fixed',
      right: 'calc(env(safe-area-inset-right, 0px) + 24px)',
      bottom: 'calc(env(safe-area-inset-bottom, 0px) + 24px)',
      width: `${ABILITY_BUTTON_PX}px`,
      height: `${ABILITY_BUTTON_PX}px`,
      borderRadius: '50%',
      font: '700 22px ui-monospace, Menlo, Consolas, monospace',
      color: '#fff',
      background: 'rgba(40,90,200,0.75)',
      border: '2px solid rgba(255,255,255,0.6)',
      touchAction: 'none',
      overflow: 'hidden',
      zIndex: '15',
    });
    const sweep = document.createElement('div');
    Object.assign(sweep.style, { position: 'absolute', inset: '0', borderRadius: '50%', pointerEvents: 'none', background: 'transparent' });
    b.appendChild(sweep);
    this.sweep = sweep;
    b.addEventListener('pointerdown', this.onDown);
    b.addEventListener('pointermove', this.onMove);
    b.addEventListener('pointerup', this.onUp);
    b.addEventListener('pointercancel', this.onCancel);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    parent.appendChild(b);
    this.el = b;
  }

  /** Cooldown remaining as a fraction (0 = ready) and whether the cast is affordable: a radial sweep plus grey-out. */
  setState(cooldownFrac: number, usable: boolean): void {
    const deg = Math.round(Math.min(1, Math.max(0, cooldownFrac)) * 360);
    this.sweep.style.background = deg > 0 ? `conic-gradient(rgba(0,0,0,0.6) ${deg}deg, transparent ${deg}deg)` : 'transparent';
    this.el.style.filter = usable ? 'none' : 'grayscale(1) brightness(0.7)';
  }

  dispose(): void {
    this.el.remove();
  }

  private center(): Vec2 {
    const r = this.el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  private readonly onDown = (e: PointerEvent): void => {
    if (this.pointer !== null) return;
    e.preventDefault();
    this.pointer = e.pointerId;
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointers can't be captured; the button still works.
    }
    this.aim = createAbilityAim(this.center(), ABILITY_BUTTON_PX / 2);
    this.aim.down({ x: e.clientX, y: e.clientY });
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointer || !this.aim) return;
    const s = this.aim.move({ x: e.clientX, y: e.clientY });
    this.handlers.onAim(s.kind === 'aiming' ? { x: s.dirX, y: s.dirY } : null, s.kind === 'aiming' && s.cancel);
  };

  private readonly onUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointer || !this.aim) return;
    const s = this.aim.up({ x: e.clientX, y: e.clientY });
    this.pointer = null;
    this.aim = null;
    this.handlers.onAim(null, false);
    if (s.kind === 'cast') this.handlers.onCast({ x: s.dirX, y: s.dirY });
    else if (s.kind === 'quickcast') this.handlers.onQuickCast();
  };

  private readonly onCancel = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointer) return;
    this.pointer = null;
    this.aim?.reset();
    this.aim = null;
    this.handlers.onAim(null, false);
  };
}

import type { AbilitySlot, Vec2 } from '@arena/shared';
import { createAbilityAim } from '../input/abilityAim';

/** Where a button sits: px from the bottom-right safe-area corner to its box, and its diameter (≥ 44 px). */
export interface AbilityButtonPlace {
  readonly slot: AbilitySlot;
  readonly right: number;
  readonly bottom: number;
  readonly size: number;
}

export interface AbilityButtonHandlers {
  /** While dragging: the drag from the button centre (screen px), or null when not aiming; `cancel` while back over the button. */
  onAim(drag: Vec2 | null, cancel: boolean): void;
  /** Released after dragging out: the drag from the button centre (screen px; its direction maps straight to the sim). */
  onCast(drag: Vec2): void;
  /** Pressed without dragging out: cast with aim assist (or at once, for an ability that takes no aim). */
  onQuickCast(): void;
}

/** What the button shows this frame (from the slot model). */
export interface AbilityButtonState {
  /** An ability is in the slot (empty slots are hidden). */
  readonly visible: boolean;
  /** Below its unlock level: a lock overlay with the level, presses do nothing. */
  readonly locked: boolean;
  readonly unlockLevel: number;
  /** Cooldown remaining as a fraction (0 = ready): the radial sweep. */
  readonly cooldownFrac: number;
  /** False greys the button out (dead hero, or a hero-resource cost that can't be paid). */
  readonly usable: boolean;
}

/**
 * One ability button (plain DOM), placed from the bottom-right safe-area corner. Touch-first gesture
 * (abilityAim): drag out to aim, release to cast, release back over the button to cancel, tap to
 * quick-cast. A mouse click behaves like a tap. Shows a cooldown sweep and, below the unlock level, a lock.
 */
export class AbilityButton {
  readonly el: HTMLButtonElement;
  private readonly sweep: HTMLDivElement;
  private readonly lock: HTMLDivElement;
  private aim: ReturnType<typeof createAbilityAim> | null = null;
  private pointer: number | null = null;
  private enabled = true;
  /** Last applied state, so unchanged frames touch no style. */
  private shown = { visible: true, locked: false, unlockLevel: 0, deg: -1, usable: true };

  constructor(
    parent: HTMLElement,
    private readonly place: AbilityButtonPlace,
    private readonly handlers: AbilityButtonHandlers,
  ) {
    const label = place.slot;
    const b = document.createElement('button');
    b.textContent = label;
    b.setAttribute('aria-label', `Ability ${label}`);
    b.dataset.testid = `ability-${label}`;
    Object.assign(b.style, {
      position: 'fixed',
      right: `calc(env(safe-area-inset-right, 0px) + ${place.right}px)`,
      bottom: `calc(env(safe-area-inset-bottom, 0px) + ${place.bottom}px)`,
      width: `${place.size}px`,
      height: `${place.size}px`,
      padding: '0',
      borderRadius: '50%',
      font: `700 ${Math.round(place.size * 0.34)}px ui-monospace, Menlo, Consolas, monospace`,
      color: '#fff',
      background: 'rgba(40,90,200,0.75)',
      border: '2px solid rgba(255,255,255,0.6)',
      touchAction: 'none',
      userSelect: 'none',
      overflow: 'hidden',
      zIndex: '15',
    });
    const sweep = document.createElement('div');
    Object.assign(sweep.style, { position: 'absolute', inset: '0', borderRadius: '50%', pointerEvents: 'none', background: 'transparent' });
    const lock = document.createElement('div');
    lock.dataset.testid = `ability-${label}-lock`;
    Object.assign(lock.style, {
      position: 'absolute',
      inset: '0',
      borderRadius: '50%',
      pointerEvents: 'none',
      display: 'none',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'rgba(10,12,20,0.78)',
      color: '#c9cfdc',
      font: '700 13px system-ui, sans-serif',
    });
    b.append(sweep, lock);
    this.sweep = sweep;
    this.lock = lock;
    b.addEventListener('pointerdown', this.onDown);
    b.addEventListener('pointermove', this.onMove);
    b.addEventListener('pointerup', this.onUp);
    b.addEventListener('pointercancel', this.onCancel);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    parent.appendChild(b);
    this.el = b;
  }

  get slot(): AbilitySlot {
    return this.place.slot;
  }

  setState(s: AbilityButtonState): void {
    const deg = Math.round(Math.min(1, Math.max(0, s.cooldownFrac)) * 360);
    const prev = this.shown;
    if (prev.visible === s.visible && prev.locked === s.locked && prev.unlockLevel === s.unlockLevel && prev.deg === deg && prev.usable === s.usable) return;
    this.shown = { visible: s.visible, locked: s.locked, unlockLevel: s.unlockLevel, deg, usable: s.usable };
    this.enabled = s.visible && !s.locked;
    if (!this.enabled) this.release();
    this.el.style.display = s.visible ? 'block' : 'none';
    this.sweep.style.background = deg > 0 ? `conic-gradient(rgba(0,0,0,0.6) ${deg}deg, transparent ${deg}deg)` : 'transparent';
    this.el.style.filter = s.usable ? 'none' : 'grayscale(1) brightness(0.7)';
    this.lock.style.display = s.locked ? 'flex' : 'none';
    this.lock.textContent = s.locked ? `Lv ${s.unlockLevel}` : '';
    this.el.setAttribute('aria-disabled', String(!this.enabled));
  }

  dispose(): void {
    this.el.remove();
  }

  private center(): Vec2 {
    const r = this.el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  /** Drops an in-progress gesture without casting (the button got locked or hidden mid-drag). */
  private release(): void {
    if (this.pointer === null) return;
    this.pointer = null;
    this.aim?.reset();
    this.aim = null;
    this.handlers.onAim(null, false);
  }

  private readonly onDown = (e: PointerEvent): void => {
    if (this.pointer !== null || !this.enabled) return;
    e.preventDefault();
    this.pointer = e.pointerId;
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointers can't be captured; the button still works.
    }
    this.aim = createAbilityAim(this.center(), this.place.size / 2);
    this.aim.down({ x: e.clientX, y: e.clientY });
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointer || !this.aim) return;
    const s = this.aim.move({ x: e.clientX, y: e.clientY });
    this.handlers.onAim(s.kind === 'aiming' ? { x: s.dx, y: s.dy } : null, s.kind === 'aiming' && s.cancel);
  };

  private readonly onUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointer || !this.aim) return;
    const s = this.aim.up({ x: e.clientX, y: e.clientY });
    this.pointer = null;
    this.aim = null;
    this.handlers.onAim(null, false);
    if (s.kind === 'cast') this.handlers.onCast({ x: s.dx, y: s.dy });
    else if (s.kind === 'quickcast') this.handlers.onQuickCast();
  };

  private readonly onCancel = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointer) return;
    this.release();
  };
}

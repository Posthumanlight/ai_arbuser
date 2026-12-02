import type { Camera } from 'three';
import { CASTABLE_SLOTS, type AbilitySlot, type Vec2 } from '@arena/shared';
import type { MoveCommandSink } from '../net/MoveInputSender';
import { Joystick, type JoystickView } from './Joystick';
import { MouseKeyboardInput } from './MouseKeyboardInput';
import { TapInput } from './TapInput';

/** Movement plus attack commands (ADR 0011: all ride the ordered input channel). */
export interface CommandSink extends MoveCommandSink {
  attackUnit?(target: number): void;
  attackMove?(x: number, y: number): void;
}

export interface MoveControlsOptions {
  /** Called with the ground point of every right-click (e.g. the click marker). */
  onTarget?: (at: Vec2) => void;
  /** Joystick visual factory (tests pass a no-op; default is the DOM view). */
  joystickView?: (el: HTMLElement) => JoystickView;
  /** The enemy entity under a ground point, or null (attack focus by right-click / tap). */
  pick?: (at: Vec2) => number | null;
  /**
   * Casts the ability in `slot` (desktop smart-cast keys Q/W/E/R) at the cursor's ground point, or with no
   * point (null) before the mouse has been over the canvas: the caller decides the aim per targeting kind.
   */
  cast?: (slot: AbilitySlot, at: Vec2 | null) => void;
}

/** Desktop smart-cast keys, one per castable slot (physical keys: `KeyQ` → Q …). The passive P has none. */
const CAST_KEYS: ReadonlyMap<string, AbilitySlot> = new Map(CASTABLE_SLOTS.map((s) => [`Key${s}`, s]));

/**
 * Wires the input devices to the command sink (controls-ux.md, M2 + M4 owner decisions):
 * - desktop: right-click the ground → move; right-click an enemy → attack it; A then left-click →
 *   attack-move (Esc or a right-click disarms); Q/W/E/R → smart-cast that slot at the cursor. No key ever
 *   moves the unit (M2 owner rule: movement is right-click or joystick only).
 * - mobile: floating joystick → stick vector; a tap on an enemy → attack it. No tap-to-move.
 * Returns a detach function.
 */
export function attachMoveControls(el: HTMLElement, camera: () => Camera, sink: CommandSink, opts: MoveControlsOptions = {}): () => void {
  const mouse = new MouseKeyboardInput(camera);
  const stick = new Joystick(opts.joystickView);
  const taps = new TapInput(camera);
  let attackMoveArmed = false;

  /** Attack the enemy under `at` if there is one; returns whether it did. */
  const focus = (at: Vec2): boolean => {
    const target = opts.pick?.(at) ?? null;
    if (target === null || !sink.attackUnit) return false;
    sink.attackUnit(target);
    return true;
  };

  mouse.onMoveTarget((at) => {
    attackMoveArmed = false;
    if (!focus(at)) sink.click(at.x, at.y);
    opts.onTarget?.(at);
  });
  mouse.onLeftClick((at) => {
    if (!attackMoveArmed || !sink.attackMove) return;
    attackMoveArmed = false;
    sink.attackMove(at.x, at.y);
    opts.onTarget?.(at);
  });
  taps.onTap((at) => void focus(at));
  stick.onStick((x, y) => sink.setStick(x, y));

  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyA') attackMoveArmed = true;
    else if (e.code === 'Escape') attackMoveArmed = false;
    else {
      const slot = CAST_KEYS.get(e.code);
      if (slot !== undefined) opts.cast?.(slot, mouse.cursor());
    }
  };
  const keys: EventTarget | undefined = typeof window === 'undefined' ? undefined : window;
  keys?.addEventListener('keydown', onKey as EventListener);

  mouse.attach(el);
  stick.attach(el);
  taps.attach(el);
  return () => {
    keys?.removeEventListener('keydown', onKey as EventListener);
    mouse.detach();
    stick.detach();
    taps.detach();
  };
}

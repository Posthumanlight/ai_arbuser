import type { Camera } from 'three';
import type { AbilitySlot, Vec2 } from '@arena/shared';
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
  /** Casts the ability in `slot` toward a ground point (desktop Q smart-cast at the cursor). */
  cast?: (slot: AbilitySlot, at: Vec2) => void;
}

/**
 * Wires the input devices to the command sink (controls-ux.md, M2 + M4 owner decisions):
 * - desktop: right-click the ground → move; right-click an enemy → attack it; A then left-click →
 *   attack-move (Esc or a right-click disarms); Q → cast toward the cursor. No keyboard movement.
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
    else if (e.code === 'KeyQ') {
      const at = mouse.cursor();
      if (at && opts.cast) opts.cast('Q', { x: at.x, y: at.y });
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

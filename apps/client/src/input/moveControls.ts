import type { Camera } from 'three';
import type { Vec2 } from '@arena/shared';
import type { MoveCommandSink } from '../net/MoveInputSender';
import { Joystick, type JoystickView } from './Joystick';
import { MouseKeyboardInput } from './MouseKeyboardInput';

export interface MoveControlsOptions {
  /** Called with the ground point of every right-click (e.g. the click marker). */
  onTarget?: (at: Vec2) => void;
  /** Joystick visual factory (tests pass a no-op; default is the DOM view). */
  joystickView?: (el: HTMLElement) => JoystickView;
}

/**
 * Wires the movement devices to the sink (M2 owner decisions):
 * - desktop: right-click the ground → click target (tx/ty/clickSeq). No keyboard movement.
 * - mobile: floating joystick → stick vector. No tap-to-move.
 * Returns a detach function.
 */
export function attachMoveControls(el: HTMLElement, camera: () => Camera, sink: MoveCommandSink, opts: MoveControlsOptions = {}): () => void {
  const mouse = new MouseKeyboardInput(camera);
  const stick = new Joystick(opts.joystickView);
  mouse.onMoveTarget((at) => {
    sink.click(at.x, at.y);
    opts.onTarget?.(at);
  });
  stick.onStick((x, y) => sink.setStick(x, y));
  mouse.attach(el);
  stick.attach(el);
  return () => {
    mouse.detach();
    stick.detach();
  };
}

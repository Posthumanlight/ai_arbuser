import type { MoveInputLike } from '@arena/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MoveInputSender } from '../net/MoveInputSender';
import { CameraRig } from '../render/CameraRig';
import type { JoystickView } from './Joystick';
import { attachMoveControls } from './moveControls';

const W = 1280;
const H = 720;

/** Just enough of an element for the input sources (Node has EventTarget but no DOM). */
class FakeElement extends EventTarget {
  getBoundingClientRect() {
    return { left: 0, top: 0, width: W, height: H, right: W, bottom: H, x: 0, y: 0 };
  }
  setPointerCapture(): void {}
  releasePointerCapture(): void {}
}

const NOOP_VIEW: JoystickView = { show() {}, move() {}, hide() {}, dispose() {} };
const ZERO: MoveInputLike = { dx: 0, dy: 0, tx: 0, ty: 0, clickSeq: 0 };

const pointer = (type: string, init: { pointerType: string; pointerId?: number; button?: number; x: number; y: number }): Event =>
  Object.assign(new Event(type, { cancelable: true }), {
    pointerType: init.pointerType,
    pointerId: init.pointerId ?? 1,
    button: init.button ?? 0,
    clientX: init.x,
    clientY: init.y,
  });

const key = (type: string, code: string): Event => Object.assign(new Event(type, { cancelable: true, bubbles: true }), { code, key: code.replace(/^Key/, '').toLowerCase() });

function setup() {
  const el = new FakeElement();
  const data = {} as MoveInputLike; // like the SDK's reflected instance: fields start undefined
  const frames: MoveInputLike[] = [];
  const sender = new MoveInputSender({ data, send: () => frames.push({ ...data }) });
  const camera = new CameraRig(W / H).camera;
  camera.updateMatrixWorld(); // the renderer does this every frame
  const detach = attachMoveControls(el as unknown as HTMLElement, () => camera, sender, { joystickView: () => NOOP_VIEW });
  /** One sim step's worth of sending (the Prediction pacer calls sendStep once per due step). */
  const steps = (n: number) => {
    for (let i = 0; i < n; i++) sender.sendStep();
  };
  return { el, frames, steps, detach };
}

describe('move controls', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('desktop keyboard input sends no movement', () => {
    // Anything listening on window/document for keys would see these too.
    const win = new EventTarget();
    const doc = new EventTarget();
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    const { el, frames, steps } = setup();
    const codes = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyQ'];
    for (const code of codes) {
      for (const target of [el, doc, win]) target.dispatchEvent(key('keydown', code));
      steps(3);
      for (const target of [el, doc, win]) target.dispatchEvent(key('keyup', code));
      steps(1);
    }
    expect(frames.length).toBe(codes.length * 4);
    for (const f of frames) expect(f).toEqual(ZERO);
  });

  it('right-click sends the ground point as tx/ty with a bumped clickSeq', () => {
    const { el, frames, steps } = setup();
    const down = pointer('pointerdown', { pointerType: 'mouse', button: 2, x: W * 0.8, y: H * 0.5 });
    el.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    steps(2);
    expect(frames[0]!.clickSeq).toBe(1);
    expect(frames[0]!.tx).toBeGreaterThan(1); // right of screen centre → +x in the sim
    expect(frames[0]!.dx).toBe(0);
    expect(frames[1]!.clickSeq).toBe(1); // one click, one bump
    // Left-click does nothing.
    el.dispatchEvent(pointer('pointerdown', { pointerType: 'mouse', button: 0, x: W * 0.2, y: H * 0.5 }));
    steps(1);
    expect(frames[2]!.clickSeq).toBe(1);
  });

  it('a joystick drag on the left half sends the stick every tick while held; release sends zero', () => {
    const { el, frames, steps } = setup();
    el.dispatchEvent(pointer('pointerdown', { pointerType: 'touch', x: 200, y: 400 }));
    el.dispatchEvent(pointer('pointermove', { pointerType: 'touch', x: 400, y: 400 }));
    steps(3);
    for (const f of frames) expect(f).toMatchObject({ dx: 1, dy: 0, clickSeq: 0 });
    // Screen down → +y in the sim (fixed camera yaw); the float32 value is what travels.
    el.dispatchEvent(pointer('pointermove', { pointerType: 'touch', x: 200 + 30, y: 400 + 40 }));
    steps(1);
    expect(frames[3]!.dx).toBe(Math.fround(frames[3]!.dx));
    expect(frames[3]!.dx).toBeGreaterThan(0);
    expect(frames[3]!.dy).toBeGreaterThan(frames[3]!.dx);
    el.dispatchEvent(pointer('pointerup', { pointerType: 'touch', x: 230, y: 440 }));
    steps(1);
    expect(frames[4]).toEqual(ZERO);
  });

  it('pointercancel releases the stick; a pen drives it like a finger', () => {
    const { el, frames, steps } = setup();
    el.dispatchEvent(pointer('pointerdown', { pointerType: 'pen', pointerId: 7, x: 100, y: 300 }));
    el.dispatchEvent(pointer('pointermove', { pointerType: 'pen', pointerId: 7, x: 100, y: 100 }));
    steps(1);
    expect(frames[0]).toMatchObject({ dx: 0, dy: -1 });
    el.dispatchEvent(pointer('pointercancel', { pointerType: 'pen', pointerId: 7, x: 100, y: 100 }));
    steps(1);
    expect(frames[1]).toEqual(ZERO);
  });

  it('a tap does not move (no tap-to-move); touches on the right half never start the stick', () => {
    const { el, frames, steps } = setup();
    el.dispatchEvent(pointer('pointerdown', { pointerType: 'touch', x: 300, y: 300 }));
    el.dispatchEvent(pointer('pointerup', { pointerType: 'touch', x: 300, y: 300 }));
    el.dispatchEvent(pointer('pointerdown', { pointerType: 'touch', pointerId: 2, x: W * 0.8, y: 300 }));
    el.dispatchEvent(pointer('pointermove', { pointerType: 'touch', pointerId: 2, x: W * 0.95, y: 300 }));
    steps(2);
    for (const f of frames) expect(f).toEqual(ZERO);
  });

  it('a second finger does not hijack the held stick', () => {
    const { el, frames, steps } = setup();
    el.dispatchEvent(pointer('pointerdown', { pointerType: 'touch', pointerId: 1, x: 200, y: 400 }));
    el.dispatchEvent(pointer('pointermove', { pointerType: 'touch', pointerId: 1, x: 400, y: 400 }));
    el.dispatchEvent(pointer('pointerdown', { pointerType: 'touch', pointerId: 2, x: 100, y: 100 }));
    el.dispatchEvent(pointer('pointermove', { pointerType: 'touch', pointerId: 2, x: 100, y: 0 }));
    el.dispatchEvent(pointer('pointerup', { pointerType: 'touch', pointerId: 2, x: 100, y: 0 }));
    steps(1);
    expect(frames[0]).toMatchObject({ dx: 1, dy: 0 });
  });
});

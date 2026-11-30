import type { MoveInputLike } from '@arena/shared';
import { describe, expect, it } from 'vitest';
import { MoveInputSender } from './MoveInputSender';

function harness() {
  // Like the SDK's reflected input instance: fields start undefined.
  const data = {} as MoveInputLike;
  const sent: MoveInputLike[] = [];
  const sender = new MoveInputSender({ data, send: () => sent.push({ ...data }) });
  return { sender, sent, data };
}

describe('MoveInputSender', () => {
  it('zeroes the reflected input on construction', () => {
    const { data } = harness();
    expect(data).toEqual({ dx: 0, dy: 0, tx: 0, ty: 0, clickSeq: 0, cmd: 0, target: 0 });
  });

  it('a click is staged as tx/ty with one clickSeq bump on the next step', () => {
    const { sender, sent } = harness();
    sender.click(3, -4);
    expect(sent).toHaveLength(0); // nothing leaves until the pacer sends a step
    sender.sendStep();
    sender.sendStep();
    expect(sent).toEqual([
      { dx: 0, dy: 0, tx: 3, ty: -4, clickSeq: 1, cmd: 0, target: 0 },
      { dx: 0, dy: 0, tx: 3, ty: -4, clickSeq: 1, cmd: 0, target: 0 },
    ]);
  });

  it('the latest click between two steps wins', () => {
    const { sender, sent } = harness();
    sender.click(1, 1);
    sender.click(2, 2);
    sender.sendStep();
    expect(sent).toEqual([{ dx: 0, dy: 0, tx: 2, ty: 2, clickSeq: 1, cmd: 0, target: 0 }]);
  });

  it('clickSeq wraps at uint16', () => {
    const { sender, sent, data } = harness();
    data.clickSeq = 0xffff;
    sender.click(1, 1);
    sender.sendStep();
    expect(sent[0]!.clickSeq).toBe(0);
  });

  it('stages the stick every step as float32, clamped to the input ranges like the server', () => {
    const { sender, sent } = harness();
    sender.setStick(0.1, 2);
    sender.click(5000, -0.3);
    sender.sendStep();
    sender.sendStep();
    for (const f of sent) {
      expect(f.dx).toBe(Math.fround(0.1));
      expect(f.dy).toBe(1);
      expect(f.tx).toBe(1000);
      expect(f.ty).toBe(Math.fround(-0.3));
    }
  });

  it('hasEdge: the stick was pressed or released, or a click is pending, since the last step', () => {
    const { sender } = harness();
    expect(sender.hasEdge).toBe(false);
    sender.setStick(1, 0);
    expect(sender.hasEdge).toBe(true);
    sender.sendStep();
    expect(sender.hasEdge).toBe(false);
    sender.setStick(0.5, 0.5); // still held: just a new direction
    expect(sender.hasEdge).toBe(false);
    sender.setStick(0, 0);
    expect(sender.hasEdge).toBe(true);
    sender.sendStep();
    sender.click(1, 1);
    expect(sender.hasEdge).toBe(true);
    sender.sendStep();
    expect(sender.hasEdge).toBe(false);
  });

  it('sends nothing after dispose', () => {
    const { sender, sent } = harness();
    sender.click(1, 1);
    sender.dispose();
    expect(sender.sendStep()).toBe(0);
    expect(sent).toHaveLength(0);
  });
});

describe('MoveInputSender attack commands (M4)', () => {
  it('attackUnit and attackMove ride the click channel with their cmd', () => {
    const data = {} as MoveInputLike;
    const sent: MoveInputLike[] = [];
    const s = new MoveInputSender({ data, send: () => (sent.push({ ...data }), sent.length) });
    s.attackUnit(42);
    s.sendStep();
    s.attackMove(5, -1);
    s.sendStep();
    expect(sent.map((f) => [f.cmd, f.target, f.clickSeq])).toEqual([
      [2, 42, 1],
      [1, 0, 2],
    ]);
    expect([sent[1]!.tx, sent[1]!.ty]).toEqual([5, -1]);
  });
});

import type { World } from '../ecs';
import { Motion, Position } from './components/core';

/** FNV-1a over positions/velocities of all moving entities, in id order. For determinism tests and replays. */
export function hashWorld(world: World, tick: number): string {
  const ids = [...world.query(Position).entities].sort((a, b) => a - b);
  let h = 0x811c9dc5;
  const feed = (s: string): void => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  };
  feed(`t${tick}`);
  for (const e of ids) {
    const p = world.getOrThrow(e, Position);
    const m = world.get(e, Motion);
    feed(`|${e}:${p.x.toFixed(5)},${p.y.toFixed(5)}`);
    if (m) feed(`:${m.vx.toFixed(5)},${m.vy.toFixed(5)}`);
  }
  return h.toString(16).padStart(8, '0');
}

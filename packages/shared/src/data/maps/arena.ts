import type { Vec2 } from '../../math/vec2';
import { scatterPillars, type PillarLayout } from './scatter';
import type { ArenaMapDef } from './types';

const ARENA_RADIUS = 18;
const SPAWN_RING_RADIUS = 4;
const SPAWN_COUNT = 5;

const ringSpawns = (count: number, radius: number): Vec2[] =>
  Array.from({ length: count }, (_, k) => {
    const a = (k / count) * Math.PI * 2;
    return { x: Math.round(Math.cos(a) * radius * 1000) / 1000, y: Math.round(Math.sin(a) * radius * 1000) / 1000 };
  });

/** Demo pillar scatter (draft values). Changing the seed changes the layout for everyone. */
export const PILLAR_LAYOUT: PillarLayout = {
  seed: 20261126,
  count: 30,
  radius: 0.7,
  arena: { cx: 0, cy: 0, r: ARENA_RADIUS },
  clearRadius: 6,
  edgeWalkway: 2,
  minGap: 1.8,
};

/** v1 map: circular arena with 30 scattered pillars, plus a separate (not yet rendered) duel zone. Draft values. */
export const ARENA_MAP: ArenaMapDef = {
  cellSize: 0.5,
  navClearance: 0.5,
  zones: [
    { id: 'arena', shape: { kind: 'circle', cx: 0, cy: 0, r: ARENA_RADIUS }, spawnPoints: ringSpawns(SPAWN_COUNT, SPAWN_RING_RADIUS) },
    {
      id: 'duel',
      shape: { kind: 'rect', x: 30, y: -8, w: 16, h: 16 },
      spawnPoints: [
        { x: 34, y: 0 },
        { x: 42, y: 0 },
      ],
    },
  ],
  blocked: [],
  obstacles: scatterPillars(PILLAR_LAYOUT),
};

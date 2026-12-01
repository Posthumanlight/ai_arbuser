import type { World } from '../ecs';
import { Health, Mana, Modifiers, Motion, Position, Stats } from './components/core';
import { statIndex } from './stats/stats';
import { AttackState } from './combat/autoAttack';
import { Projectile } from './combat/projectile';
import { Statuses } from './status/statuses';
import { MatchState } from './match/matchState';
import { TeamWave } from './match/teamWave';

const MOVE_SPEED = statIndex('moveSpeed');

/** FNV-1a over positions/velocities/move speed/modifier counts of all positioned entities, in id order. For determinism tests and replays. */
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
  for (const e of world.query(MatchState).entities) {
    const m = world.getOrThrow(e, MatchState);
    feed(`|m${m.phase}${m.round}@${m.phaseEndsAt}`);
  }
  for (const e of world.query(TeamWave).entities) feed(`|w${e}${world.getOrThrow(e, TeamWave).outcome}`);
  for (const e of ids) {
    const p = world.getOrThrow(e, Position);
    const m = world.get(e, Motion);
    feed(`|${e}:${p.x.toFixed(5)},${p.y.toFixed(5)}`);
    if (m) feed(`:${m.vx.toFixed(5)},${m.vy.toFixed(5)}`);
    const s = world.get(e, Stats);
    if (s) feed(`:s${s.final[MOVE_SPEED]!.toFixed(5)}m${world.get(e, Modifiers)?.list.length ?? 0}`);
    const h = world.get(e, Health);
    if (h) feed(`:h${h.hp.toFixed(3)}`);
    const pr = world.get(e, Projectile);
    if (pr) feed(`:p${pr.travelled.toFixed(4)}`);
    const a = world.get(e, AttackState);
    if (a) feed(`:a${a.phase}${a.target ?? '-'}${a.phaseEndsAt.toFixed(3)}`);
    const mp = world.get(e, Mana);
    if (mp) feed(`:p${mp.mp.toFixed(3)}`);
    const st = world.get(e, Statuses);
    if (st) for (const s of st.list) feed(`:st${s.statusId}@${s.expiresAt ?? 'p'}/${s.nextPulseAt ?? '-'}`);
  }
  return h.toString(16).padStart(8, '0');
}

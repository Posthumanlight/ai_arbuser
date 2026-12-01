import { ARENA_MAP, createNeighbourBuf, selectTargets, type EntityId } from '@arena/shared';
import { describe, expect, it } from 'vitest';
import { pickUnit } from '../input/pickUnit';
import { createClientEnv } from './clientEnv';
import { createMirrorTargetEnv } from './mirrorTargetEnv';
import { StateMirror } from './StateMirror';

/** Units with optional synced `ccFlags` (absent: the defaults, targetable and solid). */
function mirrorWith(units: { id: string; x: number; team: string; flags?: { targetable: boolean; phasing: boolean } }[]): StateMirror {
  const m = new StateMirror();
  for (const u of units) {
    m.addEntity(u.id);
    m.setComponent(u.id, 'position', { x: u.x, y: 0 });
    m.setComponent(u.id, 'zone', { zone: 'arena' });
    m.setComponent(u.id, 'collider', { radius: 0.5 });
    m.setComponent(u.id, 'team', { team: u.team });
    m.setComponent(u.id, 'unitKind', { kind: 'hero', defId: 'x' });
    m.setComponent(u.id, 'health', { hp: 100 });
    if (u.flags) m.setComponent(u.id, 'ccFlags', u.flags);
  }
  return m;
}

describe('client reads synced ccFlags', () => {
  it('target assist skips untargetable units (same canInteract as the server)', () => {
    const m = mirrorWith([
      { id: '1', x: 0, team: 'team1' },
      { id: '2', x: 2, team: 'team2', flags: { targetable: false, phasing: false } },
      { id: '3', x: 3, team: 'team2', flags: { targetable: true, phasing: false } },
    ]);
    const env = createMirrorTargetEnv(m, ARENA_MAP);
    expect(env.targetable(2 as EntityId)).toBe(false);
    expect(env.targetable(1 as EntityId)).toBe(true);
    const out: EntityId[] = [];
    selectTargets(env, { seeker: { self: 1 as EntityId, team: 'team1', zone: 'arena' }, filter: { team: 'enemy' }, shape: { kind: 'circle', x: 0, y: 0, r: 5 } }, out);
    expect(out).toEqual([3]);
  });

  it('pickUnit never picks an untargetable unit', () => {
    const m = mirrorWith([
      { id: '1', x: 0, team: 'team1' },
      { id: '2', x: 2, team: 'team2', flags: { targetable: false, phasing: true } },
    ]);
    expect(pickUnit(m, { x: 2, y: 0 }, 'team1')).toBeNull();
  });

  it('prediction neighbours skip phasing units, and a phasing hero has none', () => {
    const m = mirrorWith([
      { id: '1', x: 0, team: 'team1' },
      { id: '2', x: 1, team: 'team2', flags: { targetable: true, phasing: true } },
      { id: '3', x: -1, team: 'team2' },
    ]);
    const env = createClientEnv(m, ARENA_MAP);
    const buf = createNeighbourBuf(8);
    env.neighbours(0, 0, 3, 'arena', 1, buf);
    expect(Array.from(buf.id.subarray(0, buf.count))).toEqual([3]);
    m.setComponent('1', 'ccFlags', { targetable: false, phasing: true });
    env.neighbours(0, 0, 3, 'arena', 1, buf);
    expect(buf.count).toBe(0);
  });
});

import { selectTargets, type EntityId, type TargetEnv, type TeamId, type Vec2, type ZoneId } from '@arena/shared';

const found: EntityId[] = [];

/**
 * Quick-cast direction for a direction ability (controls-ux.md aim assist): toward the nearest active
 * enemy within `range` (the shared selectTargets, same rules as the server), else straight ahead along
 * the hero's facing. Writes a unit vector into `out`.
 */
export function aimAssistDir(
  env: TargetEnv,
  hero: { self: number; team: TeamId; zone: ZoneId; x: number; y: number; facing: number },
  range: number,
  out: Vec2,
): void {
  const n = selectTargets(
    env,
    {
      seeker: { self: hero.self as EntityId, team: hero.team, zone: hero.zone },
      filter: { team: 'enemy' },
      shape: { kind: 'circle', x: hero.x, y: hero.y, r: range },
      sort: 'nearest',
      max: 1,
    },
    found,
  );
  const p = n > 0 ? env.pos(found[0]!) : undefined;
  const dx = p ? p.x - hero.x : 0;
  const dy = p ? p.y - hero.y : 0;
  const len = Math.hypot(dx, dy);
  if (len > 1e-6) {
    out.x = dx / len;
    out.y = dy / len;
    return;
  }
  out.x = Math.cos(hero.facing);
  out.y = Math.sin(hero.facing);
}

import { selectTargets, type EntityId, type TargetEnv, type TeamId, type Vec2, type ZoneId } from '@arena/shared';

/** The own hero as aim assist sees it (the rendered, predicted pose). */
export interface AimHero {
  readonly self: number;
  readonly team: TeamId;
  readonly zone: ZoneId;
  readonly x: number;
  readonly y: number;
  readonly facing: number;
}

const found: EntityId[] = [];

/** The nearest active enemy within `range` (the shared selectTargets: same rules as the server, untargetable units excluded). */
function nearestEnemy(env: TargetEnv, hero: AimHero, range: number): Vec2 | undefined {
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
  return n > 0 ? env.pos(found[0]!) : undefined;
}

/**
 * Quick-cast direction for a direction ability (controls-ux.md aim assist): toward the nearest active
 * enemy within `range`, else straight ahead along the hero's facing. Writes a unit vector into `out`.
 */
export function aimAssistDir(env: TargetEnv, hero: AimHero, range: number, out: Vec2): void {
  const p = nearestEnemy(env, hero, range);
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

/**
 * Quick-cast point for a point ability (a tap, Review Focus 5): the nearest active enemy within `range`,
 * else straight ahead along the facing at the full `range`. Never the hero's own spot, so a tapped dash
 * always goes somewhere. Writes the sim point into `out`.
 */
export function aimAssistPoint(env: TargetEnv, hero: AimHero, range: number, out: Vec2): void {
  const p = nearestEnemy(env, hero, range);
  if (p && Math.hypot(p.x - hero.x, p.y - hero.y) > 1e-6) {
    out.x = p.x;
    out.y = p.y;
    return;
  }
  out.x = hero.x + Math.cos(hero.facing) * range;
  out.y = hero.y + Math.sin(hero.facing) * range;
}

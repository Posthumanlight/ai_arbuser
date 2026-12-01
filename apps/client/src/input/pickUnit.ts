import type { Vec2 } from '@arena/shared';
import { mirrorTargetable } from '../net/mirrorTargetEnv';
import type { StateMirror } from '../net/StateMirror';

/** Extra pick radius (world units) around a unit's body, so small units are easy to hit with a finger. */
export const PICK_PAD = 0.3;

/**
 * The enemy unit under a ground point: nearest by centre among living enemy units whose body radius plus
 * `pad` contains the point. Returns its mirror id, or null (allies, dead or untargetable units and
 * projectiles never pick).
 */
export function pickUnit(mirror: StateMirror, at: Vec2, ownTeam: string, pad = PICK_PAD): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const e of mirror.entities.values()) {
    const c = e.components;
    if (!c.unitKind || c.dead || !mirrorTargetable(c)) continue;
    if ((c.team as { team?: string } | undefined)?.team === ownTeam) continue;
    const p = c.position as { x?: number; y?: number } | undefined;
    if (!p || typeof p.x !== 'number' || typeof p.y !== 'number') continue;
    const r = (c.collider as { radius?: number } | undefined)?.radius ?? 0;
    const d = Math.hypot(p.x - at.x, p.y - at.y);
    if (d <= r + pad && d < bestD) {
      bestD = d;
      best = e.id;
    }
  }
  return best;
}

import type { ArenaMapDef, EntityId, TargetEnv, TeamId, UnitKindId, Vec2, ZoneId, ZoneShape } from '@arena/shared';
import type { MirrorEntity, StateMirror } from './StateMirror';

/** A mirrored unit's synced `ccFlags.targetable` (absent: targetable, the default). */
export function mirrorTargetable(c: MirrorEntity['components'] | undefined): boolean {
  return (c?.ccFlags as { targetable?: boolean } | undefined)?.targetable !== false;
}

/** A mirrored unit's synced `ccFlags.phasing` (absent: solid, the default). */
export function mirrorPhasing(c: MirrorEntity['components'] | undefined): boolean {
  return (c?.ccFlags as { phasing?: boolean } | undefined)?.phasing === true;
}

/**
 * TargetEnv over the client mirror (latest server positions), so client-side choices such as aim assist
 * use the shared `selectTargets` (DRY with the server). Units only: entities without `unitKind` are skipped.
 * The broadphase is a linear scan; the mirror holds a few hundred units at most.
 */
export function createMirrorTargetEnv(mirror: StateMirror, map: ArenaMapDef): TargetEnv {
  const zones = new Map<ZoneId, ZoneShape>(map.zones.map((z) => [z.id, z.shape]));
  const comp = (e: EntityId): MirrorEntity['components'] | undefined => mirror.entities.get(String(e))?.components;
  return {
    candidates(_x, _y, _r, out) {
      out.length = 0;
      for (const me of mirror.entities.values()) if (me.components.unitKind && me.components.position) out.push(me.eid as EntityId);
      return out.length;
    },
    pos: (e) => {
      const p = comp(e)?.position as { x?: number; y?: number } | undefined;
      return p && typeof p.x === 'number' && typeof p.y === 'number' ? (p as Vec2) : undefined;
    },
    radius: (e) => (comp(e)?.collider as { radius?: number } | undefined)?.radius ?? 0,
    team: (e) => (comp(e)?.team as { team?: TeamId } | undefined)?.team,
    zone: (e) => (comp(e)?.zone as { zone?: ZoneId } | undefined)?.zone,
    kind: (e) => (comp(e)?.unitKind as { kind?: UnitKindId } | undefined)?.kind,
    active: (e) => {
      const c = comp(e);
      return c !== undefined && c.dead === undefined;
    },
    // The server's CcFlags fold, synced: target assist and prediction agree with the server's canInteract.
    targetable: (e) => mirrorTargetable(comp(e)),
    hp: (e) => (comp(e)?.health as { hp?: number } | undefined)?.hp ?? 0,
    obstacles: map.obstacles,
    zoneShape: (zone) => zones.get(zone),
  };
}

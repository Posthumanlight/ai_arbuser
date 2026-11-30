import type { EntityId } from '../../ecs';
import { RESPAWN_SECONDS } from '../../data/combat';
import { Dead, Dying, Motion, PathState, Team, UnitKind } from '../components/core';
import type { System } from '../context';
import { secondsToTicks } from '../phases';
import { despawnUnit } from '../spawn/despawnUnit';
import { AttackState, cancelAttack } from './autoAttack';
import { AbilitySet } from '../abilities/abilitySet';

/**
 * Phase `death`: every `Dying` unit dies (combat.md). Emits `unitDied`.
 * - Heroes become `Dead { respawnAt }` (demo rule until Prep exists): they stay in the world, stopped.
 * - Everything else is removed; a kill by a hero-team unit grants the victim's bounty XP to the team.
 * DamageService marks a unit `Dying` once, so overkill in one tick still dies (and pays) once.
 */
export function createDeathSystem(): System {
  const dying: EntityId[] = [];
  return {
    name: 'DeathSystem',
    phase: 'death',
    run(world, ctx) {
      dying.length = 0;
      for (const e of world.query(Dying).entities) dying.push(e);
      for (const e of dying) {
        const killer = world.getOrThrow(e, Dying).killer;
        ctx.events.emit({ type: 'unitDied', unit: e, killer });
        const kind = world.get(e, UnitKind);
        if (kind?.kind === 'hero') {
          world.remove(e, Dying);
          world.add(e, Dead, { respawnAt: ctx.tick + secondsToTicks(RESPAWN_SECONDS) });
          const m = world.get(e, Motion);
          if (m) {
            m.goal = null;
            m.vx = 0;
            m.vy = 0;
          }
          const attack = world.get(e, AttackState);
          if (attack) {
            cancelAttack(attack);
            attack.phase = 'idle';
          }
          const set = world.get(e, AbilitySet);
          if (set) {
            set.pending = null;
            set.casting = null;
          }
          const path = world.get(e, PathState);
          if (path) {
            path.points = [];
            path.pending = false;
          }
          continue;
        }
        const bounty = kind ? ctx.data.unit(kind.defId).bounty : undefined;
        if (bounty && killer !== null && world.get(killer, Team)?.team === 'heroes') ctx.services.progress.grantTeamXp(bounty.xp);
        despawnUnit(world, ctx.services, ctx.events, e);
      }
    },
  };
}

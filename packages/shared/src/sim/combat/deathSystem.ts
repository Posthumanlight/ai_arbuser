import type { EntityId } from '../../ecs';
import { RESPAWN_SECONDS } from '../../data/combat';
import { Dead, Dying, Motion, PathState, UnitKind } from '../components/core';
import type { System } from '../context';
import { secondsToTicks } from '../phases';
import { despawnUnit } from '../spawn/despawnUnit';
import { clearAction } from './actionView';
import { AttackState, cancelAttack } from './autoAttack';
import { AbilitySet } from '../abilities/abilitySet';
import { endForcedMotion } from '../movement/forcedMotion';

/**
 * Phase `death`: every `Dying` unit dies (combat.md). Emits `unitDied`.
 * - Heroes become `Dead { respawnAt }` (demo rule until Prep exists): they stay in the world, stopped, and
 *   lose every timed status (permanent passives stay) and any forced motion (a dash).
 * - Everything else is removed after RewardService pays its bounty (team XP, gold to the killing hero).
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
        const { killer, cause } = world.getOrThrow(e, Dying);
        const kindC = world.get(e, UnitKind);
        const def = kindC ? ctx.data.unit(kindC.defId) : undefined;
        ctx.events.emit({ type: 'unitDied', unit: e, killer, kind: kindC?.kind ?? 'creep', defId: kindC?.defId ?? '', rank: def?.rank ?? 'normal' });
        // onKill's single fire point, before rewards; its effects resolve in the next effects phase.
        if (killer !== null && cause) ctx.services.triggers.fire('onKill', killer, e, cause, {});
        const kind = world.get(e, UnitKind);
        if (kind?.kind === 'hero') {
          world.remove(e, Dying);
          world.add(e, Dead, { respawnAt: ctx.tick + secondsToTicks(RESPAWN_SECONDS) });
          ctx.services.statuses.removeNonPermanent(e, 'death');
          endForcedMotion(world, e, ctx.tick);
          const m = world.get(e, Motion);
          if (m) {
            m.goal = null;
            m.vx = 0;
            m.vy = 0;
          }
          const attack = world.get(e, AttackState);
          if (attack) {
            cancelAttack(world, e, attack);
            attack.phase = 'idle';
          }
          clearAction(world, e);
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
        ctx.services.rewards.onKill(e, killer);
        despawnUnit(world, ctx.services, ctx.events, e);
      }
    },
  };
}

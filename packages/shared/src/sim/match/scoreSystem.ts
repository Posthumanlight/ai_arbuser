import type { EntityId, World } from '../../ecs';
import { SCORE } from '../../data/score';
import { isHeroTeam } from '../../data/teams';
import { Team, UnitKind } from '../components/core';
import type { SimContext, System } from '../context';
import { Score, TeamScore } from './score';

/** The hero's team score, or null for non-heroes and heroes without a team entity. */
function teamScoreOf(world: World, ctx: SimContext, e: EntityId): { damage: number; kills: number; rounds: number; bosses: number; total: number; lastClearAt: number } | null {
  const team = world.get(e, Team)?.team;
  if (team === undefined || !isHeroTeam(team)) return null;
  return world.getOrThrow(ctx.services.progress.teamEntity(team), TeamScore);
}

/**
 * Phase `score`: a pure consumer of this tick's events (match-director.md#score). Gameplay systems never call
 * into score. Damage and kills against non-heroes score for the hero and its team (damage between heroes, PvP,
 * scores nothing); a boss kill scores `SCORE.boss` for the team; a round clear scores the clear, the time-left
 * bonus and the no-death bonus for the team. Team total = Σ hero totals + rounds + bosses.
 */
export function createScoreSystem(): System {
  return {
    name: 'ScoreSystem',
    phase: 'score',
    run(world, ctx) {
      for (const ev of ctx.eventLog.pending()) {
        if (ev.type === 'damageDealt') {
          if (ev.targetKind === 'hero' || world.get(ev.source, UnitKind)?.kind !== 'hero') continue;
          const s = world.get(ev.source, Score);
          const ts = teamScoreOf(world, ctx, ev.source);
          if (!s || !ts) continue;
          const before = Math.floor(s.damage / SCORE.damagePer);
          s.damage += ev.amount;
          const gained = Math.floor(s.damage / SCORE.damagePer) - before;
          s.total += gained;
          ts.damage += gained;
          ts.total += gained;
        } else if (ev.type === 'unitDied') {
          if (ev.killer === null || ev.kind === 'hero') continue;
          const ts = teamScoreOf(world, ctx, ev.killer);
          if (!ts) continue;
          if (ev.rank === 'boss') {
            ts.bosses += SCORE.boss;
            ts.total += SCORE.boss;
            continue;
          }
          const s = world.get(ev.killer, Score);
          const pts = ev.rank === 'elite' ? SCORE.eliteKill : SCORE.kill;
          if (s) {
            s.kills += pts;
            s.total += pts;
          }
          ts.kills += pts;
          ts.total += pts;
        } else if (ev.type === 'teamWaveCleared') {
          if (!isHeroTeam(ev.team)) continue;
          const ts = world.getOrThrow(ctx.services.progress.teamEntity(ev.team), TeamScore);
          const pts = SCORE.roundClear + Math.floor(ev.secondsLeft / SCORE.perSecondsLeft) + (ev.noDeaths ? SCORE.noDeath : 0);
          ts.rounds += pts;
          ts.total += pts;
          ts.lastClearAt = ctx.tick;
        }
      }
    },
  };
}

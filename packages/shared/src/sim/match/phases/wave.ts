import type { EntityId } from '../../../ecs';
import type { HeroTeamId } from '../../../data/teams';
import { WAVES } from '../../../data/waves';
import { Dead, Dying, Team, UnitKind } from '../../components/core';
import { secondsToTicks, TICK_RATE } from '../../phases';
import { despawnUnit } from '../../spawn/despawnUnit';
import { isWaveEmpty, startTeamWave, tickTeamSpawner, waveMembers } from '../chunkSpawner';
import { timerDone, type MatchCtx, type PhaseHandler } from '../phaseHandler';
import { isWaveDone, TeamWave, type TeamWaveData } from '../teamWave';

const roundDef = (m: MatchCtx) => m.sim.data.rounds()[m.state.round - 1]!;

/** A team's heroes; `dead` counts those dead or dying this tick. */
function teamHeroes(m: MatchCtx, team: HeroTeamId): { total: number; dead: number } {
  let total = 0;
  let dead = 0;
  for (const e of m.world.query(UnitKind, Team).entities) {
    if (m.world.getOrThrow(e, UnitKind).kind !== 'hero' || m.world.getOrThrow(e, Team).team !== team) continue;
    total++;
    if (m.world.has(e, Dead) || m.world.has(e, Dying)) dead++;
  }
  return { total, dead };
}

/**
 * Wave: every active team fights its own copy of the round, released in chunks (chunkSpawner). Per team, after
 * the death phase: cleared (every chunk spawned and killed, someone standing) → round-clear rewards; all heroes
 * dead → wiped; out of time → timedOut. A failed team's creeps are removed. Done when every active team is
 * done; then the final round ends the match, a PvP round goes to PvP, otherwise the next Prep.
 */
export function createWavePhase(): PhaseHandler {
  const scratch: EntityId[] = [];

  const fail = (m: MatchCtx, team: HeroTeamId, w: TeamWaveData, reason: 'wipe' | 'timeout'): void => {
    w.outcome = reason === 'wipe' ? 'wiped' : 'timedOut';
    w.cursors = [];
    for (const e of [...waveMembers(m, team, scratch)]) despawnUnit(m.world, m.sim.services, m.sim.events, e);
    w.alive = 0;
    m.sim.events.emit({ type: 'teamWaveFailed', team, round: m.state.round, reason });
  };

  return {
    enter(m) {
      const r = roundDef(m);
      m.state.phaseEndsAt = m.sim.tick + secondsToTicks(r.kind === 'boss' ? WAVES.waveTimer.boss : WAVES.waveTimer.wave);
      for (const [team, e] of m.teams) {
        const w = m.world.getOrThrow(e, TeamWave);
        if (m.active.includes(team)) startTeamWave(m, w, r, teamHeroes(m, team).total);
        else w.outcome = 'idle';
      }
    },
    tick(m) {
      const r = roundDef(m);
      const out = timerDone(m);
      let done = true;
      for (const team of m.active) {
        const w = m.world.getOrThrow(m.teams.get(team)!, TeamWave);
        if (w.outcome === 'fighting') {
          tickTeamSpawner(m, team, w, r, scratch);
          const heroes = teamHeroes(m, team);
          if (heroes.total > 0 && heroes.dead === heroes.total) fail(m, team, w, 'wipe');
          else if (isWaveEmpty(w, r)) {
            w.outcome = 'cleared';
            const secondsLeft = Math.max(0, (m.state.phaseEndsAt - m.sim.tick) / TICK_RATE);
            m.sim.services.rewards.roundClear(team, m.state.round);
            m.sim.events.emit({ type: 'teamWaveCleared', team, round: m.state.round, secondsLeft, noDeaths: heroes.dead === 0 });
          } else if (out) fail(m, team, w, 'timeout');
        }
        if (!isWaveDone(w.outcome)) done = false;
      }
      if (!done) return null;
      return r.final ? 'end' : r.pvpAfter ? 'pvp' : 'prep';
    },
    exit() {},
  };
}

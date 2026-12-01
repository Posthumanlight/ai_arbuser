import type { PhaseHandler } from '../phaseHandler';
import { TeamProgress } from '../../progression/teamProgress';
import { rankTeams } from '../rankTeams';
import { TeamScore } from '../score';

/** PvP team fights arrive in M7: for now the phase passes straight on to the next Prep. */
export function createPvpPhase(): PhaseHandler {
  return {
    enter(m) {
      m.state.phaseEndsAt = 0;
    },
    tick: () => 'prep',
    exit() {},
  };
}

/** End: terminal. Active teams are ranked (rankTeams), each gets its place, `matchEnded` is emitted. */
export function createEndPhase(): PhaseHandler {
  return {
    enter(m) {
      m.state.phaseEndsAt = 0;
      const standings = m.active.map((team) => {
        const e = m.teams.get(team)!;
        const s = m.world.getOrThrow(e, TeamScore);
        return { team, total: s.total, level: m.world.getOrThrow(e, TeamProgress).level, lastClearAt: s.lastClearAt };
      });
      const placings = rankTeams(standings);
      placings.forEach((team, i) => (m.world.getOrThrow(m.teams.get(team)!, TeamScore).place = i + 1));
      m.sim.events.emit({ type: 'matchEnded', placings });
    },
    tick: () => null,
    exit() {},
  };
}

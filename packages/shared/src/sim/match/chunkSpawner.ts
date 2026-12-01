import type { EntityId } from '../../ecs';
import type { RoundDef } from '../../data/rounds';
import { teamArena, type HeroTeamId } from '../../data/teams';
import { WAVES } from '../../data/waves';
import { isActive } from '../combat/life';
import { secondsToTicks } from '../phases';
import type { MatchCtx } from './phaseHandler';
import { applySpawnScaling, scaledCount } from './scaling';
import { WaveMember, type TeamWaveData } from './teamWave';

/** Starts a team's wave: counters reset; the first chunk (and the boss) is released now. */
export function startTeamWave(m: MatchCtx, w: TeamWaveData, round: RoundDef, teamSize: number): void {
  w.outcome = 'fighting';
  w.chunk = 0;
  w.cursors = [];
  w.alive = 0;
  w.size = teamSize;
  releaseChunk(m, w, round);
  if (round.boss) w.cursors.push({ creep: round.boss.unit, remaining: 1, spawn: round.boss.spawn, interval: 1, nextAt: m.sim.tick });
}

function releaseChunk(m: MatchCtx, w: TeamWaveData, round: RoundDef): void {
  const c = round.chunks[w.chunk]!;
  let size = 0;
  for (const g of c.groups) {
    const n = scaledCount(g.count, w.size);
    size += n;
    w.cursors.push({ creep: g.creep, remaining: n, spawn: g.spawn, interval: secondsToTicks(g.interval), nextAt: m.sim.tick });
  }
  w.lastChunkSize = size;
  w.nextChunkAt = m.sim.tick + secondsToTicks(c.delay);
  w.chunk += 1;
}

/** Wave creeps of `team` taking part in the fight now. */
export function waveMembers(m: MatchCtx, team: HeroTeamId, out: EntityId[] = []): EntityId[] {
  out.length = 0;
  for (const e of m.world.query(WaveMember).entities) if (m.world.getOrThrow(e, WaveMember).team === team && isActive(m.world, e)) out.push(e);
  return out;
}

const pending = (w: TeamWaveData): number => w.cursors.reduce((n, c) => n + c.remaining, 0);

/**
 * One tick of a team's spawner (enemies.md#waves-in-chunks): due cursors spawn one creep each into the team's
 * arena (scaled at spawn, marked `WaveMember`); the next chunk is released on its timer or once at most
 * `releaseWhenAliveFrac` of the previous chunk is left (alive + still to spawn), unless the arena already
 * holds `maxAlivePerArena` wave creeps (alive + still to spawn). Updates `w.alive`.
 */
export function tickTeamSpawner(m: MatchCtx, team: HeroTeamId, w: TeamWaveData, round: RoundDef, scratch: EntityId[]): void {
  const zone = m.sim.data.map().zones.find((z) => z.id === teamArena(team))!;
  for (const c of w.cursors) {
    while (c.remaining > 0 && m.sim.tick >= c.nextAt) {
      const e = m.spawn(c.creep, { at: zone.spawnPoints[c.spawn]!, zone: zone.id, team: 'enemies' });
      m.world.add(e, WaveMember, { team });
      m.world.flush();
      applySpawnScaling(m.world, m.sim.services.stats, e, m.state.round, w.size);
      c.remaining -= 1;
      c.nextAt += c.interval;
    }
  }
  w.cursors = w.cursors.filter((c) => c.remaining > 0);
  w.alive = waveMembers(m, team, scratch).length;
  if (w.chunk >= round.chunks.length) return;
  const left = w.alive + pending(w);
  const due = m.sim.tick >= w.nextChunkAt || left <= WAVES.releaseWhenAliveFrac * w.lastChunkSize;
  if (due && left < WAVES.maxAlivePerArena) releaseChunk(m, w, round);
}

/** Every chunk released and spawned, and none of its creeps left. */
export function isWaveEmpty(w: TeamWaveData, round: RoundDef): boolean {
  return w.chunk >= round.chunks.length && pending(w) === 0 && w.alive === 0;
}

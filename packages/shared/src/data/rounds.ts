/** One spawn group inside a chunk: `count` of `creep` at the arena's spawn point `spawn`, one every `interval` s. */
export interface ChunkGroup {
  readonly creep: string;
  readonly count: number;
  /** Index into the team arena's spawn points (the same for every team). */
  readonly spawn: number;
  readonly interval: number;
}

/** A chunk of a wave (ADR 0013): its groups, released at most `delay` s after the previous chunk started. */
export interface ChunkDef {
  readonly groups: readonly ChunkGroup[];
  readonly delay: number;
}

/** One round: every team gets the same chunk list in its own arena (counts scale with the team's size). */
export interface RoundDef {
  readonly kind: 'wave' | 'boss';
  readonly chunks: readonly ChunkDef[];
  /** Boss rounds: the boss spawns with the first chunk. */
  readonly boss?: { readonly unit: string; readonly spawn: number };
  /** A PvP phase follows this round (M7). */
  readonly pvpAfter?: boolean;
  /** The last round: the match ends after it. */
  readonly final?: boolean;
}

/** Draft round tuning: chunks grow from 2 × 4 creeps (round 1) to 6 × 8 (round 12), 10 s apart. */
const ROUND_TUNING = {
  rounds: 12,
  bossRounds: [4, 8, 12],
  pvpAfter: [3, 6, 9],
  chunks: { first: 2, max: 6, everyRounds: 2 },
  perChunk: { first: 4, max: 8, everyRounds: 2 },
  chunkDelay: 10,
  spawnInterval: 0.4,
  /** Spawn points used in turn (two groups per chunk, at different gates). */
  spawnCycle: [0, 2, 4, 1, 3],
  creep: 'unit.chaser',
  boss: 'unit.boss-placeholder',
} as const;

function buildRounds(t = ROUND_TUNING): RoundDef[] {
  const out: RoundDef[] = [];
  let spawnAt = 0;
  for (let r = 1; r <= t.rounds; r++) {
    const step = Math.floor((r - 1) / t.chunks.everyRounds);
    const chunkCount = Math.min(t.chunks.first + step, t.chunks.max);
    const perChunk = Math.min(t.perChunk.first + Math.floor((r - 1) / t.perChunk.everyRounds), t.perChunk.max);
    const chunks: ChunkDef[] = [];
    for (let c = 0; c < chunkCount; c++) {
      const a = Math.ceil(perChunk / 2);
      const groups: ChunkGroup[] = [
        { creep: t.creep, count: a, spawn: t.spawnCycle[spawnAt++ % t.spawnCycle.length]!, interval: t.spawnInterval },
        { creep: t.creep, count: perChunk - a, spawn: t.spawnCycle[spawnAt++ % t.spawnCycle.length]!, interval: t.spawnInterval },
      ];
      chunks.push({ groups, delay: t.chunkDelay });
    }
    const isBoss = (t.bossRounds as readonly number[]).includes(r);
    out.push({
      kind: isBoss ? 'boss' : 'wave',
      chunks,
      ...(isBoss ? { boss: { unit: t.boss, spawn: 0 } } : {}),
      ...((t.pvpAfter as readonly number[]).includes(r) ? { pvpAfter: true } : {}),
      ...(r === t.rounds ? { final: true } : {}),
    });
  }
  return out;
}

/** The 12-round match table (draft, ADR 0013). */
export const ROUNDS: readonly RoundDef[] = buildRounds();

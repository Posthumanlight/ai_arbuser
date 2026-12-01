import { defineComponent } from '../../ecs';

/** How a team's current wave stands: not playing, fighting, or done (cleared / wiped / out of time). */
export type WaveOutcome = 'idle' | 'fighting' | 'cleared' | 'wiped' | 'timedOut';

/** One group being spawned: `remaining` more `creep`s at spawn point `spawn`, the next at tick `nextAt`. */
export interface SpawnCursor {
  readonly creep: string;
  remaining: number;
  readonly spawn: number;
  readonly interval: number;
  nextAt: number;
}

/** One team's wave, on its team entity (match-director.md, enemies.md#waves-in-chunks). */
export interface TeamWaveData {
  outcome: WaveOutcome;
  /** Index of the next chunk to release. */
  chunk: number;
  /** Tick the next chunk is released at the latest. */
  nextChunkAt: number;
  /** Creeps in the last released chunk (after team-size scaling): the early-release reference. */
  lastChunkSize: number;
  cursors: SpawnCursor[];
  /** Wave creeps of this team alive now (synced: the HUD shows "N left"). */
  alive: number;
  /** The team's heroes at wave start (team-size scaling). */
  size: number;
}

export const TeamWave = defineComponent<TeamWaveData>('teamWave', { sync: { fields: { outcome: 'str', alive: 'u16' } } });

export function idleTeamWave(): TeamWaveData {
  return { outcome: 'idle', chunk: 0, nextChunkAt: 0, lastChunkSize: 0, cursors: [], alive: 0, size: 0 };
}

export const isWaveDone = (o: WaveOutcome): boolean => o !== 'fighting';

/** Marks a creep spawned by a team's wave (only these count toward the wave; debug spawns don't). */
export const WaveMember = defineComponent<{ team: string }>('waveMember');

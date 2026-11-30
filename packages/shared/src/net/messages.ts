import type { Modifier } from '../sim/stats/modifiers';
import type { StatBreakdown } from '../sim/stats/statService';
import type { StatKey } from '../sim/stats/stats';

/** Dev-only debug messages (server ignores them unless ARENA_DEBUG is set). */
export const DEBUG_MSG = {
  spawnChasers: 'debug:spawnChasers',
  clearChasers: 'debug:clearChasers',
  viz: 'debug:viz',
  vizData: 'debug:vizData',
  /** Server to all clients every 500 ms: `{ movementMs, stepMs }` (EMAs). */
  stats: 'debug:stats',
  /** `{}`: grant exactly the XP missing for the next team level. */
  grantLevel: 'debug:grantLevel',
  /** `{ preset }` (a DebugModPreset): one more stack on the sender's hero. */
  modifier: 'debug:modifier',
  /** `{}`: remove every debug modifier from the sender's hero. */
  clearModifiers: 'debug:clearModifiers',
  /** `{}`: the sender's hero hp and mana drop to DEBUG_HURT_FRACTION of max. */
  hurt: 'debug:hurt',
  /** `{}`: two training posts in a row east of the sender's hero (4 and 6 units away): deterministic targets. */
  spawnPosts: 'debug:spawnPosts',
  /** Server to each client every 500 ms: HeroStatsData for that client's own hero. */
  heroStats: 'debug:heroStats',
} as const;

/** Payload of `debug:heroStats`: the own hero's numbers for the dev stat panel. */
export interface HeroStatsData {
  level: number;
  xp: number;
  xpToNext: number;
  hp: number;
  mp: number;
  finals: Record<StatKey, number>;
  moveSpeed: StatBreakdown;
  modifiers: Modifier[];
}

/** Gameplay messages (client → server), parsed by hand (never Colyseus validate()). */
export const GAME_MSG = {
  /** `{ slot, x, y }`: cast the ability in `slot` toward the sim point (x, y). */
  cast: 'cast',
} as const;

/** Largest `n` accepted by `debug:spawnChasers`. */
export const DEBUG_MAX_CHASERS = 200;

/** Colyseus room name for a match. */
export const MATCH_ROOM = 'match';

/** Default server port. */
export const SERVER_PORT = 2567;

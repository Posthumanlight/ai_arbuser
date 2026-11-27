/** Dev-only debug messages (server ignores them unless ARENA_DEBUG is set). */
export const DEBUG_MSG = {
  spawnChasers: 'debug:spawnChasers',
  clearChasers: 'debug:clearChasers',
  viz: 'debug:viz',
  vizData: 'debug:vizData',
  /** Server to all clients every 500 ms: `{ movementMs, stepMs }` (EMAs). */
  stats: 'debug:stats',
} as const;

/** Largest `n` accepted by `debug:spawnChasers`. */
export const DEBUG_MAX_CHASERS = 200;

/** Colyseus room name for a match. */
export const MATCH_ROOM = 'match';

/** Default server port. */
export const SERVER_PORT = 2567;

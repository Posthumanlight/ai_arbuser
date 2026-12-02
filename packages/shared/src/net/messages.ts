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
  /** `{}`: the sender's hero hp drops to DEBUG_HURT_FRACTION of max. */
  hurt: 'debug:hurt',
  /** `{}`: two training posts in a row east of the sender's hero (4 and 6 units away): deterministic targets. */
  spawnPosts: 'debug:spawnPosts',
  /** Server to each client every 500 ms: HeroStatsData for that client's own hero. */
  heroStats: 'debug:heroStats',
  /** `{}`: grant ECONOMY.debugGold to the sender's hero. */
  gold: 'debug:gold',
  /** `{}`: end the current match phase now (a wave times out every unfinished team). */
  skipPhase: 'debug:skipPhase',
} as const;

/** Payload of `debug:heroStats`: the own hero's numbers for the dev stat panel. */
export interface HeroStatsData {
  level: number;
  xp: number;
  xpToNext: number;
  hp: number;
  finals: Record<StatKey, number>;
  moveSpeed: StatBreakdown;
  modifiers: Modifier[];
  /** Statuses held now (expiresAt null = permanent). */
  statuses: { statusId: string; expiresAt: number | null; source: number }[];
  /** The hero's last hits, newest last: `<trace> → #<target> <amount>` (at most HERO_TRACE_LIMIT). */
  traces: string[];
}

/** How many traced hits `debug:heroStats` carries. */
export const HERO_TRACE_LIMIT = 5;

/** Lobby messages (client → server, before the match starts), parsed by hand. */
export const LOBBY_MSG = {
  /** `{ slot }`: take a team slot (0..11; team = floor(slot / 3)). */
  pick: 'lobby:pick',
  /** `{ heroId }`: choose a hero (any selectable one; duplicates allowed). Only while the lobby waits. */
  hero: 'lobby:hero',
  /** `{}`: the host starts the match. */
  start: 'lobby:start',
} as const;

/** Gameplay messages (client → server), parsed by hand (never Colyseus validate()). */
export const GAME_MSG = {
  /** `{ slot, x, y }`: cast the ability in `slot` toward the sim point (x, y). */
  cast: 'cast',
  /** `{ itemId }`: buy an item (recipes consume owned components). */
  buy: 'buy',
  /** `{ slot }`: sell the item in an inventory slot. */
  sell: 'sell',
} as const;

/** Server → one client (not sim events: those stay server-side until the event channel exists). */
export const SERVER_MSG = {
  /** `{ reason }` (a ShopRejection): the client's own buy/sell was refused. */
  shopRejected: 'shop:rejected',
  /** `{ slots, heroes, host, phase }`: the lobby (slots hold session ids, '' = free; `heroes` is the hero id per slot; phase waiting | playing | sandbox). */
  lobbyState: 'lobby:state',
} as const;

/**
 * Message commands (cast, buy, sell) a client may queue per tick; extras are dropped and counted. A player
 * acts on at most one of each per tick, so a burst only costs the server work (and rejection replies).
 */
export const MAX_COMMANDS_PER_TICK = 4;

/** Largest `n` accepted by `debug:spawnChasers`. */
export const DEBUG_MAX_CHASERS = 200;

/**
 * Options for joining the match room (client and tests share it). Matchmaking filters on `sandbox`, and Colyseus
 * only filters on keys that are present, so the value is always explicit: `{}` would match sandbox rooms too.
 * `hero` (sandbox only: the hero to play) is not a filter key, so it never splits matchmaking.
 */
export function joinOptions(sandbox: boolean, hero?: string): { sandbox: boolean; hero?: string } {
  return hero === undefined ? { sandbox } : { sandbox, hero };
}

/** Colyseus room name for a match. */
export const MATCH_ROOM = 'match';

/** Default server port. */
export const SERVER_PORT = 2567;

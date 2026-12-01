/** Match pacing and chunk release (match-flow.md, enemies.md#waves-in-chunks). Draft values. */
export const WAVES = {
  /** Prep phase length, seconds. */
  prepSeconds: 15,
  /** A wave's hard time limit, seconds: unfinished teams fail it. */
  waveTimer: { wave: 90, boss: 150 },
  /** The next chunk comes early once at most this fraction of the previous chunk is alive. */
  releaseWhenAliveFrac: 0.25,
  /** A chunk waits while this many wave creeps are alive in the team's arena. */
  maxAlivePerArena: 40,
  /** Round clear: gold to each hero of the team, XP to the team. */
  roundClear: { gold: 150, goldPerRound: 15, xp: 150, xpPerRound: 30 },
} as const;

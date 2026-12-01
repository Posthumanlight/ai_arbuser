/** Score weights (match-flow.md#score). Points go to the player and to their team. Draft values. */
export const SCORE = {
  /** 1 point per this much damage dealt to enemies. */
  damagePer: 100,
  kill: 1,
  eliteKill: 5,
  boss: 100,
  roundClear: 30,
  /** +1 point per this many seconds left on the wave timer at a clear. */
  perSecondsLeft: 2,
  /** Team bonus: a cleared round with no hero death. */
  noDeath: 20,
} as const;

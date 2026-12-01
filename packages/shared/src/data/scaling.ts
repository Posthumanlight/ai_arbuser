/**
 * Enemy difficulty scaling (enemies.md#difficulty-scaling), applied as stat modifiers when a wave creep
 * spawns. Draft values.
 * - by round r: HP × (1 + hpPerRound × (r − 1)), attack damage × (1 + damagePerRound × (r − 1))
 * - by team size n (the team's heroes at wave start): HP × (hpBase + hpPer × n), counts × (countBase + countPer × n)
 */
export const SCALING = {
  hpPerRound: 0.22,
  damagePerRound: 0.12,
  teamSize: { hpBase: 0.6, hpPer: 0.2, countBase: 0.4, countPer: 0.2 },
} as const;

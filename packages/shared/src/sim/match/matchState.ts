import { defineComponent } from '../../ecs';

/**
 * Global match phase (match-flow.md, ADR 0013). `sandbox` = free play without a match (dev, tests);
 * `lobby` = waiting for the room to start the match.
 */
export type MatchPhase = 'sandbox' | 'lobby' | 'prep' | 'wave' | 'pvp' | 'end';

/** On the match singleton. `phaseEndsAt` is a tick (0 = no timer). Synced to every client. */
export const MatchState = defineComponent<{ phase: MatchPhase; round: number; phaseEndsAt: number }>('matchState', {
  sync: { fields: { phase: 'str', round: 'u8', phaseEndsAt: 'u32' } },
});

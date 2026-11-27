import type { EntityId } from '../../ecs';

/** Player identity (Colyseus sessionId on the server). */
export type PlayerId = string & { readonly __brand: 'PlayerId' };

/** What a player may command (the server's InputAdapter derives these from MoveInput frames). */
export type PlayerIntent =
  | { type: 'moveTo'; x: number; y: number }
  | { type: 'moveDir'; dx: number; dy: number }
  | { type: 'stop' };

/**
 * One command format for every controller: players, AI, bots, replays (tick-pipeline.md#intents).
 * `seek` / `follow` are sim-only: the network schema never accepts them; AI pushes them via AiCommandSink.
 */
export type Intent = PlayerIntent | { type: 'seek' } | { type: 'follow'; target: EntityId; range: number };

/** Addressed to a player (resolved to their unit via Owner) or directly to a unit (AI, tests). */
export interface QueuedIntent {
  readonly player?: PlayerId;
  readonly unit?: EntityId;
  readonly seq: number;
  readonly intent: Intent;
}

import { defineRoom, defineServer } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { MATCH_ROOM } from '@arena/shared';
import { MatchRoom } from './match/MatchRoom';

/** Server definition, shared by the entry point and tests. */
export function createApp() {
  return defineServer({
    transport: new WebSocketTransport(),
    // `sandbox` filters matchmaking: free-play rooms and match rooms never mix.
    rooms: { [MATCH_ROOM]: defineRoom(MatchRoom).filterBy(['sandbox']) },
  });
}

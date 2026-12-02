import { Client, type Room } from '@colyseus/sdk';
import { MATCH_ROOM, SERVER_PORT, joinOptions } from '@arena/shared';

/** Server URL: VITE_SERVER_URL, else the page's host on the game port (works from phones on the LAN). */
export function serverUrl(): string {
  const fromEnv = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (fromEnv) return fromEnv;
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.hostname}:${SERVER_PORT}`;
}

/** The only module that talks to Colyseus (client.md). */
export async function joinMatch(o: { sandbox?: boolean; hero?: string } = {}, url = serverUrl()): Promise<Room> {
  const client = new Client(url);
  // `sandbox` is a room filter on the server: free-play rooms and match rooms never mix.
  return client.joinOrCreate(MATCH_ROOM, joinOptions(o.sandbox === true, o.hero));
}

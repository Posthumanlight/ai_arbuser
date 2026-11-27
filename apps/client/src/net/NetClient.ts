import { Client, type Room } from '@colyseus/sdk';
import { MATCH_ROOM, SERVER_PORT } from '@arena/shared';

/** Server URL: VITE_SERVER_URL, else the page's host on the game port (works from phones on the LAN). */
export function serverUrl(): string {
  const fromEnv = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (fromEnv) return fromEnv;
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.hostname}:${SERVER_PORT}`;
}

/** The only module that talks to Colyseus (client.md). */
export async function joinMatch(url = serverUrl()): Promise<Room> {
  const client = new Client(url);
  return client.joinOrCreate(MATCH_ROOM);
}

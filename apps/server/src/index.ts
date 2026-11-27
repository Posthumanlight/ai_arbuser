import { SERVER_PORT } from '@arena/shared';
import { createApp } from './app';

const port = Number(process.env.PORT ?? SERVER_PORT);
await createApp().listen(port);
console.log(`[arena] server listening on ws://localhost:${port}`);
if (process.env.ARENA_DEBUG === '1') console.log('[arena] debug tooling ENABLED (ARENA_DEBUG=1)');

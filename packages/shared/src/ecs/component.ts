import type { ComponentType, SyncSpec } from './types';

/**
 * Define a component type. Names must be unique across the game: they key query caches,
 * Schema classes on the server and records in the client mirror.
 */
export function defineComponent<T extends object>(name: string, opts?: { sync?: SyncSpec<T> }): ComponentType<T> {
  return opts?.sync ? { name, sync: opts.sync } : { name };
}

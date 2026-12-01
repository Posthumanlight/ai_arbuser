import { StateView, type Schema } from '@colyseus/schema';
import { Zone, type EntityId, type World } from '@arena/shared';
import type { MatchStateLike } from './buildNetSchemas';

/** A connected client as the view manager needs it (Colyseus `Client`: its id and per-client view slot). */
export interface ViewClient {
  readonly sessionId: string;
  view?: StateView;
}

/**
 * Per-client interest management by zone (ADR 0013, networking.md). The entities map is tagged `.view()`, so a
 * client receives only the `NetEntity`s added to its `StateView`:
 * - entities without a zone (match state, team entities) are visible to everyone
 * - zoned entities only to clients whose zone set contains their zone (`null` = every zone: sandbox)
 * Runs after the sync adapter each tick and only diffs: adds what became visible, removes what no longer is.
 */
export class ViewManager {
  private readonly visible = new Map<string, Map<string, Schema>>();

  constructor(
    private readonly world: World,
    private readonly state: MatchStateLike,
  ) {}

  apply(clients: Iterable<ViewClient>, zonesFor: (sessionId: string) => ReadonlySet<string> | null): void {
    const entities = this.state.entities as unknown as Map<string, Schema>;
    for (const client of clients) {
      if (!client.view) client.view = new StateView();
      const view = client.view;
      let seen = this.visible.get(client.sessionId);
      if (!seen) {
        seen = new Map();
        this.visible.set(client.sessionId, seen);
      }
      const zones = zonesFor(client.sessionId);
      for (const [key, ne] of seen) {
        if (entities.get(key) !== ne) {
          seen.delete(key); // gone (or replaced) from the state: nothing left to show
          continue;
        }
        if (!this.wants(key, zones)) {
          view.remove(ne);
          seen.delete(key);
        }
      }
      for (const [key, ne] of entities) {
        if (seen.has(key) || !this.wants(key, zones)) continue;
        view.add(ne);
        seen.set(key, ne);
      }
    }
  }

  /** Forgets a client that left. */
  drop(sessionId: string): void {
    this.visible.delete(sessionId);
  }

  private wants(key: string, zones: ReadonlySet<string> | null): boolean {
    if (zones === null) return true;
    const zone = this.world.get(Number(key) as EntityId, Zone)?.zone;
    return zone === undefined || zones.has(zone);
  }
}

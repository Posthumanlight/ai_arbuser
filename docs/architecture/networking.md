# Networking

> Server: `apps/server`. Shared message types: `packages/shared/src/net`. Decision: [ADR 0001](../adr/0001-sim-owns-state-sync-adapter.md).
> **verify:** Colyseus APIs (`Room`, `StateView`, `allowReconnection`, Schema definition helpers, Redis driver) change between major versions. Check the current docs before implementing.

## Rooms

| Room | Responsibility |
|---|---|
| `MatchRoom` | One match: lobby (Waiting), hero select, then hosting the `Simulation` until the match ends. Max 5 clients. |

`MatchRoom` phases: `waiting → heroSelect → playing → ended`. During `playing`, the sim's match director owns the game phases ([match-director](systems/match-director.md)). The room itself stays thin (SRP):

```ts
class MatchRoom extends Room<MatchState> {
  // onCreate: build sim via createMatch(registry, seed); start fixed-step loop (setSimulationInterval, 50 ms)
  // onJoin: create PlayerInfo; during playing → bind to existing hero
  // onMessage('intent'): Valibot-validate shape → push to IntentQueue (per player, capped)
  // onLeave: allowReconnection(client, RECONNECT_SECONDS); hero switches to AfkBrain meanwhile
  // tick: result = sim.step(intentQueue.drain()); syncAdapter.apply(world); eventRelay.send(result.events)
}
```

- **Quick match:** matchmaking `joinOrCreate('match', { mode: 'quick' })`. **Private:** `create` with a short room code, then `joinById`.
- **Room lock:** once `playing` starts, new players can't join (v1). Reconnecting players can.
- **Rate limits:** at most 30 intent messages per second per client (excess is dropped and counted). Messages over 1 KB are rejected.

## Messages (client → server)

| Type | Payload | Notes |
|---|---|---|
| `intent` | `{ seq: uint32, intent: Intent }` | Shape validated by a Valibot schema derived from the `Intent` union in `shared/net/intents.ts` |
| `pickHero` | `{ heroId }` | Only during `heroSelect` |
| `ping` | `{ t }` | Client clock sync and latency display |

The `Intent` union and its Valibot schema live side by side. A type-level test asserts `v.InferOutput<typeof IntentSchema>` equals `Intent`, so the type and the validator can't drift (DRY).

## Sync adapter (server → client state)

### Sync spec on components
```ts
export const Health = defineComponent<{ hp: number; shield: number }>('health', {
  sync: { fields: { hp: 'u32', shield: 'u32' }, to: 'all' },   // levels are uncapped: no 16-bit HP
});
export const Position = defineComponent<{ x: number; y: number }>('position', {
  sync: { fields: { x: 'pos', y: 'pos' }, to: 'all' },
});
export const AbilitySet = defineComponent<AbilitySetData>('abilities', {
  sync: { fields: { slots: 'abilitySlots' }, to: 'all' },   // custom codec: ids, readyAtTick
});
```

| Wire type | Encoding | Use |
|---|---|---|
| `pos` | float32, or int16 scaled by 1/16 unit (**verify** what Schema supports) | Positions |
| `angle8` | uint8 (256 steps) | Facing |
| `u8` / `u16` / `u32` | Integers, values rounded | `u32` for HP, mana, gold, ticks, XP (uncapped growth); `u8`/`u16` only for bounded values |
| `str` | String id | Def ids, visual ids |
| custom codec | Registered encoder/decoder pair | Ability slots, status lists |

`to`: `'all'` (default), `'owner'` (fields only the owning player needs, e.g. `Intent.seq`, exact gold of others if hidden), `'team'`. Everyone in a match is on the same team, so v1 mostly uses `all` and `owner`. Area-of-interest filtering (`nearby`) is **YAGNI** until profiling shows we need it; the arena is small.

### Adapter responsibilities
1. **At startup:** iterate the registered components that have `sync`, and build one Schema class per component plus `NetEntity` (a map of optional component children) and `MatchState { entities: MapSchema<NetEntity>; players: MapSchema<PlayerInfo>; match: MatchInfo }`. If runtime Schema creation isn't supported, generate the Schema source from the specs at build time (same specs, so still DRY).
2. **Every tick:** for each synced component store, compare the quantized values with the last-written values, and assign only the changed ones. Add and remove `NetEntity` entries when entities spawn or die.
3. **Visibility:** apply `StateView` rules per client for `owner` fields.

### Bandwidth budget (*draft*)
- At most 300 synced entities. Typical change per tick: positions of moving units, plus HP.
- Target ≤ 8 KB/s downstream per client on average, ≤ 20 KB/s peak during big waves.
- Never sync derived or cosmetic data: no animation state, no computed stats except those shown in the UI (`maxHp`, `moveSpeed` for prediction, `attackRange` for indicators).

## Cosmetic events (server → client messages)
Each tick, `EventRelay` keeps only client-relevant `SimEvent`s (casts, attacks, damage, heals, deaths, status changes, phase changes, duel and match events) and sends **one batched message** `ev` with `{ tick, events }`.
- Events are fire-and-forget. A client that misses them (reconnect) loses only VFX, never state.
- Anything a late joiner must see (an ongoing cast bar, a status icon, the match phase) must also exist in **synced state**.

## Prediction and reconciliation
**Scope:** only the **own hero's movement** is predicted, plus the *start* of a cast animation for responsiveness. Damage, cooldowns, statuses and gold are never predicted.

1. The client samples input → `Intent`, sends `{ seq, intent }`, and stores it in a pending buffer.
2. The `Predictor` runs the shared movement code (steering plus collision against static walls, using the shared `NavGrid`) on a local copy of the own hero, every client tick at 20 Hz. The render position is interpolated between predicted ticks for 60 fps.
3. The server syncs `Intent.seq` (last processed) to the owner. On each state patch: reset the local hero to the server position, drop acknowledged intents, and **replay** the pending intents.
4. Small errors (< 0.5 units) are blended out over ~100 ms. Large errors snap.
5. Server-forced motion (dash, knockback, stun) wins: while the synced hero has `ForcedMotion`, or `canMove` is false, prediction pauses.

## Interpolation (all other entities)
- Snapshot buffer of positions keyed by server tick. Render at `serverTime − 100 ms` (2 ticks) with linear interpolation. Extrapolate for at most 1 tick on starvation.
- Client time is synced from `ping` round trips plus the server tick stamped on every patch.

## Reconnection (mobile is normal)
- `onLeave`: `allowReconnection(client, 60)` (*draft*). The hero switches to `AfkBrain` (hold position, auto-attack).
- Client: on `visibilitychange → visible`, `online` events or socket close, reconnect with the stored reconnection token. Exponential backoff for 60 s. Then rebuild the mirror from the full state and clear the prediction buffer.
- Tokens are kept in `sessionStorage`, so they survive a reload but not new tabs.

## Scaling
- `RedisPresence` + `RedisDriver` for multi-process and multi-node matchmaking (**verify** names and setup in the current docs).
- A room is single-process, and a process hosts many rooms. Measure with `@colyseus/loadtest` bots that reuse `AfkBrain` intents ([testing](testing.md)).
- A sticky session is needed for the WebSocket upgrade. TLS terminates at the load balancer (`wss://`).

## Security notes
- Never trust the client: every intent passes rule validation in the sim. A client position is never accepted.
- Hero ownership is checked on every intent (`Owner.playerId === client.sessionId`).
- Room codes are not secrets. Private rooms are "unlisted", not authenticated (no accounts in v1).

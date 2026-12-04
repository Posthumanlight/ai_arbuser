# Networking

> Server: `apps/server`. Shared message types: `packages/shared/src/net`. Decision: [ADR 0001](../adr/0001-sim-owns-state-sync-adapter.md).
> **verify:** Colyseus APIs (`Room`, `StateView`, `allowReconnection`, Schema definition helpers, Redis driver) change between major versions. Check the current docs before implementing.

## Rooms

| Room | Responsibility |
|---|---|
| `MatchRoom` | One match: lobby (Waiting, team slots), hero select, then hosting the `Simulation` until the match ends. Max **12** clients in 4 teams of 3 ([ADR 0013](../adr/0013-four-teams-team-score-race.md)). Lifecycle (M6): `waiting` (lobby) → `playing` (locked; joins refused) and a `sandbox` option for free play (matchmaking filters on it). |

`MatchRoom` phases: `waiting → playing → ended`. *As built (M7):* hero select is part of `waiting` (the lobby's `lobby:hero` pick, below), not a separate phase, so there is no `heroSelect` state. During `playing`, the sim's match director owns the game phases ([match-director](systems/match-director.md)). The room itself stays thin (SRP):

```ts
class MatchRoom extends Room<MatchState> {
  // onCreate: build sim via createMatch(seed); defineInput(MoveInput); setFixedTimestep(tick, 50 ms); patchRate = null
  // onJoin: spawn the player's hero, create its InputAdapter
  // inputs: one MoveInput frame per player per tick → InputAdapter → Intent → sim.step(inbox)
  // onLeave: M2 despawns the hero; planned: allowReconnection(client, RECONNECT_SECONDS), hero switches to AfkBrain
  // tick: result = sim.step(inbox); syncAdapter.apply(tick); broadcastPatch() (exactly one patch per tick)
}
```

- **Quick match:** matchmaking `joinOrCreate('match', { mode: 'quick' })`. Players fill teams of 3 in join order; a party (joining with a shared party id) stays on one team (*my call*). **Private:** `create` with a short room code, then `joinById`; players pick a team slot.
- **Room lock:** once `playing` starts, new players can't join (v1). Reconnecting players can.
- **Rate limits:** `maxMessagesPerSecond = 30` per client; it also counts input frames, and the client sends at most one per tick (20/s). Messages over 1 KB are rejected.

## Messages (client → server)

**Movement is not a message.** Continuous input goes through the Colyseus **input channel** ([ADR 0010](../adr/0010-colyseus-input-channel.md)); discrete actions will be ordinary messages.

### Input channel: `MoveInput`
| Field | Range | Meaning |
|---|---|---|
| `dx`, `dy` | ±1 | Joystick direction (0,0 = released) |
| `tx`, `ty` | ±1000 | Right-click target point |
| `clickSeq` | counter | A new value = a new click command |
| `cmd` | 0..2 | The click command ([ADR 0011](../adr/0011-commands-on-input-channel.md)): 0 move to (tx, ty), 1 attack-move to (tx, ty), 2 attack unit `target` |
| `target` | entity id (u32) | The focused unit for `cmd` 2 |

- **Sanitize:** the room's `sanitize` clamps every field from `MOVE_INPUT_FIELDS` (non-finite becomes 0). A bad frame never disconnects the sender. There is no user `seq`: the SDK's ack counts consumed frames.
- **Consumption:** one frame per player per tick. `InputAdapter` (server) turns it into `moveDir` / `moveTo` / `attackMove` / `attack` / `stop` using the shared `readMoveFrame` (a changed `clickSeq` is a new click command; `cmd` picks move, attack-move or attack unit). The stick overrides an active click command (a click while the stick is held is dropped), releasing the stick stops the unit, and 5 idle ticks (250 ms, no packet) auto-release a held stick. Idle catch-up steps (same room-clock time as the previous step) do not count.
- **Backlog:** more than `MOVE_INPUT_MAX_BACKLOG` (2) queued frames collapse to the newest, with the skipped ones acked.
- **Pitfall:** `setFixedTimestep` does not patch, and with `patchRate = null` Colyseus 0.18.30 starts a 16 ms clock interval that starves the fixed step. The room re-assigns `patchRate = null` after `setFixedTimestep` and calls `broadcastPatch()` once per tick.

### Gameplay messages (client → server)
| Type | Payload | Notes |
|---|---|---|
| `cast` | `{ slot, x, y }` | Cast the ability in `slot` toward the sim point. Parsed by hand (`parseCast`: a castable slot Q/W/E/R, never the passive P; finite coordinates within ±1000); invalid → dropped and counted, sender stays connected. Queued into the next tick's inbox after the movement frames. Not predicted |
| `buy` | `{ itemId }` | Buy an item (recipes consume owned components). `parseBuy`: a known catalog id of at most 64 chars, else dropped and counted. Shop rules (open, gold, slots) are the sim's (`ShopSystem`). Queued with casts in one ordered command queue, at most `MAX_COMMANDS_PER_TICK` (4) message commands per client per tick (extras dropped and counted). Accepted while dead. Not predicted |
| `sell` | `{ slot }` | Sell the item in an inventory slot (refund floor(cost × 0.6) via `RewardService`). `parseSell`: an integer slot index, else dropped and counted |

Server → one client: `shop:rejected` (`SERVER_MSG.shopRejected`, `{ reason }`: `closed` | `gold` | `slots` | `unknownItem` | `emptySlot`), sent only to the buyer, at most once per tick (the first reason; toast). Sim events are not relayed yet, so this message stands in for `shopRejected` until the event channel exists.

### Other messages (client → server)
| Type | Payload | Notes |
|---|---|---|
| `debug:spawnChasers` | `{ n }` | Integer 1..`DEBUG_MAX_CHASERS`. Ignored unless `ARENA_DEBUG=1` |
| `debug:clearChasers` | `{}` | Same gate |
| `debug:viz` | `{ on }` | Subscribes the sender to `debug:vizData` (path, flow field, claimed slots; every 500 ms) |
| `debug:grantLevel` | `{}` | Grants exactly the XP missing for the next team level |
| `debug:modifier` | `{ preset }` | One more stack of `haste` / `surge` / `slow` (`DEBUG_MOD_PRESETS`) on the sender's hero, at most 5 per preset. An invalid preset is dropped (`droppedMessages`) |
| `debug:clearModifiers` | `{}` | Removes every debug modifier from the sender's hero |
| `debug:spawnPosts` | `{}` | Two still, harmless training posts 4 and 6 units east of the sender's hero (deterministic e2e targets) |
| `debug:hurt` | `{}` | Sender's hero hp to 30% of max (dev-only direct write) |
| `debug:gold` | `{}` | Grants `ECONOMY.debugGold` (500) to the sender's hero through `RewardService` |

Server → client debug: `debug:stats` (movement ms, step ms; every 500 ms to everyone in debug mode), `debug:heroStats` (`HeroStatsData`: the receiver's own hero's finals, moveSpeed breakdown, modifiers by source, held statuses and its last `HERO_TRACE_LIMIT` (5) traced hits `<trace> → #<target> <amount>`; every 500 ms, each client only its own) and `debug:vizData`. They are parsed by hand, because Colyseus `validate()` disconnects the sender on an invalid payload.

## Sync adapter (server → client state)

### Sync spec on components
```ts
export const Health = defineComponent<{ hp: number; shield: number }>('health', {
  sync: { fields: { hp: 'u32', shield: 'u32' }, to: 'all' },   // levels are uncapped: no 16-bit HP
});
export const Position = defineComponent<{ x: number; y: number }>('position', {
  sync: { fields: { x: 'pos16', y: 'pos16' }, to: 'all' },
});
export const AbilitySet = defineComponent<AbilitySetData>('abilities', {
  sync: { fields: { slots: 'abilitySlots' }, to: 'all' },   // custom codec: ids, readyAtTick
});
```

| Wire type | Encoding | Use |
|---|---|---|
| `pos16` | 16-bit quantized over ±64 units (`t.quantized`) | Positions |
| `angle8` | uint8 (256 steps) | Facing |
| `u8` / `u16` / `u32` | Integers, values rounded | `u32` for HP, gold, ticks, XP (uncapped growth); `u8`/`u16` only for bounded values |
| `str` | String id | Def ids, visual ids |
| custom codec | Registered encoder/decoder pair | Ability slots, status lists |

`to`: `'all'` (default), `'owner'` (fields only the owning player needs, e.g. an owner-only resource or exact gold of others if hidden; movement acks come from the Colyseus input channel, there is no intent `seq`), `'team'` (fields only the owner's teammates need).

**Interest management by zone (required, ADR 0013):** with 12 players and 4 arenas, each client's `StateView` holds its team's arena zone, the PvP arena during a PvP phase, and the team entities (levels, scores, wave progress for the standings). Units in other teams' arenas are not sent. Moving a hero between zones (to the PvP arena and back) moves it between views. **As built (M6):**
- The entities map is `t.map(NetEntity).view()` (rooms only), and `ViewManager` diffs each client's `StateView` after every sync.
- What a client sees:
  - zone-less entities (match state, team entities): always
  - zoned entities: in the client's hero's zone or its team's arena
  - a sandbox room: everything
  - no hero yet (lobby): only the zone-less ones

Join options: `joinOptions(sandbox, hero?)`. Matchmaking filters on `sandbox` only, so `hero` (sandbox rooms: the hero to play, dev URL `?hero=`) never splits rooms; an unknown or malformed `hero` plays the default hero and never rejects the join.

Lobby messages (client → server, hand-parsed):
- `lobby:pick { slot }`: slot 0..11, team = floor(slot / 3)
- `lobby:hero { heroId }`: choose a hero (any id in `registry.heroes()`; duplicates allowed; default `DEFAULT_HERO_ID`). Only while the lobby waits: later ones are ignored. An unknown id or a malformed payload is dropped and counted (`droppedMessages`), the sender stays connected.
- `lobby:start {}`: host only

Server → all: `lobby:state { slots, heroes, host, phase }` on every change; slots hold session ids, '' = free; `heroes` is the hero id per slot ('' = free). The match also starts by itself when all 12 slots are taken. Dev: `debug:skipPhase`.

### Synced components (M3–M5)
`position`, `facing`, `collider`, `zone`, `owner`, `unitKind`, `visual`, `team`, plus `unitStats` (`maxHp` u32, `moveSpeed` f32), `health` (`hp` u32), `heroResource` (`id` str, `cur` u16, `max` u16; only heroes that declare one, ADR 0014) and `teamProgress` (`xp`, `level`, `xpToNext` u32, on the match singleton only). M4 adds `unitStats.attackRange` (f32), `dead` (`respawnAt` u32), `abilityCooldowns` (`qId`, `qReadyAt`, `qStartedAt`; M7 extends it to every slot, `pId`/`wId`/`eId`/`rId` and their `...ReadyAt`/`...StartedAt`, generated from `ABILITY_SLOTS`; the `cast` message accepts the castable slots Q/W/E/R and `parseCast` drops P) and `projectileView` (`radius` f32, projectiles only). M5 adds `wallet` (`gold` u32, heroes) and `inventory` (`s0`..`s5` strings, '' = empty; the registry checks `ECONOMY.inventorySlots` fits). M7 adds `dashView` (`toX`, `toY`, `speed` f32, `startTick` u32; only while a unit dashes) and `orderView` (`droppedAt` u32: sim tick of the unit's latest `dropOrders`, added on the first drop and never removed; the dash effect's `cancelOrders` flag triggers it; the own hero's predictor reads it) and `ccFlags` (`targetable`, `phasing` bool, every unit; a dashing unit is phasing): the client's `mirrorTargetEnv` (target assist, `pickUnit`, the predicted attack target) and `clientEnv` (prediction collision) read it, so they follow the server's `canInteract` and phasing rules. M8 adds `actionView` (`action` u8: 0 none, 1 attack, 2 cast; `slot` u8: index in `CASTABLE_SLOTS`, 0 for an attack; `seq` u8, bumped per new action and wrapping 255 to 0; `startTick`, `hitTick` f32 fractional sim ticks; `style` u8: index in `ATTACK_STYLES` of an attack swing, 0 for a cast and for a plain swing (the first held status, in application order, whose `StatusDef.attackStyle` is set decides it, resolved at swing start by `attackStyleOf`; e.g. Innae's Flay is `empowered`); on every unit with an auto-attack or abilities, about 11 bytes, written only when an action starts or is cancelled): the animation controller picks and times a clip from it and can resume after a reconnect. `sim/combat/actionView.ts` `setAction`/`clearAction` (and the kind-guarded wrappers `setAttackAction`/`clearAttackAction`) are the only writers: an attack windup sets it (`startTick` = swing start, `hitTick` = end of the windup), a cast sets it at the cast tick (casts are instant on the wire); the newest action wins, except that a swing never overwrites a cast set in the same tick; a windup cancel clears the view only if it holds an attack (a cast view is left alone); hero death clears any kind; recovery keeps it. Statuses themselves are not synced yet. The list lives in `sim/components/synced.ts`. Clients treat an entity as a unit only when it has a `unitKind` (projectiles and the match singleton have none).

### Adapter responsibilities
1. **At startup:** iterate the registered components that have `sync`, and build one Schema class per component plus `NetEntity` (a map of optional component children) and `MatchState { entities: MapSchema<NetEntity>; players: MapSchema<PlayerInfo>; match: MatchInfo }`. If runtime Schema creation isn't supported, generate the Schema source from the specs at build time (same specs, so still DRY).
2. **Every tick:** for each synced component store, compare each value with the last value written for that field (remembered by the adapter), assign only the changed ones. Integer wire types (`u8`/`u16`/`u32`) are rounded **before** the comparison, so fractional regen writes only when the whole number changes, and clear child components that were removed from the sim. Add and remove `NetEntity` entries when entities spawn or die.
3. **Visibility:** apply `StateView` rules per client for `owner` fields.

### Bandwidth budget (*draft*)
- At most 300 synced entities per client view (one arena plus the PvP arena; the room holds up to about 4×). Typical change per tick: positions of moving units, plus HP.
- Target ≤ 8 KB/s downstream per client on average, ≤ 20 KB/s peak during big waves.
- Never sync derived or cosmetic data: no animation state (the one exception is the small, event-driven `actionView`: the clip itself, its blend and its time are always derived on the client; a timed cast's duration comes from the ability data, `actionView` carries no cast end tick), no computed stats except those shown in the UI (`maxHp`, `moveSpeed` for prediction, `attackRange` for indicators).

## Cosmetic events (server → client messages)
Each tick, `EventRelay` keeps only client-relevant `SimEvent`s (casts, attacks, damage, heals, deaths, status changes, phase changes, team wave results, team-fight and match events) and sends **one batched message** `ev` with `{ tick, events }`.
- Events are fire-and-forget. A client that misses them (reconnect) loses only VFX, never state.
- Anything a late joiner must see (an ongoing cast bar, a status icon, the match phase) must also exist in **synced state**.

## Prediction and reconciliation
**Scope:** only the **own hero's movement** is predicted, plus the *start* of a cast animation for responsiveness. Damage, cooldowns, statuses and gold are never predicted.

1. The client samples the joystick (or a right-click target) into a `MoveInput` and sends it through the input channel, at most once per 50 ms tick. An input *edge* (stick start or stop, new click) is pulled forward by borrowing from the next interval, so the average stays 20 frames/s.
2. `Prediction` (`apps/client/src/net/Prediction.ts`) uses the SDK's **`SimReconciler`** to predict each sent frame at the hero's **synced `unitStats.moveSpeed`** (haste, slow and level included; no local movement until it arrives), with the avoidance reach bound from the fastest synced `moveSpeed`, using the **shared movement kernel** (`predictHero.ts`, `clientEnv.ts`: steering, avoidance and collision against mirrored neighbours and the shared `NavGrid`). The stick is `Math.fround`-rounded so client and server read the same value.
3. The server acks the number of inputs consumed, carried with each patch. On each patch the reconciler resets the hero to the server state, drops acknowledged inputs and **replays** the pending ones.
4. Small errors are blended out; large errors snap. The rendered position is the predicted pose.
5. Server-forced motion (dash, knockback, stun) wins: while the synced hero has forced motion, or `canMove` is false, prediction pauses. **As built (M7):** a dash syncs `dashView { toX, toY, speed (f32), startTick (u32) }` while it lasts (the server-only `ForcedMotion` holds the cast context). The own-hero predictor follows it instead of pausing (`predictDash.ts`): it maps each input seq to the server tick that simulates it (`seq + mirror.tick − lastProcessed`: the latest patch's tick processed the acked seq, one frame per tick since), holds still from the tick after the cast until `startTick`, then steps the same pure `stepDash` kernel (exported from `@arena/shared`) per tick against the mirrored pillars and zone until it arrives or stops, exactly as the server's ForcedMotionSystem. Steering is suspended meanwhile (the move goal is kept; a point goal is re-planned where the dash ended), and the followed dash is forgotten on every adopt so the replay re-runs it from the truth. The client learns of a dash one patch after the cast, so the first replay catches the pose up (blended, below the snap distance); from then on the dash runs ahead of the server like walking does. Where the dash ends inside units, the predictor places the hero past them along the dash with the same shared `freeSpot` over the mirrored units, as the server's ForcedMotionSystem does ([movement](systems/movement.md#free-spots-freespot)); its `clientEnv` uses `solidSelf`, since the hero's synced flags still say it phases. `cancelOrders` (M8.2, Innae's Q): the server drops the caster's orders when the dash effect resolves, after that tick's input was ingested, and records the tick in the durable synced `orderView.droppedAt` (not in `dashView`, which lives only a few ticks and can be skipped entirely by a patch burst after a stall). The predictor (`HeroStepper.applyOrderDrop`) drops its goal before the first frame stepped past that tick, once per new value (`droppedSeen`, part of the per-seq control snapshot, so a replay re-runs it), but only if the goal's order was given at or before that tick (`orderTick`, the server tick of the frame that set it); an order given after the cast survives and runs after the dash, as on the server. Not predicted: the free-spot check when a phasing status ends (reconciliation corrects it).

Controls: desktop is right-click only (no keyboard movement); mobile is the floating joystick only (no tap-to-move). See [controls-ux](../design/controls-ux.md).

## Interpolation (all other entities)
- Snapshot buffer of positions keyed by server tick. Render at `serverTime − 100 ms` (2 ticks) with linear interpolation. Extrapolate for at most 1 tick on starvation.
- Time base: the SDK `RoomClock`. `StateMirror.commit(tick, clock)` calibrates server clock to tick time: from the patch encode time first, then with an RTT estimate (`lastServerTime() + smoothedRtt()/2`) once acks arrive. Remotes render at `mirror.renderTime(clock.renderNow(), 100 ms)`.

## Reconnection (mobile is normal)
- `onLeave`: `allowReconnection(client, 60)` (*draft*). The hero switches to `AfkBrain` (hold position, auto-attack).
- Client: on `visibilitychange → visible`, `online` events or socket close, reconnect with the stored reconnection token. Exponential backoff for 60 s. Then rebuild the mirror from the full state and clear the prediction buffer.
- Tokens are kept in `sessionStorage`, so they survive a reload but not new tabs.

## Scaling
- `RedisPresence` + `RedisDriver` for multi-process and multi-node matchmaking (**verify** names and setup in the current docs).
- A room is single-process, and a process hosts many rooms. Measure with `@colyseus/loadtest` bots that reuse `AfkBrain` intents ([testing](testing.md)).
- A sticky session is needed for the WebSocket upgrade. TLS terminates at the load balancer (`wss://`).

## Security notes
- Never trust the client: input frames are sanitized and every intent passes rule validation in the sim. A client position is never accepted.
- Hero ownership is implicit: a client's input frames only ever drive the unit bound to its `sessionId`.
- Room codes are not secrets. Private rooms are "unlisted", not authenticated (no accounts in v1).

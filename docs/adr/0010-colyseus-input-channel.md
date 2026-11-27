# ADR 0010: Continuous movement input over the Colyseus input channel

**Status:** accepted (owner decision, 2026-11-26)

## Context
Movement is a continuous, high-rate, loss-tolerant signal (joystick direction, or a click target) that the own hero must predict. The first M1 design sent each command as a `intent` message with a user `seq`, validated by a Valibot schema, and kept the pending-intent buffer and the reconciliation loop in our own code. Colyseus 0.18 ships an input channel (`defineInput` on the room, `SimReconciler` on the client) that covers exactly this: per-tick consumption, an ack of how many inputs were simulated, and replay of the unacknowledged ones.

## Decision
- **Continuous input** (movement) goes through the Colyseus input channel as `MoveInput` (`dx`, `dy` in ±1; `tx`, `ty` in ±1000; `clickSeq`). The server declares it with `defineInput(MoveInput, { sanitize })`; `sanitize` clamps every field from the shared `MOVE_INPUT_FIELDS` table (non-finite becomes 0) and never disconnects the sender.
- **Discrete actions** (cast, buy item, pick hero) stay ordinary room messages, added when those systems exist.
- The room consumes **one frame per player per tick** (`setFixedTimestep`, 50 ms), so the SDK's ack counts exactly the inputs simulated. A server-side `InputAdapter` turns frames into sim intents (`moveDir`, `moveTo`, `stop`); the sim never sees input-channel concepts.
- The client predicts the own hero with `SimReconciler` running the **same pure movement kernel** as the server; there is no user-level `seq`, and the `intent` message and its Valibot schema are removed.

## Consequences
- **+** Less custom netcode: ack, pending buffer, replay and time base come from the SDK.
- **+** One pure kernel is shared by server and prediction, so parity is testable.
- **−** Coupling to Colyseus' input format and its `SimReconciler`/`RoomClock` APIs, which change between majors (re-check on upgrade).
- **Pitfall (patchRate):** `setFixedTimestep` does not send patches. With `patchRate = null` and no loop yet, Colyseus 0.18.30 starts a 16 ms `clock.tick()` interval that steals the fixed-step delta (the sim then runs at about 3 ticks/s). The room therefore re-assigns `patchRate = null` after `setFixedTimestep` and sends one patch per tick itself.
- **Backlog collapse:** if more than `MOVE_INPUT_MAX_BACKLOG` (2) frames are queued for a player, the room collapses them to the newest (`take()` acks the skipped ones), so a jitter burst does not become permanent input lag. Idle catch-up steps do not count toward the joystick auto-release (5 idle ticks).

# ADR 0011: Click commands ride the input channel; casts are messages

**Status:** accepted (my call, M4 plan approved by the owner 2026-11-30)

## Context
[ADR 0010](0010-colyseus-input-channel.md) put movement on the Colyseus input channel (`MoveInput`, one frame per tick, predicted by `SimReconciler`) and kept discrete actions for messages. M4 adds attack commands (focus a unit, attack-move to a point) and the first ability cast.

Attack commands change how the hero moves: a focus walks into range, an attack-move walks to a point. Messages and input frames are separate streams. If attacks were messages, a right-click on the ground followed by a right-click on an enemy could reach the server in either order, and the client predictor would not see attacks at all.

## Decision
- **Every click command shares one ordered slot on the input channel.** `MoveInput` gains:
  - `cmd`: `0` = move to (tx, ty), `1` = attack-move to (tx, ty), `2` = attack unit `target`
  - `target`: an entity id

  A changed `clickSeq` means a new command, so the latest one wins. The shared `readMoveFrame` turns frames into actions for both the server's `InputAdapter` and the client's predictor.
- **Casts are a `cast` message** (`{ slot, x, y }`), parsed by hand (never `validate()`), and queued into the next tick's inbox after the movement frames. They are not predicted: their effects (projectiles) are server-spawned entities the client interpolates.

## Consequences
- **+** Moves and attacks can never be reordered. Prediction replays attack commands like moves: it walks toward the mirrored target and holds in range.
- **+** Casts stay cheap and simple: no per-tick cost, no reconciliation.
- **−** The input schema grows by 5 bytes per frame (`cmd` u8, `target` u32).
- **−** A cast's visual starts one round trip late. A client-side cast VFX can hide that later.
- **−** The predictor walks straight at a focus target, but the server paths around pillars. Reconciliation blends the difference out.

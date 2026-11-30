# Milestone 2: Movement batch (crowds, prediction + joystick, tech debt)

> **Goal:** movement that holds up with a crowd and on a phone.
> - About 100 units route around pillars and each other without overlapping, and surround heroes instead of queueing.
> - Your own hero responds instantly, even on a laggy connection.
> - Mobile is controlled with a joystick.
>
> Design sources: [movement.md](../architecture/systems/movement.md), [networking.md](../architecture/networking.md), [ADR 0009](../adr/0009-moba-collision-no-physics.md).
> Task plan: [2026-11-26-m2-movement.md](../superpowers/plans/2026-11-26-m2-movement.md).

## Owner decisions (2026-11-26)
- **Scope:** crowd movement + prediction & joystick + tech-debt cleanup.
- **Demo:** debug spawn controls (dev only).
- **Target:** ~100 units (5 heroes + ~100 chasers). The server movement phase must take ≤ 2 ms p95.
- **Input and prediction:** the **Colyseus 0.18 input channel + `SimReconciler`** for movement input and own-hero prediction.
- **Mobile:** **joystick only** (tap-to-move removed on touch).
- **Desktop:** **no WASD**. Desktop movement is right-click only.

## Calls made (*my call*)
- Chasers surround the nearest hero and idle; there's no combat yet.
- Full body-blocking is kept (ADR 0009). A hero CAN be fully trapped by a ring of chasers; this is intended. **Owner decision 2026-11-28:** once combat exists the hero kills its way out; revisit if playtests show soft-locks.
- Debug features are server-gated by `ARENA_DEBUG=1` (set by `npm run dev`) and client-gated by `import.meta.env.DEV`.
- **Joystick input:** after **5 ticks** (250 ms) with no joystick packets, the server treats the stick as released. This covers mobile tab backgrounding and lost packets.
- **Joystick overrides an active right-click move.** Releasing the stick stops the unit. (Desktop and mobile don't mix in practice.)

## Scope
| Area | Deliverable |
|---|---|
| Tech debt | Cached query handles; allocation-free spatial hash and sync adapter; stale sync children cleared; shared purity lint; `onUncaughtException`; unused deps removed; pen counts as touch; `IntentSender` disposed on leave |
| Kernel | Pure movement kernel (`MovementEnv`), shared by the server systems and the client predictor |
| Crowd | Crowd cost grid + A* that sees units, with re-planning; flow fields; chaser AI; engagement slots; time-to-collision avoidance; 105-unit benchmark |
| Scale | `Team` synced; quantized `pos16`/`angle8` wire types; schema-callback mirror; instanced unit rendering (≤ 150 draw calls) |
| Debug | `spawnChasers` / `clearChasers` / `viz`; C/X/G keys, mobile buttons, `?chasers=N`; overlay with draw calls, bytes/s and movement ms |
| Input & prediction | `MoveInput` over the Colyseus input channel; input → intent adapter on the server; `SimReconciler` + `RoomClock` on the client |
| Controls | Floating joystick (mobile); right-click (desktop); tap-to-move removed on touch |

## Out of scope
Combat, abilities, forced motion (dash/knockback), per-radius grids for bosses, reconnection, Redis/scale-out, real art and animation.

## Acceptance
Results of the final gate (2026-11-27). "Not verified" means nobody has checked it yet.

1. **Gate: PASS.** `npm run typecheck` clean; `npm test` 34 files, **183 tests passed**; `npm run lint` clean; `npm run e2e` 5 passed + 5 skipped (each spec is single-platform) against a debug-mode server on fresh code. The reused dev server (started before debug mode) cannot run the crowd test; see item 6.
2. **Movement bench: PASS.** 5 heroes + 100 chasers, movement phase p95 **1.683 / 1.731 / 1.697 ms** over 3 runs of `npm run bench` (mean 1.05-1.09 ms, max 2.1-3.0 ms), target ≤ 2 ms.
3. **Scenarios: covered by unit/scenario tests** (hero routes around a stationary crowd, chasers spread around a hero, distinct slots, crossing crowds don't overlap, nothing stuck in open space), all in the 183 passing tests.
4. **Server: covered by tests** (joystick and click move, out-of-range input clamped, 250 ms stick release, malformed input doesn't kick, debug messages ignored without `ARENA_DEBUG`).
5. **Client prediction: covered by the `Prediction` unit tests. Not verified** against a real throttled connection (`COLYSEUS_LATENCY=150`) in a browser; that is part of the owner's manual check.
6. **Playwright:**
   - Desktop: right-click moves; holding W/A/S/D for 1 s does not. **PASS.** Sabotage check: with the right-click button check broken the right-click test failed, restored afterwards.
   - Mobile (Pixel 7 landscape, CDP touch, Chromium): a joystick drag moves the unit; taps on both screen halves do not. **PASS.**
   - Crowd (server in debug mode): **PASS.** With 100 chasers alive (>= 60 asserted) a hero standing at the arena wall, outside the chaser spawn spiral, moves more than 1 unit after a right-click, with draw calls <= 150; a second check clears the crowd (key X) and moves. Sabotage check: with the second right-click dropped, the movement assertion failed. **Amended 2026-11-28 (owner decision, ADR 0009):** the original criterion "hero moves through the crowd" is replaced by "a hero can move with a large crowd present while it is not encircled; full encirclement trapping the hero is intended (see the body-blocking bullet under *Calls made*)". A hero that spawns inside the 100-chaser ring is trapped by design (it moved about 0.2 units).
7. **Manual (owner): not verified.** A phone over the LAN, with and without latency; chasers flow around pillars and surround heroes.

# Testing

> Verification rules from CLAUDE.md apply: `npm run typecheck && npm test && npm run lint` must be green before anything is called done.

## Pyramid

| Level | Tool | What | Where |
|---|---|---|---|
| Pure functions | Vitest | Formulas: `computeStat`, `mitigate`, `evaluateScalar`, `xpToNext`, pairing schedule, interpolation | Next to the code: `__tests__/` |
| ECS | Vitest | Deferred structural changes, queries, ordering, id reuse | `shared/src/ecs/__tests__` |
| Data | Vitest | `buildRegistry(allData)` succeeds; reference and cycle checks; per-hero smoke | `shared/src/data/__tests__` |
| Sim scenarios | Vitest | Headless multi-system behaviour on a real world | `shared/src/sim/__tests__/scenarios` |
| Golden replays | Vitest | Recorded intents → replay → identical state hash | `shared/src/sim/__tests__/replays` |
| Server | Vitest + Colyseus testing utilities (**verify**) | Room lifecycle, intent validation, reconnect, sync adapter projection | `apps/server/__tests__` |
| Client units | Vitest (jsdom) | Mirror mapping, input → intent, aim assist, HUD store | `apps/client/__tests__` |
| E2E | Playwright | Real browser against a local server; mobile landscape emulation and desktop | `e2e/` |
| Load | `@colyseus/loadtest` | N rooms × 5 bots using the AI brains | `tools/loadtest` |
| Perf | Vitest bench | Sim tick time at 300 entities | `shared/src/sim/__bench__` |

## Test world (shared harness)

```ts
const t = createTestWorld({ seed: 42, data: testRegistry() });   // same composition root as server, no network
t.setTeamLevel(5);
const hero = t.spawnHero('voltshot', { at: [0, 0] });
const grunt = t.spawnCreep('grunt', { at: [4, 0] });
t.intent(hero, { type: 'cast', slot: 'Q', x: 8, y: 0 });
t.step(t.seconds(1));
expect(t.health(grunt)).toBeLessThan(t.maxHp(grunt));
expect(t.events()).toContainEqual(expect.objectContaining({ type: 'damageDealt', target: grunt }));
```

- `createTestWorld` uses **the same** `createSimulation()` as the server (DRY). Tests only swap `Rng` (seeded or scripted) and the data (the full registry, or a minimal fixture registry).
- Helpers: `spawnHero`, `spawnCreep`, `spawnBoss`, `setTeamLevel`, `intent`, `step(n)`, `seconds(s)`, `stat(e, 'armor')`, `events(filter?)`, `stateHash()`.

## Scenario tests (required for sim changes)
Every system doc lists its scenarios. Baseline suite:
- 5 bot heroes (AFK brain set to aggressive, any mix including duplicate heroes) clear round 1–3 waves within a time bound.
- Each hero ability hits, misses or is interrupted as specified (generated per hero from data), at team levels 1, 5, 20 and 40. R is rejected below its unlock level.
- Team XP from kills anywhere raises the shared level, and every hero's stats and ability values grow.
- A stun interrupts a cast; silence blocks casting but not attacks; a root blocks moving but not casting.
- Status stacking rules for each policy.
- Item purchase with components → correct gold delta and inventory.
- A boss transitions phases at its thresholds and emits `bossPhaseChanged` once each.
- A PvP team fight: isolation (arena creeps and spectating teams never interact with the PvP arena), timeout tie-break by total HP fraction, rewards per hero and per team.
- Team arenas: two teams fight their own waves at once without any cross-arena targeting, collision or gold sharing; chunk release per team.
- A team wipe during a wave → `teamWaveFailed { reason: wipe }` for that team only (its creeps removed, no clear reward); the other teams keep fighting. Dead heroes stay dead until Prep, then revive. After round 12 → `matchEnded { placings }`.
- Pacing: a bot match on the real 12-round table logs phase durations. Warn (don't fail) if the total is outside 17–23 min.

## Golden replays
- The server can record `{ seed, dataVersion, intentsByTick }` for a match (dev flag).
- Replay test: rebuild the world with the same seed and data, feed the intents, and compare `stateHash()` at checkpoints.
- If a hash changes after an **intentional** balance or logic change, re-record the replay in the same commit and say why in the commit message.

## E2E (Playwright)
- Projects: `mobile-landscape` (e.g. a Pixel or iPhone landscape profile, touch) and `desktop-chrome`.
- Smoke: load → join a private room → pick a hero → move → cast Q → see a damage number → the HUD shows cooldown.
- Two-client test: one throttled (`route` delay / CDP network conditions). Assert that reconciliation converges and that a reconnect after a page `visibilitychange` restores control.
- Collect fps and draw calls from a debug overlay hook (`window.__debug.stats()`) and fail if they exceed the budgets in CLAUDE.md.

## Load tests
- Bots join through matchmaking and drive heroes with the same AI used for AFK heroes. They send real intent messages.
- Report: rooms per process at p95 tick time < 10 ms; outbound bandwidth per client vs the [networking budget](networking.md#bandwidth-budget-draft).

## Perf benchmark
`sim.step()` with 12 heroes in 4 team arenas + 160 creeps (40 per arena, the chunk cap) + 40 projectiles: **≤ 4 ms p95** on the CI runner (*draft*, ADR 0013; the current benches still use the one-team scenario of 5 heroes + 100 chasers). A regression of more than 20% fails CI.

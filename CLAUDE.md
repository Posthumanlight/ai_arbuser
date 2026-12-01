# CLAUDE.md

## Project
Online, browser-based, **mobile-first** 2.5D arena MOBA. Inspired by the *Life of the Arena* (Warcraft III custom map) game loop:
5 players, each controlling one hero, fight escalating **creep waves**, periodic **bosses**, and **PvP duels** between rounds.
**Art direction:** stylized **fantasy/sci-fi**, in the vein of Heroes of the Storm: readable silhouettes, saturated colours, glowing accents.
**Characters:** each unit is a rigged, skinned model on a standard skeleton. Models are generated in Meshy.ai and rigged with Meshy or Mixamo. They are animated
with library clips that code selects, times and blends (ADR 0012, which supersedes ADR 0007's rigid-part "figurine" approach).
Runs on desktop and mobile browsers from one codebase.

### IP rule (hard)
"Inspired by" means genre and mechanics only. Never reuse names, heroes, abilities, text, art, sounds, maps or UI from
Life of the Arena, Warcraft III, League of Legends or any other game. Invent original content.

### Repo state
This repo was repurposed from an unrelated Python project (Poetry files removed, Node `.gitignore` in place).
License is currently GPL-3 (owner decision pending).

## Stack
- **TypeScript** everywhere, `strict: true`, ESM, no `any` (use `unknown` + narrowing).
- **npm workspaces** monorepo (`packages/*`, `apps/*`: `@arena/shared`, `@arena/server`, `@arena/client`), Node LTS (24).
- **TypeScript pinned to 6.0.x**: typescript-eslint (used for the package-boundary lint rules) supports TS < 6.1 only. Move to TS 7 when it does.
- **Colyseus 0.18** (`@colyseus/core`, `@colyseus/schema` 5, client `@colyseus/sdk`). Schema classes are built at runtime with `schema()`, and clients decode via reflection. Movement input uses the Colyseus input channel (`MoveInput` + `sanitize`, server `InputAdapter` → intents). Never use Room `validate()` for messages: it disconnects the sender on an invalid payload.
- **Client:** Three.js (WebGL2), Vite, HUD as a DOM overlay (Preact). No game engine on top of Three.
- **Server:** Colyseus (authoritative rooms, `@colyseus/schema` state sync), Node.
- **Scaling:** Colyseus `RedisPresence` + `RedisDriver` for multi-process / multi-node; one room = one match.
- **Sim core:** custom minimal ECS in `packages/shared`. The sim owns state; one generic **sync adapter** projects components (via their `sync` specs) into Colyseus Schema. See ADR 0001/0002. Movement input rationale: ADR 0010.
- **Tests:** Vitest (unit + headless sim), Playwright (client smoke incl. mobile emulation), `@colyseus/loadtest` (bots).
- Pin exact versions in `package.json`; check current Colyseus/Three docs before using APIs — both change between majors.

## Layout (M1 built; *planned* parts marked)
```
apps/client/        Vite + Three.js: render/, input/, net/ (mirror, interpolation, intent sender), debug/
apps/server/        Colyseus: match/ (MatchRoom, createMatch), sync/ (runtime Schema + SyncAdapter)
packages/shared/    Pure game code (NO three/colyseus/DOM/node imports — ESLint-enforced)
  src/ecs/          World, components, queries
  src/sim/          Phases, systems (intents, movement, combat, effects, status, triggers, items, economy…), components, stats, simulation composition root
  src/data/         Maps, units, abilities, items, statuses, economy — typed data, all balance numbers live here
  src/net/          Intent schema (Valibot), message names
  src/testing/      createTestWorld (same composition root as the server)
packages/visuals/   *planned*: skinned GLB loader, clip packs + AnimationController, crowd animator, VFX (client-only)
e2e/                Playwright smoke (desktop + mobile landscape)
docs/design/        Game rules — the *what* (match flow, heroes, progression, enemies, duels, controls)
docs/architecture/  Code design — the *how* (ECS, tick pipeline, netcode, client, data, testing, systems/)
docs/adr/           Decision records — the *why*
```

## Docs
- Start at [docs/README.md](docs/README.md). Before implementing a system, read its doc in `docs/architecture/systems/` and the linked `docs/design/` rules.
- Binding code principles (DRY single sources of truth, SOLID mapping, hot-path rules): [docs/architecture/principles.md](docs/architecture/principles.md).
- When a design changes, update the docs in the same change. Changing an ADR decision needs a new ADR.
- Values marked *draft* in the docs are placeholders. The source of truth for numbers is `packages/shared/src/data`.

## Commands
| Command | What |
|---|---|
| `npm run dev` | Server (`tsx watch`, ws://localhost:2567) + client (Vite, http://localhost:5173, LAN-exposed) |
| `npm test` | Vitest: shared + server + client unit/scenario tests |
| `npm run typecheck` | `tsc --noEmit` in every workspace |
| `npm run lint` | ESLint, including package-boundary rules |
| `npm run build` | Client production build |
| `npm run bench` | Vitest benchmarks (movement phase: 5 heroes + 100 chasers, p95 ≤ 2 ms; flow-field rebuild) |
| `npm run e2e` | Playwright (starts `npm run dev` itself; run `npx playwright install chromium` once) |

*Planned:* `npm run loadtest`.

**Debug tooling:** `npm run dev` loads `apps/server/dev.env` (`ARENA_DEBUG=1`), which enables the `debug:*` messages (spawn/clear chasers, path/flow viz, stats). The client shows them in dev builds only: keys C/X/G (C spawns 3 chasers), on-screen buttons, `?chasers=N`; stat play: keys L (level up), H/M/K (haste/surge/slow stack), N (clear), U (hurt), the S touch drawer, and a stat panel. Combat (M4): right-click an enemy to attack, A + left-click attack-move, Q skillshot at the cursor; mobile: tap an enemy, drag/tap the Q button. `debug:spawnPosts` places two training posts for deterministic tests. Shop (M5): B or the Shop button opens it, tap an inventory slot to sell; dev key O (or the S drawer) grants 500 gold; the stat panel lists modifier sources, statuses and traced hits. A server started without that env ignores them, which also applies to a server reused by `npm run e2e` (the crowd test needs debug mode).

## Architecture rules
### Simulation & netcode
- **Server-authoritative.** Clients send *inputs/intents* only (move-to, cast ability X at target/point, buy item). Never trust client positions, damage, cooldowns or gold.
- Fixed server tick **20 Hz**; sim is deterministic given inputs + seeded RNG. No `Math.random()`/`Date.now()` inside `packages/shared/src/sim`.
- Sim runs in a **2D plane** (`x, y`); renderer maps to Three.js `(x, 0, y)` with Y-up. Keep the sim free of 3D concepts.
- Own hero: client-side prediction + server reconciliation. Others/creeps: snapshot interpolation (~100 ms buffer).
- Movement: units must never share a spot. The arena has 30 static pillars (map data), and **units are obstacles too**:
  - an occupancy cost grid
  - A* for heroes
  - flow fields for creeps
  - engagement slots around melee targets
  - predictive local avoidance
  - **MOBA-style collision, no physics** (ADR 0009): no mass and no pushing. Only the mover slides or stops, which is the hard no-overlap guarantee

  No physics engine.
- Interest management: only sync what a client needs (Colyseus `StateView`/filters); keep per-tick bandwidth small (quantize, avoid syncing derived/cosmetic data).
- **Mobile reconnects are normal:** `allowReconnection` (≥ 30 s) on leave; client auto-reconnects on `visibilitychange`/network change; an absent player's hero holds position (or simple AI) instead of being removed.
- No global mutable state outside rooms — any server process must be able to host any room.

### Game loop (v1 draft — values live in `src/data`)
**Co-op survival + individual score race** (ADR 0004):
- Lobby/quick-match → hero select (no restrictions) → **12 rounds** (Prep/shop → creep wave; bosses on rounds 4, 8, 12) → duel phases after rounds 3, 6, 9 (1v1, one after the other, others spectate). **~20 minutes** is the pacing target.
- **A wipe is game over** (no lives, for now). Heroes who die stay dead until the next Prep. Beating the final boss = victory.
- **Team XP and team level** (uncapped, shared by every hero). There are no ability ranks: ability numbers are formulas over team level and stats, e.g. `damage = 5 × level + attackDamage` (ADR 0008). Gold is individual. The shop is open only between rounds.
- Duels and PvE contribution award **score**, and players are ranked individually at the end. Duels never cost the team anything.
- Exact rules: [docs/design/match-flow.md](docs/design/match-flow.md). When code and docs disagree, ask.

### v1 scope
In: guest play, quick-match/private room code, full match loop, desktop + mobile controls.
Out (don't build yet, but don't block): accounts, persistence, ranked, cosmetics, payments.

## Rendering & art
- **Camera:** LoL-style perspective, ~55° pitch, follows own hero, fixed yaw. Same framing on mobile (slightly wider FOV in portrait is allowed; landscape is primary).
- **Look:** stylized fantasy/sci-fi, low/mid-poly. Painterly palette textures (small atlases), toon/Lambert shading with rim light and emissive accents (runes, energy). Team-coloured ground rings under units. Blob shadows, not shadow maps, on mobile.
- **Skinned models on standard skeletons** (ADR 0012, supersedes ADR 0007). Applies to every unit: heroes, bosses and creeps.
  - **Model:** a `SkinnedMesh` GLB generated in **Meshy.ai** and rigged with Meshy auto-rigging or **Mixamo**.
  - **Post-processing:** bone names normalised (Mixamo names for humanoids, fingers dropped), decimated, meshopt/Draco-compressed.
  - **Provenance:** record the generator, prompt, rig tool and clip sources in `assets/<id>/provenance.json`.
  - **Weapons and VFX** attach to bone sockets.
- **Animation = library clips, chosen by code.**
  - **Clips:** each skeleton family has one shared clip pack (Mixamo/Meshy clips): idle, run, attack, cast, castChannel, hit, stun, death, spawn, victory.
  - **Playback:** Three.js `AnimationMixer`.
  - **`AnimationController`:**
    - maps sim state and events to clips
    - fits `timeScale` to sim timing (the attack clip's `hitTime` lands at the end of the windup)
    - crossfades
    - seeks to `now − startedAt` so it resumes after a reconnect
  - **Creep crowds:** baked animation textures on one `InstancedMesh` per creep visual.
  - **Licensing:** never ship raw Mixamo FBX files. Clips ship only inside our processed GLBs.
- VFX are code too: particles/decals/tweens, no baked video/sprite sheets by default.

## Mobile-first rules
- Design every UI/input for touch first, then add mouse/keyboard.
- **Controls:** mobile = virtual joystick (left) + ability buttons with drag-to-aim and tap-to-quickcast (right), soft target assist. Desktop = right-click move, QWER/1-4 abilities, smart-cast option.
- Touch targets ≥ 44 px, safe-area insets respected, landscape lock prompt, no hover-only UI.
- **Perf budgets (mid-range 2021 Android):** ≥ 30 fps (60 on desktop), < 150 draw calls, `InstancedMesh` for creeps, shared geometry/materials, devicePixelRatio cap ~1.5–2 with dynamic resolution, initial download < 10 MB, always `dispose()` GPU resources.
- Handle tab backgrounding, audio unlock on first gesture, and WebGL context loss.

## Conventions
- `packages/shared` sim code: pure, framework-free, unit-tested. New mechanics = data + system, not special cases in rooms or renderer.
- Balance numbers only in `src/data`; never inline magic numbers in logic.
- Client never imports server code and vice versa; both depend on `shared`.
- Keep files small and single-purpose; prefer composition (systems over entity class hierarchies).

## Verification (before saying "done")
- `npm run typecheck && npm test && npm run lint` green (and `npm run e2e` for client/netcode changes).
- Sim changes: add/adjust a headless Vitest scenario (e.g. "5 bots clear wave 3").
- Netcode changes: run two clients locally (one with throttled network) and confirm reconciliation/reconnect.
- Client/visual changes: check in Playwright mobile emulation (landscape phone) and desktop; report fps/draw calls if rendering was touched.

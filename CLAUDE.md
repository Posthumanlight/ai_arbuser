# CLAUDE.md

## Project
Online, browser-based, **mobile-first** 2.5D arena MOBA. Inspired by the *Life of the Arena* (Warcraft III custom map) game loop:
5 players, each controlling one hero, fight escalating **creep waves**, periodic **bosses**, and **PvP duels** between rounds.
**Art direction:** stylized **fantasy/sci-fi**, in the vein of Heroes of the Storm: readable silhouettes, saturated colours, glowing accents.
**Character construction:** each unit is built like an action figure from rigid, separable parts. This "figurine" analogy exists so that
AI-generated models can be animated entirely from code (ADR 0007). It is a technique, not the visual style.
Runs on desktop and mobile browsers from one codebase.

### IP rule (hard)
"Inspired by" means genre and mechanics only. Never reuse names, heroes, abilities, text, art, sounds, maps or UI from
Life of the Arena, Warcraft III, League of Legends or any other game. Invent original content.

### Repo state
This repo was repurposed from an unrelated Python project (the Poetry files are removed). When scaffolding the TS monorepo,
replace the Python `.gitignore` with a Node one. License is currently GPL-3 (owner decision pending).

## Stack
- **TypeScript** everywhere, `strict: true`, ESM, no `any` (use `unknown` + narrowing).
- **pnpm workspaces** monorepo, Node LTS.
- **Client:** Three.js (WebGL2), Vite, HUD as a DOM overlay (Preact). No game engine on top of Three.
- **Server:** Colyseus (authoritative rooms, `@colyseus/schema` state sync), Node.
- **Scaling:** Colyseus `RedisPresence` + `RedisDriver` for multi-process / multi-node; one room = one match.
- **Sim core:** custom minimal ECS in `packages/shared`. The sim owns state; one generic **sync adapter** projects components (via their `sync` specs) into Colyseus Schema. See ADR 0001/0002.
- **Tests:** Vitest (unit + headless sim), Playwright (client smoke incl. mobile emulation), `@colyseus/loadtest` (bots).
- Pin exact versions in `package.json`; check current Colyseus/Three docs before using APIs — both change between majors.

## Layout (planned)
```
apps/client/        Vite + Three.js renderer, input, HUD, netcode client
apps/server/        Colyseus server, rooms, matchmaking
packages/shared/    Pure game simulation, schemas, message types, game data
  src/sim/          Systems: movement, combat, abilities, AI, waves, duels (NO three/colyseus/DOM imports)
  src/data/         Heroes, abilities, creeps, bosses, waves, items — typed data, all balance numbers live here
  src/net/          Message types, Colyseus schema classes
packages/figurines/ Rigid-part model loader (GLB), procedural builder for props, animation preset library (client-only)
docs/design/        Game rules — the *what* (match flow, heroes, progression, enemies, duels, controls)
docs/architecture/  Code design — the *how* (ECS, tick pipeline, netcode, client, data, testing, systems/)
docs/adr/           Decision records — the *why*
```

## Docs
- Start at [docs/README.md](docs/README.md). Before implementing a system, read its doc in `docs/architecture/systems/` and the linked `docs/design/` rules.
- Binding code principles (DRY single sources of truth, SOLID mapping, hot-path rules): [docs/architecture/principles.md](docs/architecture/principles.md).
- When a design changes, update the docs in the same change. Changing an ADR decision needs a new ADR.
- Values marked *draft* in the docs are placeholders. The source of truth for numbers is `packages/shared/src/data`.

## Commands (planned — update once scaffolded)
`pnpm dev` (client + server) · `pnpm test` · `pnpm typecheck` · `pnpm lint` · `pnpm build` · `pnpm e2e` · `pnpm loadtest`

## Architecture rules
### Simulation & netcode
- **Server-authoritative.** Clients send *inputs/intents* only (move-to, cast ability X at target/point, buy item). Never trust client positions, damage, cooldowns or gold.
- Fixed server tick **20 Hz**; sim is deterministic given inputs + seeded RNG. No `Math.random()`/`Date.now()` inside `packages/shared/src/sim`.
- Sim runs in a **2D plane** (`x, y`); renderer maps to Three.js `(x, 0, y)` with Y-up. Keep the sim free of 3D concepts.
- Own hero: client-side prediction + server reconciliation. Others/creeps: snapshot interpolation (~100 ms buffer).
- Movement: units must never share a spot. The v1 arena has no static obstacles, but **units are obstacles**:
  - an occupancy cost grid
  - A* for heroes
  - flow fields for creeps
  - engagement slots around melee targets
  - predictive local avoidance
  - mass-weighted circle collision as the hard no-overlap guarantee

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
- **Rigid-part convention** (every model must comply): a unit is a hierarchy of rigid named parts —
  `body`, `head`, `armL`, `armR`, `weapon`, optional `legL`, `legR`, `extra*`. Pivots at joints.
  - Heroes/bosses: AI-generated GLB, post-processed to the part convention (split, named, pivoted, decimated, Draco/meshopt-compressed). Record the generator + prompt next to each asset.
  - Creeps/props: built procedurally from primitives in `packages/figurines`, or AI GLB where primitives clash with the stylized look (ADR 0007 risk note).
- **Animation = code ("library-style").** A preset library of pure functions `(t, params) → part transforms`: idle breathe, stride-walk, attack swing/lunge/shoot, cast, hit flinch, stun reel, death collapse, spawn warp-in, victory pose. Use overshoot and follow-through so rigid parts don't read as stiff. Animations are driven by sim state + time, are reusable across any model, and use no skeletal rigs or `AnimationMixer` unless explicitly approved.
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
- `pnpm typecheck && pnpm test` green.
- Sim changes: add/adjust a headless Vitest scenario (e.g. "5 bots clear wave 3").
- Netcode changes: run two clients locally (one with throttled network) and confirm reconciliation/reconnect.
- Client/visual changes: check in Playwright mobile emulation (landscape phone) and desktop; report fps/draw calls if rendering was touched.

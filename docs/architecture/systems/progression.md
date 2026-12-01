# Progression: team XP, team level, gold and revives

> **Phase:** `death` (`RewardSystem`); revives happen in `director` (Prep enter) · **Location:** `shared/src/sim/progression/`
> **Rules:** [design/progression.md](../../design/progression.md), [design/heroes.md](../../design/heroes.md#levels) · **Decision:** [ADR 0008](../../adr/0008-team-xp-level-scaled-abilities.md)

## Purpose
Turn kills, round clears and PvP results into **team XP** and **individual gold**. Raise each team's level. All values are tuning in `data/progression.ts`.

> **4 teams (ADR 0013, built in M6):** one `TeamProgress { team, xp, level, xpToNext }` **per team** (on a team entity, created first in HERO_TEAMS order). `ProgressService.teamLevel(team)` / `grantTeamXp(team, n)` / `teamEntity(team)`; `LevelSource.levelOf(e)` gives a hero its team's level. Kill XP goes to the killer's team; round clears pay gold to each hero of the clearing team and XP to that team (`RewardService.roundClear`). *Planned:* the gold share radius.

## Components

| Component | Data | Synced |
|---|---|---|
| `TeamProgress` (on the singleton match entity, created first by `createSimulation`) | `xp`, `level`, `xpToNext` | yes (`u32` ×3, through the generic sync adapter; the entity has no `position`, so clients don't treat it as a unit) |
| `Wallet` (heroes) | `gold` | yes |
| `Bounty` (enemies) | `gold`, `xp` (from def × scaling) | no |
| `Dead` (heroes) | marker; dead until the next Prep | yes (HUD, spectate) |

> **Status (M3):** `TeamProgress`, `ProgressService.grantTeamXp` (multi-level-up, `teamLevelUp`, heroes marked dirty) and the `xpToNext` curve are built. XP sources (kills, round clears) arrive with combat and the match director; until then the dev-only `debug:grantLevel` grants exactly one level.

> **Status (M5):** `RewardService` is the single XP/gold entry: `onKill(victim, killer)` (team XP when the killer is on the heroes' team; the victim's `bounty.gold` to the killer's `Wallet`, last-hit only), `grantGold(unit, n, 'kill' | 'sell' | 'debug')` → `goldGained`. A kill by a status pulse credits its applier. *Planned:* gold sharing by radius, round/boss/duel rewards.

There is **no per-hero `Level` component**. Every system that needs a level reads `TeamProgress.level` through `LevelSource` (ISP):
```ts
interface LevelSource { teamLevel(): number }   // injected into StatService, Scalar evaluation, UI
```

## Data (`data/progression.ts`, *draft*)

```ts
export const progression = {
  xpToNext: { base: 100, perLevel: 60 },             // xpToNext(L) = base + perLevel × L — uncapped
  shareRadius: 12,                                    // gold only
  lastHitGoldShare: 0.2,
  roundClear: { gold: 150, goldPerRound: 15, xp: 150, xpPerRound: 30 },
  bossKill: { gold: 400, xp: 400 },
  pvp: { win: { gold: 300 }, draw: { gold: 150 }, loss: { gold: 100 }, bye: { gold: 150 } },   // per hero of the team
  ultimateUnlockLevel: 5,
} as const;
```

## Algorithm

`RewardService` is the single entry point for all XP and gold (DRY). It is called by `RewardSystem` and the match director:

```ts
interface RewardService {
  grantTeamXp(amount: number, reason: XpReason): void;     // handles multi-level-ups
  grantGold(player: PlayerId, amount: number, reason: GoldReason): void;
  splitKillReward(victim: EntityId, killer?: EntityId): void;
}
```

**Kill rewards** (`RewardSystem`, consuming this tick's `unitDied` events for enemies):
1. **XP:** the victim's full `Bounty.xp` goes to the team pool, wherever the kill happened (`grantTeamXp`).
2. **Gold:**
   - `recipients` = living heroes in the **same zone** within `shareRadius` of the victim (`SpatialIndex` query).
   - The killer's owner gets `lastHitGoldShare × bounty` if the killer is a hero (or a hero's summon).
   - The rest is split evenly among the recipients, killer included. If there are no recipients, all of it goes to the killer.
3. Integer rounding is deterministic: remainders go to recipients in entity-id order.

**Team level-up** (inside `grantTeamXp`):
- Loop while `xp ≥ xpToNext(level)`: subtract, `level++`.
- Then mark **every hero's** `Stats.dirty` (base = def base + growth × (level − 1)) and emit `teamLevelUp { level }`.
- HP and mana increase by the max-stat delta (the stats rule).
- Abilities need no action: their `Scalar`s read the level when evaluated ([abilities](abilities.md#scaling-and-unlocks)).

**Round, boss and PvP rewards:** the match director calls `RewardService` at the right moment ([match-director](match-director.md)). Round-clear gold goes to every hero of the team that cleared, including dead and disconnected ones; a wiped or timed-out team gets none. PvP fights give gold (per hero) and team score, no XP.

**Death and revive:**
- When a hero dies during a wave, `DeathSystem` adds `Dead` with no timer. The hero stays dead for the rest of the wave.
- `prep.enter` ([match-director](match-director.md)) removes all `Dead`, restores full HP and mana, teleports heroes to the team spawn and emits `unitRespawned`.
- A wipe check happens in the wave phase.

## Events
Emits `teamLevelUp`, `goldGained`, `unitRespawned` (from Prep). Consumes `unitDied`.

## Tests
- `xpToNext` and multi-level-up from one big grant. No cap: level 50 is reachable and stats stay finite and clamped.
- XP from a kill anywhere goes to the pool, even with no hero nearby.
- Gold split: killer alone; killer plus 2 in radius; a hero out of radius gets no gold; a hero of another team (another arena) is excluded; rounding is deterministic.
- Per-team XP: a kill in `arena2` raises only team 2's level.
- Team level-up recomputes every hero's stats once, and heals them by the delta.
- Dead heroes stay dead until Prep. Prep revives everyone instantly.

## Open questions
- Should a summon's owner get the last-hit gold bonus? (*draft: yes*)
- With uncapped levels, should the XP curve turn quadratic after some level to stop runaway growth? (*draft: linear growth of xpToNext is enough for a 12-round match; revisit after playtests*)

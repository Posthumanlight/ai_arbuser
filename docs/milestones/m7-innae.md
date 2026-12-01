# Milestone 7: No mana, hero resources, and Innae

> **Goal:** the first real hero.
> - Mana is gone ([ADR 0014](../adr/0014-no-mana-hero-resources.md)).
> - **Innae** (melee vampire DPS/bruiser) can be picked in the lobby, with her full kit:
>   - P *Ravenous*
>   - Q *Evisceration*
>   - W *Vivisection*
>   - E *Flay*
>   - R *Blood Hunt*
> - Every mechanic she needs is a generic system any later hero can reuse.
>
> PvP team fights move to M8.
>
> Design sources: [heroes.md](../design/heroes.md), [abilities.md](../architecture/systems/abilities.md), [status-effects.md](../architecture/systems/status-effects.md), [combat.md](../architecture/systems/combat.md), [movement.md](../architecture/systems/movement.md).
> Task plan: [2026-12-01-m7-innae.md](../superpowers/plans/2026-12-01-m7-innae.md).

## Owner decisions (2026-12-01)
- **No mana:** heroes don't use mana, only hero-specific resources, if present. Delete mana from heroes and items.
- **Innae's resource:** none (cooldowns only). The code gets a generic, optional hero-resource hook.
- **W Vivisection:** the cone hits every enemy in it; the Q cooldown refund counts at most 3 of them.
- **R Blood Hunt:** about 4 s untargetable and passing through units, pulsing damage around her every 0.5 s. She can move and cast during it.
- **P Ravenous:** ability vamp rises linearly with missing HP (10% at full HP → 40% at 0 HP).
- **E Flay:** casting resets her attack timer. Her next auto within 5 s deals bonus damage and cuts Q's cooldown; unused, it expires.
- **Hero choice:** pick a hero in the lobby (Innae or the placeholder); the sandbox uses `?hero=`.
- **Mana Prism** is deleted. The **Cinder Codex** is rebuilt from Vital Crystal + Runed Warhammer.
- **Numbers** are drafted by me (data, labelled draft).

## Calls made (*my call*)
- **ADR 0014** records the stat-model change.
- **Systems, all generic:**
  - one data-driven slot table for synced cooldowns, buttons and keys
  - status tags folded into `CcFlags` (`untargetable`, `phasing`), read in one place each
  - forced motion (dash) shared by the server and the client predictor
  - a stat-based vampirism (`abilityVamp` + `lifesteal`), applied by `DamageService` through a new `HealService` (the only HP increaser)
  - dynamic status modifiers (`selfRatios: { missingHpFrac }`)
  - effects `heal`, `dash`, `reduceCooldown`, `removeStatus`, `resetAttack`
- **Ability damage, for vampirism, means** the effect chain started with an ability (trace root kind `ability`): R's pulses count; Flay's bonus, rooted in an attack, uses lifesteal.
- **Dash:**
  - it moves at its own speed and stops at pillars or the zone edge
  - it passes through units and hits each enemy it touches once
  - casting waits until it ends (`busy`)
- **Untargetable** excludes the unit from every selection (targets, areas, projectiles); damage-over-time already on her continues. **Phasing** ignores unit collision both ways; pillars and edges still block.
- **Innae's placeholder look:** the shared mesh with her own colour; R shows as 50% transparency.

## Draft numbers (source of truth: `packages/shared/src/data`)
| | Value |
|---|---|
| **Innae base** | maxHp 640, hpRegen 3, AD 58, armor 24, MR 20, attackSpeed 0.85, attackRange 1.4, critMultiplier 1.75, moveSpeed 5.2 |
| **Innae growth** | maxHp 90, hpRegen 0.3, AD 4, armor 3.2, MR 1.5 |
| **P Ravenous** | abilityVamp = 0.10 + 0.30 × missing HP fraction |
| **Q Evisceration** | point, range 6, dash speed 22, hit width = her radius + 0.3; physical 30 + 8/level + 0.9 AD to each enemy passed; cooldown 8 s |
| **W Vivisection** | cone 60°, range 4; physical 25 + 6/level + 0.7 AD; Q cooldown −1 s per enemy hit (max 3); cooldown 7 s |
| **E Flay** | resets the attack timer; for 5 s the next auto adds physical 20 + 5/level + 0.6 AD and Q cooldown −2 s; cooldown 6 s |
| **R Blood Hunt** | unlocks at team level 5; 4 s untargetable + phasing; every 0.5 s physical 15 + 4/level + 0.35 AD to enemies within 3; cooldown 60 s |
| **Arc Bolt** | no cost |
| **Cinder Codex** | Vital Crystal + Runed Warhammer + 400; +150 maxHp, +12 AD, +15 abilityHaste, the same burn; 1100 total |

## Acceptance
1. **No mana anywhere:**
   - no mana stat, component, cost, rejection, item or bar
   - the resource hook works for a test-only hero: pay, reject, regen
2. **Heal and vampirism:**
   - ability damage heals by `abilityVamp`, attacks by `lifesteal`
   - heals are capped at max HP and traced
3. **Statuses:**
   - a dynamic modifier tracks missing HP
   - untargetable units are never selected or kept as targets
   - phasing passes units but not pillars
   - flags clear when the status expires
4. **Effects:**
   - a dash reaches its point or stops at a pillar or edge, hitting each enemy once
   - cooldown reduction, status removal and attack reset work
5. **Slots:**
   - Q/W/E/R cooldowns sync
   - R is locked below level 5
   - point casts clamp to range; self casts ignore aim
6. **Hero select:** pick in the lobby, validated, default the placeholder; the sandbox honours `?hero=`.
7. **Innae scenarios:**
   - **Q:** a line of 3 hit once each
   - **W:** 5 hit, Q's cooldown −3 s exactly
   - **E:** resets, the bonus lands, the status is consumed or expires
   - **R:** 8 pulses over 4 s, untargetable, phasing
   - **P:** at 25% HP, ability damage heals 32.5% of it
8. **Client:**
   - 4 ability buttons (lock, cooldown), QWER keys never move the hero
   - point aim with distance; the dash is predicted smoothly
   - a hero picker in the lobby
9. **Performance:** a room bench with 12 Innae heroes using R in crowds is reported.
10. **Green suite:** `npm run typecheck && npm test && npm run lint && npm run e2e` pass.

## Results
*(filled in at the end of the milestone)*

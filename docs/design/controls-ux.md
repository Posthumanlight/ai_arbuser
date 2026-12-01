# Controls and UX

> Player-facing input and HUD. Implementation: [client.md](../architecture/client.md). CLAUDE.md "Mobile-first rules" apply.

## Principles
- **Touch first.** Every action works with thumbs in landscape. Mouse and keyboard is a second mapping of the **same intents**.
- **Readable at phone size:** big shapes, strong silhouettes (stylized fantasy/sci-fi, in the vein of Heroes of the Storm), team-coloured ground rings under units, minimal text during combat.
- **Telegraphs over twitch:** danger is shown early on the ground. 20 Hz netcode plus touch input can't reward split-second reactions.

## Control mapping

| Action | Mobile (landscape) | Desktop |
|---|---|---|
| Move | Virtual joystick, left thumb (floating: appears where touched on the left half of the screen; 10% dead zone; knob ≥ 44 px; a pen counts as touch). Joystick only: a tap does not move the unit | Right-click ground (path to point). Right-click only: no keyboard movement |
| Auto-attack | Automatic on the nearest enemy in range while idle (never walks for it); tap an enemy to focus (walks into range). A tap on the ground does nothing | Right-click an enemy to focus; A then left-click to attack-move (Esc or right-click disarms). Moving cancels the attack |
| Ability Q/W/E/R | Tap = **quick-cast** (auto-target: nearest/best in range). Drag from the button = **aim** (ground line indicator), release to cast; the cancel zone is the button itself: release back over it to abort. M4: Q only (64 px, bottom-right) | Q/W/E/R. Smart-cast (instant at cursor) or normal (show indicator, click to confirm), selectable in settings. M4: Q smart-cast only |
| Item active | Item buttons above the ability cluster | Keys 1–6 |
| Shop | Shop button (Prep only) | B |
| Camera | Locked on own hero; spectate toggle during PvP fights | Space = recenter; optional free cam with edge pan |
| Ping (later) | Long-press the minimap or a world position | Alt + click |

**Aim assist (mobile):** quick-cast picks a target with a shared selector: unit abilities take the lowest-HP enemy in range, area abilities the densest enemy cluster in range. Direction abilities aim at the nearest enemy, or straight ahead if none is in range.

## HUD layout (landscape phone)

```
┌───────────────────────────────────────────────────────────────┐
│ [Round 7/12] [Team Lv 9 ▓▓▓░] [Wave 23 left 0:41] [≡] [⚙]  │
│ [ally portraits ×2: HP bars]   [teams: 1st 820 · 2nd 790 …]   │
│                                                               │
│                    (world: hero, creeps,                      │
│                     floating HP bars, status icons)           │
│                                                               │
│                                              [i1][i2][i3]     │
│   ( joystick )                          [Q]  [W]              │
│                                       [E]   [ R ]   [⚔]       │
│ [gold 1,250]                                                  │
└───────────────────────────────────────────────────────────────┘
```

- Touch targets are at least 44 px. Ability buttons are about 64 px, the ultimate about 80 px.
- Safe-area insets are respected. Portrait shows a "rotate your device" prompt.
- Cooldowns are shown as a radial sweep plus seconds. A cast whose hero-resource cost (ADR 0014) cannot be paid is greyed out with a tint; most heroes have no resource.

**Lobby and match HUD (M6, Preact):**
- **Lobby:** 4 team columns of 3 slots (≥ 44 px). Tap a free slot to take it (yours is highlighted); the host sees **Start match**.
- **Match HUD:** a top banner with the round (x/12), the phase, the countdown and the team level, and a standings strip below it: each active team's points, plus during a wave its creeps left or its outcome.
- **Down:** a dead hero during a wave sees "Down — back at the next Prep".
- **End:** a "Match over" panel with the placings.

**Shop and inventory (M5, Preact HUD):**
- A **Shop** button with the gold count sits right above the Q button (touch); **B** toggles the shop and **Esc** closes it (desktop). Opening the shop never moves the hero, and the game keeps running behind it.
- The shop is a centred panel: category tabs (All, Attack, Magic, Defense, Utility) and item cards with the effective price (a recipe shows the list price struck through and the price after owned components), the stat lines and the passive text, all generated from data. A card that can't be bought says why ("Not enough gold", "Inventory full").
- The **inventory bar** (6 slots, bottom centre) shows a two-letter badge per item until icons exist. Tap a slot to select it; a **Sell (+refund)** button appears above the bar.
- A refused order shows a short toast. Dev builds: key **O** (or the S drawer) grants 500 gold.

## Feedback
- Damage numbers: pooled, short, and colour-coded by type (physical, magic, true, heal). Crits are bigger.
- Hit flash on the model, plus an additive flinch on the hit clip ([rendering-animation.md](../architecture/systems/rendering-animation.md)).
- Telegraphs: ground decals that fill up over the cast time. Red for enemy, team colour for allies.
- Audio: punchy fantasy/sci-fi sounds (impacts, arcane hums, energy zaps). Audio is unlocked on the first touch.
- Team level-up: a short banner plus a glow on every hero of the team. No action needed (abilities scale automatically).
- Team race: a compact standings strip (each team's score and wave progress), and a banner when another team clears its wave.

## Open questions
- ~~Optional "tap to move" on mobile?~~ Resolved (M2): no. Mobile is joystick only.
- Do we need a minimap? The arena is small, so probably not (*draft: no*).
- Should mobile auto-attack be automatic (*draft*) or need a dedicated attack button only?

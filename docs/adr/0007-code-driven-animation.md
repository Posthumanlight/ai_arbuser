# ADR 0007: Code-driven animation on rigid-part models

**Status:** **superseded by [ADR 0012](0012-skinned-skeletal-animation.md)** (owner decision, 2026-11-30: standard rigged skeletons with Meshy.ai/Mixamo). Kept as a record. Was: accepted (owner decision). *Revised 2026-11-26: art direction is stylized fantasy/sci-fi. "Toy figurines" describes the construction technique, not the look.*

## Context
- **Art direction:** stylized fantasy/sci-fi in the vein of Heroes of the Storm. Readable silhouettes, saturated colours, glowing accents.
- **Content is AI-generated first.** Skeletal rigs and keyframed clips per model don't scale with AI-generated meshes and add a heavy asset pipeline.
- The owner's "toy figurine" description was an **analogy for how characters are built**: rigid, separable parts (like an action figure) that code can animate. It was never meant as the visual style.

## Decision
- Every unit is a hierarchy of rigid **named parts** (`body`, `head`, `armL`, `armR`, `weapon`, …), pivoted at joints. In code these are called "figurines" (package `packages/figurines`) for this construction reason only.
- Heroes and bosses come from AI-generated GLB files post-processed to the part convention. Creeps and props are built procedurally (the owner's "Mix" decision), or switch to GLB where they clash with the look (see risks).
- All animation comes from a **preset library** of pure functions `(t, params) → part transforms`, driven by synced sim state and events.
- No skeletal rigs or `AnimationMixer` unless explicitly approved.

Details are in [rendering-animation.md](../architecture/systems/rendering-animation.md).

## Consequences
- **+** Every preset works on every model (DRY), and new units need no animation work.
- **+** Cheap on mobile. Instancing works for creeps.
- **−** **Style risk:** rigid-part motion reads as "stiff" next to the fluid, skinned animation players expect from Heroes of the Storm-like games. Mitigations:
  - secondary motion in presets (overshoot, follow-through, squash on landing)
  - VFX-heavy attacks and casts
  - a camera distance that hides joint seams
  - If that's not enough, the fallback is **procedural skinned animation**: code-driven bone rotations on auto-rigged meshes, same preset API. It needs a new ADR.
- **−** **Style risk:** procedurally built creeps from primitives may clash with stylized AI-generated heroes. Review them side by side on the dev gallery page early, and switch creep visuals to GLB per creep if needed. The `ViewFactory` makes that a data change.
- **−** The GLB post-processing step (splitting into parts and placing pivots) must be reliable. It is a tooling task.

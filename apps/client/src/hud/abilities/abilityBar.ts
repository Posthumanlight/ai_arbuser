import { CASTABLE_SLOTS, evaluateScalar, slotField, type AbilityCooldownsData, type AbilityDef, type AbilitySlot, type TargetEnv, type TargetingDef, type Vec2 } from '@arena/shared';
import { aimAssistDir, aimAssistPoint, type AimHero } from '../../input/aimAssist';
import { pointAim } from '../../input/pointAim';
import type { AimIndicator } from '../../render/AimIndicator';
import { AbilityButton, type AbilityButtonPlace } from '../AbilityButton';
import { slotView } from './slotModel';

type AimKind = TargetingDef['kind'];

/** Ability button diameter (controls-ux.md: ~64 px, the ultimate ~80 px; both ≥ 44 px touch targets). */
export const ABILITY_BUTTON_PX = 64;
export const ULTIMATE_BUTTON_PX = 80;
/** The ultimate's distance from the screen corner (inside the safe area), and the arc radius around its centre. */
const CORNER_PX = 24;
const ARC_RADIUS_PX = 104;

/**
 * The button arc, generated from the slot table (CASTABLE_SLOTS): the last slot (the ultimate, R) is the big
 * button in the bottom-right corner; the others sit on a quarter arc around it, from its left (Q) up to above
 * it (E), within thumb reach.
 */
function arcLayout(slots: readonly AbilitySlot[]): AbilityButtonPlace[] {
  const ult = slots[slots.length - 1]!;
  const c = CORNER_PX + ULTIMATE_BUTTON_PX / 2; // ultimate centre, from the right and bottom edges
  const small = slots.slice(0, -1);
  const out: AbilityButtonPlace[] = small.map((slot, i) => {
    const a = Math.PI - (small.length > 1 ? (i * (Math.PI / 2)) / (small.length - 1) : 0); // 180° (left) → 90° (up)
    return {
      slot,
      right: c - ARC_RADIUS_PX * Math.cos(a) - ABILITY_BUTTON_PX / 2,
      bottom: c + ARC_RADIUS_PX * Math.sin(a) - ABILITY_BUTTON_PX / 2,
      size: ABILITY_BUTTON_PX,
    };
  });
  out.push({ slot: ult, right: CORNER_PX, bottom: CORNER_PX, size: ULTIMATE_BUTTON_PX });
  return out;
}

export const ABILITY_LAYOUT: readonly AbilityButtonPlace[] = arcLayout(CASTABLE_SLOTS);
/** Top of the button arc (px above the bottom safe-area edge): HUD pieces stacked above it start here. */
export const ABILITY_CLUSTER_TOP_PX = Math.max(...ABILITY_LAYOUT.map((b) => b.bottom + b.size));

/**
 * Where a touch cast lands (sim point), per targeting kind (controls-ux.md):
 * - `none`: aim is ignored; the hero's own position.
 * - `direction`: along the drag at full range; a tap aims at the nearest enemy in range, else ahead.
 * - `point` (and `unit`, which casts at a point too): the drag length is the distance (pointAim, clamped
 *   to range); a tap lands on the nearest enemy in range, else straight ahead at full range (Review Focus 5).
 * `drag` is the release drag from the button centre in screen px, or null for a tap.
 */
export function touchCastPoint(kind: AimKind, hero: AimHero, range: number, drag: Vec2 | null, env: TargetEnv, out: Vec2): void {
  if (kind === 'none') {
    out.x = hero.x;
    out.y = hero.y;
    return;
  }
  if (kind === 'direction') {
    const len = drag ? Math.hypot(drag.x, drag.y) : 0;
    if (drag && len > 0) {
      out.x = drag.x / len;
      out.y = drag.y / len;
    } else aimAssistDir(env, hero, range, out);
    out.x = hero.x + out.x * range;
    out.y = hero.y + out.y * range;
    return;
  }
  const offset = drag ? pointAim(drag, range, out) : null;
  if (offset) {
    out.x = hero.x + offset.x;
    out.y = hero.y + offset.y;
  } else aimAssistPoint(env, hero, range, out);
}

/**
 * Where a desktop smart-cast key lands: the ground point under the cursor (the server clamps a point to
 * range and takes a direction from it), the hero for `none`, and aim assist (as a tap) before the mouse
 * has been over the canvas.
 */
export function keyCastPoint(kind: AimKind, hero: AimHero, range: number, cursor: Vec2 | null, env: TargetEnv, out: Vec2): void {
  if (kind !== 'none' && cursor) {
    out.x = cursor.x;
    out.y = cursor.y;
    return;
  }
  touchCastPoint(kind, hero, range, null, env, out);
}

/** What the bar reads each frame (DIP: bootstrap wires it to the mirror and the prediction). */
export interface AbilityBarSource {
  /** The rendered (predicted) own hero, or null before it exists. */
  hero(): AimHero | null;
  /** The own hero's synced `abilityCooldowns`. */
  cooldowns(): Partial<AbilityCooldownsData> | undefined;
  /** The ability def an id names (the synced `{s}Id`). */
  ability(id: string): AbilityDef | undefined;
  /** Own team level (unlocks, and ranges that scale with level). */
  level(): number;
  /** Mirror tick (cooldown sweep). */
  tick(): number;
  /** The own hero can act (alive). */
  alive(): boolean;
  /** Whether `def`'s hero-resource cost (if any) can be paid now (ADR 0014; most heroes have none). */
  affordable(def: AbilityDef): boolean;
}

/**
 * The ability bar (controls-ux.md): one AbilityButton per castable slot in an arc at the bottom-right, the
 * desktop Q/W/E/R smart-cast keys (`castKey`, wired by moveControls), and the ground aim feedback. Each
 * slot's ability, lock, cooldown and aim kind come from the synced cooldown view (`slotView`); casts go
 * out through `cast` (the server validates everything).
 */
export class AbilityBar {
  private readonly buttons: AbilityButton[];
  private aiming: { slot: AbilitySlot; drag: Vec2; cancel: boolean } | null = null;
  private readonly at: Vec2 = { x: 0, y: 0 };

  constructor(
    parent: HTMLElement,
    private readonly src: AbilityBarSource,
    private readonly targets: TargetEnv,
    private readonly aim: AimIndicator,
    private readonly cast: (slot: AbilitySlot, x: number, y: number) => void,
  ) {
    this.buttons = ABILITY_LAYOUT.map(
      (place) =>
        new AbilityButton(parent, place, {
          onAim: (drag, cancel) => (this.aiming = drag ? { slot: place.slot, drag: { x: drag.x, y: drag.y }, cancel } : null),
          onCast: (drag) => this.castTouch(place.slot, drag),
          onQuickCast: () => this.castTouch(place.slot, null),
        }),
    );
  }

  /** Desktop smart-cast: key `slot` at the cursor's ground point (null before the mouse was over the canvas). */
  castKey(slot: AbilitySlot, cursor: Vec2 | null): void {
    const ready = this.ready(slot);
    if (ready) {
      keyCastPoint(ready.def.targeting.kind, ready.hero, ready.range, cursor, this.targets, this.at);
      this.cast(slot, this.at.x, this.at.y);
    }
  }

  /** Per frame: button states from the slot model, and the aim feedback of the button being dragged. */
  update(): void {
    const cd = this.src.cooldowns();
    const level = this.src.level();
    const tick = this.src.tick();
    const alive = this.src.alive();
    for (const b of this.buttons) {
      const def = this.defIn(b.slot);
      const v = slotView(cd, b.slot, tick, level, def);
      b.setState({ visible: v.id !== null, locked: v.locked, unlockLevel: v.unlockLevel, cooldownFrac: v.cooldownFrac, usable: alive && (def === undefined || this.src.affordable(def)) });
    }
    this.drawAim(level);
  }

  dispose(): void {
    for (const b of this.buttons) b.dispose();
    this.aim.hide();
  }

  private drawAim(level: number): void {
    const a = this.aiming;
    const hero = this.src.hero();
    const def = a ? this.defIn(a.slot) : undefined;
    if (!a || !hero || !def) return this.aim.hide();
    const range = evaluateScalar(def.range, level, () => 0);
    const kind = def.targeting.kind;
    if (kind === 'none') return this.aim.hide();
    if (kind === 'direction') {
      const len = Math.hypot(a.drag.x, a.drag.y);
      if (len > 0) this.aim.show(hero.x, hero.y, a.drag.x / len, a.drag.y / len, range, a.cancel);
      return;
    }
    const p = pointAim(a.drag, range, this.at);
    if (p) this.aim.showPoint(hero.x, hero.y, range, hero.x + p.x, hero.y + p.y, a.cancel);
    else this.aim.hide();
  }

  private castTouch(slot: AbilitySlot, drag: Vec2 | null): void {
    const ready = this.ready(slot);
    if (ready) {
      touchCastPoint(ready.def.targeting.kind, ready.hero, ready.range, drag, this.targets, this.at);
      this.cast(slot, this.at.x, this.at.y);
    }
  }

  /** The slot's ability, the hero and the range, when a cast can be sent: an ability is there, unlocked, hero alive. */
  private ready(slot: AbilitySlot): { def: AbilityDef; hero: AimHero; range: number } | null {
    const def = this.defIn(slot);
    const hero = this.src.hero();
    const level = this.src.level();
    if (!def || !hero || !this.src.alive() || slotView(this.src.cooldowns(), slot, this.src.tick(), level, def).locked) return null;
    return { def, hero, range: evaluateScalar(def.range, level, () => 0) };
  }

  private defIn(slot: AbilitySlot): AbilityDef | undefined {
    const id = this.src.cooldowns()?.[slotField(slot, 'Id')];
    return id ? this.src.ability(id) : undefined;
  }
}

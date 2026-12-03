import type { AnimInput } from '@arena/visuals';
import type { UnitStyle } from './RingBatch';

/** Opacity of an untargetable unit (m7-innae: R shows as 50% transparency), on any body kind. */
export const UNTARGETABLE_OPACITY = 0.5;

/**
 * One kind of unit body (client.md "Unit views"): the instanced placeholder figurine or a per-unit skinned
 * model. Every call takes a mirror id; ids the body kind does not hold are ignored, so a facade can forward
 * each call to every kind. Poses are sim coordinates (x, y, facing angle); the body maps them to the world.
 */
export interface BodyViews {
  add(id: string, visualId: string | undefined, style: UnitStyle): void;
  remove(id: string): void;
  has(id: string): boolean;
  /** Shows the body at this sim pose (and shows it again after `hide`). */
  setPose(id: string, x: number, y: number, facing: number): void;
  /** Hides the body until its next `setPose`. */
  hide(id: string): void;
  /** The shared hashed-alpha fade, in [0, 1]. */
  setOpacity(id: string, opacity: number): void;
  /** This frame's animation state (bodies without animation ignore it). */
  setAnim(id: string, input: AnimInput): void;
  /** Once per frame after every unit is set: uploads instance data, advances animation. */
  update(dt: number): void;
  dispose(): void;
}

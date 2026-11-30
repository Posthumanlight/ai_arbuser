import { JOYSTICK_DEAD_ZONE } from './Joystick';

/** A touch shorter than this (ms) that stays inside the joystick dead zone is a tap. */
export const TAP_MAX_MS = 250;

/**
 * Tap or drag? `travelFrac` is the largest finger travel as a fraction of the joystick radius, so a tap
 * is exactly a touch that never moved the stick out of its dead zone.
 */
export function classifyGesture(g: { durationMs: number; travelFrac: number }): 'tap' | 'drag' {
  return g.durationMs <= TAP_MAX_MS && g.travelFrac <= JOYSTICK_DEAD_ZONE ? 'tap' : 'drag';
}

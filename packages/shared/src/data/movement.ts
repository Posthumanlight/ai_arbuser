/** Engagement-slot geometry and hold hysteresis (movement.md layer 4). Draft values. */
export interface SlotTuning {
  /** Surface gap between a target and an attacker in the first ring. */
  readonly gap: number;
  /** Distance between rings in attacker diameters; 2 leaves a lane for attackers to walk between the engaged ring and the waiting ring. */
  readonly ringSpacing: number;
  /** An attacker whose slot lies more than this angle (as a cosine) around the target walks the lane in steps instead of straight through the target. */
  readonly detourCos: number;
  /** Angle (radians) it advances around the lane per aim update. */
  readonly detourStep: number;
  /** Ring 0 is the engagement ring; further rings are waiting rooms. */
  readonly rings: number;
  /** A first-ring attacker this close to its slot holds position (a pushing hero is blocked, not retreated from)... */
  readonly holdRadius: number;
  /** ...until its slot has moved this far away. */
  readonly releaseRadius: number;
  /** A held first-ring slot can be taken by a nearer attacker when its holder is at least this far from it... */
  readonly stealMinDistance: number;
  /** ...and at least this much farther from it than the thief (so a crowd's late-freed slots go to whoever is next to them). */
  readonly stealMargin: number;
}

export const SLOT_TUNING: SlotTuning = {
  gap: 0.2,
  rings: 3,
  ringSpacing: 2,
  detourCos: 0.3,
  detourStep: 0.9,
  holdRadius: 0.1,
  releaseRadius: 0.6,
  stealMinDistance: 1.5,
  stealMargin: 1,
};

/** Local avoidance (movement.md layer 5): time-to-collision sidestepping and the boxed-in rule. */
export interface AvoidanceTuning {
  /** Contact predicted within this many seconds triggers a sidestep; also sets how far ahead neighbours are looked up. */
  readonly horizon: number;
  /** Strength of the sidestep relative to the desired heading (scaled by imminence). */
  readonly gain: number;
  /** Surface gap under which a neighbour counts as touching. */
  readonly contactMargin: number;
  /** A neighbour moving slower than this (units/s) is idle. */
  readonly idleSpeed: number;
  /** Cosine of the half-angle of the cone ahead in which a touching idle neighbour blocks the way. */
  readonly blockedCone: number;
  /** Touching idle neighbours at once that make a unit boxed in (it then only stops pressing into them). */
  readonly boxedInContacts: number;
  /** Projection passes used to remove the into-contact velocity (successive projections converge on the free directions). */
  readonly slidePasses: number;
}

export const AVOIDANCE_TUNING: AvoidanceTuning = {
  horizon: 0.5,
  gain: 2,
  contactMargin: 0.25,
  idleSpeed: 0.1,
  blockedCone: 0.5,
  boxedInContacts: 3,
  slidePasses: 8,
};

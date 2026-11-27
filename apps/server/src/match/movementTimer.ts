import type { System } from '@arena/shared';

const EMA_ALPHA = 0.1;

/**
 * Times the sim's movement phase from outside the sim (shared stays pure): one probe ends the
 * `casting` phase (right before movement), the other ends the `movement` phase. Server-side wall clock only.
 */
export class MovementTimer {
  /** EMA of the movement phase, ms. */
  movementMs = 0;
  private t0 = 0;
  readonly systems: readonly System[] = [
    { name: 'MovementProbeStart', phase: 'casting', run: () => void (this.t0 = performance.now()) },
    {
      name: 'MovementProbeStop',
      phase: 'movement',
      run: () => void (this.movementMs += (performance.now() - this.t0 - this.movementMs) * EMA_ALPHA),
    },
  ];
}

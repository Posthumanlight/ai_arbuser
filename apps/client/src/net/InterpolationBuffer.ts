import type { Vec2 } from '@arena/shared';

const CAPACITY = 20;
const MAX_EXTRAPOLATION_MS = 50;

interface Sample {
  t: number;
  x: number;
  y: number;
}

/** Position snapshots keyed by tick time (tick × tick length); sampled ~100 ms in the past for smooth motion. */
export class InterpolationBuffer {
  private readonly samples: Sample[] = [];

  get size(): number {
    return this.samples.length;
  }

  push(tMs: number, x: number, y: number): void {
    const last = this.samples.at(-1);
    if (last && tMs <= last.t) {
      // Same or older timestamp: replace the newest sample instead of going back in time.
      last.x = x;
      last.y = y;
      return;
    }
    this.samples.push({ t: tMs, x, y });
    if (this.samples.length > CAPACITY) this.samples.shift();
  }

  /** Writes the interpolated position at `tMs` into `out`. False when there is no data. */
  sample(tMs: number, out: Vec2): boolean {
    const s = this.samples;
    const first = s[0];
    if (!first) return false;
    if (s.length === 1 || tMs <= first.t) {
      out.x = first.x;
      out.y = first.y;
      return true;
    }
    const last = s[s.length - 1]!;
    if (tMs >= last.t) {
      const prev = s[s.length - 2]!;
      const span = last.t - prev.t;
      const ahead = Math.min(tMs - last.t, MAX_EXTRAPOLATION_MS);
      const k = span > 0 ? ahead / span : 0;
      out.x = last.x + (last.x - prev.x) * k;
      out.y = last.y + (last.y - prev.y) * k;
      return true;
    }
    for (let i = s.length - 2; i >= 0; i--) {
      const a = s[i]!;
      if (a.t <= tMs) {
        const b = s[i + 1]!;
        const k = (tMs - a.t) / (b.t - a.t);
        out.x = a.x + (b.x - a.x) * k;
        out.y = a.y + (b.y - a.y) * k;
        return true;
      }
    }
    return true;
  }

  /** Writes the velocity (units/s) between the two newest samples into `out`; zero with fewer than two. */
  velocity(out: Vec2): void {
    const s = this.samples;
    const b = s[s.length - 1];
    const a = s[s.length - 2];
    out.x = 0;
    out.y = 0;
    if (!a || !b || b.t <= a.t) return;
    const dt = (b.t - a.t) / 1000;
    out.x = (b.x - a.x) / dt;
    out.y = (b.y - a.y) / dt;
  }
}

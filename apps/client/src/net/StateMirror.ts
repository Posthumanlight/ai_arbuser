import { TICK_RATE } from '@arena/shared';
import { InterpolationBuffer } from './InterpolationBuffer';

const TICK_MS = 1000 / TICK_RATE;
const OFFSET_DRIFT = 0.002;

type Fields = Record<string, unknown>;

/** The slice of the SDK RoomClock the mirror calibrates with. */
export interface PatchClock {
  /** Server clock now (ms since room start): RTT-corrected once input acks arrive, encode-time based before. */
  serverNow(): number;
  /** Server encode time of the latest patch; 0 until the first timed patch arrived. */
  lastServerTime(): number;
  /** Smoothed round trip (ms); 0 until the first input ack (seeded directly by the first sample). */
  smoothedRtt(): number;
}

/** True for units (anything with a synced unitKind); false for projectiles and the match singleton. */
export function isUnitEntity(e: MirrorEntity): boolean {
  return e.components.unitKind !== undefined;
}

export interface MirrorEntity {
  readonly id: string;
  /** The server entity id as a number (the movement kernel identifies units by number). */
  readonly eid: number;
  /** Plain copies of synced components, keyed by the sim component names (position, owner, …). */
  components: Record<string, Fields | undefined>;
  readonly interp: InterpolationBuffer;
}

/**
 * Generic client mirror of the server state (client.md). Fed incrementally by schema callbacks
 * (bindMirror): `addEntity`/`setComponent`/`removeEntity` while a patch applies, then `commit` once the
 * patch is done. Knows nothing about specific components except `position` (fed to interpolation)
 * and `owner` (to find the local player's unit).
 */
export class StateMirror {
  readonly entities = new Map<string, MirrorEntity>();
  tick = 0;
  onAdd: ((id: string) => void) | null = null;
  onRemove: ((id: string) => void) | null = null;
  /** Estimated (server clock at arrival − tick time) in ms, for the most punctual patches; null until calibrated. */
  private offset: number | null = null;
  /** Whether `offset` was calibrated with an RTT estimate (see commit). */
  private calibratedWithRtt = false;

  addEntity(id: string): void {
    if (this.entities.has(id)) return;
    this.entities.set(id, { id, eid: Number(id), components: {}, interp: new InterpolationBuffer() });
    this.onAdd?.(id);
  }

  /** Copies the component's fields (plain values, never the live Schema child). */
  setComponent(id: string, name: string, fields: Fields): void {
    const me = this.entities.get(id);
    if (!me) return;
    const existing = me.components[name];
    if (existing) Object.assign(existing, fields);
    else me.components[name] = { ...fields };
  }

  clearComponent(id: string, name: string): void {
    const me = this.entities.get(id);
    if (me) me.components[name] = undefined;
  }

  removeEntity(id: string): void {
    if (this.entities.delete(id)) this.onRemove?.(id);
  }

  /**
   * Ends a patch: stamps every entity's position at this tick. Interpolation runs in tick time
   * (tick × tick length), so neither network jitter nor the server's back-to-back catch-up patches
   * become motion jitter. `clock` (the SDK RoomClock) calibrates server clock → tick time so that
   * `renderTime(clock.renderNow(), delay)` stays `delay` behind the newest snapshot at any latency:
   * - with an RTT estimate: the patch's server-present arrival time, `lastServerTime() + smoothedRtt()/2`
   *   (jitter-free, and right from the first ack: the SDK seeds smoothedRtt from the first sample,
   *   while serverNow() is still converging; a serverNow() that lags only enlarges the buffer);
   * - before the first input ack: `serverNow()` at arrival, whose offset then has no RTT part either,
   *   so both sides of the mapping agree.
   * Switching basis restarts the calibration, so the minimum never locks onto a pre-RTT sample.
   * Before the clock's first sample (`lastServerTime()` 0) nothing calibrates.
   */
  commit(tick: number, clock: PatchClock | null): void {
    this.tick = tick;
    const tickMs = tick * TICK_MS;
    if (clock && clock.lastServerTime() > 0) {
      const rtt = clock.smoothedRtt();
      const withRtt = rtt > 0;
      if (withRtt !== this.calibratedWithRtt) {
        this.calibratedWithRtt = withRtt;
        this.offset = null;
      }
      this.calibrate((withRtt ? clock.lastServerTime() + rtt / 2 : clock.serverNow()) - tickMs);
    }
    for (const me of this.entities.values()) {
      const pos = me.components.position as { x?: number; y?: number } | undefined;
      if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') me.interp.push(tickMs, pos.x, pos.y);
    }
  }

  /** True once a timed patch calibrated server clock → tick time (`renderTime` is meaningless before). */
  get calibrated(): boolean {
    return this.offset !== null;
  }

  /**
   * Tick-time instant to render at: the server clock now (RoomClock `renderNow()`, slew-smoothed and
   * RTT-corrected by the SDK) mapped to tick time, minus the interpolation delay.
   */
  renderTime(serverNowMs: number, delayMs: number): number {
    return serverNowMs - (this.offset ?? serverNowMs) - delayMs;
  }

  /**
   * A patch arrives when its tick is due or later (timer slack, catch-up after a stall, network
   * jitter), never earlier: the smallest (arrival server time − tick time) is the punctual relation,
   * so adopt it at once. Larger samples are late patches: drift toward them very slowly (≈25 s time
   * constant at 20 Hz), which still follows a lasting shift (more latency; a stall that dropped time).
   */
  private calibrate(sample: number): void {
    if (this.offset === null || sample < this.offset) this.offset = sample;
    else this.offset += (sample - this.offset) * OFFSET_DRIFT;
  }

  /** Entities that are units (have a position); excludes the match singleton. */
  unitCount(): number {
    let n = 0;
    for (const e of this.entities.values()) if (isUnitEntity(e)) n++;
    return n;
  }

  ownEntity(sessionId: string): MirrorEntity | undefined {
    for (const e of this.entities.values()) if ((e.components.owner as { player?: string } | undefined)?.player === sessionId) return e;
    return undefined;
  }
}

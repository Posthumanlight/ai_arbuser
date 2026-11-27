import type { Room } from '@colyseus/sdk';

interface SocketLike {
  addEventListener?: (type: string, cb: (e: { data: unknown }) => void) => void;
}

/** Counts inbound WebSocket bytes (dev overlay). Best effort: stays at 0 if the socket is not reachable. */
export class TrafficMeter {
  private total = 0;
  private lastTotal = 0;
  private lastAt = performance.now();
  private rate = 0;

  attach(room: Room): void {
    const ws = (room.connection as unknown as { transport?: { ws?: SocketLike } }).transport?.ws;
    ws?.addEventListener?.('message', (e) => {
      const d = e.data;
      if (d instanceof ArrayBuffer) this.total += d.byteLength;
      else if (typeof d === 'string') this.total += d.length;
      else if (typeof Blob !== 'undefined' && d instanceof Blob) this.total += d.size;
    });
  }

  /** Bytes per second, averaged over the window since the last refresh (about 500 ms). */
  bytesPerSecond(now: number): number {
    const dt = now - this.lastAt;
    if (dt >= 500) {
      this.rate = ((this.total - this.lastTotal) / dt) * 1000;
      this.lastTotal = this.total;
      this.lastAt = now;
    }
    return this.rate;
  }
}

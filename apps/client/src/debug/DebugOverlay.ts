import { formatOverlay, type OverlayInfo } from './formatOverlay';

/** Plain-DOM dev overlay: fps, server tick, entity count, draw calls, inbound bytes/s, server movement ms, status. */
export class DebugOverlay {
  private readonly el = document.createElement('div');
  private fps = 60;
  private acc = 0;

  constructor(parent: HTMLElement) {
    Object.assign(this.el.style, {
      position: 'fixed',
      top: 'calc(env(safe-area-inset-top, 0px) + 8px)',
      left: 'calc(env(safe-area-inset-left, 0px) + 8px)',
      padding: '4px 8px',
      font: '12px/1.4 ui-monospace, Menlo, Consolas, monospace',
      color: '#d7dbe0',
      background: 'rgba(0,0,0,0.45)',
      borderRadius: '4px',
      pointerEvents: 'none',
      whiteSpace: 'pre',
      zIndex: '10',
    });
    parent.appendChild(this.el);
  }

  update(dtSeconds: number, info: Omit<OverlayInfo, 'fps'>): void {
    if (dtSeconds > 0) this.fps += (1 / dtSeconds - this.fps) * 0.1;
    this.acc += dtSeconds;
    if (this.acc < 0.25) return;
    this.acc = 0;
    this.el.textContent = formatOverlay({ ...info, fps: this.fps });
  }
}

import { DEBUG_MAX_CHASERS, DEBUG_MSG } from '@arena/shared';

export interface DebugSink {
  send(type: string, message: unknown): void;
}

const SPAWN_BATCH = 20;
const MIN_TOUCH_PX = 44;

/**
 * Dev-only controls: keys C (spawn chasers) / X (clear) / G (toggle viz), three matching on-screen
 * buttons, and `?chasers=N` to spawn N on load. The server ignores all of it unless ARENA_DEBUG is set.
 */
export class DebugControls {
  private vizOn = false;
  private readonly root = document.createElement('div');
  private readonly vizButton: HTMLButtonElement;

  constructor(
    parent: HTMLElement,
    private readonly sink: DebugSink,
    private readonly onViz: (on: boolean) => void,
  ) {
    Object.assign(this.root.style, {
      position: 'fixed',
      top: 'calc(env(safe-area-inset-top, 0px) + 8px)',
      right: 'calc(env(safe-area-inset-right, 0px) + 8px)',
      display: 'flex',
      gap: '8px',
      zIndex: '10',
    });
    this.button('C', 'Spawn chasers', () => this.spawn(SPAWN_BATCH));
    this.button('X', 'Clear chasers', () => this.sink.send(DEBUG_MSG.clearChasers, {}));
    this.vizButton = this.button('G', 'Toggle path/flow viz', () => this.toggleViz());
    parent.appendChild(this.root);
    window.addEventListener('keydown', this.onKey);

    const n = Number(new URLSearchParams(location.search).get('chasers'));
    if (Number.isInteger(n) && n >= 1) this.spawn(n);
  }

  private spawn(n: number): void {
    // The server caps one request at DEBUG_MAX_CHASERS; larger asks go out in batches.
    for (let left = n; left > 0; left -= DEBUG_MAX_CHASERS) this.sink.send(DEBUG_MSG.spawnChasers, { n: Math.min(left, DEBUG_MAX_CHASERS) });
  }

  private toggleViz(): void {
    this.vizOn = !this.vizOn;
    this.vizButton.style.background = this.vizOn ? 'rgba(74,163,255,0.8)' : 'rgba(0,0,0,0.55)';
    this.sink.send(DEBUG_MSG.viz, { on: this.vizOn });
    this.onViz(this.vizOn);
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'c') this.spawn(SPAWN_BATCH);
    else if (k === 'x') this.sink.send(DEBUG_MSG.clearChasers, {});
    else if (k === 'g') this.toggleViz();
  };

  private button(label: string, title: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-label', title);
    Object.assign(b.style, {
      minWidth: `${MIN_TOUCH_PX}px`,
      minHeight: `${MIN_TOUCH_PX}px`,
      font: '600 16px ui-monospace, Menlo, Consolas, monospace',
      color: '#fff',
      background: 'rgba(0,0,0,0.55)',
      border: '1px solid rgba(255,255,255,0.35)',
      borderRadius: '8px',
      touchAction: 'manipulation',
    });
    b.addEventListener('click', onClick);
    this.root.appendChild(b);
    return b;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    this.root.remove();
  }
}

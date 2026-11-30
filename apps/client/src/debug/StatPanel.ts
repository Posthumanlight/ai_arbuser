import type { HeroStatsData } from '@arena/shared';
import { formatHeroStats } from './formatHeroStats';

/** Dev-only plain-DOM panel under the overlay: the own hero's stats from `debug:heroStats`. */
export class StatPanel {
  private readonly el = document.createElement('div');

  constructor(parent: HTMLElement) {
    Object.assign(this.el.style, {
      position: 'fixed',
      top: 'calc(env(safe-area-inset-top, 0px) + 84px)',
      left: 'calc(env(safe-area-inset-left, 0px) + 8px)',
      padding: '4px 8px',
      font: '11px/1.35 ui-monospace, Menlo, Consolas, monospace',
      color: '#d7dbe0',
      background: 'rgba(0,0,0,0.45)',
      borderRadius: '4px',
      pointerEvents: 'none',
      whiteSpace: 'pre',
      zIndex: '10',
    });
    this.el.dataset.testid = 'stat-panel';
    parent.appendChild(this.el);
  }

  update(d: HeroStatsData): void {
    this.el.textContent = formatHeroStats(d);
  }

  dispose(): void {
    this.el.remove();
  }
}

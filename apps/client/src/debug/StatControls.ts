import { DEBUG_MSG, ECONOMY, type DebugModPreset } from '@arena/shared';
import type { DebugSink } from './DebugControls';
import { debugButton, MIN_TOUCH_PX } from './debugButton';

interface Action {
  readonly key: string;
  readonly label: string;
  readonly title: string;
  readonly send: (sink: DebugSink) => void;
}

const preset = (p: DebugModPreset) => (sink: DebugSink) => sink.send(DEBUG_MSG.modifier, { preset: p });

const ACTIONS: readonly Action[] = [
  { key: 'l', label: 'L', title: 'Team level +1', send: (s) => s.send(DEBUG_MSG.grantLevel, {}) },
  { key: 'h', label: 'H', title: 'Haste: moveSpeed %add +20%', send: preset('haste') },
  { key: 'm', label: 'M', title: 'Surge: moveSpeed %mul ×1.2', send: preset('surge') },
  { key: 'k', label: 'K', title: 'Slow: moveSpeed %mul ×0.7', send: preset('slow') },
  { key: 'n', label: 'N', title: 'Clear debug modifiers', send: (s) => s.send(DEBUG_MSG.clearModifiers, {}) },
  { key: 'u', label: 'U', title: 'Hurt: hp to 30%', send: (s) => s.send(DEBUG_MSG.hurt, {}) },
  { key: 'o', label: 'O', title: `Gold +${ECONOMY.debugGold}`, send: (s) => s.send(DEBUG_MSG.gold, {}) },
  { key: 'p', label: 'P', title: 'Skip the match phase', send: (s) => s.send(DEBUG_MSG.skipPhase, {}) },
];

/**
 * Dev-only stat play: keys L (level up), H/M/K (haste/surge/slow stack), N (clear), U (hurt), O (gold), P (skip phase), and an
 * "S" button that opens a touch drawer with the same actions. None of them moves the unit.
 */
export class StatControls {
  private readonly root = document.createElement('div');
  private readonly drawer = document.createElement('div');

  constructor(
    parent: HTMLElement,
    private readonly sink: DebugSink,
  ) {
    Object.assign(this.root.style, {
      position: 'fixed',
      top: `calc(env(safe-area-inset-top, 0px) + ${8 + MIN_TOUCH_PX + 8}px)`,
      right: 'calc(env(safe-area-inset-right, 0px) + 8px)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-end',
      gap: '8px',
      // Above the shop button (z 20): the 4-button arc moved the shop button up under the open drawer on a 360 px-tall phone.
      zIndex: '25',
    });
    Object.assign(this.drawer.style, { display: 'none', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '8px', maxWidth: `${3 * MIN_TOUCH_PX + 16}px` });
    this.root.appendChild(debugButton('S', 'Stat debug actions', () => this.toggle()));
    for (const a of ACTIONS) this.drawer.appendChild(debugButton(a.label, a.title, () => a.send(this.sink)));
    this.root.appendChild(this.drawer);
    parent.appendChild(this.root);
    window.addEventListener('keydown', this.onKey);
  }

  private toggle(): void {
    this.drawer.style.display = this.drawer.style.display === 'none' ? 'flex' : 'none';
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    ACTIONS.find((a) => a.key === k)?.send(this.sink);
  };

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    this.root.remove();
  }
}

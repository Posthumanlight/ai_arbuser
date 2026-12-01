import { ECONOMY, ITEM_DEFS } from '@arena/shared';
import type { HudStore } from './store';
import { HUD_ACCENT, HUD_BORDER, HUD_FONT, HUD_MUTED, HUD_PANEL_BG, HUD_TEXT, HUD_TOUCH_PX, safe } from './theme';

const itemById = new Map(ITEM_DEFS.map((d) => [d.id, d]));
/** Two-letter badge until item icons exist ("Runed Warhammer" → "RW"). */
const badge = (name: string): string =>
  name
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();

export interface InventoryBarProps {
  readonly store: HudStore;
  readonly sell: (slot: number) => void;
}

/** Six slots, bottom centre. Tap a slot to select it; a Sell button (with the refund) appears above. */
export function InventoryBar({ store, sell }: InventoryBarProps) {
  const { slots } = store.hero.value;
  const selected = store.selectedSlot.value;
  const selectedId = selected !== null ? slots[selected] : null;
  const selectedDef = selectedId ? itemById.get(selectedId) : undefined;
  return (
    <div style={{ position: 'fixed', left: '50%', bottom: safe.bottom(12), transform: 'translateX(-50%)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px', zIndex: 20 }}>
      {selectedDef && selected !== null && (
        <button
          data-testid="sell-button"
          onClick={() => {
            sell(selected);
            store.selectedSlot.value = null;
          }}
          style={{ minHeight: `${HUD_TOUCH_PX}px`, padding: '0 16px', background: HUD_PANEL_BG, color: HUD_ACCENT, border: HUD_BORDER, borderRadius: '8px', font: HUD_FONT }}
        >
          Sell {selectedDef.name} (+{Math.floor(selectedDef.cost * ECONOMY.sellRatio)}g)
        </button>
      )}
      <div style={{ display: 'flex', gap: '6px' }}>
        {slots.map((id, i) => {
          const def = id ? itemById.get(id) : undefined;
          return (
            <button
              key={i}
              data-testid={`inv-slot-${i}`}
              aria-label={def ? `Slot ${i + 1}: ${def.name}` : `Slot ${i + 1}: empty`}
              title={def?.name}
              onClick={() => (store.selectedSlot.value = def && selected !== i ? i : null)}
              style={{
                width: `${HUD_TOUCH_PX}px`,
                height: `${HUD_TOUCH_PX}px`,
                background: HUD_PANEL_BG,
                color: def ? HUD_TEXT : HUD_MUTED,
                border: selected === i ? `2px solid ${HUD_ACCENT}` : HUD_BORDER,
                borderRadius: '8px',
                font: HUD_FONT,
              }}
            >
              {def ? badge(def.name) : ''}
            </button>
          );
        })}
      </div>
    </div>
  );
}

import { useState } from 'preact/hooks';
import { ITEM_DEFS, STATUS_DEFS, type ItemDef } from '@arena/shared';
import type { HudStore } from '../store';
import { HUD_ACCENT, HUD_BORDER, HUD_FONT, HUD_MUTED, HUD_PANEL_BG, HUD_TEXT, HUD_TOUCH_PX, SHOP_REJECTION_TEXT, safe } from '../theme';
import { shopView, type ShopCard } from './shopModel';

type Tab = 'all' | ItemDef['shopCategory'];
const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'attack', label: 'Attack' },
  { id: 'magic', label: 'Magic' },
  { id: 'defense', label: 'Defense' },
  { id: 'utility', label: 'Utility' },
];
const itemById = new Map(ITEM_DEFS.map((d) => [d.id, d]));
const statusById = new Map(STATUS_DEFS.map((s) => [s.id, s]));

export interface ShopPanelProps {
  readonly store: HudStore;
  readonly buy: (itemId: string) => void;
}

/** The shop (items-inventory.md): category tabs and item cards with the effective price; Buy sends a `buy`. */
export function ShopPanel({ store, buy }: ShopPanelProps) {
  const [tab, setTab] = useState<Tab>('all');
  if (!store.shopOpen.value) return null;
  const hero = store.hero.value;
  const cards = shopView(ITEM_DEFS, hero.slots, hero.gold, (id) => itemById.get(id)!, (id) => statusById.get(id)).filter((c) => tab === 'all' || c.category === tab);
  return (
    <div
      data-testid="shop-panel"
      style={{
        position: 'fixed',
        top: safe.top(12),
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'min(760px, calc(100vw - 32px))',
        maxHeight: 'calc(100vh - 88px)', // down to just above the inventory bar
        display: 'flex',
        flexDirection: 'column',
        background: HUD_PANEL_BG,
        border: HUD_BORDER,
        borderRadius: '12px',
        color: HUD_TEXT,
        font: HUD_FONT,
        zIndex: 30,
        touchAction: 'pan-y',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 8px 4px 16px', flexShrink: 0 }}>
        <strong style={{ fontSize: '18px', flex: '1' }}>Shop</strong>
        <span data-testid="shop-gold" style={{ color: HUD_ACCENT, fontSize: '16px' }}>
          {hero.gold}g
        </span>
        <button aria-label="Close shop" data-testid="shop-close" onClick={() => (store.shopOpen.value = false)} style={squareButton()}>
          ✕
        </button>
      </div>
      <div role="tablist" style={{ display: 'flex', gap: '6px', padding: '4px 12px', overflowX: 'auto', flexShrink: 0 }}>
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} style={tabButton(tab === t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '8px', padding: '8px 12px 12px', overflowY: 'auto', flex: '1 1 auto', minHeight: 0 }}>
        {cards.map((c) => (
          <ItemCard key={c.id} card={c} buy={buy} />
        ))}
      </div>
    </div>
  );
}

function ItemCard({ card, buy }: { card: ShopCard; buy: (id: string) => void }) {
  const discounted = card.price < card.cost;
  return (
    <div data-testid={`shop-item-${card.id}`} style={{ border: HUD_BORDER, borderRadius: '8px', padding: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '6px' }}>
        <span>{card.name}</span>
        <span style={{ color: HUD_ACCENT }}>
          {discounted && <s style={{ color: HUD_MUTED, marginRight: '4px' }}>{card.cost}</s>}
          {card.price}g
        </span>
      </div>
      {card.lines.map((l) => (
        <span key={l} style={{ color: HUD_MUTED, fontWeight: 400, fontSize: '13px' }}>
          {l}
        </span>
      ))}
      <button
        data-testid={`shop-buy-${card.id}`}
        disabled={!card.affordable}
        onClick={() => buy(card.id)}
        style={{ ...wideButton(card.affordable), marginTop: 'auto' }}
      >
        {card.disabledReason ? SHOP_REJECTION_TEXT[card.disabledReason] : 'Buy'}
      </button>
    </div>
  );
}

const squareButton = () => ({
  width: `${HUD_TOUCH_PX}px`,
  height: `${HUD_TOUCH_PX}px`,
  background: 'transparent',
  color: HUD_TEXT,
  border: HUD_BORDER,
  borderRadius: '8px',
  font: HUD_FONT,
  fontSize: '18px',
});
const tabButton = (on: boolean) => ({
  minHeight: `${HUD_TOUCH_PX - 4}px`,
  padding: '0 14px',
  background: on ? 'rgba(242,181,66,0.2)' : 'transparent',
  color: on ? HUD_ACCENT : HUD_TEXT,
  border: HUD_BORDER,
  borderRadius: '8px',
  font: HUD_FONT,
});
const wideButton = (enabled: boolean) => ({
  minHeight: `${HUD_TOUCH_PX - 4}px`,
  background: enabled ? 'rgba(242,181,66,0.85)' : 'rgba(255,255,255,0.08)',
  color: enabled ? '#1a1406' : HUD_MUTED,
  border: 'none',
  borderRadius: '8px',
  font: HUD_FONT,
});

import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { InventoryBar } from './InventoryBar';
import { ShopPanel } from './shop/ShopPanel';
import { LobbyScreen } from './lobby/LobbyScreen';
import { lobbyView } from './lobby/lobbyModel';
import { MatchHud } from './match/MatchHud';
import { ABILITY_CLUSTER_TOP_PX } from './abilities/abilityBar';
import type { HudStore } from './store';
import { HUD_ACCENT, HUD_BORDER, HUD_FONT, HUD_PANEL_BG, HUD_TEXT, HUD_TOUCH_PX, safe } from './theme';

/** What the HUD sends (DIP: bootstrap wires them to the room). */
export interface HudActions {
  buy(itemId: string): void;
  sell(slot: number): void;
  /** Lobby: take a team slot. */
  pick(slot: number): void;
  /** Lobby: choose a hero (`lobby:hero`). */
  hero(heroId: string): void;
  /** Lobby: the host starts the match. */
  start(): void;
  /** My session id (lobby: which slot is mine). */
  me(): string;
}

const TOAST_MS = 2000;
/** The shop button sits right above the ability button arc, with a gap. */
const ABOVE_ABILITIES_PX = ABILITY_CLUSTER_TOP_PX + 12;

function ShopButton({ store }: { store: HudStore }) {
  return (
    <button
      data-testid="shop-button"
      aria-label="Shop"
      onClick={() => (store.shopOpen.value = !store.shopOpen.value)}
      style={{
        position: 'fixed',
        right: safe.right(24),
        bottom: safe.bottom(ABOVE_ABILITIES_PX),
        minWidth: '64px',
        height: `${HUD_TOUCH_PX}px`,
        padding: '0 10px',
        background: HUD_PANEL_BG,
        color: HUD_TEXT,
        border: HUD_BORDER,
        borderRadius: '10px',
        font: HUD_FONT,
        lineHeight: '1.1',
        zIndex: 20,
      }}
    >
      Shop
      <br />
      <span data-testid="gold" style={{ color: HUD_ACCENT }}>
        {store.hero.value.gold}g
      </span>
    </button>
  );
}

function Toast({ store }: { store: HudStore }) {
  const text = store.toast.value;
  useEffect(() => {
    if (text === null) return;
    const t = setTimeout(() => (store.toast.value = null), TOAST_MS);
    return () => clearTimeout(t);
  }, [text]);
  if (text === null) return null;
  return (
    <div role="status" data-testid="toast" style={{ position: 'fixed', top: safe.top(64), left: '50%', transform: 'translateX(-50%)', padding: '8px 14px', background: HUD_PANEL_BG, color: HUD_TEXT, border: HUD_BORDER, borderRadius: '8px', font: HUD_FONT, zIndex: 40, pointerEvents: 'none' }}>
      {text}
    </div>
  );
}

function Hud({ store, actions }: { store: HudStore; actions: HudActions }) {
  useEffect(() => {
    // B toggles the shop, Escape closes it. Never movement (M2 owner decision: no keyboard movement).
    const onKey = (e: KeyboardEvent): void => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyB') store.shopOpen.value = !store.shopOpen.value;
      else if (e.code === 'Escape') store.shopOpen.value = false;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const lobby = lobbyView(store.lobby.value, actions.me(), store.heroPick.value);
  const hero = (heroId: string): void => {
    store.heroPick.value = heroId;
    actions.hero(heroId);
  };
  if (lobby.open) return <LobbyScreen view={lobby} pick={actions.pick} hero={hero} start={actions.start} />;
  return (
    <>
      <MatchHud view={store.match.value} />
      <ShopButton store={store} />
      <InventoryBar store={store} sell={actions.sell} />
      <ShopPanel store={store} buy={actions.buy} />
      <Toast store={store} />
    </>
  );
}

/** Mounts the Preact HUD into `root` (DOM overlay above the canvas; it never reads the Three.js scene). */
export function mountHud(root: HTMLElement, store: HudStore, actions: HudActions): () => void {
  render(<Hud store={store} actions={actions} />, root);
  return () => render(null, root);
}

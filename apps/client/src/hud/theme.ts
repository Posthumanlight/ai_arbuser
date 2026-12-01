/** Shared HUD look (DRY across components). Touch targets ≥ 44 px (CLAUDE.md mobile rules). */
export const HUD_TOUCH_PX = 48;
export const HUD_FONT = '600 14px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
export const HUD_PANEL_BG = 'rgba(18, 22, 34, 0.94)';
export const HUD_BORDER = '1px solid rgba(255, 255, 255, 0.18)';
export const HUD_ACCENT = '#f2b542';
export const HUD_TEXT = '#e8ecf4';
export const HUD_MUTED = '#8f98ab';

/** Safe-area aware offsets for fixed HUD pieces. */
export const safe = {
  top: (px: number) => `calc(env(safe-area-inset-top, 0px) + ${px}px)`,
  right: (px: number) => `calc(env(safe-area-inset-right, 0px) + ${px}px)`,
  bottom: (px: number) => `calc(env(safe-area-inset-bottom, 0px) + ${px}px)`,
  left: (px: number) => `calc(env(safe-area-inset-left, 0px) + ${px}px)`,
};

/** Player-facing text for a shop rejection (shopRejected reason). */
export const SHOP_REJECTION_TEXT: Record<'closed' | 'gold' | 'slots' | 'unknownItem' | 'emptySlot', string> = {
  closed: 'The shop is closed',
  gold: 'Not enough gold',
  slots: 'Inventory full',
  unknownItem: 'Unknown item',
  emptySlot: 'Nothing to sell there',
};

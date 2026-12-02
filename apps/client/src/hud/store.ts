import { signal, type Signal } from '@preact/signals';
import { ECONOMY, SLOT_KEYS, type ItemId } from '@arena/shared';
import type { LobbyState } from './lobby/lobbyModel';
import { matchView, type MatchMirror, type MatchView } from './match/matchModel';

const EMPTY_MIRROR: MatchMirror = { entities: new Map(), ownEntity: () => undefined };

/** What the HUD shows about the own hero, read from the mirror (client.md: ≤ 10 Hz). */
export interface HudSnapshot {
  readonly gold: number;
  readonly slots: readonly (ItemId | null)[];
  readonly dead: boolean;
}

/** The part of the StateMirror the HUD reads (ISP). */
export interface HudMirror {
  ownEntity(sessionId: string): { components: Record<string, unknown> } | undefined;
}

/** Pure: the own hero's gold, inventory and life state ('' slots are empty). */
export function hudSnapshot(mirror: HudMirror, sessionId: string): HudSnapshot {
  const c = mirror.ownEntity(sessionId)?.components;
  const wallet = c?.wallet as { gold?: number } | undefined;
  const inv = c?.inventory as Partial<Record<string, string>> | undefined;
  const slots: (ItemId | null)[] = [];
  for (let i = 0; i < ECONOMY.inventorySlots; i++) {
    const v = inv?.[SLOT_KEYS[i]!];
    slots.push(v ? v : null);
  }
  return { gold: wallet?.gold ?? 0, slots, dead: c?.dead !== undefined };
}

/** Signals the Preact HUD renders from; `refresh` is called at ≤ 10 Hz by the frame loop. */
export interface HudStore {
  readonly hero: Signal<HudSnapshot>;
  readonly shopOpen: Signal<boolean>;
  /** Selected inventory slot (tap to select, then Sell), or null. */
  readonly selectedSlot: Signal<number | null>;
  /** Latest toast text (shop rejections), or null. */
  readonly toast: Signal<string | null>;
  /** The last `lobby:state` (null before one arrived, and in a sandbox). */
  readonly lobby: Signal<LobbyState | null>;
  /** The hero I last picked in the lobby (shown as mine until my slot reports its hero), or null. */
  readonly heroPick: Signal<string | null>;
  /** The match HUD model (phase, round, countdown, standings, placings). */
  readonly match: Signal<MatchView>;
  refresh(mirror: HudMirror, sessionId: string): void;
}

const sameSnapshot = (a: HudSnapshot, b: HudSnapshot): boolean => a.gold === b.gold && a.dead === b.dead && a.slots.every((s, i) => s === b.slots[i]);

export function createHudStore(): HudStore {
  const hero = signal<HudSnapshot>({ gold: 0, slots: Array<ItemId | null>(ECONOMY.inventorySlots).fill(null), dead: false });
  return {
    hero,
    shopOpen: signal(false),
    selectedSlot: signal<number | null>(null),
    toast: signal<string | null>(null),
    lobby: signal<LobbyState | null>(null),
    heroPick: signal<string | null>(null),
    match: signal<MatchView>(matchView(EMPTY_MIRROR, '', [], 0)),
    refresh(mirror, sessionId) {
      const next = hudSnapshot(mirror, sessionId);
      if (!sameSnapshot(hero.value, next)) hero.value = next; // no re-render when nothing changed
    },
  };
}

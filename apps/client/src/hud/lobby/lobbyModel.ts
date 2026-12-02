import { DEFAULT_HERO_ID, HERO_DEFS, HERO_TEAMS, TEAM_SIZE, type HeroTeamId } from '@arena/shared';

/** The `lobby:state` message (server → client). */
export interface LobbyState {
  readonly slots: readonly string[];
  /** The hero id per slot ('' for a free slot); absent from an older server. */
  readonly heroes?: readonly string[];
  readonly host: string;
  readonly phase: string;
}

export interface LobbySlotView {
  readonly slot: number;
  readonly occupant: string | null;
  readonly mine: boolean;
  readonly free: boolean;
  /** Display name of the slot holder's hero; null for a free slot. */
  readonly hero: string | null;
}

/** One entry of the hero picker. */
export interface LobbyHeroOption {
  readonly id: string;
  readonly name: string;
  /** The hero I play (my slot's hero, else my last pick, else the default). */
  readonly mine: boolean;
}

export interface LobbyView {
  /** The lobby is showing (waiting for the host to start). */
  readonly open: boolean;
  readonly teams: readonly { readonly team: HeroTeamId; readonly slots: readonly LobbySlotView[] }[];
  readonly mySlot: number | null;
  readonly isHost: boolean;
  readonly canStart: boolean;
  /** The hero picker: every selectable hero (the client copy of `registry.heroes()`), in data order. */
  readonly heroes: readonly LobbyHeroOption[];
}

const SELECTABLE = HERO_DEFS.filter((h) => h.selectable === true);

/** A hero's display name (data), or its id when it has none. */
export function heroName(id: string): string {
  return HERO_DEFS.find((h) => h.id === id)?.name ?? id;
}

/**
 * Pure lobby model: 4 team columns of 3 slots (each held slot with its hero), mine and free ones, whether I
 * can start (the host, once anyone has a slot), and the hero picker. `localPick` is the hero I last asked
 * for: the server keeps a pick made before I hold a slot, so it shows as mine until a slot reports its hero.
 */
export function lobbyView(state: LobbyState | null, me: string, localPick: string | null = null): LobbyView {
  const slots = state?.slots ?? [];
  const heroOf = (slot: number): string => {
    const id = state?.heroes?.[slot];
    return id ? id : DEFAULT_HERO_ID;
  };
  const teams = HERO_TEAMS.map((team, t) => ({
    team,
    slots: Array.from({ length: TEAM_SIZE }, (_, i) => {
      const slot = t * TEAM_SIZE + i;
      const occupant = slots[slot] ? slots[slot]! : null;
      return { slot, occupant, mine: occupant === me, free: occupant === null, hero: occupant === null ? null : heroName(heroOf(slot)) };
    }),
  }));
  const mine = slots.indexOf(me);
  const isHost = state !== null && state.host === me;
  const myHero = mine >= 0 ? heroOf(mine) : (localPick ?? DEFAULT_HERO_ID);
  return {
    open: state !== null && state.phase === 'waiting',
    teams,
    mySlot: mine >= 0 ? mine : null,
    isHost,
    canStart: isHost && slots.some((s) => s !== ''),
    heroes: SELECTABLE.map((h) => ({ id: h.id, name: heroName(h.id), mine: h.id === myHero })),
  };
}

/** Teams with at least one slot holder (the active teams of the match). */
export function activeTeamsOf(slots: readonly string[]): HeroTeamId[] {
  return HERO_TEAMS.filter((_, t) => slots.slice(t * TEAM_SIZE, (t + 1) * TEAM_SIZE).some((s) => s !== ''));
}

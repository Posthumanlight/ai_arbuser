import { HERO_TEAMS, TEAM_SIZE, type HeroTeamId } from '@arena/shared';

/** The `lobby:state` message (server → client). */
export interface LobbyState {
  readonly slots: readonly string[];
  readonly host: string;
  readonly phase: string;
}

export interface LobbySlotView {
  readonly slot: number;
  readonly occupant: string | null;
  readonly mine: boolean;
  readonly free: boolean;
}

export interface LobbyView {
  /** The lobby is showing (waiting for the host to start). */
  readonly open: boolean;
  readonly teams: readonly { readonly team: HeroTeamId; readonly slots: readonly LobbySlotView[] }[];
  readonly mySlot: number | null;
  readonly isHost: boolean;
  readonly canStart: boolean;
}

/** Pure lobby model: 4 team columns of 3 slots, mine and free ones, whether I can start (the host, once anyone has a slot). */
export function lobbyView(state: LobbyState | null, me: string): LobbyView {
  const slots = state?.slots ?? [];
  const teams = HERO_TEAMS.map((team, t) => ({
    team,
    slots: Array.from({ length: TEAM_SIZE }, (_, i) => {
      const slot = t * TEAM_SIZE + i;
      const occupant = slots[slot] ? slots[slot]! : null;
      return { slot, occupant, mine: occupant === me, free: occupant === null };
    }),
  }));
  const mine = slots.indexOf(me);
  const isHost = state !== null && state.host === me;
  return {
    open: state !== null && state.phase === 'waiting',
    teams,
    mySlot: mine >= 0 ? mine : null,
    isHost,
    canStart: isHost && slots.some((s) => s !== ''),
  };
}

/** Teams with at least one slot holder (the active teams of the match). */
export function activeTeamsOf(slots: readonly string[]): HeroTeamId[] {
  return HERO_TEAMS.filter((_, t) => slots.slice(t * TEAM_SIZE, (t + 1) * TEAM_SIZE).some((s) => s !== ''));
}

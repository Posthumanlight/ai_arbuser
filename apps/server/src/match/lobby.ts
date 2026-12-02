import { HERO_TEAMS, TEAM_SIZE, type HeroTeamId } from '@arena/shared';

/** Longest hero id a `lobby:hero` payload may carry (longer ones are junk, dropped before any lookup). */
const MAX_HERO_ID_LENGTH = 64;

/** One player of a team: the hero they picked (the default until they pick). */
export interface LobbyRosterEntry {
  readonly player: string;
  readonly heroId: string;
}

/** Team slots: 4 teams × 3 (slot s belongs to team HERO_TEAMS[floor(s / TEAM_SIZE)]). */
export const LOBBY_SLOTS = HERO_TEAMS.length * TEAM_SIZE;

/**
 * The waiting room before a match (ADR 0013, M6 owner decision: players pick a slot in a team). Pure: the
 * room feeds it joins, leaves and picks, and reads the rosters when the host starts. The host is the oldest
 * member still here.
 */
export class Lobby {
  private readonly slots: (string | null)[] = Array<string | null>(LOBBY_SLOTS).fill(null);
  private readonly members: string[] = [];
  /** Each member's hero (members who never picked one are absent: the default applies). */
  private readonly picked = new Map<string, string>();

  /** `heroIds`: the selectable heroes (any may be picked, duplicates allowed); `defaultHero` is held until a pick. */
  constructor(
    private readonly heroIds: readonly string[],
    private readonly defaultHero: string,
  ) {}

  join(id: string): void {
    if (!this.members.includes(id)) this.members.push(id);
  }

  leave(id: string): void {
    const i = this.members.indexOf(id);
    if (i >= 0) this.members.splice(i, 1);
    this.picked.delete(id);
    const s = this.slots.indexOf(id);
    if (s >= 0) this.slots[s] = null;
  }

  host(): string | null {
    return this.members[0] ?? null;
  }

  /** Takes a free slot (moving off any previous one). False for a stranger, an invalid or a taken slot. */
  pick(id: string, slot: number): boolean {
    if (!this.members.includes(id) || !Number.isInteger(slot) || slot < 0 || slot >= LOBBY_SLOTS) return false;
    if (this.slots[slot] !== null && this.slots[slot] !== id) return false;
    const old = this.slots.indexOf(id);
    if (old >= 0) this.slots[old] = null;
    this.slots[slot] = id;
    return true;
  }

  /** Chooses a hero (no restrictions, duplicates allowed). False for a stranger or an unknown hero id. */
  setHero(id: string, heroId: string): boolean {
    if (!this.members.includes(id) || !this.heroIds.includes(heroId)) return false;
    this.picked.set(id, heroId);
    return true;
  }

  private heroOf(id: string): string {
    return this.picked.get(id) ?? this.defaultHero;
  }

  /** The host may start once at least one player holds a slot. */
  canStart(id: string): boolean {
    return id === this.host() && this.slots.some((s) => s !== null);
  }

  isFull(): boolean {
    return this.slots.every((s) => s !== null);
  }

  /** Slot holders (with their heroes) per team, in slot order; teams without players are left out. */
  rosters(): Partial<Record<HeroTeamId, LobbyRosterEntry[]>> {
    const out: Partial<Record<HeroTeamId, LobbyRosterEntry[]>> = {};
    this.slots.forEach((id, s) => {
      if (id === null) return;
      const team = HERO_TEAMS[Math.floor(s / TEAM_SIZE)]!;
      (out[team] ??= []).push({ player: id, heroId: this.heroOf(id) });
    });
    return out;
  }

  /** What every client sees ('' = a free slot; `heroes` is per slot too). */
  view(): { slots: string[]; heroes: string[]; host: string } {
    return { slots: this.slots.map((s) => s ?? ''), heroes: this.slots.map((s) => (s === null ? '' : this.heroOf(s))), host: this.host() ?? '' };
  }
}

/** Validates `lobby:pick` (`{ slot }`): an integer slot index, else null (dropped, counted). */
export function parsePick(raw: unknown): number | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const slot = (raw as { slot?: unknown }).slot;
  return typeof slot === 'number' && Number.isInteger(slot) && slot >= 0 && slot < LOBBY_SLOTS ? slot : null;
}

/** Validates `lobby:hero` (`{ heroId }`): a short non-empty string, else null (dropped, counted). Whether the hero exists is the Lobby's call. */
export function parseHero(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const heroId = (raw as { heroId?: unknown }).heroId;
  return typeof heroId === 'string' && heroId.length > 0 && heroId.length <= MAX_HERO_ID_LENGTH ? heroId : null;
}

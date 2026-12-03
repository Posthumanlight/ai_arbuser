import type { LobbyView } from './lobbyModel';
import { HUD_ACCENT, HUD_BORDER, HUD_FONT, HUD_MUTED, HUD_PANEL_BG, HUD_TEXT, HUD_TOUCH_PX, safe } from '../theme';

const TEAM_LABEL = (i: number) => `Team ${i + 1}`;
/** Short label for a session id (no names in v1). */
const who = (id: string) => id.slice(0, 5);

export interface LobbyScreenProps {
  readonly view: LobbyView;
  readonly pick: (slot: number) => void;
  /** Choose a hero (`lobby:hero`). */
  readonly hero: (heroId: string) => void;
  readonly start: () => void;
}

const slotLabel = (s: LobbyView['teams'][number]['slots'][number]): string => (s.free ? 'Free — tap to join' : `${s.mine ? 'You' : who(s.occupant!)} · ${s.hero ?? ''}`);

/**
 * The match lobby (ADR 0013): 4 team columns of 3 slots (each held slot shows its hero); tap a free slot
 * to take it; next to them the hero picker (every selectable hero, mine highlighted); the host starts.
 * Touch-first: every button is ≥ 44 px.
 */
export function LobbyScreen({ view, pick, hero, start }: LobbyScreenProps) {
  return (
    <div
      data-testid="lobby"
      style={{ position: 'fixed', inset: 0, boxSizing: 'border-box', overflowY: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'safe center', gap: '8px', padding: `${safe.top(8)} ${safe.right(12)} ${safe.bottom(8)} ${safe.left(12)}`, background: 'rgba(10,12,20,0.88)', color: HUD_TEXT, font: HUD_FONT, zIndex: 50 }}
    >
      <strong style={{ fontSize: '22px' }}>Pick a team slot and a hero</strong>
      <div style={{ display: 'flex', gap: '12px', width: '100%', maxWidth: '760px' }}>
        {view.teams.map((t, i) => (
          <div key={t.team} data-testid={`lobby-team-${t.team}`} style={{ flex: '1 1 0', minWidth: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px', background: HUD_PANEL_BG, border: HUD_BORDER, borderRadius: '10px' }}>
            <span style={{ color: HUD_ACCENT }}>{TEAM_LABEL(i)}</span>
            {t.slots.map((s) => (
              <button
                key={s.slot}
                data-testid={`lobby-slot-${s.slot}`}
                disabled={!s.free && !s.mine}
                onClick={() => s.free && pick(s.slot)}
                style={{
                  minHeight: `${HUD_TOUCH_PX}px`,
                  background: s.mine ? 'rgba(242,181,66,0.25)' : 'transparent',
                  color: s.free ? HUD_MUTED : HUD_TEXT,
                  border: s.mine ? `2px solid ${HUD_ACCENT}` : HUD_BORDER,
                  borderRadius: '8px',
                  font: HUD_FONT,
                }}
              >
                {slotLabel(s)}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap' }}>
        <div data-testid="lobby-heroes" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px', padding: '10px', boxSizing: 'border-box', background: HUD_PANEL_BG, border: HUD_BORDER, borderRadius: '10px' }}>
          <span style={{ color: HUD_ACCENT }}>Hero</span>
          {view.heroes.map((h) => (
            <button
              key={h.id}
              data-testid={`lobby-hero-${h.id}`}
              aria-pressed={h.mine}
              onClick={() => hero(h.id)}
              style={{
                minHeight: `${HUD_TOUCH_PX}px`,
                minWidth: `${HUD_TOUCH_PX}px`,
                padding: '0 14px',
                background: h.mine ? 'rgba(242,181,66,0.25)' : 'transparent',
                color: HUD_TEXT,
                border: h.mine ? `2px solid ${HUD_ACCENT}` : HUD_BORDER,
                borderRadius: '8px',
                font: HUD_FONT,
              }}
            >
              {h.name}
            </button>
          ))}
        </div>
      {view.isHost ? (
        <button
          data-testid="lobby-start"
          disabled={!view.canStart}
          onClick={start}
          style={{ minHeight: `${HUD_TOUCH_PX}px`, padding: '0 28px', background: view.canStart ? HUD_ACCENT : 'rgba(255,255,255,0.08)', color: view.canStart ? '#1a1406' : HUD_MUTED, border: 'none', borderRadius: '10px', font: HUD_FONT, fontSize: '18px' }}
        >
          Start match
        </button>
      ) : (
        <span style={{ color: HUD_MUTED }}>Waiting for the host to start…</span>
      )}
      </div>
    </div>
  );
}

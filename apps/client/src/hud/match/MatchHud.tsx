import type { MatchView } from './matchModel';
import { HUD_ACCENT, HUD_BORDER, HUD_FONT, HUD_MUTED, HUD_PANEL_BG, HUD_TEXT, safe } from '../theme';

const PHASE_LABEL: Record<string, string> = { prep: 'Prep', wave: 'Wave', pvp: 'PvP', end: 'Match over' };
const OUTCOME_LABEL: Record<string, string> = { cleared: 'cleared', wiped: 'wiped', timedOut: 'out of time', idle: '' };
const teamLabel = (t: string) => `Team ${t.slice(4)}`;
const ordinal = (n: number) => ['1st', '2nd', '3rd', '4th'][n] ?? `${n + 1}th`;

/** Match HUD (match-flow.md): phase banner with round and countdown, team standings, and the placings at the end. */
export function MatchHud({ view }: { view: MatchView }) {
  if (view.phase === 'sandbox' || view.phase === 'lobby') return null;
  return (
    <>
      <div data-testid="phase-banner" style={{ position: 'fixed', top: safe.top(8), left: '50%', transform: 'translateX(-50%)', padding: '6px 14px', background: HUD_PANEL_BG, border: HUD_BORDER, borderRadius: '10px', color: HUD_TEXT, font: HUD_FONT, zIndex: 20, pointerEvents: 'none', whiteSpace: 'nowrap' }}>
        Round {view.round}/{view.rounds} · {PHASE_LABEL[view.phase] ?? view.phase}
        {view.secondsLeft > 0 && <span style={{ color: HUD_ACCENT }}> · {Math.ceil(view.secondsLeft)}s</span>}
        <span style={{ color: HUD_MUTED }}> · Lv {view.level}</span>
      </div>
      <div data-testid="standings" style={{ position: 'fixed', top: safe.top(48), left: '50%', transform: 'translateX(-50%)', display: 'flex', gap: '6px', color: HUD_TEXT, font: HUD_FONT, fontSize: '12px', zIndex: 20, pointerEvents: 'none' }}>
        {view.standings.map((s) => (
          <span key={s.team} data-testid={`standing-${s.team}`} style={{ padding: '3px 8px', background: HUD_PANEL_BG, border: s.mine ? `1px solid ${HUD_ACCENT}` : HUD_BORDER, borderRadius: '8px' }}>
            {teamLabel(s.team)} · {s.total} pts
            {view.phase === 'wave' && <span style={{ color: HUD_MUTED }}> · {s.outcome === 'fighting' ? `${s.alive} left` : OUTCOME_LABEL[s.outcome] ?? s.outcome}</span>}
          </span>
        ))}
      </div>
      {view.dead && view.phase === 'wave' && (
        <div data-testid="down-banner" style={{ position: 'fixed', left: '50%', top: '38%', transform: 'translate(-50%,-50%)', padding: '10px 18px', background: 'rgba(0,0,0,0.55)', color: '#fff', font: HUD_FONT, fontSize: '20px', borderRadius: '8px', zIndex: 12, pointerEvents: 'none' }}>
          Down — back at the next Prep
        </div>
      )}
      {view.placings && (
        <div data-testid="match-over" style={{ position: 'fixed', top: '30%', left: '50%', transform: 'translateX(-50%)', padding: '16px 24px', background: HUD_PANEL_BG, border: HUD_BORDER, borderRadius: '12px', color: HUD_TEXT, font: HUD_FONT, zIndex: 30, minWidth: '220px' }}>
          <strong style={{ fontSize: '20px' }}>Match over</strong>
          {view.placings.map((t, i) => (
            <div key={t} style={{ color: t === view.ownTeam ? HUD_ACCENT : HUD_TEXT, marginTop: '6px' }}>
              {ordinal(i)} — {teamLabel(t)} ({view.standings.find((s) => s.team === t)?.total ?? 0})
            </div>
          ))}
        </div>
      )}
    </>
  );
}

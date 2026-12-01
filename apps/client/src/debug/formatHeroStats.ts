import { STAT_KEYS, type HeroStatsData, type ModOp } from '@arena/shared';

const OP_LABEL: Record<ModOp, string> = { flat: 'flat', pctAdd: '%add', pctMul: '%mul' };

/** Short number: integers as-is, otherwise 2 decimals. */
const num = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(2));
const signed = (v: number): string => (v < 0 ? `${v}` : `+${v}`);

/**
 * Dev stat panel text: team level, hp/mana, the moveSpeed formula with its parts
 * (base + Σflat) × (1 + Σ%add) × Π%mul = final, every final stat, the active modifiers (by source),
 * the held statuses and the last traced hits (effect chains, M5).
 */
export function formatHeroStats(d: HeroStatsData): string {
  const ms = d.moveSpeed;
  const lines = [
    `Lv ${d.level}  xp ${Math.floor(d.xp)}/${d.xpToNext}`,
    `hp ${Math.floor(d.hp)}/${Math.round(d.finals.maxHp)}  mp ${Math.floor(d.mp)}/${Math.round(d.finals.maxMana)}`,
    `moveSpeed ${num(ms.base)} ${signed(ms.flat)} ×(1+${ms.addSum.toFixed(2)}) ×${ms.mulProd.toFixed(2)} = ${ms.final.toFixed(2)}`,
  ];
  const stats = STAT_KEYS.filter((k) => k !== 'moveSpeed').map((k) => `${k} ${num(d.finals[k])}`);
  for (let i = 0; i < stats.length; i += 3) lines.push(stats.slice(i, i + 3).join('  '));
  if (d.modifiers.length > 0) lines.push('modifiers:');
  for (const m of d.modifiers) lines.push(`  ${m.source} ${m.stat} ${OP_LABEL[m.op]} ${signed(m.value)}`);
  if (d.statuses.length > 0) lines.push('statuses:');
  for (const s of d.statuses) lines.push(`  ${s.statusId} ${s.expiresAt === null ? '(permanent)' : `until t${s.expiresAt}`} from #${s.source}`);
  if (d.traces.length > 0) lines.push('hits:');
  for (const t of d.traces) lines.push(`  ${t}`);
  return lines.join('\n');
}

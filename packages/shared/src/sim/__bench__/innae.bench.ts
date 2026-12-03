import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../ecs';
import { INNAE_BLOOD_HUNT, INNAE_BLOOD_HUNT_STATUS, INNAE_UNIT } from '../../data/heroes/innae';
import { MATCH_MAP } from '../../data/maps/match';
import { buildRegistry } from '../../data/registry';
import { evaluateScalar } from '../../data/scalar';
import { ROUNDS } from '../../data/rounds';
import { HERO_TEAMS, teamArena } from '../../data/teams';
import { UNIT_DEFS } from '../../data/units';
import { CHASER_UNIT } from '../../data/units/chaser';
import { WAVES } from '../../data/waves';
import { Position } from '../components/core';
import { isTargetable } from '../status/ccFlags';
import type { System } from '../context';
import type { PlayerId, QueuedIntent } from '../intents/types';
import type { MatchRosters } from '../match/matchService';
import { secondsToTicks } from '../phases';
import { createSimulation } from '../simulation';

declare const performance: { now(): number };
declare const console: { log(message: string): void };

const PER_ARENA = WAVES.maxAlivePerArena; // the chunk cap: 40 creeps per arena
const WARMUP_TICKS = 100;
const SAMPLE_TICKS = 400;
/** R's duration and its recast period: recast this many ticks before it would expire, so R never lapses. */
const R_DURATION_TICKS = secondsToTicks(INNAE_BLOOD_HUNT_STATUS.duration ?? 0);
const R_RECAST_LEAD_TICKS = 4;
const R_RECAST_TICKS = R_DURATION_TICKS - R_RECAST_LEAD_TICKS;
/** Heroes walk back and forth through their crowd (phasing) every this many ticks. */
const WALK_TICKS = 40;
const R_PULSE_ORIGIN = `status:${INNAE_BLOOD_HUNT_STATUS.id}`;

/**
 * M7 acceptance 9 (report only, no gate): a full room of 12 Innae heroes (4 teams × 3, MATCH_MAP, at R's unlock level),
 * each keeping R Blood Hunt up (untargetable, phasing, pulsing; duration, cooldown and pulses from the data) and walking through a crowd of
 * 40 chasers per arena packed around the team (HP raised so the crowd survives the pulses). Reports the whole
 * step, the movement phase and the status + effects phases (pulses, selections, damage, vampirism).
 */
function measure(): { movement: number[]; pulses: number[]; step: number[]; damage: number; rUptime: number } {
  let m0 = 0;
  let s0 = 0;
  const movement: number[] = [];
  const pulses: number[] = [];
  // Extra systems run after the built-ins of their phase.
  const probes: System[] = [
    { name: 'InnaeProbeMoveStart', phase: 'ai', run: () => void (m0 = performance.now()) },
    { name: 'InnaeProbeMoveStop', phase: 'movement', run: () => void movement.push(performance.now() - m0) },
    { name: 'InnaeProbePulseStart', phase: 'combat', run: () => void (s0 = performance.now()) },
    { name: 'InnaeProbePulseStop', phase: 'effects', run: () => void pulses.push(performance.now() - s0) },
  ];
  const sim = createSimulation({ seed: 1, mode: 'match', data: buildRegistry({ units: UNIT_DEFS, map: MATCH_MAP, rounds: ROUNDS }), extraSystems: probes });
  const rosters: MatchRosters = {};
  for (const team of HERO_TEAMS) rosters[team] = [0, 1, 2].map((i) => ({ player: `${team}-${i}` as PlayerId, heroId: INNAE_UNIT.id }));
  const heroes = sim.startMatch(rosters);
  for (const team of HERO_TEAMS) while (sim.progress.teamLevel(team) < (INNAE_BLOOD_HUNT.unlockLevel ?? 1)) sim.progress.grantTeamXp(team, sim.progress.xpToLevelUp(team));
  // Bench-only haste, from the data: R's hasted cooldown (`ticks × 100 / (100 + haste)`) fits in the recast period.
  for (const team of HERO_TEAMS) for (const i of [0, 1, 2]) {
    const hero = heroes.get(`${team}-${i}` as PlayerId)!;
    const level = sim.progress.teamLevel(team);
    const cooldownTicks = secondsToTicks(evaluateScalar(INNAE_BLOOD_HUNT.cooldown, level, (k) => sim.stats.get(hero, k)));
    const haste = Math.ceil((cooldownTicks * 100) / R_RECAST_TICKS) - 100;
    sim.stats.addModifier(hero, { stat: 'abilityHaste', op: 'flat', value: Math.max(0, haste), source: 'bench' });
  }

  // A crowd of 40 around each team's heroes.
  const centres = new Map<PlayerId, { x: number; y: number }>();
  for (const team of HERO_TEAMS) {
    const members = [0, 1, 2].map((i) => heroes.get(`${team}-${i}` as PlayerId)!);
    const c = { x: 0, y: 0 };
    for (const h of members) {
      const p = sim.world.getOrThrow(h, Position);
      c.x += p.x / members.length;
      c.y += p.y / members.length;
    }
    for (let i = 0; i < 3; i++) centres.set(`${team}-${i}` as PlayerId, c);
    for (let i = 0; i < PER_ARENA; i++) {
      const a = (i / PER_ARENA) * Math.PI * 2;
      const r = 1.6 + (i % 4) * 0.9;
      const creep: EntityId = sim.spawnUnit(CHASER_UNIT.id, { at: { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }, zone: teamArena(team), team: 'enemies' });
      sim.stats.addModifier(creep, { stat: 'maxHp', op: 'flat', value: 1_000_000, source: 'bench' });
    }
  }

  sim.step([]); // stats recompute: the haste and level apply from the first cast
  const firstTick = sim.tick + 1;
  let seq = 0;
  let damage = 0;
  let hiddenTicks = 0; // hero-ticks spent untargetable (R up): checks the bench really keeps R active
  const inbox: QueuedIntent[] = [];
  const tick = (): number => {
    inbox.length = 0;
    const t = sim.tick + 1;
    for (const [player, c] of centres) {
      // Recast R just before it would expire (cooldown with the bench haste ≤ the recast period).
      if ((t - firstTick) % R_RECAST_TICKS === 0) inbox.push({ player, seq: seq++, intent: { type: 'cast', slot: 'R', x: c.x, y: c.y } });
      if (t % WALK_TICKS === 0) {
        const side = (t / WALK_TICKS) % 2 === 0 ? 1 : -1;
        inbox.push({ player, seq: seq++, intent: { type: 'moveTo', x: c.x + side * 3, y: c.y } });
      }
    }
    const t0 = performance.now();
    const { events } = sim.step(inbox);
    const ms = performance.now() - t0;
    for (const e of events) if (e.type === 'damageDealt' && e.origin === R_PULSE_ORIGIN) damage++;
    for (const h of heroes.values()) if (!isTargetable(sim.world, h)) hiddenTicks++;
    return ms;
  };
  for (let k = 0; k < WARMUP_TICKS; k++) tick();
  movement.length = 0;
  pulses.length = 0;
  damage = 0;
  hiddenTicks = 0;
  const step: number[] = [];
  for (let k = 0; k < SAMPLE_TICKS; k++) step.push(tick());
  return { movement, pulses, step, damage, rUptime: hiddenTicks / (SAMPLE_TICKS * heroes.size) };
}

const fmt = (name: string, s: number[]) => {
  const v = [...s].sort((a, b) => a - b);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return `${name}: mean ${mean.toFixed(3)} ms, p50 ${v[v.length >> 1]!.toFixed(3)} ms, p95 ${v[Math.floor(v.length * 0.95)]!.toFixed(3)} ms, max ${v[v.length - 1]!.toFixed(3)} ms`;
};

describe('Innae room (MATCH_MAP, 12 Innae with R up, walking through 4 × 40 chasers)', () => {
  it('reported', () => {
    const { movement, pulses, step, damage, rUptime } = measure();
    // Not a perf gate: checks the scenario is the one named (R really kept up, so every hero phases throughout).
    expect(rUptime).toBeGreaterThanOrEqual(0.99);
    console.log(
      `innae ${fmt('movement', movement)}; ${fmt('status+effects', pulses)}; ${fmt('step', step)}; R uptime ${(rUptime * 100).toFixed(1)}%, ${damage} pulse hits in ${SAMPLE_TICKS} ticks (reported, no gate)\n`,
    );
  });
});

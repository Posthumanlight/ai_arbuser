import type { ComponentType } from '../../ecs';
import { AbilityCooldowns } from '../abilities/abilitySet';
import { ProjectileView } from '../combat/projectile';
import { TeamProgress } from '../progression/teamProgress';
import { Wallet } from '../economy/wallet';
import { Inventory } from '../items/inventory';
import { MatchState } from '../match/matchState';
import { TeamWave } from '../match/teamWave';
import { Score, TeamScore } from '../match/score';
import { Collider, Dead, Facing, Health, Mana, Owner, Position, Team, UnitKind, UnitStats, Visual, Zone } from './core';

/**
 * Every component clients receive, in a stable order (the names are the wire/mirror keys). Drives the
 * server sync adapter and the client mirror. Kept apart from core.ts so modules that define synced
 * components (projectiles, abilities) can import core without a cycle.
 */
export const SYNCED_COMPONENTS: readonly ComponentType<object>[] = [
  Position,
  Facing,
  Collider,
  Zone,
  Owner,
  UnitKind,
  Visual,
  Team,
  UnitStats,
  Health,
  Mana,
  TeamProgress,
  Dead,
  AbilityCooldowns,
  ProjectileView,
  Wallet,
  Inventory,
  MatchState,
  TeamWave,
  TeamScore,
  Score,
];

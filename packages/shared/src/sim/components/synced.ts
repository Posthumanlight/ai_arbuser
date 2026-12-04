import type { ComponentType } from '../../ecs';
import { AbilityCooldowns } from '../abilities/abilitySet';
import { ProjectileView } from '../combat/projectile';
import { TeamProgress } from '../progression/teamProgress';
import { Wallet } from '../economy/wallet';
import { Inventory } from '../items/inventory';
import { MatchState } from '../match/matchState';
import { TeamWave } from '../match/teamWave';
import { Score, TeamScore } from '../match/score';
import { CcFlags } from '../status/ccFlags';
import { ActionView } from '../combat/actionView';
import { OrderView } from '../combat/autoAttack';
import { DashView } from '../movement/forcedMotion';
import { Collider, Dead, Facing, Health, HeroResource, Owner, Position, Team, UnitKind, UnitStats, Visual, Zone } from './core';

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
  HeroResource,
  TeamProgress,
  Dead,
  CcFlags,
  DashView,
  OrderView,
  ActionView,
  AbilityCooldowns,
  ProjectileView,
  Wallet,
  Inventory,
  MatchState,
  TeamWave,
  TeamScore,
  Score,
];

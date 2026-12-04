import type { AbilityDef } from '../../sim/abilities/types';
import type { StatusDef } from '../statuses/types';
import type { UnitDef } from '../units/types';

/**
 * Innae, melee vampire DPS/bruiser (docs/design/heroes.md; numbers: docs/milestones/m7-innae.md "Draft numbers").
 * Her whole kit is data on generic systems (dash, select, statuses with tags/triggers/pulses, dynamic
 * modifiers, vampirism): no sim code names any id below. Draft values. No hero resource (cooldowns only).
 */

/** Her body radius (collider); Q's hit width is derived from it. */
const RADIUS = 0.5;
/** Q hits what its swept path touches within her radius plus this pad, each side of the line. */
const Q_HIT_PAD = 0.3;
/** Q's reach: both the aim/cast range and the dash's clamp (one number, so they cannot drift apart). */
const Q_RANGE = 6;
/** W's reach: the aim range and both cones (the damage cone and the cone counting Q refunds hit the same units). */
const W_RANGE = 4;
/** W's cone angle, shared by both cones for the same reason. */
const W_ANGLE_DEG = 60;

/** Q Evisceration: dash to a point, damaging every enemy passed once. */
export const INNAE_EVISCERATION: AbilityDef = {
  id: 'innae.evisceration',
  targeting: { kind: 'point' },
  range: { base: Q_RANGE },
  cooldown: { base: 8 },
  effects: [
    {
      type: 'dash',
      range: { base: Q_RANGE },
      speed: 22,
      // She stands after the dash: her earlier move/attack orders are dropped (orders given during it run after).
      cancelOrders: true,
      // `width` is the full width of the swept line: her radius + pad on each side.
      width: 2 * (RADIUS + Q_HIT_PAD),
      filter: { team: 'enemy' },
      onPass: [{ type: 'damage', damageType: 'physical', amount: { base: 35, perLevel: 8, ratios: { attackDamage: 1.25 } } }],
    },
  ],
};

/** W Vivisection: a cone that hits every enemy in it; each hit (up to the second cone's `max`) cuts Q's cooldown. */
export const INNAE_VIVISECTION: AbilityDef = {
  id: 'innae.vivisection',
  targeting: { kind: 'direction' },
  range: { base: W_RANGE },
  cooldown: { base: 7 },
  effects: [
    {
      type: 'select',
      selector: { kind: 'cone', angleDeg: W_ANGLE_DEG, range: { base: W_RANGE }, filter: { team: 'enemy' } },
      effects: [{ type: 'damage', damageType: 'physical', amount: { base: 1, perLevel: 1, ratios: { attackDamage: 0.5 } } }],
    },
    {
      type: 'select',
      selector: { kind: 'cone', angleDeg: W_ANGLE_DEG, range: { base: W_RANGE }, filter: { team: 'enemy' }, sort: 'nearest', max: 3 },
      effects: [{ type: 'reduceCooldown', slot: 'Q', seconds: 1 }],
    },
  ],
};

/** E Flay: resets her attack timer and empowers her next auto-attack while the `innae.flay` status lasts. */
export const INNAE_FLAY: AbilityDef = {
  id: 'innae.flay',
  targeting: { kind: 'none' },
  range: { base: 0 },
  cooldown: { base: 6 },
  effects: [{ type: 'resetAttack' }, { type: 'applyStatus', status: 'innae.flay', to: 'source' }],
};

/** R Blood Hunt: untargetable and phasing, pulsing damage around her (duration and pulses: the `innae.blood-hunt` status). */
export const INNAE_BLOOD_HUNT: AbilityDef = {
  id: 'innae.blood-hunt',
  targeting: { kind: 'none' },
  range: { base: 0 },
  cooldown: { base: 60 },
  unlockLevel: 5,
  effects: [{ type: 'applyStatus', status: 'innae.blood-hunt', to: 'source' }],
};

/** P Ravenous: ability vamp that rises linearly with her missing HP (`base` at full HP; re-evaluated as her HP changes). */
export const INNAE_RAVENOUS_STATUS: StatusDef = {
  id: 'innae.ravenous',
  name: 'Ravenous',
  description: 'Ability damage heals Innae for 10% of it, rising to 40% as her health runs out.',
  permanent: true,
  stacking: 'ignore',
  modifiers: [{ stat: 'abilityVamp', op: 'flat', value: { base: 0.1, selfRatios: { missingHpFrac: 0.3 } } }],
};

/** E's empowered auto: the next attack hit while it lasts deals bonus damage, cuts Q's cooldown, and is consumed. */
export const INNAE_FLAY_STATUS: StatusDef = {
  id: 'innae.flay',
  name: 'Flay',
  description: "The next basic attack deals bonus physical damage and cuts Evisceration's cooldown by 2 seconds.",
  duration: 5,
  stacking: 'refresh',
  attackStyle: 'empowered',
  triggers: [
    {
      on: 'onAttackHit',
      filter: { otherTeam: 'enemy' },
      effects: [
        { type: 'damage', damageType: 'physical', amount: { base: 0, perLevel: 0, ratios: { attackDamage: 1.25 } } },
        { type: 'reduceCooldown', slot: 'Q', seconds: 2 },
        { type: 'removeStatus', status: 'innae.flay', to: 'source' },
      ],
    },
  ],
};

/** R's state: untargetable and phasing for `duration`, damaging enemies in the circle every `periodic.interval`. */
export const INNAE_BLOOD_HUNT_STATUS: StatusDef = {
  id: 'innae.blood-hunt',
  name: 'Blood Hunt',
  description: 'Untargetable and passing through units; damages nearby enemies in pulses.',
  duration: 2,
  stacking: 'refresh',
  tags: ['untargetable', 'phasing'],
  periodic: {
    interval: 0.25,
    effects: [
      {
        type: 'select',
        selector: { kind: 'circle', radius: { base: 3 }, center: 'source', filter: { team: 'enemy' } },
        effects: [{ type: 'damage', damageType: 'physical', amount: { base: 10, perLevel: 0, ratios: { attackDamage: 0.15 } } }],
      },
    ],
  },
};

/** Her abilities (joined into ABILITY_DEFS). */
export const INNAE_ABILITIES: readonly AbilityDef[] = [INNAE_EVISCERATION, INNAE_VIVISECTION, INNAE_FLAY, INNAE_BLOOD_HUNT];
/** Her statuses (joined into STATUS_DEFS). */
export const INNAE_STATUSES: readonly StatusDef[] = [INNAE_RAVENOUS_STATUS, INNAE_FLAY_STATUS, INNAE_BLOOD_HUNT_STATUS];

export const INNAE_UNIT: UnitDef = {
  id: 'unit.innae',
  name: 'Innae',
  kind: 'hero',
  radius: RADIUS,
  selectable: true,
  stats: {
    base: {
      maxHp: 600,
      hpRegen: 3,
      attackDamage: 60,
      armor: 24,
      magicResist: 20,
      attackSpeed: 0.85,
      attackRange: 1.4,
      critMultiplier: 1.75,
      moveSpeed: 4,
    },
    growth: { maxHp: 90, hpRegen: 0.3, attackDamage: 4, armor: 3.2, magicResist: 1.5 },
  },
  visual: 'c1_innae',
  attack: { kind: 'melee', windupFrac: 0.3 },
  abilities: { Q: INNAE_EVISCERATION.id, W: INNAE_VIVISECTION.id, E: INNAE_FLAY.id, R: INNAE_BLOOD_HUNT.id },
  passives: [INNAE_RAVENOUS_STATUS.id],
};

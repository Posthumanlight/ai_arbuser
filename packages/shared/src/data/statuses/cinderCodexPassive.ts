import type { StatusDef } from './types';

/** Passive granted while a Cinder Codex is held: ability damage on an enemy applies the burn to it. */
export const CINDER_CODEX_PASSIVE: StatusDef = {
  id: 'item.cinder-codex',
  name: 'Cinderbrand',
  description: 'Ability hits burn enemies for 10% of their max health every second for 5 seconds.',
  permanent: true,
  stacking: 'ignore',
  hidden: true,
  triggers: [
    {
      on: 'onDamageDealt',
      filter: { otherTeam: 'enemy', originKind: 'ability' },
      effects: [{ type: 'applyStatus', status: 'status.cinder-burn', to: 'target' }],
    },
  ],
};

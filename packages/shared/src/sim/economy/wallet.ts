import { defineComponent } from '../../ecs';

/** A hero's individual gold (progression.md). Synced to everyone: the scoreboard shows gold. */
export const Wallet = defineComponent<{ gold: number }>('wallet', { sync: { fields: { gold: 'u32' } } });

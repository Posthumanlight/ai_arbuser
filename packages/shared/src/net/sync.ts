/**
 * World coordinates the `pos16` wire encoding covers (16 bits give about 0.002 steps). Every map zone must
 * fit inside ±POS_SYNC_RANGE (registry rule), or synced positions would clamp.
 */
export const POS_SYNC_RANGE = 64;

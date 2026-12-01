import { Decoder, Encoder } from '@colyseus/schema';
import { SYNCED_COMPONENTS } from '@arena/shared';
import { describe, expect, it } from 'vitest';
import { buildNetSchemas, type MatchStateLike } from './buildNetSchemas';

/** Encodes a state with one entity through the real wire format and decodes it into a fresh state. */
function roundTrip(x: number, y: number, angle: number) {
  const schemas = buildNetSchemas(SYNCED_COMPONENTS);
  const server = new schemas.MatchState() as unknown as MatchStateLike;
  const ne = new schemas.NetEntity() as unknown as Record<string, unknown>;
  const pos = new (schemas.components.get('position')!)() as unknown as { x: number; y: number };
  pos.x = x;
  pos.y = y;
  const facing = new (schemas.components.get('facing')!)() as unknown as { angle: number };
  facing.angle = angle;
  ne.position = pos;
  ne.facing = facing;
  server.entities.set('1', ne as never);

  const encoder = new Encoder(server as never);
  const bytes = encoder.encodeAll();
  const client = new schemas.MatchState() as unknown as MatchStateLike;
  new Decoder(client as never).decode(bytes);
  const got = client.entities.get('1')!;
  return { x: got.position!.x, y: got.position!.y, angle: got.facing!.angle };
}

describe('buildNetSchemas quantization', () => {
  it('pos16 round-trip error ≤ 0.003 over [-64, 64]', () => {
    let worst = 0;
    for (let v = -64; v <= 64; v += 0.37) {
      const r = roundTrip(v, -v, 0);
      worst = Math.max(worst, Math.abs(r.x - v), Math.abs(r.y + v));
    }
    expect(worst).toBeLessThanOrEqual(0.003);
  });

  it('angle8 round-trip ≤ 2π/256', () => {
    let worst = 0;
    for (let a = 0; a < Math.PI * 2; a += 0.0137) {
      const r = roundTrip(0, 0, a);
      const d = Math.abs(r.angle - a);
      worst = Math.max(worst, Math.min(d, Math.PI * 2 - d));
    }
    expect(worst).toBeLessThanOrEqual((Math.PI * 2) / 256);
  });

  it('synchronises team so the client can tell allies from enemies', () => {
    expect(SYNCED_COMPONENTS.some((c) => c.name === 'team')).toBe(true);
  });
});

describe('buildNetSchemas stat components', () => {
  it('has unitStats/health/heroResource/teamProgress children and no mana', () => {
    const schemas = buildNetSchemas(SYNCED_COMPONENTS);
    for (const name of ['unitStats', 'health', 'heroResource', 'teamProgress']) expect(schemas.components.has(name), name).toBe(true);
    expect(schemas.components.has('mana')).toBe(false);
  });
});

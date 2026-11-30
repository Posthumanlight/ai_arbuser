import { schema, t } from '@colyseus/schema';
import type { MoveInputLike } from '@arena/shared';

/**
 * Wire schema for MoveInputLike (flat, primitives only, as the input channel requires). Clients get
 * it through the join handshake's input reflection, so it is defined on the server only.
 */
export const MoveInput = schema(
  { dx: t.float32().default(0), dy: t.float32().default(0), tx: t.float32().default(0), ty: t.float32().default(0), clickSeq: t.uint16().default(0), cmd: t.uint8().default(0), target: t.uint32().default(0) },
  'MoveInput',
) as unknown as new () => MoveInputLike;

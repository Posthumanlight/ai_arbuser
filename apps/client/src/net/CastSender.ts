import { GAME_MSG, type AbilitySlot } from '@arena/shared';

/** The slice of the Colyseus Room the cast sender needs. */
export interface MessageRoom {
  send(type: string, message: unknown): void;
}

/** Casts are discrete messages, not input frames (ADR 0011); the server validates everything. */
export class CastSender {
  constructor(private readonly room: MessageRoom) {}

  cast(slot: AbilitySlot, x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.room.send(GAME_MSG.cast, { slot, x, y });
  }
}

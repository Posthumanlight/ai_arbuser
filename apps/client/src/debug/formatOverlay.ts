export interface OverlayInfo {
  fps: number;
  tick: number;
  entities: number;
  status: string;
  drawCalls: number;
  bytesPerSecond: number;
  movementMs: number;
  /** Shared team level and XP (from the synced match singleton). */
  level: number;
  xp: number;
  xpToNext: number;
}

/** Overlay text: fps/tick/units, draws/KB/s/server movement ms, team level/XP, connection status. */
export function formatOverlay(i: OverlayInfo): string {
  return `fps ${i.fps.toFixed(0)}  tick ${i.tick}  units ${i.entities}\ndraws ${i.drawCalls}  KB/s ${(i.bytesPerSecond / 1024).toFixed(1)}  move ${i.movementMs.toFixed(2)} ms\nteam Lv ${i.level}  xp ${Math.floor(i.xp)}/${i.xpToNext}\n${i.status}`;
}

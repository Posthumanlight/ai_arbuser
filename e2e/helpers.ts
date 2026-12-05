import { expect, type Page } from '@playwright/test';

export interface Vec2 {
  x: number;
  y: number;
}

/** The slice of the dev `debug:heroStats` payload the e2e specs read. */
export interface HeroStats {
  level: number;
  finals: { moveSpeed: number; maxHp: number; attackDamage: number };
  modifiers: unknown[];
}

export interface UnitInfo {
  id: string;
  defId: string;
  team: string;
  hp: number;
  x: number;
  y: number;
}

export interface AbilitySlotInfo {
  slot: string;
  id: string | null;
  locked: boolean;
  cooldownFrac: number;
  kind: string;
}

type DebugApi = {
  ownPosition(): Vec2 | null;
  entityCount(): number;
  drawCalls(): number;
  heroStats(): HeroStats | null;
  qCooldown(): { readyAt: number; startedAt: number; tick: number } | null;
  ownHealth(): { hp: number; maxHp: number } | null;
  units(): UnitInfo[];
  screenPos(x: number, y: number): Vec2 | null;
  ownDead(): boolean;
  projectileCount(): number;
  teamXp(): number;
  gold(): number;
  slots(): (string | null)[];
  predictedPosition(): Vec2 | null;
  abilitySlots(): AbilitySlotInfo[];
  ownFlags(): { targetable: boolean; phasing: boolean } | null;
  send(type: string, message: unknown): void;
  unitAnim(id: string): UnitAnim | null;
  unitYaw(id: string): UnitYaw | null;
};

/** A unit's body as `__debug.unitAnim` reports it (M8): placeholder or skinned, with the skinned clip role and action. */
export interface UnitAnim {
  kind: 'placeholder' | 'skinned';
  role?: string | null;
  action?: string | null;
  /** The base clip (by its GLB name) and its playback speed multiplier. */
  clip?: string | null;
  timeScale?: number | null;
  /** The playing action's clip and tempo (M8.2). */
  actionClip?: string | null;
  actionTimeScale?: number | null;
  /** The dead blend's progress 0..1, null when none runs (M8.3). */
  blending?: number | null;
}

/** A unit's drawn (smoothed) and target facing in radians, as `__debug.unitYaw` reports it (M8.1). */
export interface UnitYaw {
  shown: number;
  target: number;
}

export const unitAnim = (page: Page, id: string): Promise<UnitAnim | null> =>
  page.evaluate((unitId) => (window as unknown as { __debug?: DebugApi }).__debug?.unitAnim(unitId) ?? null, id);

/**
 * Waits until the unit of `defId` renders its skinned body (model loaded and GPU-warmed). Specs that sample
 * smoothness, frame rate or draw calls call it first, so they never measure the one-off first model load.
 */
export async function waitSkinned(page: Page, defId: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const u = (await units(page)).find((x) => x.defId === defId);
        return u ? (await unitAnim(page, u.id))?.kind : undefined;
      },
      { timeout: 15_000, message: `${defId} renders its skinned model` },
    )
    .toBe('skinned');
}

export const ownPosition = (page: Page): Promise<Vec2 | null> =>
  page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.ownPosition() ?? null);

export const entityCount = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.entityCount() ?? 0);

export const heroStats = (page: Page): Promise<HeroStats | null> =>
  page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.heroStats() ?? null);

/** Own Q cooldown as synced; `startedAt > 0` once a cast went through. */
export const qCooldown = (page: Page): Promise<{ readyAt: number; startedAt: number; tick: number } | null> =>
  page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.qCooldown() ?? null);

export const ownHealth =(page: Page): Promise<{ hp: number; maxHp: number } | null> =>
  page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.ownHealth() ?? null);

export const units = (page: Page): Promise<UnitInfo[]> => page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.units() ?? []);
export const screenPos = (page: Page, x: number, y: number): Promise<Vec2 | null> =>
  page.evaluate(([px, py]) => (window as unknown as { __debug?: DebugApi }).__debug?.screenPos(px, py) ?? null, [x, y] as const);
export const ownDead = (page: Page): Promise<boolean> => page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.ownDead() ?? false);
export const projectileCount = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.projectileCount() ?? 0);
export const teamXp = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.teamXp() ?? 0);
export const gold = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.gold() ?? 0);
export const slots = (page: Page): Promise<(string | null)[]> => page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.slots() ?? []);
export const debugSend = (page: Page, type: string, message: unknown = {}): Promise<void> =>
  page.evaluate(([t, m]) => (window as unknown as { __debug?: DebugApi }).__debug?.send(t, m), [type, message] as const);

/** Rendered (client-predicted) position of the own unit. */
export const predictedPosition = (page: Page): Promise<Vec2 | null> =>
  page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.predictedPosition() ?? null);
/** The ability bar model per castable slot, as the buttons show it. */
export const abilitySlots = (page: Page): Promise<AbilitySlotInfo[]> =>
  page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.abilitySlots() ?? []);
/** Own synced ccFlags (targetable, phasing). */
export const ownFlags = (page: Page): Promise<{ targetable: boolean; phasing: boolean } | null> =>
  page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.ownFlags() ?? null);

export const drawCalls = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.drawCalls() ?? 0);

/** Opens a sandbox (free play) room and waits until the own unit exists; returns its starting position. `query` adds params (`?chasers=N`). */
export async function joinAndWait(page: Page, query = ''): Promise<Vec2> {
  const extra = query.startsWith('?') ? `&${query.slice(1)}` : query;
  await page.goto(`/?sandbox=1${extra}`);
  await expect.poll(() => entityCount(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  await expect.poll(() => ownPosition(page), { timeout: 15_000 }).not.toBeNull();
  return (await ownPosition(page))!;
}

/** The match HUD model (match rooms). */
export interface MatchInfo {
  phase: string;
  round: number;
  standings: { team: string; total: number; outcome: string; alive: number; mine: boolean }[];
  placings: string[] | null;
}
export const matchInfo = (page: Page): Promise<MatchInfo | null> => page.evaluate(() => (window as unknown as { __debug?: { match(): MatchInfo } }).__debug?.match() ?? null);

export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

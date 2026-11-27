import { expect, type Page } from '@playwright/test';

export interface Vec2 {
  x: number;
  y: number;
}

type DebugApi = {
  ownPosition(): Vec2 | null;
  entityCount(): number;
  drawCalls(): number;
};

export const ownPosition = (page: Page): Promise<Vec2 | null> =>
  page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.ownPosition() ?? null);

export const entityCount = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.entityCount() ?? 0);

export const drawCalls = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __debug?: DebugApi }).__debug?.drawCalls() ?? 0);

/** Opens the game and waits until the own unit exists; returns its starting position. */
export async function joinAndWait(page: Page, query = ''): Promise<Vec2> {
  await page.goto(`/${query}`);
  await expect.poll(() => entityCount(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  await expect.poll(() => ownPosition(page), { timeout: 15_000 }).not.toBeNull();
  return (await ownPosition(page))!;
}

export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

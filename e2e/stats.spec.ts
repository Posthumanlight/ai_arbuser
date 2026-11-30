import { expect, test, type Page } from '@playwright/test';
import { dist, heroStats, joinAndWait, ownHealth, ownPosition } from './helpers';

const SKIP_MSG = 'no debug:heroStats: the reused server is not in debug mode (start it with ARENA_DEBUG=1, e.g. `npm run dev`)';
const BASE_SPEED = 5;
const BASE_MAX_HP = 600;
const MAX_HP_GROWTH = 85;

/** Skips the test unless the server sends `debug:heroStats` (ARENA_DEBUG=1). */
async function requireDebug(page: Page): Promise<void> {
  let up = true;
  await expect.poll(() => heroStats(page), { timeout: 5_000 }).not.toBeNull().catch(() => (up = false));
  test.skip(!up, SKIP_MSG);
}

/**
 * Average server-side speed (units/s) over about `ms` of real time: path length between samples (robust to
 * bends around pillars) divided by the measured elapsed time. Each sample is a page round trip (~100-300 ms),
 * so the window is timed, not counted.
 */
async function speedOver(page: Page, ms: number): Promise<number> {
  let prev = (await ownPosition(page))!;
  const t0 = Date.now();
  let len = 0;
  while (Date.now() - t0 < ms) {
    await page.waitForTimeout(50);
    const p = (await ownPosition(page))!;
    len += dist(prev, p);
    prev = p;
  }
  return len / ((Date.now() - t0) / 1000);
}

async function waitStopped(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const a = (await ownPosition(page))!;
      await page.waitForTimeout(250);
      return dist(a, (await ownPosition(page))!);
    }, { timeout: 10_000 })
    .toBeLessThan(0.01);
}

test.describe('debug stat play (desktop keys)', () => {
  test.beforeEach(({ isMobile }) => test.skip(isMobile, 'keyboard debug keys; the touch drawer is tested on mobile'));

  test('haste and surge change speed', async ({ page }) => {
    await joinAndWait(page);
    await requireDebug(page);
    const box = (await page.locator('canvas').boundingBox())!;
    const click = (fx: number, fy: number) => page.mouse.click(box.x + box.width * fx, box.y + box.height * fy, { button: 'right' });

    // Baseline: from the left of the screen, walk right (~13 units of room) and measure ~1 s of travel.
    await click(0.03, 0.5);
    await waitStopped(page);
    await click(0.97, 0.5);
    await page.waitForTimeout(200);
    const v0 = await speedOver(page, 1_000);
    expect(v0).toBeGreaterThan(BASE_SPEED * 0.8);
    expect(v0).toBeLessThan(BASE_SPEED * 1.2);

    // H (+20 % %add) then M (×1.2 %mul): 5 × 1.2 × 1.2 = 7.2.
    await page.keyboard.press('h');
    await page.keyboard.press('m');
    await expect.poll(async () => (await heroStats(page))?.finals.moveSpeed ?? 0, { timeout: 3_000 }).toBeCloseTo(7.2, 2);
    await click(0.03, 0.5);
    await page.waitForTimeout(200);
    const v1 = await speedOver(page, 1_000);
    expect(v1).toBeGreaterThanOrEqual(1.3 * v0);
  });

  test('level up raises max HP', async ({ page }) => {
    await joinAndWait(page);
    await requireDebug(page);
    const level0 = (await heroStats(page))!.level;
    await page.keyboard.press('l');
    await expect.poll(async () => (await heroStats(page))?.level).toBe(level0 + 1);
    await expect.poll(async () => (await ownHealth(page))?.maxHp).toBe(BASE_MAX_HP + MAX_HP_GROWTH * level0);
    const h = (await ownHealth(page))!;
    expect(h.hp).toBe(h.maxHp); // a full hero stays full (healed by the max-HP increase)
  });

  test('hurt then regen', async ({ page }) => {
    await joinAndWait(page);
    await requireDebug(page);
    await page.keyboard.press('u');
    await expect.poll(async () => { const h = (await ownHealth(page))!; return h.hp / h.maxHp; }).toBeLessThanOrEqual(0.31);
    const low = (await ownHealth(page))!.hp;
    await page.waitForTimeout(1_500);
    expect((await ownHealth(page))!.hp).toBeGreaterThan(low);
  });
});

test.describe('debug stat play (mobile drawer)', () => {
  test.beforeEach(({ isMobile }) => test.skip(!isMobile, 'touch drawer'));

  test('the S drawer applies haste', async ({ page }) => {
    await joinAndWait(page);
    await requireDebug(page);
    await page.getByRole('button', { name: 'Stat debug actions' }).tap();
    await page.getByRole('button', { name: /^Haste/ }).tap();
    await expect.poll(async () => (await heroStats(page))?.finals.moveSpeed ?? 0, { timeout: 3_000 }).toBeCloseTo(6, 2);
  });
});

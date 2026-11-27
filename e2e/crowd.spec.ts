import { expect, test } from '@playwright/test';
import { dist, drawCalls, entityCount, joinAndWait, ownPosition } from './helpers';

// Needs the server in debug mode (ARENA_DEBUG=1, apps/server/dev.env — `npm run dev` loads it).
test.describe('crowd', () => {
  test.beforeEach(({ isMobile }) => test.skip(isMobile, 'right-click flow; draw calls are checked on desktop'));

  test('100 chasers: draw calls stay in budget, the hero is not stuck forever (it moves once the ring is cleared)', async ({
    page,
  }) => {
    const start = await joinAndWait(page, '?chasers=100');
    await expect
      .poll(() => entityCount(page), { timeout: 15_000, message: 'chasers spawned (server in debug mode?)' })
      .toBeGreaterThanOrEqual(101);

    const box = (await page.locator('canvas').boundingBox())!;
    const target = { x: box.x + box.width * 0.8, y: box.y + box.height * 0.5 };
    // The hero spawns inside the chaser ring and is body-blocked by design (stationary chasers hold their slots):
    // a right-click through it is accepted (no crash) but may make no progress, so the budget is the assertion here.
    await page.mouse.click(target.x, target.y, { button: 'right' });
    await page.waitForTimeout(1_000);
    expect(await drawCalls(page)).toBeLessThanOrEqual(150);

    // Clear the crowd (debug key X); the same hero then walks through the now-open ground.
    await page.keyboard.press('x');
    await expect.poll(() => entityCount(page), { timeout: 10_000 }).toBe(1);
    await page.mouse.click(target.x, target.y, { button: 'right' });
    await expect.poll(async () => dist((await ownPosition(page))!, start), { timeout: 8_000 }).toBeGreaterThan(1);
    expect(await drawCalls(page)).toBeLessThanOrEqual(150);
  });
});

import { expect, test } from '@playwright/test';
import { debugSend, dist, drawCalls, entityCount, joinAndWait, ownPosition } from './helpers';

const CROWD = 100;
const MIN_ALIVE_CHASERS = 60;
const SKIP_MSG = 'chasers never appeared: the reused server is not in debug mode (start it with ARENA_DEBUG=1, e.g. `npm run dev`)';

// Needs the server in debug mode (ARENA_DEBUG=1, apps/server/dev.env: `npm run dev` loads it, and so does
// Playwright's webServer). If a reused server is not in debug mode the test skips instead of failing.
test.describe('crowd', () => {
  test.beforeEach(({ isMobile }) => test.skip(isMobile, 'right-click flow; draw calls are checked on desktop'));

  test('with a 100-chaser crowd up, the hero still moves and draw calls stay in budget', async ({ page }) => {
    await joinAndWait(page);
    const box = (await page.locator('canvas').boundingBox())!;
    const click = (fx: number, fy: number) => page.mouse.click(box.x + box.width * fx, box.y + box.height * fy, { button: 'right' });

    // Geometry: chasers spawn on a spiral of radius 14 around the origin (debug.ts), run at 4 u/s and converge on
    // the hero (5 u/s). First walk the hero to the arena wall (r ~ 17, outside the spiral, nothing near it), THEN
    // spawn the crowd (one debug:spawnChasers of 100; key C spawns only 3). The hero is against the wall and every chaser starts >= ~3 units away, so
    // a click sent right after the spawn starts moving it along the wall before any ring can form.
    await click(0.97, 0.5);
    await expect.poll(async () => (await ownPosition(page))!.x, { timeout: 8_000, message: 'hero reached the wall' }).toBeGreaterThan(16);
    await expect.poll(async () => { const a = (await ownPosition(page))!; await page.waitForTimeout(300); return dist(a, (await ownPosition(page))!); }).toBeLessThan(0.01);

    await debugSend(page, 'debug:spawnChasers', { n: CROWD });
    const atWall = (await ownPosition(page))!;
    await click(0.5, 0.05); // along the wall (screen up = sim y), away from where the chasers come from

    let crowdUp = true;
    await expect.poll(() => entityCount(page), { timeout: 10_000 }).toBeGreaterThanOrEqual(MIN_ALIVE_CHASERS + 1).catch(() => (crowdUp = false));
    test.skip(!crowdUp, SKIP_MSG);

    // The click was accepted and the hero walked, with the crowd present (chasers cannot die yet).
    await expect.poll(async () => dist((await ownPosition(page))!, atWall), { timeout: 8_000 }).toBeGreaterThan(1);
    expect(await entityCount(page)).toBeGreaterThanOrEqual(MIN_ALIVE_CHASERS + 1);
    expect(await drawCalls(page)).toBeLessThanOrEqual(150);
  });

  test('clearing the crowd (key X) leaves a hero that still moves', async ({ page }) => {
    const start = await joinAndWait(page, `?chasers=${CROWD}`);
    const crowdUp = await expect
      .poll(() => entityCount(page), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(MIN_ALIVE_CHASERS + 1)
      .then(() => true, () => false);
    test.skip(!crowdUp, SKIP_MSG);

    await page.keyboard.press('x');
    await expect.poll(() => entityCount(page), { timeout: 10_000 }).toBe(1);
    const box = (await page.locator('canvas').boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.5, { button: 'right' });
    await expect.poll(async () => dist((await ownPosition(page))!, start), { timeout: 8_000 }).toBeGreaterThan(1);
  });
});

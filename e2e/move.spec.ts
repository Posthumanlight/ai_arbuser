import { expect, test } from '@playwright/test';
import { dist, joinAndWait, ownPosition } from './helpers';

test.describe('desktop movement', () => {
  test.beforeEach(({ isMobile }) => test.skip(isMobile, 'desktop-only (mouse + keyboard)'));

  test('own unit moves toward a right-click', async ({ page }) => {
    const start = await joinAndWait(page);
    const box = (await page.locator('canvas').boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.5, { button: 'right' });

    await expect.poll(async () => dist((await ownPosition(page))!, start), { timeout: 5_000 }).toBeGreaterThan(1);
    // Clicked right of screen centre → unit moves toward +x in the sim.
    expect((await ownPosition(page))!.x).toBeGreaterThan(start.x);
  });

  test('WASD does not move the unit (right-click only)', async ({ page }) => {
    const start = await joinAndWait(page);
    await page.locator('canvas').click({ button: 'left' }); // focus; a left click must not move either
    for (const key of ['w', 'a', 's', 'd']) await page.keyboard.down(key);
    await page.waitForTimeout(1_000);
    for (const key of ['w', 'a', 's', 'd']) await page.keyboard.up(key);
    await page.waitForTimeout(300);
    expect(dist((await ownPosition(page))!, start)).toBeLessThan(0.05);
  });
});

import { expect, test } from '@playwright/test';
import { dist, joinAndWait, ownPosition } from './helpers';

test.describe('mobile movement', () => {
  test.beforeEach(({ isMobile }) => test.skip(!isMobile, 'mobile-only (touch)'));

  test('a joystick drag moves the unit', async ({ page }) => {
    const start = await joinAndWait(page);
    const box = (await page.locator('canvas').boundingBox())!;
    const cdp = await page.context().newCDPSession(page); // real touch + pointer events (Chromium only)
    const from = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.5 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
    for (let i = 1; i <= 5; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + i * 20, y: from.y }] });
    }
    await expect.poll(async () => dist((await ownPosition(page))!, start), { timeout: 5_000 }).toBeGreaterThan(1);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // Dragged right → moves toward +x.
    expect((await ownPosition(page))!.x).toBeGreaterThan(start.x);
  });

  test('a tap does not move the unit (no tap-to-move)', async ({ page }) => {
    const start = await joinAndWait(page);
    const box = (await page.locator('canvas').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    for (const fx of [0.25, 0.75]) {
      const at = { x: box.x + box.width * fx, y: box.y + box.height * 0.5 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    await page.waitForTimeout(1_200);
    expect(dist((await ownPosition(page))!, start)).toBeLessThan(0.05);
  });
});

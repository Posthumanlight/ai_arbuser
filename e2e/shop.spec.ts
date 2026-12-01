import { expect, test, type Page } from '@playwright/test';
import { debugSend, gold, heroStats, joinAndWait, screenPos, slots, units, type UnitInfo } from './helpers';

const SKIP_MSG = 'debug gold never arrived: the reused server is not in debug mode (start it with ARENA_DEBUG=1, e.g. `npm run dev`)';
const DEBUG_GOLD = 500;
const POST = 'unit.training-post';

/** Grants debug gold `times` times; skips without debug mode. Returns the gold now held. */
async function grantGold(page: Page, times = 1): Promise<number> {
  const g0 = await gold(page);
  for (let i = 0; i < times; i++) await debugSend(page, 'debug:gold');
  let g = g0;
  await expect
    .poll(async () => (g = await gold(page)), { timeout: 5_000 })
    .toBe(g0 + DEBUG_GOLD * times)
    .catch(() => undefined);
  test.skip(g !== g0 + DEBUG_GOLD * times, SKIP_MSG);
  return g;
}

test.describe('shop (desktop)', () => {
  test.beforeEach(({ isMobile }) => test.skip(isMobile, 'mouse + keyboard'));

  test('B opens the shop; buying Runed Warhammer spends 350 gold and adds 12 attack damage', async ({ page }) => {
    await joinAndWait(page);
    const g = await grantGold(page);
    await expect.poll(() => heroStats(page), { timeout: 5_000 }).not.toBeNull();
    const ad0 = (await heroStats(page))!.finals.attackDamage;
    await page.keyboard.press('b');
    await expect(page.getByTestId('shop-panel')).toBeVisible();
    await page.getByTestId('shop-buy-item.runed-warhammer').click();
    await expect.poll(() => gold(page), { timeout: 3_000 }).toBe(g - 350);
    await expect.poll(() => slots(page)).toContain('item.runed-warhammer');
    await expect.poll(async () => (await heroStats(page))?.finals.attackDamage ?? 0, { timeout: 3_000 }).toBeCloseTo(ad0 + 12, 3);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('shop-panel')).toBeHidden();
  });

  test('Cinder Codex: after a Q hit the post keeps losing health (burn)', async ({ page }) => {
    test.setTimeout(40_000);
    await joinAndWait(page);
    await grantGold(page, 3);
    await page.keyboard.press('b');
    await page.getByTestId('shop-buy-item.cinder-codex').click();
    await expect.poll(() => slots(page), { timeout: 3_000 }).toContain('item.cinder-codex');
    await page.keyboard.press('Escape');
    await debugSend(page, 'debug:spawnPosts');
    let posts: UnitInfo[] = [];
    await expect.poll(async () => (posts = (await units(page)).filter((u) => u.defId === POST)).length, { timeout: 5_000 }).toBe(2);
    posts.sort((a, b) => a.x - b.x);
    const near = posts[0]!;
    const far = posts[1]!;
    const hp = async (): Promise<number> => (await units(page)).find((u) => u.id === near.id)?.hp ?? 0;
    const aim = (await screenPos(page, far.x + 2, far.y))!;
    await page.mouse.move(aim.x, aim.y);
    await page.keyboard.press('q');
    await expect.poll(hp, { timeout: 3_000 }).toBeLessThan(220);
    const h1 = await hp();
    await page.waitForTimeout(1_500);
    const h2 = await hp();
    await page.waitForTimeout(1_500);
    const h3 = await hp();
    expect(h2).toBeLessThan(h1);
    expect(h3).toBeLessThan(h2);
  });
});

test.describe('shop (mobile)', () => {
  test.beforeEach(({ isMobile }) => test.skip(!isMobile, 'touch'));

  test('tap the shop button, buy, then tap a slot and sell: 60% is refunded', async ({ page }) => {
    await joinAndWait(page);
    const g = await grantGold(page);
    await page.getByTestId('shop-button').tap();
    await expect(page.getByTestId('shop-panel')).toBeVisible();
    await page.getByTestId('shop-buy-item.runed-warhammer').tap();
    await expect.poll(() => gold(page), { timeout: 3_000 }).toBe(g - 350);
    await page.getByTestId('shop-close').tap();
    await expect(page.getByTestId('shop-panel')).toBeHidden();
    const slot = (await slots(page)).indexOf('item.runed-warhammer');
    await page.getByTestId(`inv-slot-${slot}`).tap();
    await page.getByTestId('sell-button').tap();
    await expect.poll(() => gold(page), { timeout: 3_000 }).toBe(g - 350 + Math.floor(350 * 0.6));
    await expect.poll(() => slots(page)).not.toContain('item.runed-warhammer');
  });
});

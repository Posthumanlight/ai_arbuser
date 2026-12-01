import { expect, test, type Page } from '@playwright/test';
import { debugSend, heroStats, joinAndWait, ownDead, qCooldown, screenPos, teamXp, units, type UnitInfo } from './helpers';

const POST = 'unit.training-post';
const POST_HP = 220;
const SKIP_MSG = 'training posts never appeared: the reused server is not in debug mode (start it with ARENA_DEBUG=1, e.g. `npm run dev`)';

/** Spawns the two debug training posts east of the hero (4 and 6 units away); skips without debug mode. Returns [near, far]. */
async function spawnPosts(page: Page): Promise<[UnitInfo, UnitInfo]> {
  await debugSend(page, 'debug:spawnPosts');
  let posts: UnitInfo[] = [];
  await expect
    .poll(async () => (posts = (await units(page)).filter((u) => u.defId === POST)).length, { timeout: 5_000 })
    .toBe(2)
    .catch(() => undefined);
  test.skip(posts.length !== 2, SKIP_MSG);
  posts.sort((a, b) => a.x - b.x);
  return [posts[0]!, posts[1]!];
}

const hpOf = async (page: Page, id: string): Promise<number | null> => (await units(page)).find((u) => u.id === id)?.hp ?? null;

test.describe('combat (desktop)', () => {
  test.beforeEach(({ isMobile }) => test.skip(isMobile, 'mouse + keyboard'));

  test('right-click a post kills it and team XP rises', async ({ page }) => {
    test.setTimeout(40_000);
    await joinAndWait(page);
    const [near] = await spawnPosts(page);
    const at = (await screenPos(page, near.x, near.y))!;
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect.poll(() => hpOf(page, near.id), { timeout: 20_000, message: 'post killed' }).toBeNull();
    await expect.poll(() => teamXp(page), { timeout: 3_000 }).toBeGreaterThanOrEqual(20);
  });

  test('Q damages only the first post in line', async ({ page }) => {
    await joinAndWait(page);
    const [near, far] = await spawnPosts(page);
    const aim = (await screenPos(page, far.x + 2, far.y))!;
    await page.mouse.move(aim.x, aim.y);
    await page.keyboard.press('q');
    await expect.poll(() => hpOf(page, near.id), { timeout: 3_000 }).toBeLessThan(POST_HP);
    await page.waitForTimeout(800); // the bolt would have reached the far post by now
    expect(await hpOf(page, far.id)).toBe(POST_HP);
  });

  test('attack-move engages the first enemy on the way', async ({ page }) => {
    await joinAndWait(page);
    const [near] = await spawnPosts(page);
    // Just past the near post: stays on screen whichever spawn point the hero got.
    const beyond = (await screenPos(page, near.x + 3, near.y))!;
    await page.keyboard.press('a');
    await page.mouse.click(beyond.x, beyond.y, { button: 'left' });
    await expect.poll(() => hpOf(page, near.id), { timeout: 8_000 }).toBeLessThan(POST_HP);
  });

  test('an idle hero in a ring dies and respawns', async ({ page }) => {
    test.setTimeout(60_000);
    await joinAndWait(page);
    await spawnPosts(page); // debug-mode check (skips otherwise)
    await debugSend(page, 'debug:spawnChasers', { n: 30 });
    await expect.poll(() => ownDead(page), { timeout: 40_000, message: 'hero died' }).toBe(true);
    await expect.poll(() => ownDead(page), { timeout: 8_000, message: 'hero respawned' }).toBe(false);
  });
});

test.describe('combat (mobile)', () => {
  test.beforeEach(({ isMobile }) => test.skip(!isMobile, 'touch'));

  test('dragging the Q button fires a skillshot', async ({ page }) => {
    await joinAndWait(page);
    await spawnPosts(page); // debug-mode check: heroStats needs it too
    await expect.poll(() => heroStats(page), { timeout: 5_000 }).not.toBeNull();
    const box = (await page.getByTestId('ability-Q').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [c] });
    for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: c.x - i * 25, y: c.y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // Arc Bolt is free (ADR 0014): the cast shows as its cooldown starting (synced abilityCooldowns).
    await expect.poll(async () => (await qCooldown(page))?.startedAt ?? 0, { timeout: 3_000 }).toBeGreaterThan(0);
  });

  test('a tap on an enemy focuses it', async ({ page }) => {
    test.setTimeout(40_000);
    await joinAndWait(page);
    const [near] = await spawnPosts(page);
    const at = (await screenPos(page, near.x, near.y))!;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => hpOf(page, near.id), { timeout: 10_000 }).toBeLessThan(POST_HP);
  });
});

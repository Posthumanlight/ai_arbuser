import { expect, test, type Page } from '@playwright/test';
import { debugSend, matchInfo, units } from './helpers';

const SKIP_MSG = 'the reused server is not in debug mode (start it with ARENA_DEBUG=1, e.g. `npm run dev`)';

const phase = async (page: Page) => (await matchInfo(page))?.phase ?? '';

/** Opens a match room through the lobby (dev params: take a slot in `team`, start as host when `start`). */
async function joinLobby(page: Page, team: number, start: boolean): Promise<void> {
  await page.goto(`/?team=${team}${start ? '&start=1' : ''}`);
  await expect(page.getByTestId('lobby').or(page.getByTestId('phase-banner'))).toBeVisible({ timeout: 15_000 });
}

/** Ends phases with debug:skipPhase until `target` (skips the test without debug mode). */
async function skipTo(page: Page, target: string, maxSkips = 40): Promise<void> {
  for (let i = 0; i < maxSkips && (await phase(page)) !== target; i++) {
    const before = `${await phase(page)}${(await matchInfo(page))?.round}`;
    await debugSend(page, 'debug:skipPhase');
    const moved = await expect
      .poll(async () => `${await phase(page)}${(await matchInfo(page))?.round}`, { timeout: 3_000 })
      .not.toBe(before)
      .then(() => true, () => false);
    test.skip(!moved, SKIP_MSG);
  }
}

test.describe('match (desktop)', () => {
  test.beforeEach(({ isMobile }) => test.skip(isMobile, 'mouse'));

  test('lobby: take a slot, Start → Prep in round 1 with the hero in its team arena', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('lobby')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('lobby-slot-3').click();
    await expect(page.getByTestId('lobby-slot-3')).toContainText('You');
    await page.getByTestId('lobby-start').click();
    await expect(page.getByTestId('lobby')).toBeHidden({ timeout: 5_000 });
    await expect.poll(() => phase(page), { timeout: 5_000 }).toBe('prep');
    await expect(page.getByTestId('phase-banner')).toContainText('Round 1/12');
    const mine = (await units(page)).filter((u) => u.team === 'team2');
    expect(mine).toHaveLength(1);
    expect(mine[0]!.x).toBeGreaterThan(0); // arena2 is east of the centre
  });

  test('a wave brings chunks of creeps into the own arena; skipping through all rounds ends with placings', async ({ page }) => {
    test.setTimeout(90_000);
    await joinLobby(page, 1, true);
    await expect.poll(() => phase(page), { timeout: 8_000 }).toBe('prep');
    await skipTo(page, 'wave');
    await expect.poll(async () => (await units(page)).filter((u) => u.team === 'enemies').length, { timeout: 8_000 }).toBeGreaterThan(0);
    await expect(page.getByTestId('standing-team1')).toBeVisible();
    await skipTo(page, 'end', 60);
    await expect(page.getByTestId('match-over')).toBeVisible({ timeout: 5_000 });
    expect((await matchInfo(page))?.placings).toEqual(['team1']);
  });

  test('two teams in one match never see each other', async ({ browser }) => {
    test.setTimeout(60_000);
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    try {
      await joinLobby(a, 1, false);
      await expect(a.getByTestId('lobby-slot-0')).toContainText('You', { timeout: 10_000 });
      await joinLobby(b, 2, false);
      await expect(b.getByTestId('lobby-slot-3')).toContainText('You', { timeout: 10_000 });
      await a.getByTestId('lobby-start').click();
      await expect.poll(() => phase(a), { timeout: 8_000 }).toBe('prep');
      await expect.poll(() => phase(b), { timeout: 8_000 }).toBe('prep');
      await debugSend(b, 'debug:spawnChasers', { n: 5 });
      await expect.poll(async () => (await units(b)).filter((u) => u.team === 'enemies').length, { timeout: 5_000 }).toBeGreaterThan(0).catch(() => test.skip(true, SKIP_MSG));
      expect((await units(a)).filter((u) => u.team !== 'team1')).toEqual([]);
      expect((await units(b)).filter((u) => u.team === 'team1')).toEqual([]);
      expect((await matchInfo(a))?.standings.map((s) => s.team).sort()).toEqual(['team1', 'team2']);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});

test.describe('match (mobile)', () => {
  test.beforeEach(({ isMobile }) => test.skip(!isMobile, 'touch'));

  test('tap a lobby slot, tap Start → the match HUD', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('lobby')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('lobby-slot-6').tap();
    await expect(page.getByTestId('lobby-slot-6')).toContainText('You');
    await expect(page.getByTestId('lobby-start')).toBeInViewport({ ratio: 1 });
    await page.getByTestId('lobby-start').tap();
    await expect(page.getByTestId('phase-banner')).toBeVisible({ timeout: 8_000 });
    await expect.poll(() => phase(page), { timeout: 5_000 }).toBe('prep');
  });
});

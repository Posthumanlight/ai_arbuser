import { expect, test, type Page } from '@playwright/test';
import { INNAE_BLOOD_HUNT, INNAE_BLOOD_HUNT_STATUS, INNAE_EVISCERATION } from '../packages/shared/src/data/heroes/innae';
import { evaluateScalar } from '../packages/shared/src/data/scalar';
import { abilitySlots, debugSend, dist, drawCalls, entityCount, heroStats, joinAndWait, matchInfo, ownFlags, ownPosition, predictedPosition, screenPos, units, waitSkinned, type UnitInfo, type Vec2 } from './helpers';

/** M7 acceptance 8: Innae (the first real hero) through the browser. Durations and ranges come from her data defs. */
const POST = 'unit.training-post';
const POST_HP = 220;
const INNAE = 'unit.innae';
const SKIP_MSG = 'the reused server is not in debug mode (start it with ARENA_DEBUG=1, e.g. `npm run dev`)';
const qDash = INNAE_EVISCERATION.effects.find((e) => e.type === 'dash');
const qHit = qDash?.type === 'dash' ? qDash.onPass.find((e) => e.type === 'damage') : undefined;
if (qHit?.type !== 'damage') throw new Error('Innae data shape changed: Q damage');
const Q_DAMAGE = qHit.amount;
const Q_DASH_SPEED = qDash?.type === 'dash' ? qDash.speed : 0;
const Q_RANGE = INNAE_EVISCERATION.range.base ?? 0;
const R_SECONDS = INNAE_BLOOD_HUNT_STATUS.duration ?? 0;
const R_UNLOCK = INNAE_BLOOD_HUNT.unlockLevel ?? 1;
/** Mobile point-aim: the drag length (px) of a full-range aim (apps/client/src/input/pointAim.ts POINT_AIM_FULL_PX). */
const FULL_DRAG_PX = 60;

/** Spawns the two debug training posts east of the hero; skips without debug mode. Returns [near, far]. */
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

/** Raises the team level to `level` with the debug level-up (key L's message), skipping without debug mode. */
async function levelTo(page: Page, level: number): Promise<void> {
  await expect.poll(() => heroStats(page), { timeout: 5_000 }).not.toBeNull().catch(() => test.skip(true, SKIP_MSG));
  for (let i = 0; i < 40; i++) {
    if (((await heroStats(page))?.level ?? 0) >= level) return;
    await debugSend(page, 'debug:grantLevel');
    await page.waitForTimeout(120);
  }
  throw new Error(`could not reach team level ${level}`);
}

const slotOf = async (page: Page, slot: string) => (await abilitySlots(page)).find((s) => s.slot === slot)!;
const hpOf = async (page: Page, id: string): Promise<number | null> => (await units(page)).find((u) => u.id === id)?.hp ?? null;

test.describe('Innae (desktop)', () => {
  test.beforeEach(({ isMobile }) => test.skip(isMobile, 'mouse + keyboard'));

  test('pick Innae in the lobby, Start, then Q down a line of posts hits both once', async ({ page }) => {
    test.setTimeout(45_000);
    await page.goto('/?team=1');
    await expect(page.getByTestId('lobby')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId(`lobby-hero-${INNAE}`)).toBeVisible();
    await expect(page.getByTestId('lobby-hero-unit.dummy')).toBeVisible();
    await page.getByTestId(`lobby-hero-${INNAE}`).click();
    await expect(page.getByTestId(`lobby-hero-${INNAE}`)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('lobby-slot-0')).toContainText('You · Innae');
    await expect(page.getByTestId('lobby-start')).toBeInViewport({ ratio: 1 });
    await page.getByTestId('lobby-start').click();
    await expect.poll(async () => (await matchInfo(page))?.phase, { timeout: 8_000 }).toBe('prep');
    await expect.poll(async () => (await units(page)).filter((u) => u.defId === INNAE).length, { timeout: 5_000 }).toBe(1);
    await waitSkinned(page, INNAE);

    const [near, far] = await spawnPosts(page);
    const hero = (await ownPosition(page))!;
    // Aim at the far post (the swept line has no end cap, so the dash must reach its centre): both bodies are on the path.
    const along = Math.min(dist(hero, far), Q_RANGE);
    const dir = { x: (far.x - hero.x) / dist(hero, far), y: (far.y - hero.y) / dist(hero, far) };
    const aim = (await screenPos(page, hero.x + dir.x * along, hero.y + dir.y * along))!;
    await expect.poll(() => heroStats(page), { timeout: 5_000 }).not.toBeNull().catch(() => test.skip(true, SKIP_MSG));
    const ad = (await heroStats(page))!.finals.attackDamage;
    await page.mouse.move(aim.x, aim.y);
    await page.keyboard.press('q');
    // Let the dash land and the hero's follow-up auto-attacks settle for a moment, then read both posts.
    await expect.poll(async () => (await slotOf(page, 'Q')).cooldownFrac, { timeout: 3_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(1_000);
    // Q's raw damage is its Scalar at team level 1 and her live attack damage; the post's armor trims it a little.
    const qRaw = evaluateScalar(Q_DAMAGE, 1, () => ad);
    const drop = async (p: UnitInfo): Promise<number> => POST_HP - ((await hpOf(page, p.id)) ?? 0);
    // Both posts took Q's hit (a post she never touched would show 0, or one auto-attack at most, which is below 0.8 Q).
    expect(await drop(near), 'near post').toBeGreaterThan(qRaw * 0.8);
    expect(await drop(far), 'far post').toBeGreaterThan(qRaw * 0.8);
    // Hit once: she lands on the far post and auto-attacks it, but the near post is out of her reach, so it took exactly one Q hit.
    expect(await drop(near), 'near post, once').toBeLessThanOrEqual(qRaw);
  });

  test('QWER start their cooldowns, W/E/R never move the hero, P does nothing; R makes her untargetable for its duration', async ({ page }) => {
    test.setTimeout(60_000);
    await joinAndWait(page, '?hero=unit.innae');
    await waitSkinned(page, INNAE); // never sample during the one-off model load
    await expect.poll(async () => (await abilitySlots(page)).map((s) => s.id).every((id) => id !== null), { timeout: 10_000 }).toBe(true);
    await levelTo(page, R_UNLOCK);
    await expect.poll(async () => (await slotOf(page, 'R')).locked, { timeout: 5_000 }).toBe(false);
    const start = (await ownPosition(page))!;
    const box = (await page.locator('canvas').boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4);

    await page.keyboard.press('p'); // the passive has no key
    for (const key of ['w', 'e']) {
      await page.keyboard.press(key);
      await expect.poll(async () => (await slotOf(page, key.toUpperCase())).cooldownFrac, { timeout: 3_000 }).toBeGreaterThan(0);
    }
    expect((await ownFlags(page))?.targetable).toBe(true);
    await page.keyboard.press('r');
    await expect.poll(async () => (await slotOf(page, 'R')).cooldownFrac, { timeout: 3_000 }).toBeGreaterThan(0);
    await expect.poll(async () => (await ownFlags(page))?.targetable, { timeout: 3_000 }).toBe(false);
    expect((await ownFlags(page))?.phasing).toBe(true);
    const castAt = Date.now();
    // None of W, E, R (nor P) is a movement key: the hero has not moved.
    expect(dist((await ownPosition(page))!, start)).toBeLessThan(0.01);
    expect((await slotOf(page, 'Q')).cooldownFrac).toBe(0);

    // Back to targetable once the status ends (R's duration from data; margin for tick/net latency).
    await expect.poll(async () => (await ownFlags(page))?.targetable, { timeout: R_SECONDS * 1000 + 3_000 }).toBe(true);
    const held = Date.now() - castAt;
    expect(held).toBeGreaterThan(R_SECONDS * 1000 - 800);
    expect(held).toBeLessThan(R_SECONDS * 1000 + 2_500);
    expect((await ownFlags(page))?.phasing).toBe(false);
  });

  test('a Q dash is predicted smoothly: no backward jump, no big per-frame step, converges to the server', async ({ page }) => {
    test.setTimeout(45_000);
    const start = await joinAndWait(page, '?hero=unit.innae');
    await waitSkinned(page, INNAE); // never sample during the one-off model load
    await expect.poll(async () => (await slotOf(page, 'Q')).id, { timeout: 10_000 }).not.toBeNull();
    await page.evaluate(() => {
      const w = window as unknown as { __dashSamples?: { t: number; x: number; y: number }[]; __debug?: { predictedPosition(): { x: number; y: number } | null } };
      w.__dashSamples = [];
      const tick = (t: number): void => {
        const p = w.__debug?.predictedPosition();
        if (p) w.__dashSamples!.push({ t, x: p.x, y: p.y });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    // Aim west of the hero (sim -x, toward the arena centre, open ground) at full range.
    const target: Vec2 = { x: start.x - Q_RANGE, y: start.y };
    const aim = (await screenPos(page, target.x, target.y))!;
    await page.mouse.move(aim.x, aim.y);
    await page.keyboard.press('q');
    await expect.poll(async () => (await slotOf(page, 'Q')).cooldownFrac, { timeout: 3_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(1_200);
    const samples = await page.evaluate(() => (window as unknown as { __dashSamples: { t: number; x: number; y: number }[] }).__dashSamples);
    expect(samples.length).toBeGreaterThan(20);
    let maxStep = 0;
    let maxBack = 0;
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1]!;
      const b = samples[i]!;
      // Frame time varies (software GL in headless runs is slow): bound the step by the dash speed over the frame, plus slack.
      const dtSec = (b.t - a.t) / 1000;
      maxStep = Math.max(maxStep, Math.hypot(b.x - a.x, b.y - a.y) - Q_DASH_SPEED * dtSec);
      maxBack = Math.max(maxBack, b.x - a.x); // the dash goes -x, so +x is backward
    }
    expect(maxStep).toBeLessThan(1.5); // never more than the dash speed's worth plus 1.5 u
    expect(maxBack).toBeLessThan(0.2);
    const server = (await ownPosition(page))!;
    expect(start.x - server.x).toBeGreaterThan(1); // it did dash
    await expect.poll(async () => dist((await predictedPosition(page))!, (await ownPosition(page))!), { timeout: 3_000 }).toBeLessThan(0.05);
  });
});

test.describe('Innae (mobile)', () => {
  test.beforeEach(({ isMobile }) => test.skip(!isMobile, 'touch'));

  const centre = async (page: Page, slot: string): Promise<Vec2> => {
    const b = (await page.getByTestId(`ability-${slot}`).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const touch = async (page: Page, from: Vec2, to: Vec2 | null): Promise<void> => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    if (to) {
      for (let i = 1; i <= 6; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 6, y: from.y + ((to.y - from.y) * i) / 6 }] });
      }
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  test('four ability buttons: >= 44 px, no overlaps; R is locked "Lv N" until the level-ups, a tap on it casts nothing', async ({ page }) => {
    test.setTimeout(45_000);
    await joinAndWait(page, '?hero=unit.innae');
    await waitSkinned(page, INNAE); // never sample during the one-off model load
    await expect.poll(async () => (await abilitySlots(page)).map((s) => s.id).every((id) => id !== null), { timeout: 10_000 }).toBe(true);
    const boxes: { slot: string; x: number; y: number; width: number; height: number }[] = [];
    for (const slot of ['Q', 'W', 'E', 'R']) {
      const b = (await page.getByTestId(`ability-${slot}`).boundingBox())!;
      expect(b, slot).not.toBeNull();
      expect(b.width, `${slot} width`).toBeGreaterThanOrEqual(44);
      expect(b.height, `${slot} height`).toBeGreaterThanOrEqual(44);
      boxes.push({ slot, ...b });
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlap, `${a.slot} overlaps ${b.slot}`).toBe(false);
      }
    }
    await expect(page.getByTestId('ability-R-lock')).toContainText(`Lv ${R_UNLOCK}`);
    await touch(page, await centre(page, 'R'), null);
    await page.waitForTimeout(500);
    const r = await slotOf(page, 'R');
    expect(r.locked).toBe(true);
    expect(r.cooldownFrac).toBe(0);

    await levelTo(page, R_UNLOCK);
    await expect.poll(async () => (await slotOf(page, 'R')).locked, { timeout: 5_000 }).toBe(false);
    await expect(page.getByTestId('ability-R-lock')).toBeHidden();
  });

  test('tap E casts at once; tap Q with no enemy dashes forward; drag Q aims the distance in several directions', async ({ page }) => {
    test.setTimeout(60_000);
    const start = await joinAndWait(page, '?hero=unit.innae');
    await waitSkinned(page, INNAE); // never sample during the one-off model load
    await expect.poll(async () => (await slotOf(page, 'E')).id, { timeout: 10_000 }).not.toBeNull();
    await touch(page, await centre(page, 'E'), null);
    await expect.poll(async () => (await slotOf(page, 'E')).cooldownFrac, { timeout: 3_000 }).toBeGreaterThan(0);
    expect(dist((await ownPosition(page))!, start)).toBeLessThan(0.01); // a self cast does not move her

    // A tap with nothing to aim at dashes forward by a non-zero distance.
    const settle = async (): Promise<Vec2> => {
      await expect.poll(async () => (await slotOf(page, 'Q')).cooldownFrac, { timeout: 15_000 }).toBe(0);
      return (await ownPosition(page))!;
    };
    await touch(page, await centre(page, 'Q'), null);
    await expect.poll(async () => (await slotOf(page, 'Q')).cooldownFrac, { timeout: 3_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(700);
    const afterTap = (await ownPosition(page))!;
    expect(dist(afterTap, start)).toBeGreaterThan(0.5);

    // Drag 75% of the full drag length in three directions; the dash goes at most 75% of its range.
    const q = await centre(page, 'Q');
    const fraction = 0.75; // 45 px: past the tap threshold, short of full range
    const len = FULL_DRAG_PX * fraction;
    const dirs: [string, Vec2][] = [
      ['left', { x: -1, y: 0 }],
      ['right', { x: 1, y: 0 }], // back over open ground
      ['down', { x: 0, y: 1 }],
    ];
    for (const [name, d] of dirs) {
      const from = await settle();
      await touch(page, q, { x: q.x + d.x * len, y: q.y + d.y * len });
      await expect.poll(async () => (await slotOf(page, 'Q')).cooldownFrac, { timeout: 3_000, message: `${name} cast` }).toBeGreaterThan(0);
      await page.waitForTimeout(700);
      const moved = dist((await ownPosition(page))!, from);
      // A pillar or the zone edge can stop a dash early (the sandbox has 30 pillars), so only a clear move up to the aimed distance
      // is asserted; full range in every direction is covered by the pure layout test (abilityBar.test.ts).
      expect(moved, `${name} moved`).toBeGreaterThan(0.2);
      expect(moved, `${name} not past aim`).toBeLessThan(Q_RANGE * fraction + 0.6);
    }
  });
});

test.describe('Innae screenshots (both projects)', () => {
  test('screenshots: the 4-button HUD and the hero picker', async ({ page }, info) => {
    test.setTimeout(45_000);
    const dir = process.env.E2E_SHOTS;
    test.skip(!dir, 'set E2E_SHOTS=<dir> to write the screenshots');
    await page.goto('/?team=1');
    await expect(page.getByTestId('lobby')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId(`lobby-hero-${INNAE}`).click();
    await page.screenshot({ path: `${dir}/lobby-picker-${info.project.name}.png` });
    await page.getByTestId('lobby-start').click();
    await expect.poll(async () => (await matchInfo(page))?.phase, { timeout: 8_000 }).toBe('prep');
    await expect.poll(async () => (await abilitySlots(page)).map((s) => s.id).every((id) => id !== null), { timeout: 10_000 }).toBe(true);
    await page.screenshot({ path: `${dir}/hud-4-buttons-${info.project.name}.png` });
  });
});

test.describe('Innae in a crowd', () => {
  test('R in a 100-chaser crowd keeps draw calls in budget', async ({ page }, info) => {
    test.setTimeout(60_000);
    await joinAndWait(page, '?hero=unit.innae&chasers=100');
    await waitSkinned(page, INNAE); // never sample during the one-off model load
    await levelTo(page, R_UNLOCK);
    const crowdUp = await expect
      .poll(() => entityCount(page), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(60)
      .then(() => true, () => false);
    test.skip(!crowdUp, SKIP_MSG);
    const before = await drawCalls(page);
    await expect.poll(async () => (await slotOf(page, 'R')).locked, { timeout: 5_000 }).toBe(false);
    if (info.project.name === 'desktop-chrome') await page.keyboard.press('r');
    else await page.getByTestId('ability-R').tap();
    await expect.poll(async () => (await ownFlags(page))?.targetable, { timeout: 3_000 }).toBe(false);
    // Sample draw calls and frame rate while stippled in the crowd.
    const fps = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          let n = 0;
          const t0 = performance.now();
          const f = (): void => {
            n++;
            if (performance.now() - t0 >= 1_000) resolve(n);
            else requestAnimationFrame(f);
          };
          requestAnimationFrame(f);
        }),
    );
    const during = await drawCalls(page);
    console.log(`[${info.project.name}] draw calls before R ${before}, during R ${during}; ~${fps} fps (headless, software GL)`);
    expect(during).toBeLessThanOrEqual(150);
    expect(during).toBeLessThanOrEqual(before + 2); // the see-through look adds no draw calls
  });
});

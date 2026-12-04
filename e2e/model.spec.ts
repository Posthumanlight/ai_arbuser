import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_TURN_TIME, visualDef } from '@arena/shared';
import { abilitySlots, debugSend, drawCalls, joinAndWait, ownDead, ownPosition, screenPos, units, unitAnim, waitSkinned, type UnitAnim, type UnitInfo, type UnitYaw, type Vec2 } from './helpers';

/** M8 acceptance 5-7: Innae's skinned model and its animations through the browser (desktop + Pixel 7 landscape). */
const INNAE = 'unit.innae';
const POST = 'unit.training-post';
const SKIP_MSG = 'the reused server is not in debug mode (start it with ARENA_DEBUG=1, e.g. `npm run dev`)';
/** One skinned hero adds at most this many draw calls over the placeholder hero. */
const DRAW_CALL_SLACK = 2;
const FPS_WINDOW_MS = 2_000;
/** M8.1: Innae's `maxTimeScale` (data), her walking clip, and the turning limits. */
const MAX_TIME_SCALE = 2.5;
const WALK_CLIP = 'Walking';
const MAX_FRAME_TURN = Math.PI / 2;
const SETTLED_RAD = (5 * Math.PI) / 180;
const SETTLE_MS = 250;
/**
 * The shown yaw's per-frame ease, mirrored from `stepYaw` (packages/visuals/src/yaw.ts): halfLife = turnTime / log2(180 / 2), and
 * a frame of `ms` covers `1 - 2^(-ms / halfLife)` of the remaining arc. The turn time is read from the visual's data.
 */
const TURN_SETTLE_DEGREES = 2;
const TURN_TIME_S = visualDef('c1_innae')?.turnTime ?? DEFAULT_TURN_TIME;
const HALF_LIFE_MS = (TURN_TIME_S * 1000) / Math.log2(180 / TURN_SETTLE_DEGREES);
const STEP_MARGIN_RAD = 0.03;
const MAX_FRAME_MS = 100; // the client caps its frame dt at 0.1 s
/** The most one frame of `frameMs` may turn the shown yaw when `remaining` radians are left. */
const maxStep = (remaining: number, frameMs: number): number => remaining * (1 - 2 ** (-Math.min(frameMs, MAX_FRAME_MS) / HALF_LIFE_MS)) + STEP_MARGIN_RAD;
const DASH_SNAP_RAD = (5 * Math.PI) / 180;
const FIRST_MOVE_U = 0.05;

const ownId = async (page: Page): Promise<string> => {
  const pos = (await ownPosition(page))!;
  const mine = (await units(page)).filter((u) => u.defId === INNAE).sort((a, b) => Math.hypot(a.x - pos.x, a.y - pos.y) - Math.hypot(b.x - pos.x, b.y - pos.y));
  return mine[0]!.id;
};
const anim = async (page: Page): Promise<UnitAnim | null> => unitAnim(page, await ownId(page));

const sessions = new WeakMap<Page, Awaited<ReturnType<ReturnType<Page['context']>['newCDPSession']>>>();
async function cdpOf(page: Page) {
  let cdp = sessions.get(page);
  if (!cdp) {
    cdp = await page.context().newCDPSession(page);
    sessions.set(page, cdp);
  }
  return cdp;
}
/** A touch from `from`; with `to` it drags there and stays down (end it with `endTouch`), else it lifts at once. */
async function touch(page: Page, from: Vec2, to: Vec2 | null): Promise<void> {
  const cdp = await cdpOf(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  if (to) {
    for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 6, y: from.y + ((to.y - from.y) * i) / 6 }] });
    return;
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function endTouch(page: Page): Promise<void> {
  const cdp = await cdpOf(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** Records every action the unit's controller shows, once per frame, so a short cast cannot be missed by polling. */
async function recordActions(page: Page, id: string): Promise<void> {
  await page.evaluate((unit) => {
    const w = window as unknown as { __seen?: string[]; __debug?: { unitAnim(id: string): { action?: string | null } | null } };
    const seen = (w.__seen = []);
    const tick = (): void => {
      const a = w.__debug?.unitAnim(unit)?.action;
      if (a && !seen.includes(a)) seen.push(a);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, id);
}
const seenActions = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __seen?: string[] }).__seen ?? []);

/** Starts walking east (dir 1) or west (-1): right-click on desktop, joystick drag on mobile; returns a function that stops. */
async function walk(page: Page, isMobile: boolean, dir: 1 | -1): Promise<() => Promise<void>> {
  const box = (await page.locator('canvas').boundingBox())!;
  if (isMobile) {
    await touch(page, { x: box.x + box.width * 0.25, y: box.y + box.height * 0.5 }, { x: box.x + box.width * 0.25 + 100 * dir, y: box.y + box.height * 0.5 });
    return () => endTouch(page);
  }
  await page.mouse.click(box.x + box.width * (dir === 1 ? 0.9 : 0.1), box.y + box.height * 0.5, { button: 'right' });
  return async () => {
    const p = (await ownPosition(page))!;
    const at = (await screenPos(page, p.x, p.y))!;
    await page.mouse.click(at.x, at.y, { button: 'right' }); // a click on her own spot stops her
  };
}

/** The direction (east 1 / west -1) with more arena ahead of her spawn, so a walk lasts a couple of seconds. */
async function roomyDir(page: Page): Promise<1 | -1> {
  return (await ownPosition(page))!.x > 0 ? -1 : 1;
}

const walkEast = (page: Page, isMobile: boolean) => walk(page, isMobile, 1);

async function spawnPost(page: Page): Promise<UnitInfo> {
  await debugSend(page, 'debug:spawnPosts');
  let posts: UnitInfo[] = [];
  await expect.poll(async () => (posts = (await units(page)).filter((u) => u.defId === POST)).length, { timeout: 5_000 }).toBe(2).catch(() => undefined);
  test.skip(posts.length !== 2, SKIP_MSG);
  return posts.sort((a, b) => a.x - b.x)[0]!;
}

async function fps(page: Page): Promise<number> {
  return page.evaluate(
    (ms) =>
      new Promise<number>((resolve) => {
        let frames = 0;
        const t0 = performance.now();
        const tick = (now: number): void => {
          frames++;
          if (now - t0 >= ms) resolve((frames * 1000) / (now - t0));
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    FPS_WINDOW_MS,
  );
}

test.describe('Innae model', () => {
  test('renders skinned; run while moving, idle once stopped; attack, Q and death show their clips; draw calls stay in budget', async ({ page, isMobile }, info) => {
    test.setTimeout(100_000);

    // Baseline: the default (placeholder) hero.
    await joinAndWait(page);
    await expect.poll(() => drawCalls(page), { timeout: 5_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    const baseline = await drawCalls(page);

    await joinAndWait(page, `?hero=${INNAE}`);
    await waitSkinned(page, INNAE);
    await expect.poll(async () => (await anim(page))?.role, { timeout: 5_000 }).toBe('idle');
    const withInnae = await drawCalls(page);
    expect(withInnae, `draw calls ${baseline} -> ${withInnae}`).toBeLessThanOrEqual(baseline + DRAW_CALL_SLACK);
    const rate = await fps(page);
    console.log(`MEASURE ${info.project.name}: drawCalls baseline ${baseline}, Innae ${withInnae}, fps ${rate.toFixed(1)}`);
    info.annotations.push({ type: 'measure', description: `${info.project.name}: drawCalls baseline ${baseline}, Innae ${withInnae}, fps ${rate.toFixed(1)}` });
    await page.screenshot({ path: `.superpowers/sdd/2026-12-03-m8-innae-model/screens/innae-${info.project.name}.png` });

    // Locomotion: run while moving, idle again once stopped.
    const start = (await ownPosition(page))!;
    const stop = await walkEast(page, isMobile);
    await expect.poll(async () => (await anim(page))?.role, { timeout: 5_000 }).toMatch(/^(run|walk)$/);
    await expect.poll(async () => (await anim(page))?.role, { timeout: 5_000 }).toBe('run');
    expect(Math.hypot(...([(await ownPosition(page))!.x - start.x, (await ownPosition(page))!.y - start.y] as [number, number]))).toBeGreaterThan(0.5);
    await stop();
    await expect.poll(async () => (await anim(page))?.role, { timeout: 8_000 }).toBe('idle');

    // Q: an ability button press shows cast.Q. Cast while idle and before any fight: a dash started during an auto-attack swing loses its
    // cast clip (the swing's start or its forced-motion cancel overwrites the synced ActionView), a known issue, see the M8 results.
    await recordActions(page, await ownId(page));
    const q = (await page.getByTestId('ability-Q').boundingBox())!;
    const qc = { x: q.x + q.width / 2, y: q.y + q.height / 2 };
    // A full-length dash (a dash too short to show on the wire plays no cast clip).
    if (isMobile) {
      await touch(page, qc, { x: qc.x - 60, y: qc.y });
      await endTouch(page);
    } else {
      const me = (await ownPosition(page))!;
      const aim = (await screenPos(page, me.x - 5, me.y))!;
      await page.mouse.move(aim.x, aim.y);
      await page.keyboard.press('q');
    }
    await expect.poll(async () => (await abilitySlots(page)).find((x) => x.slot === 'Q')?.cooldownFrac, { timeout: 5_000, message: 'Q went on cooldown' }).toBeGreaterThan(0);
    await expect.poll(async () => await seenActions(page), { timeout: 3_000 }).toContain('cast.Q');

    // Attack: an auto-attack on a training post shows the attack action.
    const post = await spawnPost(page);
    const at = (await screenPos(page, post.x, post.y))!;
    if (isMobile) await touch(page, at, null);
    else await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect.poll(async () => await seenActions(page), { timeout: 10_000, message: 'an attack action was shown' }).toContain('attack');

    // Death: hurt her to 30% and let a ring of chasers finish her; she plays death, then respawns (sandbox).
    await debugSend(page, 'debug:hurt');
    await debugSend(page, 'debug:spawnChasers', { n: 30 });
    await expect.poll(() => ownDead(page), { timeout: 40_000, message: 'hero died' }).toBe(true);
    await expect.poll(async () => (await anim(page))?.role, { timeout: 4_000 }).toBe('death');
  });

  test('the dev model gallery loads, lists c1_innae with every role and action, and plays a clip', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop-chrome', 'dev page, checked once');
    await page.goto('/dev/models.html');
    await expect(page.getByTestId('gallery-visual')).toHaveValue('c1_innae');
    await expect(page.locator('body[data-gallery-ready="c1_innae"]')).toBeAttached({ timeout: 15_000 });
    for (const id of ['idle', 'run', 'hit', 'death', 'victory']) await expect(page.getByTestId(`gallery-role:${id}`)).toBeVisible();
    await expect(page.getByTestId('gallery-role:walk')).toHaveCount(0); // M8.1: Innae has no walk role, `run` is the Walking clip
    await expect(page.getByTestId('gallery-role:attack:0')).toBeVisible();
    await expect(page.getByTestId('gallery-role:attack:1')).toBeVisible();
    for (const k of ['Q', 'W', 'E', 'R']) await expect(page.getByTestId(`gallery-action:cast.${k}`)).toBeVisible();
    await page.getByTestId('gallery-role:attack:1').click();
    await expect(page.locator('body')).toHaveAttribute('data-gallery-playing', 'role:attack:1');
    await expect(page.getByTestId('gallery-hit-marker')).toBeVisible();
    await expect(page.getByTestId('gallery-info')).toContainText('Left_Hook_from_Guard');
    await page.screenshot({ path: '.superpowers/sdd/2026-12-03-m8-innae-model/screens/gallery.png' });
  });

  test('M8.1 locomotion: walks with the Walking clip, its tempo within the cap, no idle or walk flip while moving', async ({ page, isMobile }) => {
    test.setTimeout(60_000);
    await joinAndWait(page, `?sandbox=1&hero=${INNAE}`);
    await waitSkinned(page, INNAE);
    const id = await ownId(page);
    // Every animation frame: the controller's role, base clip and tempo (a poll could miss a one-frame flip).
    await page.evaluate((unit) => {
      const w = window as unknown as { __loco?: { role?: string | null; clip?: string | null; timeScale?: number | null }[]; __debug?: { unitAnim(id: string): UnitAnim | null } };
      const rec = (w.__loco = []);
      const tick = (): void => {
        const a = w.__debug?.unitAnim(unit);
        if (a) rec.push({ role: a.role, clip: a.clip, timeScale: a.timeScale });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, id);
    const stop = await walk(page, isMobile, await roomyDir(page));
    await expect.poll(async () => (await anim(page))?.clip, { timeout: 5_000, message: 'walking clip' }).toBe(WALK_CLIP);
    await page.waitForTimeout(500);
    const rec = await page.evaluate(() => (window as unknown as { __loco: { role?: string; clip?: string; timeScale?: number }[] }).__loco.slice());
    await stop();
    const first = rec.findIndex((r) => r.role === 'run');
    expect(first, 'a run frame was seen').toBeGreaterThanOrEqual(0);
    const moving = rec.slice(first);
    expect(moving.some((r) => r.role === 'walk'), 'no walk role').toBe(false);
    expect(moving.filter((r) => r.role === 'run').every((r) => r.clip === WALK_CLIP), 'run plays the Walking clip').toBe(true);
    const worst = Math.max(...moving.map((r) => r.timeScale ?? 0));
    expect(worst, 'timeScale while moving').toBeGreaterThan(1);
    expect(worst).toBeLessThanOrEqual(MAX_TIME_SCALE + 1e-6);
    expect(moving.findIndex((r) => r.role === 'idle'), 'no idle frame between starting and the end of the sampled walk').toBe(-1);
  });

  test('M8.1 turning: a reversal eases within its analytic per-frame bound and settles within 0.25 s; Q faces its dash at once', async ({ page, isMobile }) => {
    test.setTimeout(90_000);
    await joinAndWait(page, `?sandbox=1&hero=${INNAE}`);
    await waitSkinned(page, INNAE);
    const id = await ownId(page);
    await page.evaluate((unit) => {
      const w = window as unknown as { __yaw?: { t: number; shown: number; target: number; x: number; y: number }[]; __debug?: { unitYaw(id: string): UnitYaw | null; ownPosition(): { x: number; y: number } | null } };
      const rec = (w.__yaw = []);
      const tick = (t: number): void => {
        const y = w.__debug?.unitYaw(unit);
        const p = w.__debug?.ownPosition();
        if (y && p) rec.push({ t, shown: y.shown, target: y.target, x: p.x, y: p.y });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, id);
    const samples = () => page.evaluate(() => (window as unknown as { __yaw: { t: number; shown: number; target: number; x: number; y: number }[] }).__yaw.slice());
    const arc = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

    // Walk one way, then reverse (so she ends up facing `-dir`).
    const box = (await page.locator('canvas').boundingBox())!;
    const dir = await roomyDir(page);
    await walk(page, isMobile, dir);
    await expect.poll(async () => (await anim(page))?.clip, { timeout: 5_000 }).toBe(WALK_CLIP);
    await page.waitForTimeout(600);
    const before = (await samples()).length;
    if (isMobile) {
      const cdp = await cdpOf(page);
      const y = box.y + box.height * 0.5;
      const x0 = box.x + box.width * 0.25;
      for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + 100 * dir * (1 - (2 * i) / 6), y }] });
    } else {
      await page.mouse.click(box.x + box.width * (dir === 1 ? 0.1 : 0.9), box.y + box.height * 0.5, { button: 'right' });
    }
    await page.waitForTimeout(1_200);
    const rev = (await samples()).slice(Math.max(0, before - 2));
    // (a) every frame turns by no more than the exponential ease allows for its length and the arc left (so no snap, no partial snap;
    // at turnTime 0.15 s this is under 90 deg only for frames shorter than ~23 ms, see the M8.1 results);
    // (b) never past the target, (c) once within 5 deg it stays there.
    const initialTarget = rev[0]!.target;
    const flip = rev.findIndex((r) => arc(r.target, initialTarget) > MAX_FRAME_TURN);
    expect(flip, 'the target flipped to the opposite direction').toBeGreaterThanOrEqual(0);
    const signed = (to: number, from: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));
    for (let i = 1; i < rev.length; i++) {
      const cur = rev[i]!;
      const prev = rev[i - 1]!;
      const frameMs = cur.t - prev.t;
      const remaining = Math.max(arc(prev.shown, prev.target), arc(prev.shown, cur.target));
      expect(arc(cur.shown, prev.shown), `shown-yaw change over a ${frameMs.toFixed(0)} ms frame with ${remaining.toFixed(2)} rad left`).toBeLessThanOrEqual(maxStep(remaining, frameMs));
      // No overshoot: after the flip, once the shown yaw is off the antipode, the side the target is on never changes.
      if (i > flip && arc(prev.shown, prev.target) < 0.9 * Math.PI && arc(cur.shown, cur.target) > 0.02 && arc(prev.shown, prev.target) > 0.02) {
        expect(Math.sign(signed(cur.target, cur.shown)) * Math.sign(signed(prev.target, prev.shown)), `frame ${i} overshot the target`).toBeGreaterThan(0);
      }
    }
    const settled = rev.findIndex((r, i) => i >= flip && arc(r.shown, r.target) < SETTLED_RAD);
    expect(settled, 'the shown yaw reached the target').toBeGreaterThanOrEqual(0);
    expect(rev[settled]!.t - rev[flip]!.t, 'ms from the target flip to settled').toBeLessThan(SETTLE_MS);
    for (const r of rev.slice(settled)) expect(arc(r.shown, r.target), 'stays within 5 deg of the target once settled').toBeLessThan(SETTLED_RAD);

    // Q: stop, face away from the dash, cast it: the model faces the dash as soon as it moves.
    if (isMobile) await endTouch(page);
    else {
      const p = (await ownPosition(page))!;
      const at = (await screenPos(page, p.x, p.y))!;
      await page.mouse.click(at.x, at.y, { button: 'right' });
    }
    await expect.poll(async () => (await anim(page))?.role, { timeout: 8_000 }).toBe('idle');
    await page.waitForTimeout(500);
    const preQ = (await samples()).at(-1)!;
    const q = (await page.getByTestId('ability-Q').boundingBox())!;
    const qc = { x: q.x + q.width / 2, y: q.y + q.height / 2 };
    if (isMobile) {
      await touch(page, qc, { x: qc.x + 60 * dir, y: qc.y }); // she last faced `-dir`
      await endTouch(page);
    } else {
      const me = (await ownPosition(page))!;
      // Aim opposite to where she faces now (a stop click may leave her facing any way): a full reversal.
      const aim = (await screenPos(page, me.x + 5 * Math.cos(preQ.shown + Math.PI), me.y + 5 * Math.sin(preQ.shown + Math.PI)))!;
      await page.mouse.move(aim.x, aim.y);
      await page.keyboard.press('q');
    }
    await expect.poll(async () => (await abilitySlots(page)).find((x) => x.slot === 'Q')?.cooldownFrac, { timeout: 5_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(600);
    const after = (await samples()).filter((r) => r.t > preQ.t);
    // The dash is not observable directly; she was idle, so the first frame she has moved at all is the dash's first frame.
    const moving = after.find((r) => Math.hypot(r.x - preQ.x, r.y - preQ.y) > FIRST_MOVE_U);
    expect(moving, 'the dash moved the hero').toBeDefined();
    expect(arc(moving!.target, preQ.shown), 'the dash heads away from her previous facing').toBeGreaterThan(MAX_FRAME_TURN / 2);
    expect(arc(moving!.shown, moving!.target), 'shown yaw already faces the dash on its first moved frame').toBeLessThan(DASH_SNAP_RAD);
  });
});

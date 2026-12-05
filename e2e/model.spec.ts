import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_BLEND, DEFAULT_TURN_TIME, blendFor, visualDef } from '@arena/shared';
import { abilitySlots, debugSend, drawCalls, heroStats, joinAndWait, ownDead, ownPosition, screenPos, units, unitAnim, waitSkinned, type UnitAnim, type UnitInfo, type UnitYaw, type Vec2 } from './helpers';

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
/** M8.3: the idle role must show within this many frames of the last frame she moved; the dead blend's length comes from data. */
const STOP_IDLE_FRAMES = 2;
const INNAE_VISUAL = visualDef('c1_innae');
const BLEND_SECONDS = INNAE_VISUAL?.kind === 'skinned' ? blendFor(INNAE_VISUAL, INNAE_VISUAL.clips.idle).seconds : DEFAULT_BLEND.seconds;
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
    await page.setViewportSize({ width: 1280, height: 1150 }); // tall, so the whole panel (blend sliders and readouts) is in the screenshots
    await page.goto('/dev/models.html');
    await expect(page.getByTestId('gallery-visual')).toHaveValue('c1_innae');
    await expect(page.locator('body[data-gallery-ready="c1_innae"]')).toBeAttached({ timeout: 15_000 });
    for (const id of ['idle', 'run', 'hit', 'death', 'victory']) await expect(page.getByTestId(`gallery-role:${id}`)).toBeVisible();
    await expect(page.getByTestId('gallery-role:walk')).toHaveCount(0); // M8.1: Innae has no walk role, `run` is the Walking clip
    await expect(page.getByTestId('gallery-role:attack:0')).toBeVisible();
    await expect(page.getByTestId('gallery-role:attack:1')).toBeVisible();
    for (const k of ['Q', 'W', 'R']) await expect(page.getByTestId(`gallery-action:cast.${k}`)).toBeVisible();
    await expect(page.getByTestId('gallery-action:cast.E')).toHaveCount(0); // M8.2: E has no cast clip
    await expect(page.getByTestId('gallery-action:attack.empowered')).toBeVisible(); // its empowered swing is an attack style
    await page.getByTestId('gallery-role:attack:1').click();
    await expect(page.locator('body')).toHaveAttribute('data-gallery-playing', 'role:attack:1');
    await expect(page.getByTestId('gallery-hit-marker')).toBeVisible();
    await expect(page.getByTestId('gallery-info')).toContainText('Left_Hook_from_Guard');
    await page.screenshot({ path: '.superpowers/sdd/2026-12-03-m8-innae-model/screens/gallery.png' });

    // M8.2: clip-time readout, pause/step, the neutral-time marks, and the stop preview (walk, then "Stop now" ends in idle).
    await expect(page.getByTestId('gallery-time')).toContainText('clip time');
    await page.getByTestId('gallery-pause').click();
    const t0 = await page.getByTestId('gallery-time').textContent();
    await page.getByTestId('gallery-step-fwd').click();
    await expect.poll(() => page.getByTestId('gallery-time').textContent()).not.toBe(t0);
    await page.getByTestId('gallery-pause').click(); // resume
    await page.getByTestId('gallery-preview-walk').click();
    await expect(page.locator('body')).toHaveAttribute('data-gallery-playing', 'preview:walk');
    await expect(page.getByTestId('gallery-time')).toHaveAttribute('data-role', 'run');
    // M8.3: the dead-blend sliders and the copyable line; "Stop now" runs the real controller (walk, then idle through a blend).
    const secondsSlider = page.getByTestId('gallery-blend-seconds');
    const decaySlider = page.getByTestId('gallery-blend-decay');
    await expect(secondsSlider).toBeVisible();
    await expect(decaySlider).toBeVisible();
    await expect(page.getByTestId('gallery-blend-line')).toContainText(`blend: { seconds: ${BLEND_SECONDS}`);
    const setRange = (id: string, value: string) =>
      page.getByTestId(id).evaluate((e, v) => {
        (e as HTMLInputElement).value = v;
        e.dispatchEvent(new Event('input', { bubbles: true }));
      }, value);
    await setRange('gallery-blend-seconds', '0.5');
    await setRange('gallery-blend-decay', '0.12');
    await expect(page.getByTestId('gallery-blend-line')).toContainText('blend: { seconds: 0.5, decayHalfLife: 0.12 }');
    await expect(page.getByTestId('gallery-stop-state')).toContainText('dead blend');
    await page.getByTestId('gallery-stop-now').click();
    await expect(page.locator('body')).toHaveAttribute('data-gallery-playing', 'preview:stop');
    await expect(page.getByTestId('gallery-time')).toHaveAttribute('data-role', 'idle', { timeout: 3_000 });
    await page.screenshot({ path: '.superpowers/sdd/2026-12-05-m8-3-dead-blending/screens/gallery-stop-preview.png' });
    await expect(page.getByTestId('gallery-stop-state')).toHaveText('dead blend: -', { timeout: 3_000 });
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

/** M8.2: what the controller showed on one animation frame. */
interface Frame {
  t: number;
  role?: string | null;
  clip?: string | null;
  timeScale?: number | null;
  action?: string | null;
  actionClip?: string | null;
  actionTimeScale?: number | null;
  blending?: number | null;
  x: number;
  y: number;
}
/** Records every animation frame's controller state and position into `window.__frames`. */
async function recordFrames(page: Page, id: string): Promise<void> {
  await page.evaluate((unit) => {
    const w = window as unknown as { __frames?: unknown[]; __debug?: { unitAnim(id: string): Record<string, unknown> | null; predictedPosition(): { x: number; y: number } | null } };
    const rec = (w.__frames = []);
    const tick = (t: number): void => {
      const a = w.__debug?.unitAnim(unit);
      const p = w.__debug?.predictedPosition(); // the pose she is drawn at (the controller's speed comes from it), not the 20 Hz server state
      if (a && p) rec.push({ t, role: a.role, clip: a.clip, timeScale: a.timeScale, action: a.action, actionClip: a.actionClip, actionTimeScale: a.actionTimeScale, blending: a.blending, x: p.x, y: p.y });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, id);
}
const frames = (page: Page): Promise<Frame[]> => page.evaluate(() => ((window as unknown as { __frames?: unknown[] }).__frames ?? []).slice() as never);
/** The action shown, in order, with consecutive repeats merged (a null stands for "no action"). */
const actionRuns = (fs: Frame[]): { key: string | null; clip: string | null }[] => {
  const out: { key: string | null; clip: string | null }[] = [];
  for (const f of fs) {
    const key = f.action ?? null;
    if (out.length === 0 ? key !== null : out.at(-1)!.key !== key) out.push({ key, clip: f.actionClip ?? null });
  }
  return out;
};

/** Raises the team level to `level` with the debug level-up, skipping without debug mode. */
async function levelTo(page: Page, level: number): Promise<void> {
  await expect.poll(() => heroStats(page), { timeout: 5_000 }).not.toBeNull().catch(() => test.skip(true, SKIP_MSG));
  for (let i = 0; i < 40; i++) {
    if (((await heroStats(page))?.level ?? 0) >= level) return;
    await debugSend(page, 'debug:grantLevel');
    await page.waitForTimeout(120);
  }
  throw new Error(`could not reach team level ${level}`);
}

/** Presses an ability that needs no aim: its key on desktop, a tap on its button on mobile. */
async function pressAbility(page: Page, isMobile: boolean, slot: 'E' | 'R'): Promise<void> {
  if (isMobile) await page.getByTestId(`ability-${slot}`).tap();
  else await page.keyboard.press(slot.toLowerCase());
}
const cooldownOf = async (page: Page, slot: string): Promise<number | undefined> => (await abilitySlots(page)).find((x) => x.slot === slot)?.cooldownFrac;

test.describe('Innae M8.2 animation fixes', () => {
  test('Q plays Charged_Spell_Cast over the whole dash and, after a prior far order, she stands at the dash end', async ({ page, isMobile }, info) => {
    test.setTimeout(60_000);
    await joinAndWait(page, `?sandbox=1&hero=${INNAE}`);
    await waitSkinned(page, INNAE);
    const id = await ownId(page);
    await recordFrames(page, id);
    const dir = await roomyDir(page);
    if (!isMobile) {
      // A far right-click order that she would otherwise keep walking after the dash (the same direction as the dash).
      await walk(page, false, dir);
      await expect.poll(async () => (await anim(page))?.role, { timeout: 5_000 }).toBe('run');
    }
    const pre = (await ownPosition(page))!;
    const q = (await page.getByTestId('ability-Q').boundingBox())!;
    const qc = { x: q.x + q.width / 2, y: q.y + q.height / 2 };
    if (isMobile) {
      await touch(page, qc, { x: qc.x + 60 * dir, y: qc.y });
      await endTouch(page);
    } else {
      const aim = (await screenPos(page, pre.x + 5 * dir, pre.y))!;
      await page.mouse.move(aim.x, aim.y);
      await page.keyboard.press('q');
    }
    await expect.poll(() => cooldownOf(page, 'Q'), { timeout: 5_000, message: 'Q went on cooldown' }).toBeGreaterThan(0);
    // The cast clip shows, then ends with the dash.
    await expect.poll(async () => (await frames(page)).some((f) => f.action === 'cast.Q'), { timeout: 3_000 }).toBe(true);
    await expect.poll(async () => (await frames(page)).at(-1)?.action ?? null, { timeout: 3_000 }).toBeNull();
    const dashFrames = (await frames(page)).filter((f) => f.action === 'cast.Q');
    expect(dashFrames.every((f) => f.actionClip === 'Charged_Spell_Cast'), 'cast.Q plays Charged_Spell_Cast').toBe(true);
    const scale = Math.max(...dashFrames.map((f) => f.actionTimeScale ?? 0));
    expect(scale, 'the whole clip is fitted into the short dash (a speed-up, not the clip at its own speed)').toBeGreaterThan(3);
    // She stands at the dash end: no walk on to the old goal.
    await page.waitForTimeout(300);
    const end = (await ownPosition(page))!;
    await page.waitForTimeout(1_000);
    const later = (await ownPosition(page))!;
    expect(Math.hypot(later.x - end.x, later.y - end.y), 'she stood still after the dash').toBeLessThan(0.1);
    expect(Math.hypot(end.x - pre.x, end.y - pre.y), 'she dashed').toBeGreaterThan(1);
    expect((await anim(page))?.role, 'idle after standing at the dash end').toBe('idle');
    const lowest = Math.min(...dashFrames.map((f) => f.actionTimeScale ?? 0));
    const spanS = (dashFrames.at(-1)!.t - dashFrames[0]!.t) / 1000;
    console.log(`MEASURE ${info.project.name}: Q clip timeScale ${lowest.toFixed(2)} to ${scale.toFixed(2)} over ${spanS.toFixed(3)} s,${dashFrames.length} frames, dash ${Math.hypot(end.x - pre.x, end.y - pre.y).toFixed(2)} u, drawCalls ${await drawCalls(page)}`);
  });

  test('E plays no cast action; the next swing is attack.empowered (Charged_Slash), the following one a normal attack', async ({ page, isMobile }) => {
    test.setTimeout(60_000);
    await joinAndWait(page, `?sandbox=1&hero=${INNAE}`);
    await waitSkinned(page, INNAE);
    await recordFrames(page, await ownId(page));
    const post = await spawnPost(page);
    // E first (Flay lasts a few seconds), then engage the post: a post dies in a few swings, so the swing after E must be the first.
    await pressAbility(page, isMobile, 'E');
    await expect.poll(() => cooldownOf(page, 'E'), { timeout: 5_000, message: 'E went on cooldown' }).toBeGreaterThan(0);
    const at = (await screenPos(page, post.x, post.y))!;
    if (isMobile) await touch(page, at, null);
    else await page.mouse.click(at.x, at.y, { button: 'right' });
    // After the empowered swing, at least one normal swing.
    await expect
      .poll(
        async () => {
          const runs = actionRuns(await frames(page));
          const i = runs.findIndex((r) => r.key === 'attack.empowered');
          return i >= 0 && runs.slice(i + 1).some((r) => r.key === 'attack');
        },
        { timeout: 20_000, message: 'an empowered swing, then a normal one' },
      )
      .toBe(true)
      .catch(async (e: unknown) => {
        console.log(`E runs: ${JSON.stringify(actionRuns(await frames(page)))}`);
        throw e;
      });
    const runs = actionRuns(await frames(page));
    expect(runs.some((r) => r.key?.startsWith('cast') ?? false), 'E shows no cast action').toBe(false);
    const empowered = runs.filter((r) => r.key === 'attack.empowered');
    expect(empowered, 'exactly one empowered swing').toHaveLength(1);
    expect(empowered[0]!.clip).toBe('Charged_Slash');
  });

  test('R plays Skill_01', async ({ page, isMobile }) => {
    test.setTimeout(60_000);
    await joinAndWait(page, `?sandbox=1&hero=${INNAE}`);
    await waitSkinned(page, INNAE);
    await recordFrames(page, await ownId(page));
    await levelTo(page, 5);
    await pressAbility(page, isMobile, 'R');
    await expect.poll(() => cooldownOf(page, 'R'), { timeout: 5_000, message: 'R went on cooldown' }).toBeGreaterThan(0);
    await expect.poll(async () => (await frames(page)).some((f) => f.action === 'cast.R'), { timeout: 3_000 }).toBe(true);
    const r = (await frames(page)).filter((f) => f.action === 'cast.R');
    expect(r.every((f) => f.actionClip === 'Skill_01'), 'cast.R plays Skill_01').toBe(true);
  });

  test('M8.3 stopping: idle within 2 frames of the last moved frame, never Walking after, the dead blend ends within its seconds', async ({ page, isMobile }, info) => {
    test.setTimeout(60_000);
    await joinAndWait(page, `?sandbox=1&hero=${INNAE}`);
    await waitSkinned(page, INNAE);
    await recordFrames(page, await ownId(page));
    const stop = await walk(page, isMobile, await roomyDir(page));
    await expect.poll(async () => (await anim(page))?.clip, { timeout: 5_000 }).toBe(WALK_CLIP);
    await page.waitForTimeout(600);
    await stop();
    await expect.poll(async () => (await anim(page))?.role, { timeout: 8_000 }).toBe('idle');
    // The blend runs out: poll until the controller reports none.
    await expect.poll(async () => (await anim(page))?.blending, { timeout: 5_000, message: 'the dead blend ended' }).toBeNull();
    const fs = await frames(page);
    // The last frame she moved (her drawn, predicted position; its tail creeps by < 1e-3 per frame), and the frame of the
    // final run -> idle switch (the stop; the walk's first frames may flicker through idle, those are not it).
    let lastMoved = 0;
    for (let i = 1; i < fs.length; i++) if (Math.hypot(fs[i]!.x - fs[i - 1]!.x, fs[i]!.y - fs[i - 1]!.y) > 1e-3) lastMoved = i;
    let sw = -1;
    for (let i = 1; i < fs.length; i++) if (fs[i]!.role === 'idle' && (fs[i - 1]!.role === 'run' || fs[i - 1]!.role === 'walk')) sw = i;
    expect(sw, 'a run -> idle switch was shown').toBeGreaterThan(0);
    // Idle may even come a frame before the last >1e-3 step: below the standing speed the creeping tail already counts as standing.
    const framesToIdle = sw - lastMoved;
    const sinceMovedMs = fs[sw]!.t - fs[lastMoved]!.t;
    expect(framesToIdle, `idle ${framesToIdle} frames (${sinceMovedMs.toFixed(0)} ms) after the last moved frame`).toBeLessThanOrEqual(STOP_IDLE_FRAMES);
    // Never Walking after that (the old clip stops at once; the pose eases through the blender, not the clip).
    for (const f of fs.slice(sw)) expect(f.clip, 'no Walking after the switch').not.toBe(WALK_CLIP);
    // The blend: shown (< 1) on the switch frame, then null within `seconds` + one frame; it also lasts about its seconds (no early cut).
    expect(fs[sw]!.blending != null && fs[sw]!.blending! < 1, 'a blend with progress < 1 on the switch frame').toBe(true);
    const end = fs.findIndex((f, i) => i > sw && f.blending == null);
    expect(end, 'the blend ended').toBeGreaterThan(sw);
    const durationMs = fs[end]!.t - fs[sw]!.t;
    const frameMs = fs[end]!.t - fs[end - 1]!.t;
    const switchFrameMs = fs[sw]!.t - fs[sw - 1]!.t;
    console.log(`MEASURE ${info.project.name} stop: idle ${framesToIdle} frame(s) / ${sinceMovedMs.toFixed(0)} ms after the last moved frame; blend ${durationMs.toFixed(0)} ms over ${end - sw} frames after the switch frame (data seconds ${BLEND_SECONDS})`);
    expect(durationMs, 'blend duration vs its seconds + 1 frame').toBeLessThanOrEqual(BLEND_SECONDS * 1000 + frameMs);
    expect(durationMs + switchFrameMs, 'the blend was not cut short').toBeGreaterThanOrEqual(BLEND_SECONDS * 1000 - frameMs);
  });

  test('M8.3 an attack ending and a cast each show a dead blend', async ({ page, isMobile }) => {
    test.setTimeout(60_000);
    await joinAndWait(page, `?sandbox=1&hero=${INNAE}`);
    await waitSkinned(page, INNAE);
    await recordFrames(page, await ownId(page));
    // Cast Q (a full-length dash while idle).
    const dir = await roomyDir(page);
    const pre = (await ownPosition(page))!;
    const q = (await page.getByTestId('ability-Q').boundingBox())!;
    const qc = { x: q.x + q.width / 2, y: q.y + q.height / 2 };
    if (isMobile) {
      await touch(page, qc, { x: qc.x + 60 * dir, y: qc.y });
      await endTouch(page);
    } else {
      const aim = (await screenPos(page, pre.x + 5 * dir, pre.y))!;
      await page.mouse.move(aim.x, aim.y);
      await page.keyboard.press('q');
    }
    await expect.poll(() => cooldownOf(page, 'Q'), { timeout: 5_000, message: 'Q went on cooldown' }).toBeGreaterThan(0);
    await expect.poll(async () => blendingAfter(await frames(page), 'cast.Q'), { timeout: 3_000, message: 'a blend was shown from the cast on' }).toBe(true);
    // Attack: swings on a post; after the swing the controller blends back.
    const post = await spawnPost(page);
    const at = (await screenPos(page, post.x, post.y))!;
    if (isMobile) await touch(page, at, null);
    else await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect.poll(async () => blendingAfter(await frames(page), 'attack'), { timeout: 10_000, message: 'a blend was shown from the attack on' }).toBe(true);
  });
});

/** True when some frame at or after the first frame showing action `key` has a dead blend running. */
function blendingAfter(fs: Frame[], key: string): boolean {
  const i = fs.findIndex((f) => f.action === key);
  return i >= 0 && fs.slice(i).some((f) => f.blending != null);
}

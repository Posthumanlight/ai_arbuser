import {
  AmbientLight,
  AnimationMixer,
  ArrowHelper,
  AxesHelper,
  Color,
  DirectionalLight,
  GridHelper,
  LoopRepeat,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
  type AnimationAction,
} from 'three';
import { UNIT_DEFS, blendFor, type BlendParams, type SkinnedVisual } from '@arena/shared';
import { AnimationController, groundTimeScale, instantiate, loadUnitModel, naturalGroundSpeed, type AnimInput, type UnitModel, type UnitModelTemplate } from '@arena/visuals';
import { GALLERY_STEP_SECONDS, advanceWindow, blendLine, crossedHit, galleryEntries, playWindow, skinnedVisuals, stepWindow, withBlendOverride, type GalleryEntry } from './galleryModel';

/**
 * Dev-only model gallery (serve mode only, apps/client/dev/models.html; not part of `vite build`). Plays every clip
 * role and action of every skinned visual straight from its data row, with a timeScale slider, the clip's range and
 * hitTime on a scrubber, and axes showing the sim facing (+x, red arrow) so `yawOffset` can be checked by eye:
 * the model must look along the arrow. Tune hitTime / range / yawOffset / scale in packages/shared/src/data/visuals.
 */

const HOLD_AT_END_SECONDS = 0.4;
const ARROW_LENGTH = 1.6;
/** "Stop now" with no walk running first walks this long (preview seconds), so there is a stride to stop. */
const STOP_WARMUP_SECONDS = 0.7;

const view = document.getElementById('view')!;
const panel = document.getElementById('panel')!;

const renderer = new WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
view.appendChild(renderer.domElement);
const scene = new Scene();
scene.background = new Color(0x1b1d22);
scene.add(new AmbientLight(0xffffff, 1.6));
const sun = new DirectionalLight(0xffffff, 2);
sun.position.set(3, 6, 4);
scene.add(sun);
scene.add(new GridHelper(8, 16, 0x555b68, 0x333843));
scene.add(new AxesHelper(1));
// The sim facing at angle 0 is +x (renderer maps sim (x, y) to three (x, 0, y)): the model must look along this arrow.
scene.add(new ArrowHelper(new Vector3(1, 0, 0), new Vector3(0, 0.02, 0), ARROW_LENGTH, 0xff4d4d, 0.3, 0.18));
const camera = new PerspectiveCamera(40, 1, 0.1, 100);

let model: UnitModel | null = null;
let mixer: AnimationMixer | null = null;
let action: AnimationAction | null = null;
let current: { entry: GalleryEntry; window: [number, number]; hold: number } | null = null;
let timeScale = 1;
let fullClip = false;
let cameraYaw = 0.6;
let visual: SkinnedVisual | null = null;
let paused = false;
/**
 * The stop preview: the real AnimationController walking (speed > 0) and, after "Stop now", stopping (speed 0): it
 * switches to idle in that frame and dead-blends into it exactly as in game (the blend lives in the controller).
 */
let preview: { ctl: AnimationController; moving: boolean; clip: string; stopIn: number | null } | null = null;
/** The sliders' values (M8.3): they override the visual's blend (and its clips') for the preview, live, through `withBlendOverride`. */
let blendParams: BlendParams = { seconds: 0, decayHalfLife: 0 };
/** `?count=N` shows N copies in a grid (all running), to measure draw calls and fps of a crowd of one skinned visual. */
const COUNT = Math.max(1, Math.min(48, Number(new URLSearchParams(location.search).get('count')) || 1));
/**
 * `?ctl=1` drives each crowd member with a real AnimationController (own dead blender) that alternates walking and
 * standing every CROWD_CYCLE_SECONDS, so the dead-blend cost per unit shows in `__galleryStats`: `ctlMs` is the animation time per frame of
 * the whole crowd (controllers, or bare mixers without `?ctl=1`), `blending` how many members are mid-blend.
 */
const CROWD_CONTROLLERS = new URLSearchParams(location.search).get('ctl') === '1';
const CROWD_CYCLE_SECONDS = 0.8;
const crowd: { model: UnitModel; mixer: AnimationMixer; ctl: AnimationController | null }[] = [];
let ctlMsSum = 0;
let ctlFrames = 0;
let ctlMsAvg = 0;
let crowdClock = 0;
let frames = 0;
let framesSince = performance.now();
let fpsNow = 0;
(window as unknown as { __galleryStats: () => unknown }).__galleryStats = () => ({ models: crowd.length + (model ? 1 : 0), calls: renderer.info.render.calls, fps: fpsNow, ctlMs: ctlMsAvg, blending: crowd.filter((c) => c.ctl?.debug.blending != null).length });

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.textContent = text;
  return e;
}

const info = el('div', { id: 'info', 'data-testid': 'gallery-info' });
const loco = el('div', { id: 'loco', 'data-testid': 'gallery-locomotion' });
const clockTime = el('div', { id: 'clocktime', 'data-testid': 'gallery-time' });
const stopState = el('div', { id: 'stopstate', 'data-testid': 'gallery-stop-state' });
const blendLineEl = el('pre', { id: 'blendline', 'data-testid': 'gallery-blend-line' });
const scrub = el('div', { id: 'scrub' });
const rangeBand = el('div', { class: 'range' });
const hitMark = el('div', { class: 'hit', 'data-testid': 'gallery-hit-marker' });
const head = el('div', { class: 'head' });
scrub.append(rangeBand, hitMark, head);

function setVisual(def: SkinnedVisual): void {
  dropPreview();
  visual = def;
  blendParams = { ...blendFor(def, undefined) };
  panel.replaceChildren();
  panel.append(el('h1', {}, 'Model gallery (dev)'));
  const select = el('select', { 'data-testid': 'gallery-visual' });
  for (const v of skinnedVisuals()) select.append(el('option', { value: v.id }, v.id));
  select.value = def.id;
  select.onchange = () => {
    const next = skinnedVisuals().find((v) => v.id === select.value);
    if (next) setVisual(next);
  };
  panel.append(select);

  const entries = galleryEntries(def);
  const buttons = new Map<string, HTMLButtonElement>();
  for (const [group, prefix] of [['Clip roles', 'role:'], ['Actions', 'action:']] as const) {
    panel.append(el('h2', {}, group));
    const row = el('div', { class: 'row' });
    for (const e of entries.filter((x) => x.id.startsWith(prefix))) {
      const b = el('button', { 'data-testid': `gallery-${e.id}`, type: 'button' }, e.label);
      b.onclick = () => {
        for (const o of buttons.values()) o.classList.remove('on');
        b.classList.add('on');
        play(e);
      };
      buttons.set(e.id, b);
      row.append(b);
    }
    panel.append(row);
  }

  panel.append(el('h2', {}, 'Playback'));
  const speedLabel = el('label', { class: 'opt' }, 'timeScale');
  const slider = el('input', { type: 'range', min: '0.1', max: '3', step: '0.05', value: String(timeScale), 'data-testid': 'gallery-timescale' });
  const speedText = el('span', {}, timeScale.toFixed(2));
  slider.oninput = () => {
    timeScale = Number(slider.value);
    speedText.textContent = timeScale.toFixed(2);
    if (action) action.timeScale = timeScale;
  };
  speedLabel.append(slider, speedText);
  const fullLabel = el('label', { class: 'opt' });
  const full = el('input', { type: 'checkbox' });
  full.onchange = () => {
    fullClip = full.checked;
    if (current) play(current.entry);
  };
  fullLabel.append(full, document.createTextNode('ignore range (whole clip)'));
  const yawLabel = el('label', { class: 'opt' }, 'view yaw');
  const yaw = el('input', { type: 'range', min: '-3.14', max: '3.14', step: '0.05', value: String(cameraYaw) });
  yaw.oninput = () => (cameraYaw = Number(yaw.value));
  yawLabel.append(yaw);
  const transport = el('div', { class: 'row' });
  const mk = (label: string, testid: string, onclick: () => void): HTMLButtonElement => {
    const b = el('button', { type: 'button', 'data-testid': testid }, label);
    b.onclick = onclick;
    transport.append(b);
    return b;
  };
  const pauseBtn = mk(paused ? 'Resume' : 'Pause', 'gallery-pause', () => {
    paused = !paused;
    pauseBtn.textContent = paused ? 'Resume' : 'Pause';
  });
  mk('-1 frame', 'gallery-step-back', () => stepBy(-GALLERY_STEP_SECONDS));
  mk('+1 frame', 'gallery-step-fwd', () => stepBy(GALLERY_STEP_SECONDS));
  mk('Walk (controller)', 'gallery-preview-walk', () => startPreview(true));
  mk('Stop now', 'gallery-stop-now', () => startPreview(false));
  const blendBox = el('div', { class: 'row' });
  const slideBlend = (label: string, testid: string, key: keyof BlendParams, min: string, max: string): HTMLElement => {
    const wrap = el('label', { class: 'opt' }, label);
    const input = el('input', { type: 'range', min, max, step: '0.01', value: String(blendParams[key]), 'data-testid': testid });
    const text = el('span', {}, blendParams[key].toFixed(2));
    input.oninput = () => {
      blendParams = { ...blendParams, [key]: Number(input.value) };
      text.textContent = Number(input.value).toFixed(2);
      blendLineEl.textContent = blendLine(blendParams);
    };
    wrap.append(input, text);
    return wrap;
  };
  blendBox.append(slideBlend('blend seconds', 'gallery-blend-seconds', 'seconds', '0.05', '1'), slideBlend('decay half-life', 'gallery-blend-decay', 'decayHalfLife', '0.01', '0.3'));
  blendLineEl.textContent = blendLine(blendParams);
  panel.append(
    speedLabel,
    fullLabel,
    yawLabel,
    transport,
    el('h2', {}, 'Dead blend (M8.3; sliders override this visual live, copy the line into its data)'),
    blendBox,
    blendLineEl,
    el('h2', {}, 'Clip time (blue = range, yellow = hitTime)'),
    clockTime,
    scrub,
    stopState,
    info, el('h2', {}, 'Locomotion (measured stride)'), loco);
  loco.textContent = '';

  void loadModel(def);
}

async function loadModel(def: SkinnedVisual): Promise<void> {
  info.textContent = `loading ${def.model} ...`;
  const template = await loadUnitModel(def, `${import.meta.env.BASE_URL}${def.model}`);
  if (visual !== def) return;
  if (model) {
    scene.remove(model.root);
    model.dispose();
  }
  action = null;
  current = null;
  dropPreview();
  model = instantiate(template);
  scene.add(model.root);
  mixer = new AnimationMixer(model.root);
  for (const c of crowd.splice(0)) {
    c.ctl?.dispose();
    scene.remove(c.model.root);
    c.model.dispose();
  }
  const run = template.clips.get(def.clips.run?.clip ?? '');
  for (let i = 1; i < COUNT && run; i++) {
    const m = instantiate(template);
    m.root.position.set((i % 6) * 1.4 - 3.5, 0, -Math.floor(i / 6) * 1.4 - 1.4);
    const mx = new AnimationMixer(m.root);
    const ctl = CROWD_CONTROLLERS ? new AnimationController(m, def, mx) : null;
    if (!ctl) mx.clipAction(run).play();
    scene.add(m.root);
    crowd.push({ model: m, mixer: mx, ctl });
  }
  info.textContent = `${def.id}: scale ${def.scale}, yawOffset ${def.yawOffset.toFixed(3)} rad, height ${template.height.toFixed(2)} u\nClips in GLB: ${[...template.clips.keys()].join(', ')}`;
  loco.textContent = locomotionReport(def, template);
  document.body.dataset.galleryReady = def.id;
  const first = galleryEntries(def)[0];
  if (first) panel.querySelector<HTMLButtonElement>(`[data-testid="gallery-${first.id}"]`)?.click();
}

/**
 * For each locomotion role (run/walk): the clip's natural ground speed measured off the feet (`measureStrideSpeed`), the
 * data `speed` it is played against, and the resulting timeScale at the move speed of the hero that wears this visual
 * (`groundTimeScale`, the exact function `decide` uses). Without such a hero, only the formula shows.
 */
function locomotionReport(def: SkinnedVisual, template: UnitModelTemplate): string {
  const moveSpeed = UNIT_DEFS.find((u) => u.visual === def.id)?.stats.base.moveSpeed;
  const lines: string[] = [moveSpeed === undefined ? 'no unit wears this visual: timeScale = min(speed / natural, maxTimeScale)' : `move speed ${moveSpeed} u/s`];
  for (const role of ['run', 'walk'] as const) {
    const meta = def.clips[role];
    if (!meta) continue;
    const clip = template.clips.get(meta.clip);
    const natural = clip ? naturalGroundSpeed(def, template.scene, clip) : null;
    let line = `${role}: ${meta.clip}  measured ${natural === null ? 'n/a' : `${natural.toFixed(2)} u/s`}  data speed ${meta.speed ?? '-'}`;
    if (moveSpeed !== undefined && meta.speed !== undefined && meta.speed > 0) {
      const raw = moveSpeed / meta.speed;
      const capped = groundTimeScale(role, meta, moveSpeed);
      line += `  timeScale at ${moveSpeed}: ${capped.toFixed(2)}${capped < raw ? ` (capped from ${raw.toFixed(2)})` : ''}`;
    }
    lines.push(line);
  }
  return lines.join('\n');
}

/** The visual's locomotion meta (run, else walk): what the stop preview walks with. */
function locomotionMeta(def: SkinnedVisual) {
  return def.clips.run ?? def.clips.walk;
}

function previewInput(moving: boolean): AnimInput {
  const meta = visual ? locomotionMeta(visual) : undefined;
  const speed = moving ? (meta?.speed ?? 1) * timeScale : 0;
  return { nowTick: 0, speed, moveSpeed: meta?.speed ?? 1, dead: false, action: null, dash: null, hurt: false };
}

/** Starts (or switches) the real-controller preview: walking, or stopping from a walk (idle at once, dead-blended). */
function startPreview(moving: boolean): void {
  if (!model || !mixer || !visual) return;
  const meta = locomotionMeta(visual);
  if (!meta) return;
  for (const b of panel.querySelectorAll('button.on')) b.classList.remove('on'); // no clip button stays lit while the preview runs
  if (!preview) {
    mixer.stopAllAction();
    preview = { ctl: new AnimationController(model, withBlendOverride(visual, () => blendParams), mixer), moving: true, clip: meta.clip, stopIn: moving ? null : STOP_WARMUP_SECONDS };
    current = null;
    action = null;
  } else if (moving) {
    preview.moving = true;
    preview.stopIn = null;
  } else if (preview.moving) {
    preview.moving = false;
    preview.stopIn = null;
  }
  document.body.dataset.galleryPlaying = moving ? 'preview:walk' : 'preview:stop';
}

/** One preview frame through the controller; the readout shows the walk's clip time and what the controller is playing. */
function stepPreview(dt: number): void {
  if (!preview) return;
  if (preview.stopIn !== null && (preview.stopIn -= dt) <= 0) {
    preview.moving = false;
    preview.stopIn = null;
  }
  preview.ctl.update(previewInput(preview.moving), dt);
  const clip = model?.template.clips.get(preview.clip);
  const a = clip && mixer ? mixer.clipAction(clip) : null;
  const dur = clip?.duration ?? 1;
  if (a) head.style.left = `${((a.time % dur) / dur) * 100}%`;
  const d = preview.ctl.debug;
  clockTime.textContent = `controller: ${d.role ?? '-'} (${d.clip ?? '-'})  walk clip time ${a ? (a.time % dur).toFixed(3) : '-'} / ${dur.toFixed(3)} s`;
  clockTime.dataset.role = d.role ?? '';
  stopState.textContent = `dead blend: ${d.blending === null ? '-' : `${Math.round(d.blending * 100)} %`}`;
}

/** Disposes the preview controller (mid-blend too) and forgets it; the next preview or clip starts clean. */
function dropPreview(): void {
  preview?.ctl.dispose();
  preview = null;
}

/** Pause + step: one frame of clip time (or of the preview) either way. */
function stepBy(delta: number): void {
  paused = true;
  if (preview) {
    if (delta > 0) stepPreview(delta);
    return;
  }
  if (!action || !current || !mixer) return;
  action.time = stepWindow(action.time, delta, current.window, current.entry.loop);
  showClock();
  mixer.update(0);
}

function showClock(): void {
  if (!action) return;
  const dur = action.getClip().duration;
  clockTime.textContent = `clip time ${action.time.toFixed(3)} / ${dur.toFixed(3)} s`;
  head.style.left = `${(action.time / dur) * 100}%`;
}

function play(entry: GalleryEntry): void {
  if (!model || !mixer) return;
  const clip = model.template.clips.get(entry.clip);
  if (!clip) {
    info.textContent = `clip "${entry.clip}" is not in the GLB`;
    return;
  }
  dropPreview();
  mixer.stopAllAction();
  stopState.textContent = '';
  action = mixer.clipAction(clip);
  const win = fullClip ? playWindow(undefined, clip.duration) : playWindow(entry.range, clip.duration);
  action.reset();
  action.setLoop(LoopRepeat, Infinity); // time is driven by hand in `frame` (advanceWindow + mixer.update(0)); three must never advance or wrap it
  action.timeScale = timeScale;
  action.time = win[0];
  action.play();
  current = { entry, window: win, hold: 0 };
  document.body.dataset.galleryPlaying = entry.id;
  const pct = (t: number): string => `${(t / clip.duration) * 100}%`;
  rangeBand.style.left = pct(win[0]);
  rangeBand.style.width = `${((win[1] - win[0]) / clip.duration) * 100}%`;
  hitMark.style.display = entry.hitTime === undefined ? 'none' : 'block';
  if (entry.hitTime !== undefined) hitMark.style.left = pct(entry.hitTime);
  info.dataset.clip = clip.name;
  info.textContent =
    `${entry.id}\nclip ${entry.clip}  (${clip.duration.toFixed(2)} s)\nwindow ${win[0].toFixed(2)} .. ${win[1].toFixed(2)} s\n` +
    `loop ${entry.loop}  fit ${entry.fit ?? '-'}  layer ${entry.layer ?? '-'}  keepRoot ${entry.keepRoot}\n` +
    `hitTime ${entry.hitTime ?? '-'}  speed ${entry.speed ?? '-'}\n(timeScale here is raw; in game, fit/speed rescale it)`;
}

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (preview) {
    if (!paused) stepPreview(dt);
  } else if (mixer && action && current && model) {
    const [start] = current.window;
    if (current.hold > 0) {
      current.hold -= dt;
      if (current.hold <= 0) {
        action.time = start;
        action.paused = false;
      }
    } else if (!paused) {
      const before = action.time;
      const step = advanceWindow(before, dt, timeScale, current.window, current.entry.loop);
      action.time = step.time;
      if (step.ended) {
        action.paused = true;
        current.hold = HOLD_AT_END_SECONDS;
      }
      hitMark.classList.toggle('flash', crossedHit(before, step.unwrapped, current.entry.hitTime));
    }
    showClock();
    mixer.update(0);
  }
  crowdClock += dt;
  const t0 = performance.now();
  for (const c of crowd) {
    if (c.ctl && visual) {
      const meta = locomotionMeta(visual);
      const walking = Math.floor(crowdClock / CROWD_CYCLE_SECONDS) % 2 === 0;
      c.ctl.update({ nowTick: 0, speed: walking ? (meta?.speed ?? 1) : 0, moveSpeed: meta?.speed ?? 1, dead: false, action: null, dash: null, hurt: false }, dt);
    } else c.mixer.update(dt);
  }
  ctlMsSum += performance.now() - t0;
  ctlFrames++;
  frames++;
  if (now - framesSince >= 1000) {
    fpsNow = (frames * 1000) / (now - framesSince);
    ctlMsAvg = ctlFrames > 0 ? ctlMsSum / ctlFrames : 0;
    ctlMsSum = 0;
    ctlFrames = 0;
    frames = 0;
    framesSince = now;
  }
  const w = view.clientWidth;
  const h = view.clientHeight;
  if (renderer.domElement.width !== Math.floor(w * renderer.getPixelRatio()) || renderer.domElement.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
  }
  const r = 4.2;
  camera.position.set(Math.sin(cameraYaw) * r, 2.2, Math.cos(cameraYaw) * r);
  camera.lookAt(0, 0.85, 0);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

const first = skinnedVisuals()[0];
if (first) setVisual(first);
else panel.textContent = 'No skinned visuals in VISUAL_DEFS.';
requestAnimationFrame(frame);

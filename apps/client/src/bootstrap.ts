import { Vector3, WebGLRenderer } from 'three';
import { Callbacks, type RoomClock } from '@colyseus/sdk';
import {
  ABILITY_DEFS,
  ARENA_MAP,
  DEBUG_MSG,
  GAME_MSG,
  HERO_DEFS,
  LOBBY_MSG,
  MATCH_MAP,
  NavGrid,
  SERVER_MSG,
  TICK_RATE,
  SYNCED_COMPONENTS,
  CASTABLE_SLOTS,
  evaluateScalar,
  slotField,
  type AbilityCooldownsData,
  type AbilityDef,
  type HeroStatsData,
  type TeamId,
  type Vec2,
  type ZoneId,
} from '@arena/shared';
import { DebugControls } from './debug/DebugControls';
import { DebugOverlay } from './debug/DebugOverlay';
import { DebugViz, type VizPayload } from './debug/DebugViz';
import { StatControls } from './debug/StatControls';
import { StatPanel } from './debug/StatPanel';
import { TrafficMeter } from './debug/trafficMeter';
import { attachMoveControls } from './input/moveControls';
import { pickUnit } from './input/pickUnit';
import { AbilityBar } from './hud/abilities/abilityBar';
import { slotView } from './hud/abilities/slotModel';
import { RespawnBanner } from './hud/RespawnBanner';
import { mountHud } from './hud/mountHud';
import { createHudStore } from './hud/store';
import { SHOP_REJECTION_TEXT } from './hud/theme';
import { activeTeamsOf, lobbyView, type LobbyState } from './hud/lobby/lobbyModel';
import { matchView } from './hud/match/matchModel';
import { AimIndicator } from './render/AimIndicator';
import { ProjectileInstances } from './render/ProjectileInstances';
import { CastSender } from './net/CastSender';
import { createMirrorTargetEnv, mirrorPhasing, mirrorTargetable } from './net/mirrorTargetEnv';
import { bindMirror } from './net/bindMirror';
import { createClientEnv } from './net/clientEnv';
import { joinMatch } from './net/NetClient';
import { Prediction } from './net/Prediction';
import { isUnitEntity, StateMirror, type MirrorEntity } from './net/StateMirror';
import { CameraRig } from './render/CameraRig';
import { ClickMarker } from './render/ClickMarker';
import { createScene } from './render/createScene';
import { simToWorld } from './render/coords';
import { barFill } from './render/barMath';
import { ResourceBars } from './render/ResourceBars';
import { loadUnitModel } from '@arena/visuals';
import { AnimInputs, animTicks, type AnimTicks } from './render/animInputs';
import { PoseEventTracker } from './render/poseEvents';
import { UNTARGETABLE_OPACITY } from './render/bodyViews';
import type { UnitStyle } from './render/RingBatch';
import { createUnitViews, type UnitAnimDebug } from './render/viewFactory';
import { createModelWarmer } from './render/warmUnitModel';

const INTERP_DELAY_MS = 100;
const MAX_DPR = 2;
const UNIT_CAPACITY = 64; // the instanced unit views double this when exceeded
/** The Preact HUD reads the mirror at most this often (client.md: ≤ 10 Hz). */
const HUD_REFRESH_MS = 100;

declare global {
  interface Window {
    __debug?: {
      /** Server (authoritative) position of the own unit. */
      ownPosition(): Vec2 | null;
      /** Rendered, client-predicted position of the own unit. */
      predictedPosition(): Vec2 | null;
      entityCount(): number;
      connected(): boolean;
      drawCalls(): number;
      /** Latest `debug:heroStats` for the own hero (dev stat panel data). */
      heroStats(): HeroStatsData | null;
      /** Own hero hp and synced max hp. */
      ownHealth(): { hp: number; maxHp: number } | null;
      /** Every mirrored unit: id, def, hp and latest server position. */
      units(): { id: string; defId: string; team: string; hp: number; x: number; y: number }[];
      /** Own Q slot cooldown from the synced `abilityCooldowns` (readyAt/startedAt ticks) and the mirror tick; null before the hero exists. */
      qCooldown(): { readyAt: number; startedAt: number; tick: number } | null;
      /** The ability bar model per castable slot (id, lock, cooldown fraction, aim kind), as the buttons show it. */
      abilitySlots(): { slot: string; id: string | null; locked: boolean; cooldownFrac: number; kind: string }[];
      /** Own synced `ccFlags.targetable` / `phasing` (absent flags: targetable and solid); null before the hero exists. */
      ownFlags(): { targetable: boolean; phasing: boolean } | null;
      /** Client pixel position of a sim point (for driving clicks in e2e), null if off-camera. */
      screenPos(x: number, y: number): Vec2 | null;
      ownDead(): boolean;
      projectileCount(): number;
      teamXp(): number;
      /** Own hero gold and inventory slots (null = empty), as the HUD shows them. */
      gold(): number;
      slots(): (string | null)[];
      /** The match HUD model: phase, round, standings, placings. */
      match(): { phase: string; round: number; standings: { team: string; total: number; outcome: string; alive: number; mine: boolean }[]; placings: string[] | null };
      /** Sends a debug message (server ignores it unless ARENA_DEBUG). */
      send(type: string, message: unknown): void;
      /** A unit's body: placeholder or skinned, and for a skinned one its current clip role and action; null for an unknown id. */
      unitAnim(id: string): UnitAnimDebug | null;
      /** A unit's drawn (smoothed) and target facing in radians; null for an unknown id. */
      unitYaw(id: string): { shown: number; target: number } | null;
    };
  }
}

/** Client composition root (client.md): renderer, input, net, mirror, views. */
export async function bootstrap(container: HTMLElement): Promise<void> {
  // Room mode: a real match (lobby, 4 team arenas) by default; `?sandbox=1` is free play on the single arena.
  const params = new URLSearchParams(location.search);
  const sandbox = params.get('sandbox') === '1';
  // Dev: `?hero=unit.innae` picks the sandbox hero (an unknown id plays the default). Match rooms pick in the lobby.
  const sandboxHero = sandbox ? (params.get('hero') ?? undefined) : undefined;
  const map = sandbox ? ARENA_MAP : MATCH_MAP;
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_DPR));
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);

  const scene = createScene(map);
  const rig = new CameraRig(container.clientWidth / Math.max(1, container.clientHeight));
  const marker = new ClickMarker(scene);
  const overlay = new DebugOverlay(container);
  let status = 'connecting…';

  window.addEventListener('resize', () => {
    renderer.setSize(container.clientWidth, container.clientHeight);
    rig.setAspect(container.clientWidth / Math.max(1, container.clientHeight));
  });

  const mirror = new StateMirror();
  // Unit views: rings + a placeholder or skinned body per visual; skinned models load lazily from the served path.
  const units = createUnitViews(scene, UNIT_CAPACITY, {
    load: (def) => loadUnitModel(def, `${import.meta.env.BASE_URL}${def.model}`),
    warm: createModelWarmer(renderer, rig.camera, scene),
  });
  // The roster's skinned models load and warm up while the client connects, not in the middle of play.
  units.preload(HERO_DEFS.map((h) => h.visual));
  const anims = new AnimInputs();
  const poseEvents = new PoseEventTracker();
  const ticks: AnimTicks = { own: 0, remote: 0 };
  // WebGL context loss (mobile tab switches): skinned bodies are freed and rebuilt from the cached templates.
  renderer.domElement.addEventListener('webglcontextlost', () => units.contextLost());
  renderer.domElement.addEventListener('webglcontextrestored', () => units.contextRestored());
  const bars = new ResourceBars(scene, UNIT_CAPACITY);
  /** Mirror id of the match singleton (synced team progress); null until it arrives. */
  /** The own team's TeamProgress (looked up each time: team entities may arrive before the own hero). */
  const ownProgress = (): Record<string, unknown> | undefined => {
    const team = (mirror.ownEntity(sessionId)?.components.team as { team?: string } | undefined)?.team;
    for (const me of mirror.entities.values()) {
      const p = me.components.teamProgress as { team?: string } | undefined;
      if (p && p.team === team) return p as Record<string, unknown>;
    }
    return undefined;
  };
  const pendingAdds: string[] = [];
  const styles = new Map<string, UnitStyle>();
  let sessionId = '';
  let prediction: Prediction | null = null;
  let clock: RoomClock | null = null;
  const env = createClientEnv(mirror, map);
  const nav = new NavGrid(map);
  const traffic = new TrafficMeter();
  let movementMs = 0;
  let heroStats: HeroStatsData | null = null;
  const viz = import.meta.env.DEV ? new DebugViz(scene) : null;

  let castSender: CastSender | null = null;
  /** Dev builds: sends a debug message once joined (the server ignores it without ARENA_DEBUG). */
  let debugSend: ((type: string, message: unknown) => void) | null = null;
  const targetEnv = createMirrorTargetEnv(mirror, map);
  const ownTeam = (): string => (mirror.ownEntity(sessionId)?.components.team as { team?: string } | undefined)?.team ?? 'team1';
  const ownCooldowns = (): Partial<AbilityCooldownsData> | undefined => mirror.ownEntity(sessionId)?.components.abilityCooldowns as Partial<AbilityCooldownsData> | undefined;
  const abilityById = (id: string): AbilityDef | undefined => ABILITY_DEFS.find((a) => a.id === id);
  const teamLevel = (): number => (ownProgress() as { level?: number } | undefined)?.level ?? 1;
  /** The rendered (predicted) own hero, for casting from where the player sees it. */
  const ownHero = (): { self: number; team: TeamId; zone: ZoneId; x: number; y: number; facing: number } | null => {
    const own = mirror.ownEntity(sessionId);
    const p = prediction?.ownPose() ?? (own?.components.position as Vec2 | undefined);
    if (!own || !p) return null;
    return { self: own.eid, team: ownTeam() as TeamId, zone: ((own.components.zone as { zone?: ZoneId } | undefined)?.zone ?? 'arena') as ZoneId, x: p.x, y: p.y, facing: prediction?.ownFacing() ?? 0 };
  };

  // The ability bar: one touch button per castable slot (arc, bottom-right), aim per targeting kind, the
  // ground aim feedback, and the desktop Q/W/E/R smart-cast keys (wired below by moveControls).
  const aim = new AimIndicator(scene);
  const abilityBar = new AbilityBar(
    container,
    {
      hero: ownHero,
      cooldowns: ownCooldowns,
      ability: abilityById,
      level: teamLevel,
      tick: () => mirror.tick,
      alive: () => mirror.ownEntity(sessionId)?.components.dead === undefined,
      affordable: (def) => {
        if (!def.cost) return true;
        const cost = evaluateScalar(def.cost.amount, teamLevel(), () => 0);
        const res = mirror.ownEntity(sessionId)?.components.heroResource as { id?: string; cur?: number } | undefined;
        return cost <= 0 || (res?.id === def.cost.resource && (res.cur ?? 0) >= cost);
      },
    },
    targetEnv,
    aim,
    (slot, x, y) => castSender?.cast(slot, x, y),
  );

  // Desktop: right-click move / attack, A + click attack-move, Q/W/E/R at the cursor. Mobile: joystick, tap-to-focus.
  attachMoveControls(
    renderer.domElement,
    () => rig.camera,
    {
      setStick: (dx, dy) => prediction?.sender.setStick(dx, dy),
      click: (x, y) => prediction?.sender.click(x, y),
      attackUnit: (target) => prediction?.sender.attackUnit(target),
      attackMove: (x, y) => prediction?.sender.attackMove(x, y),
    },
    {
      onTarget: (at) => marker.show(simToWorld(at)),
      pick: (at) => {
        const id = pickUnit(mirror, at, ownTeam());
        return id === null ? null : Number(id);
      },
      cast: (slot, at) => abilityBar.castKey(slot, at),
    },
  );
  const projectiles = new ProjectileInstances(scene, 32);
  const respawnBanner = new RespawnBanner(container);

  // Preact HUD (shop, inventory, gold): a DOM overlay fed from the mirror at ≤ 10 Hz.
  const hudStore = createHudStore();
  const hudRoot = document.createElement('div');
  container.appendChild(hudRoot);
  /** Sends a gameplay message once joined. */
  let gameSend: ((type: string, message: unknown) => void) | null = null;
  mountHud(hudRoot, hudStore, {
    buy: (itemId) => gameSend?.(GAME_MSG.buy, { itemId }),
    sell: (slot) => gameSend?.(GAME_MSG.sell, { slot }),
    pick: (slot) => gameSend?.(LOBBY_MSG.pick, { slot }),
    hero: (heroId) => gameSend?.(LOBBY_MSG.hero, { heroId }),
    start: () => gameSend?.(LOBBY_MSG.start, {}),
    me: () => sessionId,
  });
  let lastHudRefresh = 0;

  if (import.meta.env.DEV) {
    window.__debug = {
      ownPosition: () => {
        const own = mirror.ownEntity(sessionId)?.components.position as Vec2 | undefined;
        return own ? { x: own.x, y: own.y } : null;
      },
      entityCount: () => mirror.unitCount(),
      predictedPosition: () => {
        const p = prediction?.ownPose();
        return p ? { x: p.x, y: p.y } : null;
      },
      connected: () => prediction !== null,
      drawCalls: () => renderer.info.render.calls,
      heroStats: () => heroStats,
      qCooldown: () => {
        const cd = mirror.ownEntity(sessionId)?.components.abilityCooldowns as Partial<AbilityCooldownsData> | undefined;
        return cd ? { readyAt: cd[slotField('Q', 'ReadyAt')] ?? 0, startedAt: cd[slotField('Q', 'StartedAt')] ?? 0, tick: mirror.tick } : null;
      },
      abilitySlots: () => {
        const cd = ownCooldowns();
        return CASTABLE_SLOTS.map((slot) => {
          const id = cd?.[slotField(slot, 'Id')];
          const v = slotView(cd, slot, mirror.tick, teamLevel(), id ? abilityById(id) : undefined);
          return { slot, id: v.id, locked: v.locked, cooldownFrac: v.cooldownFrac, kind: v.kind };
        });
      },
      ownFlags: () => {
        const c = mirror.ownEntity(sessionId)?.components;
        return c ? { targetable: mirrorTargetable(c), phasing: mirrorPhasing(c) } : null;
      },
      ownHealth: () => {
        const c = mirror.ownEntity(sessionId)?.components;
        const hp = (c?.health as { hp?: number } | undefined)?.hp;
        const maxHp = (c?.unitStats as { maxHp?: number } | undefined)?.maxHp;
        return hp !== undefined && maxHp !== undefined ? { hp, maxHp } : null;
      },
      units: () => {
        const out: { id: string; defId: string; team: string; hp: number; x: number; y: number }[] = [];
        for (const me of mirror.entities.values()) {
          const c = me.components;
          const p = c.position as Vec2 | undefined;
          if (!c.unitKind || !p) continue;
          out.push({
            id: me.id,
            defId: (c.unitKind as { defId?: string }).defId ?? '',
            team: (c.team as { team?: string } | undefined)?.team ?? '',
            hp: (c.health as { hp?: number } | undefined)?.hp ?? 0,
            x: p.x,
            y: p.y,
          });
        }
        return out;
      },
      screenPos: (x, y) => {
        const v = simToWorld({ x, y }).project(rig.camera);
        if (v.z > 1) return null;
        const r = renderer.domElement.getBoundingClientRect();
        return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
      },
      ownDead: () => mirror.ownEntity(sessionId)?.components.dead !== undefined,
      projectileCount: () => {
        let n = 0;
        for (const me of mirror.entities.values()) if (me.components.projectileView) n++;
        return n;
      },
      teamXp: () => (ownProgress() as { xp?: number } | undefined)?.xp ?? 0,
      gold: () => hudStore.hero.value.gold,
      slots: () => [...hudStore.hero.value.slots],
      match: () => {
        const v = hudStore.match.value;
        return { phase: v.phase, round: v.round, standings: v.standings.map((s) => ({ ...s })), placings: v.placings ? [...v.placings] : null };
      },
      send: (type, message) => debugSend?.(type, message),
      unitAnim: (id) => units.debugOf(id),
      unitYaw: (id) => units.yawOf(id),
    };
  }

  const styleOf = (id: string, ownTeam: string | undefined): UnitStyle => {
    const c = mirror.entities.get(id)?.components;
    if ((c?.owner as { player?: string } | undefined)?.player === sessionId) return 'own';
    const team = (c?.team as { team?: string } | undefined)?.team;
    return ownTeam === undefined || team === ownTeam ? 'ally' : 'enemy';
  };
  mirror.onAdd = (id) => pendingAdds.push(id);
  mirror.onRemove = (id) => {
    units.remove(id);
    anims.forget(id);
    poseEvents.forget(id);
    bars.remove(id);
    projectiles.remove(id);
    styles.delete(id);
  };
  /** Runs once a patch is fully applied: registers new units and (re)styles them against our own team. */
  const afterPatch = (tick: number): void => {
    // Tick-time interpolation, calibrated on the SDK RoomClock as the patch is applied.
    mirror.commit(tick, clock);
    const ownEntity = mirror.ownEntity(sessionId);
    const ownTeam = (ownEntity?.components.team as { team?: string } | undefined)?.team;
    for (const id of pendingAdds) {
      const me = mirror.entities.get(id);
      if (me?.components.projectileView) {
        projectiles.add(id, (me.components.projectileView as { radius?: number }).radius ?? 0.3);
        continue;
      }
      if (!me || !isUnitEntity(me)) continue; // the match singleton is not drawn
      const style = styleOf(id, ownTeam);
      styles.set(id, style);
      units.add(id, (me.components.visual as { visualId?: string } | undefined)?.visualId, style);
      bars.add(id, style, me.components.heroResource !== undefined);
    }
    pendingAdds.length = 0;
    if (ownTeam !== undefined) {
      for (const [id, prev] of styles) {
        const style = styleOf(id, ownTeam);
        if (style !== prev) {
          styles.set(id, style);
          units.setStyle(id, style);
          bars.setStyle(id, style);
        }
      }
    }
  };

  try {
    const room = await joinMatch({ sandbox, ...(sandboxHero !== undefined ? { hero: sandboxHero } : {}) });
    sessionId = room.sessionId;
    clock = room.clock;
    prediction = new Prediction(room, mirror, env, nav, map);
    castSender = new CastSender(room);
    gameSend = (type, message) => room.send(type, message);
    // Lobby (match rooms): slot picks and Start. Dev: `?team=N` takes a free slot in team N, `&start=1` starts as host.
    const wantTeam = Number(params.get('team'));
    let autoStarted = false;
    room.onMessage(SERVER_MSG.lobbyState, (m: LobbyState) => {
      hudStore.lobby.value = m;
      if (m.phase !== 'waiting') return;
      const v = lobbyView(m, room.sessionId);
      if (v.mySlot === null && wantTeam >= 1 && wantTeam <= v.teams.length) {
        const free = v.teams[wantTeam - 1]!.slots.find((s) => s.free);
        if (free) room.send(LOBBY_MSG.pick, { slot: free.slot });
      } else if (params.get('start') === '1' && v.canStart && !autoStarted) {
        autoStarted = true;
        room.send(LOBBY_MSG.start, {});
      }
    });
    room.onMessage(SERVER_MSG.shopRejected, (m: { reason?: unknown }) => {
      const reason = typeof m.reason === 'string' && m.reason in SHOP_REJECTION_TEXT ? (m.reason as keyof typeof SHOP_REJECTION_TEXT) : null;
      hudStore.toast.value = reason ? SHOP_REJECTION_TEXT[reason] : 'Refused';
    });
    const state = room.state as { tick?: number };
    bindMirror(Callbacks.get(room), mirror, SYNCED_COMPONENTS.map((c) => c.name));
    room.onStateChange(() => afterPatch(state.tick ?? mirror.tick));
    room.onLeave(() => {
      status = 'disconnected — reload to rejoin';
      prediction?.dispose();
      prediction = null;
    });
    if (import.meta.env.DEV && viz) {
      traffic.attach(room);
      room.onMessage(DEBUG_MSG.stats, (d: { movementMs: number }) => (movementMs = d.movementMs));
      room.onMessage(DEBUG_MSG.vizData, (d: VizPayload) => viz.update(d));
      const sink = { send: (type: string, message: unknown) => room.send(type, message) };
      debugSend = sink.send;
      new DebugControls(container, sink, (on) => viz.setVisible(on));
      new StatControls(container, sink);
      const panel = new StatPanel(container);
      room.onMessage(DEBUG_MSG.heroStats, (d: HeroStatsData) => {
        heroStats = d;
        panel.update(d);
      });
    }
    if (room.state) afterPatch(state.tick ?? 0);
    status = `connected (${sessionId})`;
  } catch (err) {
    status = `connection failed: ${err instanceof Error ? err.message : String(err)}`;
  }

  /** Bar fills from the mirrored health, the hero resource (heroes that declare one) and the synced maxima. */
  const setBars = (id: string, me: MirrorEntity, x: number, y: number): void => {
    const c = me.components;
    const max = c.unitStats as { maxHp?: number } | undefined;
    const hp = (c.health as { hp?: number } | undefined)?.hp;
    const res = c.heroResource as { cur?: number; max?: number } | undefined;
    bars.set(id, x, y, barFill(hp, max?.maxHp), barFill(res?.cur, res?.max));
  };

  /** Ability buttons (lock, cooldown sweep, resource cost if any), the aim feedback and the respawn countdown, from the mirror. */
  const updateHud = (): void => {
    const c = mirror.ownEntity(sessionId)?.components;
    abilityBar.update();
    const dead = c?.dead as { respawnAt?: number } | undefined;
    // Sandbox: a 5 s respawn countdown. A match revives at Prep (the match HUD says so).
    respawnBanner.update(sandbox && dead?.respawnAt !== undefined ? (dead.respawnAt - mirror.tick) / TICK_RATE : null);
  };

  const tmp: Vec2 = { x: 0, y: 0 };
  const ownPos = new Vector3();
  let last = performance.now();
  let snapped = false;

  const frame = (now: number): void => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    prediction?.frame(now); // reconcile + send this frame's input steps, before any pose is read
    const renderAt = mirror.renderTime(clock?.renderNow() ?? 0, INTERP_DELAY_MS);
    // Animation clocks on the synced tick timeline: remote units at the interpolation render time, the own hero at "now".
    animTicks(renderAt, INTERP_DELAY_MS, mirror.calibrated, mirror.tick, ticks);
    units.beginFrame(dt);
    const ownId = mirror.ownEntity(sessionId)?.id;
    const predictedId = prediction?.ownEntityId() ?? null;
    for (const [id, me] of mirror.entities) {
      if (me.components.projectileView) {
        if (me.interp.sample(renderAt, tmp)) projectiles.setPose(id, tmp.x, tmp.y);
        continue;
      }
      // Dash start / respawn, for every unit (any body kind): the model then faces its target at once.
      const events = poseEvents.observe(me);
      const dead = me.components.dead !== undefined;
      const animated = units.animates(id);
      if (dead && !animated) {
        // Dead heroes stay in the world (they respawn): a placeholder hides; a skinned body plays its death.
        units.hide(id);
        bars.hide(id);
        continue;
      }
      // Untargetable (synced ccFlags, e.g. Innae's R) renders see-through (the shared hashed-alpha fade, no extra draw call).
      units.setOpacity(id, mirrorTargetable(me.components) ? 1 : UNTARGETABLE_OPACITY);
      const p = id === predictedId && prediction ? prediction.ownPose() : null;
      const own = p !== null;
      if (p) {
        tmp.x = p.x;
        tmp.y = p.y;
      } else if (!me.interp.sample(renderAt, tmp)) continue;
      const facing = own && prediction ? prediction.ownFacing() : ((me.components.facing as { angle?: number } | undefined)?.angle ?? 0);
      units.setPose(id, tmp.x, tmp.y, facing, events.snap);
      const animInput = animated ? anims.build(me, own ? ticks.own : ticks.remote, tmp.x, tmp.y, own, dt, events) : null;
      if (animInput) units.setAnim(id, animInput);
      if (dead) bars.hide(id);
      else setBars(id, me, tmp.x, tmp.y);
      if (own || id === ownId) ownPos.set(tmp.x, 0, tmp.y);
    }
    units.update(dt);
    bars.commit(rig.camera.quaternion);
    projectiles.commit();
    updateHud();
    if (now - lastHudRefresh >= HUD_REFRESH_MS) {
      hudStore.refresh(mirror, sessionId);
      hudStore.match.value = matchView(mirror, sessionId, activeTeamsOf(hudStore.lobby.value?.slots ?? []), mirror.tick);
      lastHudRefresh = now;
    }
    if (ownId !== undefined) {
      rig.update(ownPos, dt, !snapped);
      snapped = true;
    }
    marker.update(dt);
    const progress = ownProgress() as
      | { xp?: number; level?: number; xpToNext?: number }
      | undefined;
    overlay.update(dt, {
      tick: mirror.tick,
      entities: mirror.unitCount(),
      status,
      drawCalls: renderer.info.render.calls,
      bytesPerSecond: traffic.bytesPerSecond(now),
      movementMs,
      level: progress?.level ?? 1,
      xp: progress?.xp ?? 0,
      xpToNext: progress?.xpToNext ?? 0,
    });
    renderer.render(scene, rig.camera);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

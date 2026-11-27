import { Vector3, WebGLRenderer } from 'three';
import { Callbacks, type RoomClock } from '@colyseus/sdk';
import { ARENA_MAP, DEBUG_MSG, NavGrid, SYNCED_COMPONENTS, type Vec2 } from '@arena/shared';
import { DebugControls } from './debug/DebugControls';
import { DebugOverlay } from './debug/DebugOverlay';
import { DebugViz, type VizPayload } from './debug/DebugViz';
import { TrafficMeter } from './debug/trafficMeter';
import { attachMoveControls } from './input/moveControls';
import { bindMirror } from './net/bindMirror';
import { createClientEnv } from './net/clientEnv';
import { joinMatch } from './net/NetClient';
import { Prediction } from './net/Prediction';
import { StateMirror } from './net/StateMirror';
import { CameraRig } from './render/CameraRig';
import { ClickMarker } from './render/ClickMarker';
import { createScene } from './render/createScene';
import { simToWorld } from './render/coords';
import { UnitInstances, type UnitStyle } from './render/UnitInstances';

const INTERP_DELAY_MS = 100;
const MAX_DPR = 2;
const UNIT_CAPACITY = 64; // UnitInstances doubles this when exceeded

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
    };
  }
}

/** Client composition root (client.md): renderer, input, net, mirror, views. */
export async function bootstrap(container: HTMLElement): Promise<void> {
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_DPR));
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);

  const scene = createScene(ARENA_MAP);
  const rig = new CameraRig(container.clientWidth / Math.max(1, container.clientHeight));
  const marker = new ClickMarker(scene);
  const overlay = new DebugOverlay(container);
  let status = 'connecting…';

  window.addEventListener('resize', () => {
    renderer.setSize(container.clientWidth, container.clientHeight);
    rig.setAspect(container.clientWidth / Math.max(1, container.clientHeight));
  });

  const mirror = new StateMirror();
  const units = new UnitInstances(scene, UNIT_CAPACITY);
  const pendingAdds: string[] = [];
  const styles = new Map<string, UnitStyle>();
  let sessionId = '';
  let prediction: Prediction | null = null;
  let clock: RoomClock | null = null;
  const env = createClientEnv(mirror, ARENA_MAP);
  const nav = new NavGrid(ARENA_MAP);
  const traffic = new TrafficMeter();
  let movementMs = 0;
  const viz = import.meta.env.DEV ? new DebugViz(scene) : null;

  // Desktop right-click and the mobile joystick (no keyboard movement, no tap-to-move).
  attachMoveControls(
    renderer.domElement,
    () => rig.camera,
    {
      setStick: (dx, dy) => prediction?.sender.setStick(dx, dy),
      click: (x, y) => prediction?.sender.click(x, y),
    },
    { onTarget: (at) => marker.show(simToWorld(at)) },
  );

  if (import.meta.env.DEV) {
    window.__debug = {
      ownPosition: () => {
        const own = mirror.ownEntity(sessionId)?.components.position as Vec2 | undefined;
        return own ? { x: own.x, y: own.y } : null;
      },
      entityCount: () => mirror.entities.size,
      predictedPosition: () => {
        const p = prediction?.ownPose();
        return p ? { x: p.x, y: p.y } : null;
      },
      connected: () => prediction !== null,
      drawCalls: () => renderer.info.render.calls,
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
    styles.delete(id);
  };
  /** Runs once a patch is fully applied: registers new units and (re)styles them against our own team. */
  const afterPatch = (tick: number): void => {
    // Tick-time interpolation, calibrated on the SDK RoomClock as the patch is applied.
    mirror.commit(tick, clock);
    const ownEntity = mirror.ownEntity(sessionId);
    const ownTeam = (ownEntity?.components.team as { team?: string } | undefined)?.team;
    for (const id of pendingAdds) {
      if (!mirror.entities.has(id)) continue;
      const style = styleOf(id, ownTeam);
      styles.set(id, style);
      units.add(id, style);
    }
    pendingAdds.length = 0;
    if (ownTeam !== undefined) {
      for (const [id, prev] of styles) {
        const style = styleOf(id, ownTeam);
        if (style !== prev) {
          styles.set(id, style);
          units.setStyle(id, style);
        }
      }
    }
  };

  try {
    const room = await joinMatch();
    sessionId = room.sessionId;
    clock = room.clock;
    prediction = new Prediction(room, mirror, env, nav);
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
      new DebugControls(container, { send: (type, message) => room.send(type, message) }, (on) => viz.setVisible(on));
    }
    if (room.state) afterPatch(state.tick ?? 0);
    status = `connected (${sessionId})`;
  } catch (err) {
    status = `connection failed: ${err instanceof Error ? err.message : String(err)}`;
  }

  const tmp: Vec2 = { x: 0, y: 0 };
  const ownPos = new Vector3();
  let last = performance.now();
  let snapped = false;

  const frame = (now: number): void => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    prediction?.frame(now); // reconcile + send this frame's input steps, before any pose is read
    const renderAt = mirror.renderTime(clock?.renderNow() ?? 0, INTERP_DELAY_MS);
    const ownId = mirror.ownEntity(sessionId)?.id;
    const predictedId = prediction?.ownEntityId() ?? null;
    for (const [id, me] of mirror.entities) {
      if (id === predictedId && prediction) {
        const p = prediction.ownPose();
        if (p) {
          units.setPose(id, p.x, p.y, prediction.ownFacing());
          ownPos.set(p.x, 0, p.y);
          continue;
        }
      }
      if (!me.interp.sample(renderAt, tmp)) continue;
      const facing = (me.components.facing as { angle?: number } | undefined)?.angle ?? 0;
      units.setPose(id, tmp.x, tmp.y, facing);
      if (id === ownId) ownPos.set(tmp.x, 0, tmp.y);
    }
    units.commit();
    if (ownId !== undefined) {
      rig.update(ownPos, dt, !snapped);
      snapped = true;
    }
    marker.update(dt);
    overlay.update(dt, { tick: mirror.tick, entities: mirror.entities.size, status, drawCalls: renderer.info.render.calls, bytesPerSecond: traffic.bytesPerSecond(now), movementMs });
    renderer.render(scene, rig.camera);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

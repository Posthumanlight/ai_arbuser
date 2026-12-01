import {
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  RingGeometry,
  Scene,
} from 'three';
import type { ArenaMapDef, ZoneDef } from '@arena/shared';

const FLOOR = 0x8a8f98;
const EDGE = 0x5a5e66;
const BACKGROUND = 0x1b1d22;

function zoneFloor(z: ZoneDef): Mesh[] {
  const s = z.shape;
  if (s.kind === 'circle') {
    const floor = new Mesh(new CircleGeometry(s.r, 96), new MeshLambertMaterial({ color: FLOOR }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(s.cx, 0, s.cy);
    const edge = new Mesh(new RingGeometry(s.r - 0.15, s.r + 0.35, 96), new MeshLambertMaterial({ color: EDGE }));
    edge.rotation.x = -Math.PI / 2;
    edge.position.set(s.cx, 0.01, s.cy);
    return [floor, edge];
  }
  const floor = new Mesh(new PlaneGeometry(s.w, s.h), new MeshLambertMaterial({ color: FLOOR }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(s.x + s.w / 2, 0, s.y + s.h / 2);
  return [floor];
}

/** Grey-box scene generated from the same map data the sim uses (DRY): every zone floor, and the pillars. */
export function createScene(map: ArenaMapDef): Scene {
  const scene = new Scene();
  scene.background = new Color(BACKGROUND);
  scene.add(new HemisphereLight(0xffffff, 0x404040, 1.4));
  const sun = new DirectionalLight(0xffffff, 1.6);
  sun.position.set(8, 20, 6);
  scene.add(sun);
  for (const z of map.zones) for (const m of zoneFloor(z)) scene.add(m); // every arena (one per team) and the PvP arena
  scene.add(pillars(map));
  return scene;
}

const PILLAR_HEIGHT = 2.2;
const PILLAR = 0x6b7079;

/** Static pillars from the same map data the sim collides with — one instanced draw call. */
function pillars(map: ArenaMapDef): InstancedMesh {
  const geo = new CylinderGeometry(1, 1.12, PILLAR_HEIGHT, 10);
  geo.translate(0, PILLAR_HEIGHT / 2, 0);
  const mesh = new InstancedMesh(geo, new MeshLambertMaterial({ color: PILLAR, flatShading: true }), map.obstacles.length);
  const m = new Matrix4();
  map.obstacles.forEach((o, i) => {
    m.makeScale(o.r, 1, o.r).setPosition(o.x, 0, o.y);
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

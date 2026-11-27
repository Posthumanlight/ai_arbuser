import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Line, LineBasicMaterial, LineSegments, Points, PointsMaterial, type Scene } from 'three';
import type { Vec2 } from '@arena/shared';

/** Mirrors the server's `debug:vizData` payload (caps: path 64, flow 400, slots 200). */
export interface VizPayload {
  path: Vec2[];
  flow: { x: number; y: number; dx: number; dy: number }[];
  slots: Vec2[];
  movementMs: number;
}

const MAX_PATH = 64;
const MAX_FLOW = 400;
const MAX_SLOTS = 200;
const VERTS_PER_ARROW = 6; // shaft + two head strokes
const ARROW_LEN = 1.4;
const Y = 0.08;

function dynamicGeometry(maxVerts: number): { geo: BufferGeometry; attr: BufferAttribute } {
  const geo = new BufferGeometry();
  const attr = new BufferAttribute(new Float32Array(maxVerts * 3), 3);
  attr.setUsage(DynamicDrawUsage);
  geo.setAttribute('position', attr);
  geo.setDrawRange(0, 0);
  return { geo, attr };
}

/** Draws the server's path / flow-field / engagement-slot data in the sim plane (3 draw calls while visible). */
export class DebugViz {
  movementMs = 0;
  private readonly path = dynamicGeometry(MAX_PATH);
  private readonly flow = dynamicGeometry(MAX_FLOW * VERTS_PER_ARROW);
  private readonly slots = dynamicGeometry(MAX_SLOTS);
  private readonly materials = [new LineBasicMaterial({ color: 0xffd23f }), new LineBasicMaterial({ color: 0x3fd0ff }), new PointsMaterial({ color: 0xff5a5a, size: 0.35 })] as const;
  private readonly objects: readonly (Line | LineSegments | Points)[];

  constructor(private readonly scene: Scene) {
    this.objects = [new Line(this.path.geo, this.materials[0]), new LineSegments(this.flow.geo, this.materials[1]), new Points(this.slots.geo, this.materials[2])];
    for (const o of this.objects) {
      o.visible = false;
      o.frustumCulled = false;
      scene.add(o);
    }
  }

  setVisible(on: boolean): void {
    for (const o of this.objects) o.visible = on;
  }

  update(d: VizPayload): void {
    this.movementMs = d.movementMs;

    const pa = this.path.attr.array as Float32Array;
    const np = Math.min(d.path.length, MAX_PATH);
    for (let i = 0; i < np; i++) {
      pa[i * 3] = d.path[i]!.x;
      pa[i * 3 + 1] = Y;
      pa[i * 3 + 2] = d.path[i]!.y;
    }
    this.path.geo.setDrawRange(0, np);
    this.path.attr.needsUpdate = true;

    const fa = this.flow.attr.array as Float32Array;
    const nf = Math.min(d.flow.length, MAX_FLOW);
    let v = 0;
    const put = (x: number, z: number): void => {
      fa[v++] = x;
      fa[v++] = Y;
      fa[v++] = z;
    };
    for (let i = 0; i < nf; i++) {
      const f = d.flow[i]!;
      const tx = f.x + f.dx * ARROW_LEN;
      const tz = f.y + f.dy * ARROW_LEN;
      const hx = -f.dx * 0.35;
      const hz = -f.dy * 0.35;
      put(f.x, f.y);
      put(tx, tz);
      put(tx, tz);
      put(tx + hx - hz * 0.5, tz + hz + hx * 0.5);
      put(tx, tz);
      put(tx + hx + hz * 0.5, tz + hz - hx * 0.5);
    }
    this.flow.geo.setDrawRange(0, nf * VERTS_PER_ARROW);
    this.flow.attr.needsUpdate = true;

    const sa = this.slots.attr.array as Float32Array;
    const ns = Math.min(d.slots.length, MAX_SLOTS);
    for (let i = 0; i < ns; i++) {
      sa[i * 3] = d.slots[i]!.x;
      sa[i * 3 + 1] = Y;
      sa[i * 3 + 2] = d.slots[i]!.y;
    }
    this.slots.geo.setDrawRange(0, ns);
    this.slots.attr.needsUpdate = true;
  }

  dispose(): void {
    for (const o of this.objects) this.scene.remove(o);
    for (const g of [this.path.geo, this.flow.geo, this.slots.geo]) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}

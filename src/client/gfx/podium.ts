// The set the staged ending is played on (finale.ts): three steps rolled out onto the star under the rocket, the
// prize package heaped up behind them, and a pair of confetti cannons. It is built the first time an ending needs it
// and stays out of the picture otherwise. Render space (x east, y up, z south); the steps face south, where the cameras are.
import * as THREE from 'three';
import { Batch } from './batch';
import { Kit, toy, stamp, toyMaterial, ToyKind } from './toys';

const ROYAL = 0x2452c4, ROYAL_DK = 0x1b3a8f, YELLOW = 0xf5c400, WHITE = 0xf4f2ec, INK = 0x16181e, RED = 0xc4202e, STEEL = 0x9aa3b0;
export const CX = 42, CY = 42;
/** the steps, first to third: where each one stands (east of centre), how high, how wide */
export const STEPS = [{ x: 0, h: 1.12, w: 1.3 }, { x: -1.32, h: 0.78, w: 1.3 }, { x: 1.32, h: 0.5, w: 1.3 }] as const;
const DEPTH = 1.35, BASE = 0.14;
/** height of the floor somebody on step i stands on */
export const stepTop = (i: number) => BASE + STEPS[i].h;
export const CANNONS = [{ x: CX - 2.75, y: CY + 1.05, lean: 0.55 }, { x: CX + 2.75, y: CY + 1.05, lean: -0.55 }];
export const CANNON_TOP = 1.0;

// block numerals, cut from board: polygons in a 1 × 1.5 cell, centred
const NUM: [number, number][][] = [
  [[-0.32, 0.36], [-0.32, 0.6], [-0.02, 0.75], [0.2, 0.75], [0.2, -0.75], [-0.1, -0.75], [-0.1, 0.45]],
  [[-0.45, 0.28], [-0.45, 0.55], [-0.25, 0.75], [0.25, 0.75], [0.45, 0.55], [0.45, 0.12], [-0.12, -0.47], [0.45, -0.47], [0.45, -0.75], [-0.45, -0.75], [-0.45, -0.45], [0.15, 0.18], [0.15, 0.47], [-0.15, 0.47], [-0.15, 0.28]],
  [[-0.45, 0.35], [-0.45, 0.55], [-0.25, 0.75], [0.25, 0.75], [0.45, 0.55], [0.45, 0.18], [0.27, 0], [0.45, -0.18], [0.45, -0.55], [0.25, -0.75], [-0.25, -0.75], [-0.45, -0.55], [-0.45, -0.35], [-0.15, -0.35], [-0.15, -0.47], [0.15, -0.47], [0.15, -0.14], [-0.1, -0.14], [-0.1, 0.14], [0.15, 0.14], [0.15, 0.47], [-0.15, 0.47], [-0.15, 0.35]],
];

// the prize package: what is in the heap, back row up on boxes
const HEAP: [ToyKind, number, number, number, number, number][] = [
  // kind, x, y, z (from the centre), yaw, height it is scaled to
  ['gift', -1.5, 0, -1.75, 0.3, 1.15], ['gift', 1.55, 0, -1.85, -0.25, 1.3], ['gift', 0.1, 0, -2.1, 0.05, 1.5],
  ['bear', 0.1, 1.42, -2.1, 0, 1.7], ['robot', -1.45, 0.98, -1.8, 0.25, 1.25], ['rex', 1.5, 1.12, -1.9, -0.5, 1.25],
  ['castle', -2.75, 0, -1.7, 0.4, 1.7], ['drum', 2.75, 0, -1.6, 0, 0.75], ['rings', 2.75, 0.74, -1.6, 0.3, 0.85],
  ['scooter', -2.35, 0, -0.75, 0.9, 1.15], ['hopper', 2.45, 0, -0.75, -0.4, 0.8], ['beach', -3.35, 0, -0.95, 0, 0.75], ['train', 3.45, 0, -1.0, -0.7, 0.8],
];

export class Podium {
  readonly group = new THREE.Group();
  private geo: THREE.BufferGeometry[] = [];
  private mat = toyMaterial();
  private meshes: THREE.Mesh[] = [];

  constructor() {
    const k = new Kit(2);
    // a low plinth with a row of bulbs round the front
    k.box(0, BASE / 2, 0.05, 4.5, BASE, 1.9, INK, 0, 0, 0, 0.02);
    for (let i = 0; i <= 22; i++) k.ball(-2.2 + i * 0.2, BASE * 0.55, 1.01, 0.035, 0.035, 0.03, 0xfff0c0, 0, 0, 0, 10);
    STEPS.forEach((s, i) => {
      const y = BASE;
      k.box(s.x, y + s.h / 2 - 0.03, 0, s.w - 0.02, s.h - 0.06, DEPTH, i ? ROYAL : ROYAL_DK, 0, 0, 0, 0.02);
      k.box(s.x, y + s.h - 0.03, 0, s.w, 0.06, DEPTH + 0.05, WHITE, 0, 0, 0, 0.015);
      const f = Math.min(0.62, s.h * 0.4);
      k.group(s.x, y + s.h / 2 - 0.03, DEPTH / 2, 0, 0, 0, () => k.cut(NUM[i], 0.05 / f, i ? WHITE : YELLOW), f);
    });
    for (const c of CANNONS) {
      const s = Math.sign(c.lean);
      k.group(c.x - CX, 0, c.y - CY, 0, 0, -s * 0.24, () => {
        k.cyl(0, 0.5, 0, 0.17, 0.2, 0.9, RED, 0, 0, 0, 24); k.cyl(0, 0.955, 0, 0.215, 0.215, 0.07, YELLOW, 0, 0, 0, 24); k.cyl(0, 0.3, 0, 0.185, 0.19, 0.07, YELLOW, 0, 0, 0, 24);
        k.cyl(0, 0.985, 0, 0.15, 0.15, 0.02, INK, 0, 0, 0, 20);
      });
      k.box(c.x - CX, 0.05, c.y - CY, 0.55, 0.1, 0.42, INK, 0, 0, 0, 0.02);
      for (const z of [-0.17, 0.17]) k.rod(c.x - CX - 0.22, 0.08, c.y - CY + z, c.x - CX, 0.42, c.y - CY + z, 0.025, STEEL);
    }
    const b = new Batch();
    stamp(b, { pos: new Float32Array(k.pos), nor: new Float32Array(k.nor), col: new Float32Array(k.col), idx: new Uint32Array(k.idx), w: 0, h: 0, d: 0 }, 0, 0, 0, 0, 1);
    this.add(b);
    const h = new Batch();
    for (const [kind, x, y, z, yaw, tall] of HEAP) { const t = toy(kind, 1); stamp(h, t, x, y, z, yaw, tall / t.h); }
    this.add(h);
    this.group.position.set(CX, 0, CY);
    this.group.visible = false;
  }
  private add(b: Batch) {
    const g = b.geometry(), m = new THREE.Mesh(g, this.mat);
    m.castShadow = m.receiveShadow = true; this.geo.push(g); this.meshes.push(m); this.group.add(m);
  }
  dispose() { for (const g of this.geo) g.dispose(); this.mat.dispose(); this.group.removeFromParent(); }
}

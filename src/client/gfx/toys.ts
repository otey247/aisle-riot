// The toy box: every toy the store shows out of its packaging, modelled in code. The same models hang from the
// roof at three metres, stand on top of the aisles at half a metre, sit loose on the shelves at a hand's height and
// pile up round the winner's steps.
//
// They are the products already printed on the boxes (textures.ts, assets/packaging): invented brands on shapes
// anybody who was ten in 1993 can name from across the room. No real maker's design, colours or marks.
//
// A toy is authored once per level of detail in its own space: standing on y = 0, centred on x and z, facing +z,
// about one unit tall (`h`, `w`, `d` give the real extents), then stamped into a Batch as often as it is needed.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Batch } from './batch';

export type ToyKind =
  | 'rex' | 'pogo' | 'hopper' | 'skates' | 'truck' | 'hoop' | 'yoyo' | 'digger' | 'boat' | 'tophat' | 'scope' | 'frog'
  | 'deck' | 'engine' | 'till' | 'walkie' | 'robot' | 'kite' | 'keys' | 'top' | 'camera' | 'bear' | 'duck' | 'cube'
  | 'handheld' | 'blaster' | 'blocks' | 'bricks' | 'train' | 'rings' | 'jack' | 'drum' | 'crown' | 'castle' | 'unicorn'
  | 'gumball' | 'lolly' | 'spring' | 'plane' | 'beach' | 'xylo' | 'scooter' | 'poodle' | 'donkey' | 'gift';

export interface Toy { pos: Float32Array; nor: Float32Array; col: Float32Array; idx: Uint32Array; h: number; w: number; d: number }
/** 0: loose on a shelf (a few hundred triangles) · 1: standing on top of an aisle · 2: a giant */
export type Detail = 0 | 1 | 2;

const RED = 0xd8232f, BLUE = 0x1f5fd6, YEL = 0xf7c300, GRN = 0x2fa84a, PUR = 0x6d35c4, PNK = 0xf0509a, ORG = 0xf07a1a, TEAL = 0x18a8a0;
const WHT = 0xf1f0ea, CREAM = 0xf2e2bd, DK = 0x23262d, GREY = 0x8d97a5, STEEL = 0xb9c1cb, LIME = 0x8fd12a, SKY = 0x58b6ee, BRN = 0xb5762f;

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color();
const _nm = new THREE.Matrix3(), UP = new THREE.Vector3(0, 1, 0);

export class Kit {
  pos: number[] = []; nor: number[] = []; col: number[] = []; idx: number[] = [];
  private at = new THREE.Matrix4();
  constructor(public q: Detail) {}
  /** pose everything built inside `fn` as one part */
  group(x: number, y: number, z: number, rx: number, ry: number, rz: number, fn: () => void, s = 1) {
    const was = this.at.clone();
    this.at.multiply(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(s, s, s)));
    fn(); this.at.copy(was);
  }
  geo(g: THREE.BufferGeometry, m: THREE.Matrix4, c: THREE.ColorRepresentation) {
    m.premultiply(this.at); _nm.getNormalMatrix(m); _c.set(c);
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), b = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      _p.fromBufferAttribute(p, i).applyMatrix4(m); this.pos.push(_p.x, _p.y, _p.z);
      _n.fromBufferAttribute(n, i).applyMatrix3(_nm).normalize(); this.nor.push(_n.x, _n.y, _n.z);
      this.col.push(_c.r, _c.g, _c.b);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(b + g.index.getX(i)); else for (let i = 0; i < p.count; i++) this.idx.push(b + i);
    g.dispose();
  }
  private m(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) { return _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz)); }
  /** segments round a curve: as asked on a giant, about half on a shelf */
  seg(n: number) { return Math.max(5, Math.round(n * (this.q === 2 ? 1 : this.q === 1 ? 0.66 : 0.33))); }
  ball(x: number, y: number, z: number, rx: number, ry: number, rz: number, c: THREE.ColorRepresentation, ax = 0, ay = 0, az = 0, n = 20) { this.geo(new THREE.SphereGeometry(1, this.seg(n), Math.max(4, Math.round(this.seg(n) * 0.62))), this.m(x, y, z, ax, ay, az, rx, ry, rz), c); }
  box(x: number, y: number, z: number, w: number, h: number, d: number, c: THREE.ColorRepresentation, ax = 0, ay = 0, az = 0, r = 0.03) {
    const k = Math.min(r, w * 0.45, h * 0.45, d * 0.45);
    this.geo(this.q && k > 0.008 ? new RoundedBoxGeometry(w, h, d, this.q, k) : new THREE.BoxGeometry(w, h, d), this.m(x, y, z, ax, ay, az), c);
  }
  cyl(x: number, y: number, z: number, r0: number, r1: number, h: number, c: THREE.ColorRepresentation, ax = 0, ay = 0, az = 0, n = 22, open = false) { this.geo(new THREE.CylinderGeometry(r1, r0, h, this.seg(n), 1, open), this.m(x, y, z, ax, ay, az), c); }
  /** a disc facing the front: radius r, thickness t */
  disc(x: number, y: number, z: number, r: number, t: number, c: THREE.ColorRepresentation, n = 24) { this.cyl(x, y, z, r, r, t, c, Math.PI / 2, 0, 0, n); }
  tor(x: number, y: number, z: number, R: number, r: number, c: THREE.ColorRepresentation, ax = 0, ay = 0, az = 0, arc = Math.PI * 2, n = 26) { this.geo(new THREE.TorusGeometry(R, r, Math.max(4, Math.round(this.seg(n) * 0.36)), this.seg(n), arc), this.m(x, y, z, ax, ay, az), c); }
  rod(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, c: THREE.ColorRepresentation, r1 = r, n = 10) {
    const d = new THREE.Vector3(bx - ax, by - ay, bz - az), L = d.length(); if (L < 1e-4) return;
    this.geo(new THREE.CylinderGeometry(r1, r, L, this.seg(n)), _m.compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q.setFromUnitVectors(UP, d.divideScalar(L)), _s.set(1, 1, 1)), c);
  }
  /** profile [radius, height] turned about y */
  turn(pts: [number, number][], c: THREE.ColorRepresentation, x = 0, y = 0, z = 0, n = 28) { this.geo(new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), this.seg(n)), this.m(x, y, z), c); }
  /** flat outline in x/y pushed out along z */
  cut(pts: [number, number][], t: number, c: THREE.ColorRepresentation, x = 0, y = 0, z = 0, ax = 0, ay = 0, az = 0) {
    const sh = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
    this.geo(new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -t / 2), this.m(x, y, z, ax, ay, az), c);
  }
  tube(pts: [number, number, number][], r: number, c: THREE.ColorRepresentation, n = 24) { this.geo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), this.seg(n) + 4, r, Math.max(4, this.seg(8)), false), this.m(0, 0, 0), c); }
  wheel(x: number, y: number, z: number, r: number, t: number, hub: THREE.ColorRepresentation, tyre: THREE.ColorRepresentation = DK) {
    this.cyl(x, y, z, r, r, t, tyre, 0, 0, Math.PI / 2); this.cyl(x, y, z, r * 0.55, r * 0.55, t * 1.06, hub, 0, 0, Math.PI / 2, 14);
  }
  eye(x: number, y: number, z: number, r: number) { this.ball(x, y, z, r, r, r, WHT, 0, 0, 0, 14); this.ball(x, y, z + r * 0.62, r * 0.55, r * 0.55, r * 0.5, DK, 0, 0, 0, 10); }
}

const POSE: Record<ToyKind, (k: Kit) => void> = {
  // REX ROAR
  rex(k) {
    const G = 0x3fa03a, D = 0x24702a, B = 0xd9dc8a;
    k.ball(0, 0.5, -0.04, 0.2, 0.25, 0.3, G, -0.45); k.ball(0, 0.47, 0.06, 0.15, 0.2, 0.22, B, -0.45);
    k.ball(0, 0.78, 0.18, 0.13, 0.2, 0.13, G, 0.35);
    k.box(0, 0.96, 0.32, 0.25, 0.15, 0.36, G, -0.08, 0, 0, 0.07); k.box(0, 0.83, 0.3, 0.2, 0.06, 0.3, G, 0.24, 0, 0, 0.03); k.box(0, 0.878, 0.33, 0.17, 0.035, 0.26, 0xa9243c, 0.12);
    for (const s of [-1, 1]) {
      k.eye(s * 0.1, 1.03, 0.29, 0.042); k.ball(s * 0.055, 1.03, 0.49, 0.018, 0.018, 0.018, D, 0, 0, 0, 8);
      for (let i = 0; i < 4; i++) { k.cyl(s * 0.095, 0.875, 0.24 + i * 0.075, 0.016, 0.001, 0.05, WHT, Math.PI, 0, 0, 8); }
      k.ball(s * 0.17, 0.32, -0.04, 0.11, 0.17, 0.14, G, 0.3); k.ball(s * 0.18, 0.15, -0.05, 0.065, 0.12, 0.07, G); k.box(s * 0.18, 0.04, 0.03, 0.14, 0.08, 0.24, G, 0, 0, 0, 0.03);
      for (const t of [-0.045, 0, 0.045]) k.cyl(s * 0.18 + t, 0.03, 0.17, 0.02, 0.002, 0.06, WHT, Math.PI / 2, 0, 0, 6);
      k.rod(s * 0.13, 0.68, 0.22, s * 0.17, 0.6, 0.34, 0.035, G, 0.028); k.rod(s * 0.17, 0.6, 0.34, s * 0.15, 0.62, 0.42, 0.028, D, 0.018);
    }
    k.tube([[0, 0.45, -0.22], [0, 0.3, -0.46], [0.04, 0.2, -0.68], [0.12, 0.22, -0.86]], 0.1, G, 20); k.cyl(0.13, 0.225, -0.92, 0.1, 0.004, 0.2, G, -Math.PI / 2, 0, -0.35, 12);
    for (let i = 0; i < 6; i++) k.cyl(0, 0.98 - i * 0.075, 0.05 - i * 0.075, 0.035, 0.002, 0.1, D, -0.8 - i * 0.05, 0, 0, 5);
  },
  // POGO-MATIC
  pogo(k) {
    k.cyl(0, 0.06, 0, 0.05, 0.06, 0.12, DK); k.rod(0, 0.1, 0, 0, 0.5, 0, 0.025, STEEL);
    for (let i = 0; i < 7; i++) k.tor(0, 0.17 + i * 0.045, 0, 0.055, 0.013, STEEL, Math.PI / 2 + 0.12, 0, 0, Math.PI * 2, 16);
    k.rod(0, 0.48, 0, 0, 1.12, 0, 0.055, RED); k.cyl(0, 0.52, 0, 0.075, 0.075, 0.08, YEL); k.cyl(0, 1.02, 0, 0.07, 0.07, 0.05, YEL);
    k.box(0, 0.42, 0, 0.5, 0.05, 0.12, DK); k.rod(-0.3, 1.14, 0, 0.3, 1.14, 0, 0.035, RED);
    for (const s of [-1, 1]) { k.rod(s * 0.17, 1.14, 0, s * 0.36, 1.14, 0, 0.05, DK); k.box(s * 0.18, 0.455, 0, 0.13, 0.03, 0.15, YEL); }
  },
  // BOING BALL
  hopper(k) {
    k.ball(0, 0.4, 0, 0.42, 0.4, 0.42, RED, 0, 0, 0, 28);
    for (const s of [-1, 1]) { k.rod(s * 0.12, 0.72, 0, s * 0.2, 0.95, 0, 0.055, RED, 0.045); k.ball(s * 0.21, 0.98, 0, 0.07, 0.06, 0.07, RED); k.eye(s * 0.14, 0.52, 0.355, 0.055); }
    k.tor(0, 0.4, 0.375, 0.16, 0.022, DK, 0.05, 0, Math.PI, Math.PI, 18); k.ball(0, 0.43, 0.42, 0.045, 0.04, 0.04, YEL, 0, 0, 0, 12);
  },
  // ROLL-O-RAMA
  skates(k) {
    for (const s of [-1, 1]) k.group(s * 0.25, 0, s * 0.06, 0, s * -0.28, 0, () => {
      k.box(0, 0.32, 0.06, 0.2, 0.05, 0.62, WHT); k.box(0, 0.42, 0.14, 0.2, 0.17, 0.42, PUR, 0, 0, 0, 0.07); k.box(0, 0.6, -0.12, 0.21, 0.46, 0.24, PUR, 0, 0, 0, 0.07);
      k.box(0, 0.82, -0.12, 0.225, 0.06, 0.255, WHT); k.box(0, 0.44, 0.31, 0.21, 0.13, 0.1, WHT, 0, 0, 0, 0.05);
      for (let i = 0; i < 5; i++) k.rod(-0.075, 0.49 + i * 0.065, 0.16 - i * 0.045, 0.075, 0.51 + i * 0.065, 0.15 - i * 0.045, 0.014, LIME);
      k.box(0, 0.24, 0.06, 0.12, 0.07, 0.5, GREY);
      for (const z of [0.26, -0.14]) for (const x of [-0.1, 0.1]) k.wheel(x, 0.12, z, 0.12, 0.09, WHT, LIME);
      k.cyl(0, 0.17, 0.41, 0.06, 0.045, 0.1, YEL);
    });
  },
  // MUD MASHER
  truck(k) {
    for (const x of [-0.42, 0.42]) for (const z of [-0.42, 0.44]) { k.wheel(x, 0.27, z, 0.27, 0.24, YEL); if (k.q) for (let i = 0; i < 10; i++) { const a = i * 0.628; k.box(x, 0.27 + Math.cos(a) * 0.265, z + Math.sin(a) * 0.265, 0.24, 0.05, 0.06, DK, a, 0, 0, 0); } }
    k.box(0, 0.32, 0.01, 0.42, 0.09, 1.1, GREY); k.box(0, 0.53, 0.02, 0.6, 0.24, 1.32, LIME, 0, 0, 0, 0.07); k.box(0, 0.76, -0.08, 0.54, 0.26, 0.5, LIME, 0, 0, 0, 0.09);
    k.box(0, 0.78, 0.18, 0.46, 0.17, 0.04, DK, -0.35); for (const s of [-1, 1]) { k.box(s * 0.272, 0.79, -0.08, 0.02, 0.15, 0.34, DK); k.cut([[-0.3, -0.05], [0.02, 0.03], [-0.04, -0.03], [0.34, 0.06], [0.05, -0.05], [0.1, 0.01]], 0.02, PUR, s * 0.305, 0.55, 0.05, 0, s * Math.PI / 2); k.disc(s * 0.2, 0.55, 0.685, 0.065, 0.03, WHT, 14); }
    k.rod(-0.24, 0.62, -0.38, -0.24, 1.0, -0.36, 0.025, DK); k.rod(0.24, 0.62, -0.38, 0.24, 1.0, -0.36, 0.025, DK); k.rod(-0.24, 1.0, -0.36, 0.24, 1.0, -0.36, 0.025, DK);
    for (let i = 0; i < 4; i++) k.disc(-0.18 + i * 0.12, 1.05, -0.33, 0.05, 0.05, YEL, 12);
    k.box(0, 0.42, 0.7, 0.62, 0.09, 0.07, DK); k.rod(0.2, 0.86, -0.28, 0.2, 1.25, -0.42, 0.008, DK);
  },
  // SLAM ZONE
  hoop(k) {
    k.box(0, 0.05, -0.12, 0.6, 0.1, 0.44, BLUE, 0, 0, 0, 0.04); k.rod(0, 0.08, -0.2, 0, 0.92, -0.14, 0.035, DK);
    k.box(0, 0.98, -0.08, 0.78, 0.52, 0.035, WHT, 0, 0, 0, 0.015); for (const [x, y, w, h] of [[0, 1.225, 0.78, 0.035], [0, 0.735, 0.78, 0.035], [-0.375, 0.98, 0.035, 0.52], [0.375, 0.98, 0.035, 0.52], [0, 1.09, 0.28, 0.022], [0, 0.89, 0.28, 0.022], [-0.13, 0.99, 0.022, 0.22], [0.13, 0.99, 0.022, 0.22]]) k.box(x, y, -0.055, w, h, 0.02, ORG, 0, 0, 0, 0);
    k.tor(0, 0.83, 0.13, 0.155, 0.017, ORG, Math.PI / 2); k.box(0, 0.83, -0.04, 0.08, 0.04, 0.06, ORG);
    const n = k.seg(12); for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, b = a + Math.PI / n, c = a - Math.PI / n; for (const t of [b, c]) k.rod(Math.cos(a) * 0.15, 0.82, 0.13 + Math.sin(a) * 0.15, Math.cos(t) * 0.09, 0.62, 0.13 + Math.sin(t) * 0.09, 0.006, WHT, 0.006, 4); }
    k.ball(0.3, 0.24, 0.2, 0.14, 0.14, 0.14, ORG); k.tor(0.3, 0.24, 0.2, 0.139, 0.007, DK, 0, 0.5, 0); k.tor(0.3, 0.24, 0.2, 0.139, 0.007, DK, Math.PI / 2 + 0.3);
  },
  // WHIRL-O: a yo-yo, its two halves, the gap and the string
  yoyo(k) {
    for (const s of [-1, 1]) {
      k.group(0, 0.42, s * 0.09, s > 0 ? 0 : Math.PI, 0, 0, () => {
        k.cyl(0, 0, 0.02, 0.4, 0.36, 0.13, PNK, Math.PI / 2, 0, 0, 34); k.tor(0, 0, 0.075, 0.345, 0.035, PNK, 0, 0, 0, Math.PI * 2, 34);
        k.disc(0, 0, 0.085, 0.3, 0.03, 0xffd9ea, 30); k.cut(star(5, 0.22, 0.095), 0.03, YEL, 0, 0, 0.105); k.disc(0, 0, 0.11, 0.06, 0.05, PNK, 14);
      });
    }
    k.cyl(0, 0.42, 0, 0.1, 0.1, 0.12, WHT, Math.PI / 2, 0, 0, 14);
    k.tube([[0, 0.5, 0], [0.02, 0.86, 0.01], [0.16, 1.04, 0.03], [0.1, 1.2, 0.02], [0.02, 1.16, 0], [0.08, 1.06, 0.02]], 0.014, WHT, 26);
  },
  // DIG-IT
  digger(k) {
    for (const s of [-1, 1]) { k.box(s * 0.27, 0.13, 0, 0.18, 0.24, 0.86, DK, 0, 0, 0, 0.11); for (const z of [-0.3, 0, 0.3]) k.cyl(s * 0.365, 0.13, z, 0.075, 0.075, 0.02, GREY, 0, 0, Math.PI / 2, 14); }
    k.cyl(0, 0.29, 0, 0.24, 0.24, 0.1, GREY); k.box(0, 0.44, -0.08, 0.6, 0.24, 0.7, YEL, 0, 0, 0, 0.05); k.box(-0.13, 0.72, 0.03, 0.3, 0.36, 0.38, YEL, 0, 0, 0, 0.04); k.box(-0.13, 0.75, 0.215, 0.24, 0.22, 0.03, 0x9fd4ee); k.box(-0.285, 0.75, 0.03, 0.02, 0.22, 0.28, 0x9fd4ee);
    k.box(0.05, 0.5, -0.4, 0.5, 0.2, 0.12, DK); k.box(-0.13, 0.92, 0.03, 0.34, 0.05, 0.42, DK);
    k.rod(0.17, 0.52, 0.2, 0.17, 1.12, 0.5, 0.065, YEL); k.rod(0.17, 1.12, 0.5, 0.17, 0.72, 0.9, 0.05, YEL); k.rod(0.17, 0.62, 0.34, 0.17, 0.98, 0.42, 0.025, STEEL); k.ball(0.17, 1.12, 0.5, 0.075, 0.075, 0.075, DK);
    k.group(0.17, 0.6, 0.92, 0.5, 0, 0, () => { k.box(0, 0, 0, 0.26, 0.2, 0.2, GREY, 0, 0, 0, 0.04); for (const x of [-0.09, -0.03, 0.03, 0.09]) k.box(x, -0.12, 0.07, 0.03, 0.09, 0.03, STEEL); });
  },
  // WAVE RACER
  boat(k) {
    k.box(0, 0.06, -0.3, 0.3, 0.12, 0.08, DK); k.box(0, 0.06, 0.25, 0.22, 0.12, 0.08, DK);
    k.cut([[-0.24, -0.6], [0.24, -0.6], [0.26, 0.1], [0.14, 0.5], [0, 0.72], [-0.14, 0.5], [-0.26, 0.1]], 0.12, WHT, 0, 0.26, 0, -Math.PI / 2, Math.PI, 0);
    k.cut([[-0.16, -0.58], [0.16, -0.58], [0.17, 0.1], [0.08, 0.45], [0, 0.6], [-0.08, 0.45], [-0.17, 0.1]], 0.1, ORG, 0, 0.17, 0, -Math.PI / 2, Math.PI, 0);
    k.cut([[-0.245, -0.6], [0.245, -0.6], [0.265, 0.1], [0.145, 0.5], [0, 0.73], [-0.145, 0.5], [-0.265, 0.1]], 0.03, ORG, 0, 0.28, 0, -Math.PI / 2, Math.PI, 0);
    k.box(0, 0.4, 0.02, 0.32, 0.18, 0.5, WHT, 0, 0, 0, 0.08); k.box(0, 0.44, -0.24, 0.29, 0.12, 0.05, SKY, 0.5); k.box(0, 0.54, 0.12, 0.34, 0.03, 0.28, ORG);
    k.box(0, 0.42, 0.52, 0.16, 0.2, 0.12, DK); k.rod(0, 0.52, 0.16, 0, 0.82, 0.24, 0.007, DK); k.ball(0, 0.83, 0.243, 0.02, 0.02, 0.02, RED, 0, 0, 0, 8);
  },
  // MAGIC-O-MATIC
  tophat(k) {
    k.cyl(0, 0.02, 0, 0.5, 0.5, 0.04, DK, 0, 0, 0, 30); k.turn([[0.31, 0.03], [0.32, 0.2], [0.36, 0.52], [0.39, 0.56], [0.33, 0.56], [0.3, 0.3], [0, 0.3]], DK); k.cyl(0, 0.13, 0, 0.325, 0.33, 0.14, RED, 0, 0, 0, 28);
    k.ball(0, 0.6, 0, 0.17, 0.18, 0.15, WHT); k.ball(0, 0.82, 0.02, 0.16, 0.15, 0.14, WHT);
    for (const s of [-1, 1]) { k.ball(s * 0.075, 1.08, -0.01, 0.045, 0.17, 0.028, WHT, 0, 0, -s * 0.14); k.ball(s * 0.078, 1.08, 0.012, 0.025, 0.13, 0.018, PNK, 0, 0, -s * 0.14); k.ball(s * 0.06, 0.85, 0.135, 0.022, 0.028, 0.02, DK, 0, 0, 0, 10); k.ball(s * 0.16, 0.58, 0.14, 0.055, 0.045, 0.07, WHT); k.ball(s * 0.035, 0.775, 0.14, 0.04, 0.032, 0.03, WHT, 0, 0, 0, 10); }
    k.ball(0, 0.805, 0.16, 0.02, 0.015, 0.015, PNK, 0, 0, 0, 8); k.group(0.44, 0.09, 0.32, 0, 0.7, 0, () => { k.rod(-0.24, 0, 0, 0.24, 0, 0, 0.022, DK); k.rod(0.2, 0, 0, 0.3, 0, 0, 0.024, WHT); });
  },
  // STAR-SCOPE
  scope(k) {
    for (let i = 0; i < 3; i++) { const a = i * 2.094 + 0.5; k.rod(0, 0.6, 0, Math.cos(a) * 0.32, 0.01, Math.sin(a) * 0.32, 0.026, STEEL); k.ball(Math.cos(a) * 0.32, 0.02, Math.sin(a) * 0.32, 0.035, 0.025, 0.035, DK, 0, 0, 0, 8); }
    k.ball(0, 0.63, 0, 0.065, 0.065, 0.065, DK);
    k.group(0, 0.74, 0, -0.5, 0.5, 0, () => { k.cyl(0, 0, 0.12, 0.105, 0.115, 0.72, WHT, Math.PI / 2); k.cyl(0, 0, 0.5, 0.135, 0.135, 0.14, BLUE, Math.PI / 2); k.disc(0, 0, 0.56, 0.115, 0.04, 0x2b4a7a); k.cyl(0, 0, -0.26, 0.07, 0.1, 0.12, BLUE, Math.PI / 2); k.rod(0, 0, -0.3, 0, 0, -0.44, 0.045, DK); k.rod(0, 0, -0.42, 0, 0.12, -0.44, 0.035, DK); k.rod(0, 0.15, -0.1, 0, 0.15, 0.16, 0.025, DK); });
  },
  // FROG FLIP
  frog(k) {
    const G = 0x37b24a, L = 0xbfe07a;
    k.ball(0, 0.3, -0.04, 0.4, 0.3, 0.36, G); k.ball(0, 0.24, 0.08, 0.31, 0.23, 0.29, L);
    k.group(0, 0.5, -0.1, -0.42, 0, 0, () => { k.ball(0, 0.16, 0.12, 0.38, 0.16, 0.34, G); k.ball(0, 0.1, 0.13, 0.335, 0.1, 0.31, 0x9c2238); });
    k.ball(0, 0.43, 0.1, 0.36, 0.1, 0.34, G); k.ball(0, 0.475, 0.12, 0.31, 0.075, 0.3, 0xc4364e); k.ball(0, 0.5, 0.33, 0.1, 0.035, 0.24, PNK, 0.25);
    for (const s of [-1, 1]) { k.ball(s * 0.2, 0.86, -0.02, 0.125, 0.125, 0.125, G); k.eye(s * 0.2, 0.88, 0.07, 0.085); k.ball(s * 0.36, 0.14, 0.02, 0.13, 0.15, 0.22, G); k.ball(s * 0.36, 0.035, 0.26, 0.12, 0.035, 0.12, G); k.rod(s * 0.27, 0.3, 0.2, s * 0.25, 0.04, 0.38, 0.05, G); k.ball(s * 0.25, 0.03, 0.4, 0.075, 0.03, 0.08, G); }
  },
  // RAD DECK, stood on its tail to show the graphic
  deck(k) {
    const half = (y: number, dz: number, t: number, c: number, w = 0.15) => { k.box(0, y, dz, w * 2, 0.72, t, c, 0, 0, 0, 0.012); };
    half(0.63, 0, 0.035, DK); half(0.63, 0.022, 0.014, PUR, 0.148);
    k.group(0, 0.99, 0, 0.42, 0, 0, () => { k.box(0, 0.05, 0, 0.3, 0.12, 0.035, DK); k.cyl(0, 0.11, 0, 0.15, 0.15, 0.035, DK, Math.PI / 2); k.cyl(0, 0.11, 0.02, 0.148, 0.148, 0.014, PUR, Math.PI / 2); k.box(0, 0.05, 0.022, 0.296, 0.12, 0.014, PUR, 0, 0, 0, 0); });
    k.group(0, 0.27, 0, -0.42, 0, 0, () => { k.box(0, -0.05, 0, 0.3, 0.12, 0.035, DK); k.cyl(0, -0.11, 0, 0.15, 0.15, 0.035, DK, Math.PI / 2); k.cyl(0, -0.11, 0.02, 0.148, 0.148, 0.014, PUR, Math.PI / 2); k.box(0, -0.05, 0.022, 0.296, 0.12, 0.014, PUR, 0, 0, 0, 0); });
    k.cut([[0.07, 0.25], [-0.11, 0.02], [0, 0.02], [-0.08, -0.26], [0.12, 0.05], [0, 0.05]], 0.012, LIME, 0, 0.63, 0.034);
    for (const y of [0.9, 0.36]) { k.box(0, y, 0.05, 0.1, 0.1, 0.05, STEEL); k.rod(-0.16, y, 0.1, 0.16, y, 0.1, 0.022, STEEL); for (const s of [-1, 1]) k.wheel(s * 0.145, y, 0.105, 0.065, 0.075, WHT, YEL); }
  },
  // HOOK & LADDER
  engine(k) {
    k.box(0, 0.3, -0.15, 0.42, 0.28, 0.86, RED, 0, 0, 0, 0.04); k.box(0, 0.38, 0.42, 0.42, 0.44, 0.34, RED, 0, 0, 0, 0.06); k.box(0, 0.47, 0.585, 0.35, 0.17, 0.03, 0x9fd4ee); for (const s of [-1, 1]) { k.box(s * 0.212, 0.48, 0.42, 0.015, 0.16, 0.2, 0x9fd4ee); k.box(s * 0.214, 0.3, -0.14, 0.015, 0.07, 0.8, WHT); k.disc(s * 0.14, 0.25, 0.595, 0.045, 0.03, YEL, 12); }
    k.box(0, 0.19, 0.6, 0.46, 0.07, 0.05, STEEL); k.box(0, 0.63, 0.42, 0.3, 0.05, 0.09, SKY);
    for (const s of [-1, 1]) for (const z of [0.4, -0.16, -0.44]) k.wheel(s * 0.21, 0.12, z, 0.12, 0.08, STEEL);
    k.cyl(0, 0.48, -0.32, 0.13, 0.13, 0.08, STEEL); k.group(0, 0.56, -0.36, -0.3, 0, 0, () => { for (const s of [-1, 1]) k.rod(s * 0.1, 0, -0.08, s * 0.1, 0, 1.0, 0.018, WHT); for (let i = 0; i < 9; i++) k.rod(-0.1, 0, i * 0.115, 0.1, 0, i * 0.115, 0.012, WHT, 0.012, 5); k.box(0, 0.05, 1.0, 0.26, 0.13, 0.16, YEL); });
  },
  // CHA-CHING!
  till(k) {
    k.box(0, 0.11, 0, 0.8, 0.22, 0.6, RED, 0, 0, 0, 0.04); k.box(0, 0.11, 0.33, 0.7, 0.15, 0.1, CREAM, 0, 0, 0, 0.02); k.cyl(0, 0.12, 0.39, 0.035, 0.035, 0.05, YEL, Math.PI / 2);
    k.group(0, 0.36, 0.02, 0.5, 0, 0, () => { k.box(0, 0, 0, 0.74, 0.16, 0.5, CREAM, 0, 0, 0, 0.04); for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) k.box(-0.24 + i * 0.13, 0.1, -0.13 + j * 0.13, 0.09, 0.07, 0.09, [YEL, BLUE, GRN][j]); k.box(0.28, 0.1, 0, 0.1, 0.07, 0.34, RED); });
    k.box(0, 0.62, -0.2, 0.74, 0.3, 0.16, CREAM, 0, 0, 0, 0.04); k.box(0, 0.88, -0.2, 0.54, 0.24, 0.12, RED, 0, 0, 0, 0.04); k.box(0, 0.88, -0.135, 0.44, 0.15, 0.02, 0xbfe8b0); k.cyl(0.42, 0.5, 0, 0.05, 0.05, 0.1, DK, 0, 0, Math.PI / 2); k.rod(0.46, 0.5, 0, 0.46, 0.78, 0.12, 0.022, STEEL); k.ball(0.46, 0.8, 0.13, 0.055, 0.055, 0.055, RED);
  },
  // OVER & OUT
  walkie(k) {
    for (const s of [-1, 1]) k.group(s * 0.21, 0, s * -0.04, 0, s * -0.22, 0, () => {
      k.box(0, 0.34, 0, 0.3, 0.66, 0.17, BLUE, 0, 0, 0, 0.05); k.rod(0.09, 0.64, -0.02, 0.09, 1.12, -0.02, 0.026, DK, 0.018); k.ball(0.09, 1.13, -0.02, 0.028, 0.028, 0.028, DK, 0, 0, 0, 8);
      k.box(0, 0.47, 0.085, 0.2, 0.17, 0.03, YEL, 0, 0, 0, 0.015); for (let i = 0; i < 4; i++) k.box(0, 0.415 + i * 0.037, 0.103, 0.15, 0.014, 0.01, DK, 0, 0, 0, 0);
      k.disc(0, 0.24, 0.09, 0.06, 0.03, RED, 16); k.box(-0.17, 0.42, 0, 0.04, 0.2, 0.09, YEL); k.cyl(-0.07, 0.69, 0, 0.035, 0.035, 0.05, YEL);
    });
  },
  // CLANKBOT 3000
  robot(k) {
    const S = 0xc3cad3;
    for (const s of [-1, 1]) { k.box(s * 0.13, 0.05, 0.04, 0.2, 0.1, 0.3, RED, 0, 0, 0, 0.03); k.box(s * 0.13, 0.2, 0, 0.13, 0.24, 0.14, S, 0, 0, 0, 0.02); k.cyl(s * 0.33, 0.66, 0, 0.09, 0.09, 0.08, RED, 0, 0, Math.PI / 2); k.rod(s * 0.38, 0.64, 0, s * 0.42, 0.46, 0.03, 0.05, S); k.rod(s * 0.42, 0.46, 0.03, s * 0.4, 0.36, 0.17, 0.048, S); k.tor(s * 0.4, 0.34, 0.23, 0.055, 0.022, RED, 0, 0, Math.PI * 0.75, Math.PI * 1.5, 14); k.disc(s * 0.09, 0.985, 0.15, 0.052, 0.04, RED, 16); k.disc(s * 0.09, 0.985, 0.172, 0.026, 0.02, YEL, 10); k.cyl(s * 0.2, 0.95, 0, 0.05, 0.05, 0.05, RED, 0, 0, Math.PI / 2); }
    k.box(0, 0.54, 0, 0.5, 0.44, 0.32, S, 0, 0, 0, 0.04); k.box(0, 0.57, 0.165, 0.34, 0.24, 0.03, DK); for (let i = 0; i < 3; i++) { k.disc(-0.1 + i * 0.1, 0.625, 0.185, 0.03, 0.02, [YEL, GRN, RED][i], 12); k.box(-0.1 + i * 0.1, 0.51, 0.185, 0.06, 0.035, 0.015, [SKY, YEL, SKY][i]); }
    k.cyl(0, 0.79, 0, 0.08, 0.08, 0.08, DK); k.box(0, 0.95, 0, 0.36, 0.26, 0.28, S, 0, 0, 0, 0.05); k.box(0, 0.88, 0.145, 0.2, 0.045, 0.02, DK); k.rod(0, 1.07, 0, 0, 1.18, 0, 0.012, STEEL); k.ball(0, 1.2, 0, 0.035, 0.035, 0.035, RED);
  },
  // SKY SCREAMER
  kite(k) {
    const Y = 0.82, P: [number, number][] = [[0, 0.42], [0.36, 0.06], [0, -0.5], [-0.36, 0.06]];
    [[RED, 0, 1], [YEL, 1, 2], [BLUE, 2, 3], [GRN, 3, 0]].forEach(([c, a, b]) => k.cut([[0, 0.06], P[a], P[b]], 0.02, c, 0, Y, 0, -0.12));
    k.rod(0, Y + 0.42, -0.07, 0, Y - 0.5, 0.05, 0.012, WHT); k.rod(-0.36, Y + 0.06, -0.02, 0.36, Y + 0.06, -0.02, 0.012, WHT);
    k.tube([[0, 0.33, 0.05], [0.1, 0.24, 0.06], [-0.06, 0.14, 0.04], [0.06, 0.05, 0.06], [-0.05, 0.0, 0.05]], 0.01, WHT, 24);
    for (const [x, y, c] of [[0.07, 0.26, PNK], [-0.02, 0.16, YEL], [0.03, 0.06, SKY]]) for (const s of [-1, 1]) k.cyl(x + s * 0.055, y, 0.055, 0.045, 0.004, 0.09, c, 0, 0, s * Math.PI / 2, 8);
  },
  // KEY-TONE 2000
  keys(k) {
    k.group(0, 0.13, 0, 0.42, 0, 0, () => {
      k.box(0, 0.06, 0, 1.2, 0.13, 0.52, DK, 0, 0, 0, 0.04); const C = [RED, ORG, YEL, LIME, GRN, TEAL, SKY, BLUE, PUR, PNK, RED, ORG];
      for (let i = 0; i < 12; i++) k.box(-0.495 + i * 0.09, 0.135, 0.11, 0.083, 0.04, 0.26, C[i], 0, 0, 0, 0.008); for (const i of [0, 1, 3, 4, 5, 7, 8, 10]) k.box(-0.45 + i * 0.09, 0.165, 0.05, 0.045, 0.045, 0.15, 0x101216, 0, 0, 0, 0.006);
      for (const s of [-1, 1]) { k.cyl(s * 0.44, 0.13, -0.14, 0.09, 0.09, 0.02, GREY); k.cyl(s * 0.44, 0.14, -0.14, 0.05, 0.05, 0.02, DK); } for (let i = 0; i < 4; i++) k.cyl(-0.18 + i * 0.12, 0.14, -0.14, 0.035, 0.035, 0.04, [RED, YEL, GRN, SKY][i]);
    });
    for (const s of [-1, 1]) k.box(s * 0.45, 0.07, -0.2, 0.06, 0.18, 0.06, DK);
  },
  // TWIRL TOP
  top(k) {
    k.group(0, 0, 0, 0, 0, -0.16, () => {
      k.turn([[0.004, 0], [0.03, 0.06], [0.05, 0.12]], STEEL); k.turn([[0.05, 0.12], [0.3, 0.28]], RED); k.turn([[0.3, 0.28], [0.46, 0.42]], YEL); k.turn([[0.46, 0.42], [0.48, 0.48], [0.46, 0.54]], BLUE); k.turn([[0.46, 0.54], [0.3, 0.64]], YEL); k.turn([[0.3, 0.64], [0.12, 0.72], [0.05, 0.75], [0.0, 0.75]], RED);
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; k.ball(Math.cos(a) * 0.4, 0.585, Math.sin(a) * 0.4, 0.045, 0.02, 0.045, WHT, Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5, 8); }
      k.rod(0, 0.72, 0, 0, 0.98, 0, 0.032, WHT); k.ball(0, 1.02, 0, 0.09, 0.07, 0.09, RED);
    });
  },
  // SNAP CAM
  camera(k) {
    k.box(0, 0.34, 0, 0.86, 0.54, 0.26, ORG, 0, 0, 0, 0.07); k.box(0, 0.62, 0, 0.36, 0.1, 0.22, ORG, 0, 0, 0, 0.04); k.box(0, 0.2, 0.135, 0.86, 0.05, 0.02, YEL, 0, 0, 0, 0);
    k.cyl(-0.06, 0.34, 0.18, 0.21, 0.21, 0.14, YEL, Math.PI / 2, 0, 0, 28); k.cyl(-0.06, 0.34, 0.26, 0.165, 0.165, 0.08, DK, Math.PI / 2, 0, 0, 26); k.ball(-0.06, 0.34, 0.28, 0.125, 0.125, 0.055, 0x3a5f9a); k.ball(-0.1, 0.39, 0.325, 0.025, 0.025, 0.012, WHT, 0, 0, 0, 8);
    k.box(0.3, 0.72, 0.02, 0.28, 0.24, 0.16, STEEL, 0, 0, 0, 0.03); k.box(0.3, 0.72, 0.105, 0.22, 0.17, 0.02, WHT); k.box(0, 0.63, 0.115, 0.15, 0.06, 0.02, DK); k.cyl(-0.3, 0.65, 0, 0.065, 0.065, 0.06, RED); k.disc(0.32, 0.5, 0.135, 0.035, 0.02, RED, 12);
  },
  // FUZZBERRY FRIENDS
  bear(k) {
    const F = 0xb8763a, L = 0xe9c795;
    k.ball(0, 0.36, 0, 0.27, 0.29, 0.23, F); k.ball(0, 0.34, 0.1, 0.19, 0.21, 0.15, L); k.ball(0, 0.78, 0.02, 0.24, 0.22, 0.21, F); k.ball(0, 0.71, 0.19, 0.11, 0.085, 0.09, L); k.ball(0, 0.745, 0.275, 0.036, 0.026, 0.024, DK, 0, 0, 0, 10);
    for (const s of [-1, 1]) { k.ball(s * 0.19, 0.97, 0, 0.085, 0.085, 0.05, F); k.ball(s * 0.19, 0.97, 0.03, 0.052, 0.052, 0.034, L); k.ball(s * 0.09, 0.81, 0.21, 0.026, 0.03, 0.02, DK, 0, 0, 0, 10); k.ball(s * 0.29, 0.42, 0.08, 0.09, 0.19, 0.1, F, -0.35, 0, s * 0.5); k.ball(s * 0.19, 0.1, 0.2, 0.11, 0.1, 0.2, F, 0, s * 0.3); k.ball(s * 0.24, 0.11, 0.385, 0.08, 0.08, 0.025, L, 0, s * 0.3); }
    k.tor(0, 0.575, 0.02, 0.185, 0.045, RED, Math.PI / 2, 0, 0, Math.PI * 2, 20); k.cut([[-0.16, 0.05], [0.16, 0.05], [0, -0.17]], 0.03, RED, 0, 0.53, 0.215, 0.25);
  },
  duck(k) {
    k.ball(0, 0.3, 0, 0.32, 0.27, 0.42, YEL); k.ball(0, 0.4, -0.36, 0.13, 0.11, 0.15, YEL, 0.6); k.ball(0, 0.74, 0.16, 0.24, 0.235, 0.24, YEL); k.ball(0, 0.69, 0.42, 0.115, 0.035, 0.12, ORG, -0.12); k.ball(0, 0.655, 0.4, 0.09, 0.028, 0.09, 0xd9601a, 0.12);
    for (const s of [-1, 1]) { k.ball(s * 0.3, 0.36, -0.06, 0.06, 0.14, 0.22, 0xeab000, 0.25, 0, s * -0.2); k.ball(s * 0.11, 0.81, 0.355, 0.035, 0.045, 0.025, DK, 0, 0, 0, 10); }
  },
  // the twisty cube: three layers, the top one caught mid-turn, no two faces solved
  cube(k) {
    const C = [TEAL, PNK, YEL, PUR, ORG, WHT], u = 0.3, g = 0.285; let n = 7;
    const pick = () => { n = (n * 73 + 41) % 997; return C[n % 6]; };
    k.group(0, 0, 0, 0, 0.5, 0, () => {
      for (let L = 0; L < 3; L++) k.group(0, 0.155 + L * u, 0, 0, L === 2 ? 0.52 : 0, 0, () => {
        k.box(0, 0, 0, u * 3 - 0.02, g, u * 3 - 0.02, 0x15171c, 0, 0, 0, 0.02);
        for (let f = 0; f < 4; f++) k.group(0, 0, 0, 0, f * Math.PI / 2, 0, () => { for (let i = -1; i < 2; i++) k.box(i * u, 0, u * 1.5 - 0.004, 0.245, 0.235, 0.022, pick(), 0, 0, 0, 0.018); });
        if (L === 2) for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) k.box(i * u, g / 2 + 0.004, j * u, 0.245, 0.022, 0.245, pick(), 0, 0, 0, 0.018);
      });
    });
  },
  // POCKET BLIP
  handheld(k) {
    k.group(0, 0.36, 0, -0.2, 0, 0, () => {
      k.box(0, 0, 0, 1.16, 0.64, 0.17, BLUE, 0, 0, 0, 0.08); k.box(0, 0, 0.055, 1.02, 0.6, 0.12, YEL, 0, 0, 0, 0.055); k.box(0, 0.02, 0.112, 0.5, 0.42, 0.03, DK, 0, 0, 0, 0.012); k.box(0, 0.03, 0.128, 0.4, 0.32, 0.012, 0xa9bf8a, 0, 0, 0, 0);
      // a little rocket and a ridge of mountains on the screen
      k.cut([[0, 0.1], [0.035, 0.03], [0.035, -0.04], [-0.035, -0.04], [-0.035, 0.03]], 0.008, 0x3a4a34, 0.02, 0.06, 0.137, 0, 0, -0.3); k.cut([[-0.2, -0.13], [-0.1, -0.03], [-0.03, -0.09], [0.07, 0.0], [0.2, -0.13]], 0.008, 0x5e7050, 0, 0.0, 0.136);
      k.box(-0.38, -0.02, 0.125, 0.2, 0.07, 0.04, BLUE, 0, 0, 0, 0.015); k.box(-0.38, -0.02, 0.125, 0.07, 0.2, 0.04, BLUE, 0, 0, 0, 0.015); k.disc(0.34, -0.06, 0.125, 0.055, 0.05, RED, 18); k.disc(0.44, 0.06, 0.125, 0.055, 0.05, RED, 18);
      for (let i = 0; i < 3; i++) k.box(0.34 + i * 0.045, -0.2, 0.118, 0.022, 0.09, 0.01, DK, 0, 0, -0.4, 0); k.box(0, 0.33, -0.03, 0.4, 0.06, 0.08, GREY);
    });
    k.box(0, 0.05, -0.04, 0.5, 0.1, 0.28, DK);
  },
  // the garden soaker: a tank on top, a pump underneath
  blaster(k) {
    k.group(0, 0.5, 0, 0, Math.PI / 2, 0, () => {
      k.box(0, 0.02, 0.08, 0.17, 0.2, 0.86, LIME, 0, 0, 0, 0.05); k.box(0, 0.04, -0.4, 0.15, 0.16, 0.2, ORG, 0, 0, 0, 0.05); k.cyl(0, 0.03, 0.62, 0.075, 0.055, 0.24, ORG, Math.PI / 2); k.cyl(0, 0.03, 0.75, 0.035, 0.035, 0.05, YEL, Math.PI / 2);
      k.group(0, 0.27, -0.02, 0, 0, 0, () => { k.cyl(0, 0, 0, 0.14, 0.14, 0.38, SKY, Math.PI / 2, 0, 0, 24); k.ball(0, 0, 0.19, 0.14, 0.14, 0.09, SKY); k.ball(0, 0, -0.19, 0.14, 0.14, 0.09, SKY); k.tor(0, 0, 0.08, 0.142, 0.012, WHT); k.tor(0, 0, -0.08, 0.142, 0.012, WHT); k.cyl(0, 0, -0.3, 0.06, 0.06, 0.07, ORG, Math.PI / 2); });
      k.rod(0, -0.13, 0.1, 0, -0.13, 0.62, 0.028, GREY); k.box(0, -0.14, 0.42, 0.13, 0.12, 0.26, ORG, 0, 0, 0, 0.045); k.box(0, -0.2, -0.2, 0.12, 0.32, 0.15, LIME, 0.28, 0, 0, 0.045); k.tor(0, -0.14, -0.04, 0.07, 0.017, LIME, 0, Math.PI / 2, 0); k.rod(0, -0.09, -0.04, 0, -0.19, -0.03, 0.017, ORG);
      for (const s of [-1, 1]) k.cut([[-0.2, 0], [0.04, 0.05], [0, 0.01], [0.24, 0], [0, -0.05], [0.03, -0.01]], 0.012, YEL, s * 0.09, 0.03, 0.14, 0, s * Math.PI / 2);
    });
    k.box(-0.2, 0.05, 0, 0.1, 0.1, 0.22, DK); k.rod(-0.2, 0.08, 0, -0.2, 0.42, 0, 0.02, DK); k.box(0.3, 0.05, 0, 0.1, 0.1, 0.22, DK); k.rod(0.3, 0.08, 0, 0.3, 0.42, 0, 0.02, DK);
  },
  // alphabet blocks
  blocks(k) {
    const letter = (ch: 'A' | 'B' | 'C', c: number) => {
      const S: Record<string, [number, number, number, number, number][]> = {
        A: [[-0.055, 0, 0.035, 0.24, -0.22], [0.055, 0, 0.035, 0.24, 0.22], [0, -0.03, 0.11, 0.03, 0]],
        B: [[-0.06, 0, 0.035, 0.22, 0], [0.01, 0.095, 0.12, 0.032, 0], [0.01, 0, 0.12, 0.032, 0], [0.01, -0.095, 0.12, 0.032, 0], [0.07, 0.048, 0.032, 0.08, 0], [0.07, -0.048, 0.032, 0.08, 0]],
        C: [[-0.06, 0, 0.035, 0.2, 0], [0.01, 0.095, 0.13, 0.035, 0], [0.01, -0.095, 0.13, 0.035, 0]],
      };
      for (const [x, y, w, h, r] of S[ch]) k.box(x, y, 0.215, w, h, 0.02, c, 0, 0, r, 0);
    };
    const block = (ch: 'A' | 'B' | 'C', c: number) => { k.box(0, 0, 0, 0.42, 0.42, 0.42, CREAM, 0, 0, 0, 0.025); for (let f = 0; f < 4; f++) k.group(0, 0, 0, 0, f * Math.PI / 2, 0, () => { for (const [x, y, w, h] of [[0, 0.17, 0.38, 0.035], [0, -0.17, 0.38, 0.035], [0.17, 0, 0.035, 0.38], [-0.17, 0, 0.035, 0.38]]) k.box(x, y, 0.206, w, h, 0.016, c, 0, 0, 0, 0); letter(ch, c); }); };
    k.group(-0.24, 0.21, 0, 0, 0.18, 0, () => block('A', RED)); k.group(0.25, 0.21, 0.03, 0, -0.26, 0, () => block('B', BLUE)); k.group(0.0, 0.63, 0.01, 0, 0.06, 0, () => block('C', GRN));
  },
  // STAX-A-LOT
  bricks(k) {
    const B = (x: number, y: number, z: number, nx: number, nz: number, c: number) => { const u = 0.17, h = 0.2; k.box(x, y + h / 2, z, nx * u - 0.008, h - 0.006, nz * u - 0.008, c, 0, 0, 0, 0.014); for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) k.cyl(x + (i - (nx - 1) / 2) * u, y + h + 0.025, z + (j - (nz - 1) / 2) * u, 0.055, 0.055, 0.05, c, 0, 0, 0, 14); };
    B(-0.17, 0, 0, 4, 2, RED); B(0.34, 0, 0, 2, 2, YEL); B(0.085, 0.2, 0, 3, 2, BLUE); B(-0.34, 0.2, 0, 2, 2, GRN); B(-0.085, 0.4, 0, 4, 2, ORG); B(0.085, 0.6, 0, 2, 2, PUR); B(0.0, 0.8, 0, 2, 2, LIME);
  },
  // a wooden pull-along locomotive
  train(k) {
    k.box(0, 0.2, 0, 0.4, 0.1, 1.06, RED, 0, 0, 0, 0.03); k.cyl(0, 0.42, 0.18, 0.19, 0.19, 0.62, BLUE, Math.PI / 2, 0, 0, 26); k.disc(0, 0.42, 0.5, 0.2, 0.05, YEL); k.disc(0, 0.42, 0.53, 0.09, 0.05, RED);
    k.box(0, 0.5, -0.34, 0.4, 0.5, 0.34, BLUE, 0, 0, 0, 0.03); k.box(0, 0.79, -0.34, 0.5, 0.07, 0.46, RED, 0, 0, 0, 0.03); for (const s of [-1, 1]) k.box(s * 0.2, 0.58, -0.34, 0.02, 0.18, 0.19, 0xcfe6f4);
    k.cyl(0, 0.68, 0.32, 0.06, 0.06, 0.16, YEL); k.cyl(0, 0.8, 0.32, 0.07, 0.13, 0.11, YEL); k.ball(0, 0.63, 0.06, 0.075, 0.08, 0.075, YEL);
    for (const s of [-1, 1]) { k.wheel(s * 0.22, 0.16, -0.32, 0.16, 0.07, YEL, RED); for (const z of [0.05, 0.34]) k.wheel(s * 0.22, 0.11, z, 0.11, 0.07, YEL, RED); k.rod(s * 0.265, 0.15, -0.3, s * 0.265, 0.12, 0.34, 0.018, WHT); }
    k.cut([[-0.2, 0], [0.2, 0], [0.1, 0.13], [-0.1, 0.13]], 0.09, YEL, 0, 0.07, 0.57);
  },
  // stacking rings
  rings(k) {
    k.cyl(0, 0.05, 0, 0.34, 0.32, 0.1, WHT); k.cyl(0, 0.5, 0, 0.09, 0.05, 0.84, WHT); const C = [RED, ORG, YEL, GRN, BLUE, PUR];
    for (let i = 0; i < 6; i++) k.tor(0, 0.17 + i * 0.125, 0, 0.27 - i * 0.031, 0.072, C[i], Math.PI / 2, 0, 0, Math.PI * 2, 30); k.ball(0, 0.96, 0, 0.1, 0.1, 0.1, RED);
  },
  // jack-in-the-box
  jack(k) {
    k.box(0, 0.2, 0, 0.44, 0.4, 0.44, RED, 0, 0, 0, 0.02); for (let f = 0; f < 4; f++) k.group(0, 0.2, 0, 0, f * Math.PI / 2, 0, () => { k.cut(star(5, 0.14, 0.062), 0.02, YEL, 0, 0, 0.225); for (const [x, y, w, h] of [[0, 0.18, 0.44, 0.04], [0, -0.18, 0.44, 0.04], [0.2, 0, 0.04, 0.4], [-0.2, 0, 0.04, 0.4]]) k.box(x, y, 0.222, w, h, 0.02, YEL, 0, 0, 0, 0); });
    k.group(0, 0.4, -0.22, -0.55, 0, 0, () => k.box(0, 0.2, 0, 0.44, 0.44, 0.04, BLUE)); k.rod(0.22, 0.2, 0, 0.3, 0.2, 0, 0.02, STEEL); k.rod(0.3, 0.2, 0, 0.3, 0.1, 0.06, 0.02, STEEL); k.ball(0.33, 0.09, 0.065, 0.04, 0.03, 0.03, YEL);
    for (let i = 0; i < 7; i++) k.tor(0, 0.42 + i * 0.05, 0, 0.11, 0.018, i & 1 ? YEL : BLUE, Math.PI / 2 + 0.1, 0, 0, Math.PI * 2, 18);
    k.cyl(0, 0.79, 0, 0.16, 0.06, 0.1, YEL); k.ball(0, 0.92, 0, 0.14, 0.14, 0.13, 0xf3d2b3); k.ball(0, 0.91, 0.14, 0.036, 0.036, 0.036, RED, 0, 0, 0, 12); k.tor(0, 0.9, 0.118, 0.06, 0.012, RED, 0, 0, Math.PI, Math.PI, 12);
    for (const s of [-1, 1]) { k.ball(s * 0.05, 0.96, 0.118, 0.018, 0.024, 0.014, DK, 0, 0, 0, 8); k.tube([[s * 0.04, 1.0, 0], [s * 0.15, 1.16, 0], [s * 0.27, 1.08, 0.01], [s * 0.3, 0.97, 0.02]], 0.055, s < 0 ? PUR : GRN, 12); k.ball(s * 0.3, 0.93, 0.02, 0.038, 0.038, 0.038, YEL, 0, 0, 0, 10); k.box(s * 0.2, 0.74, 0.04, 0.16, 0.05, 0.05, PUR, 0, 0, s * 0.5); k.ball(s * 0.29, 0.785, 0.05, 0.04, 0.04, 0.04, WHT, 0, 0, 0, 10); }
  },
  drum(k) {
    k.cyl(0, 0.36, 0, 0.42, 0.42, 0.5, RED, 0, 0, 0, 34); for (const y of [0.1, 0.62]) k.cyl(0, y, 0, 0.45, 0.45, 0.07, YEL, 0, 0, 0, 34); k.cyl(0, 0.67, 0, 0.4, 0.4, 0.03, WHT, 0, 0, 0, 32);
    const n = 10; for (let i = 0; i < n; i++) { const a = i / n * 6.2832, b = a + Math.PI / n, c = a - Math.PI / n; for (const t of [b, c]) k.rod(Math.cos(a) * 0.435, 0.6, Math.sin(a) * 0.435, Math.cos(t) * 0.435, 0.12, Math.sin(t) * 0.435, 0.013, WHT, 0.013, 5); }
    for (const s of [-1, 1]) { k.rod(s * 0.06, 0.72, 0.2, s * 0.34, 0.9, -0.34, 0.022, CREAM); k.ball(s * 0.06, 0.72, 0.2, 0.045, 0.045, 0.045, BLUE, 0, 0, 0, 10); }
  },
  // dress-up crown on its cushion
  crown(k) {
    k.box(0, 0.13, 0, 0.84, 0.2, 0.84, PUR, 0, 0.4, 0, 0.1); for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const c = Math.cos(0.4), s = Math.sin(0.4); k.ball((x * c + z * s) * 0.42, 0.11, (z * c - x * s) * 0.42, 0.045, 0.06, 0.045, YEL, 0, 0, 0, 8); }
    k.cyl(0, 0.35, 0, 0.3, 0.32, 0.2, YEL, 0, 0, 0, 30, true); k.cyl(0, 0.34, 0, 0.28, 0.29, 0.2, 0xb98a00, 0, 0, 0, 24); k.tor(0, 0.25, 0, 0.305, 0.03, YEL, Math.PI / 2, 0, 0, Math.PI * 2, 30);
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + 0.39; k.group(Math.sin(a) * 0.318, 0.44, Math.cos(a) * 0.318, 0, a, 0, () => { k.cut([[-0.12, 0], [0.12, 0], [0, 0.26]], 0.03, YEL, 0, 0, 0, 0.12); k.ball(0, 0.28, 0.03, 0.04, 0.04, 0.04, i & 1 ? RED : SKY, 0, 0, 0, 10); k.ball(0, -0.08, 0.02, 0.042, 0.042, 0.025, i & 1 ? GRN : PNK, 0, 0, 0, 10); }); }
  },
  // ROSEBERRY MANOR
  castle(k) {
    const P = 0xf6b9d3, L = 0xfbe9f1, R = 0x9a63c9; k.box(0, 0.05, 0, 1.04, 0.1, 0.6, LIME, 0, 0, 0, 0.03); k.box(0, 0.4, -0.02, 0.62, 0.62, 0.36, P, 0, 0, 0, 0.02);
    for (let i = 0; i < 5; i++) k.box(-0.25 + i * 0.125, 0.74, 0.13, 0.075, 0.08, 0.06, L);
    k.cyl(0, 0.24, 0.17, 0.1, 0.1, 0.03, R, Math.PI / 2); k.box(0, 0.17, 0.17, 0.2, 0.16, 0.03, R); k.disc(0, 0.6, 0.165, 0.075, 0.02, YEL, 18);
    for (const [x, z, r, h] of [[-0.38, 0.1, 0.13, 0.78], [0.38, 0.1, 0.13, 0.78], [0, -0.1, 0.15, 1.02]]) { k.cyl(x, h / 2 + 0.05, z, r, r, h, L, 0, 0, 0, 22); k.cyl(x, h + 0.09, z, r * 1.18, r * 1.18, 0.07, P, 0, 0, 0, 22); k.cyl(x, h + 0.3, z, r * 1.24, 0.005, 0.36, R, 0, 0, 0, 22); k.ball(x, h + 0.49, z, 0.028, 0.028, 0.028, YEL, 0, 0, 0, 8); k.box(x, h * 0.72, z + r * 0.97, 0.07, 0.13, 0.03, SKY); k.rod(x, h + 0.46, z, x, h + 0.64, z, 0.008, STEEL); k.cut([[0, 0.05], [0.13, 0], [0, -0.05]], 0.012, PNK, x, h + 0.59, z); }
  },
  // a rocking unicorn
  unicorn(k) {
    const W = 0xf4f1f8;
    for (const s of [-1, 1]) { k.tube([[s * 0.17, 0.2, -0.62], [s * 0.17, 0.05, -0.32], [s * 0.17, 0.02, 0], [s * 0.17, 0.05, 0.32], [s * 0.17, 0.2, 0.62]], 0.032, BRN, 20); k.rod(s * 0.14, 0.46, 0.24, s * 0.17, 0.05, 0.36, 0.055, W, 0.045); k.rod(s * 0.14, 0.46, -0.24, s * 0.17, 0.05, -0.36, 0.055, W, 0.045); }
    k.rod(-0.17, 0.05, 0.34, 0.17, 0.05, 0.34, 0.025, BRN); k.rod(-0.17, 0.05, -0.34, 0.17, 0.05, -0.34, 0.025, BRN);
    k.ball(0, 0.56, 0, 0.18, 0.18, 0.38, W); k.rod(0, 0.62, 0.24, 0, 0.98, 0.44, 0.12, W, 0.09); k.ball(0, 1.0, 0.52, 0.1, 0.11, 0.2, W, 0.4); k.ball(0, 0.94, 0.66, 0.075, 0.07, 0.07, 0xf3c9dc); k.cyl(0, 1.24, 0.52, 0.035, 0.002, 0.28, YEL, 0.3, 0, 0, 12);
    for (const s of [-1, 1]) { k.cyl(s * 0.06, 1.12, 0.42, 0.035, 0.004, 0.11, W, 0, 0, -s * 0.2, 8); k.ball(s * 0.088, 1.03, 0.56, 0.02, 0.026, 0.02, DK, 0, 0, 0, 8); }
    const M = [PNK, PUR, SKY, PNK, PUR]; for (let i = 0; i < 5; i++) k.ball(0, 1.08 - i * 0.09, 0.36 - i * 0.055, 0.055, 0.075, 0.085, M[i], -0.5); for (let i = 0; i < 3; i++) k.ball((i - 1) * 0.04, 0.54 - i * 0.05, -0.44 - i * 0.04, 0.045, 0.15, 0.06, M[i], 0.6);
    k.box(0, 0.735, -0.02, 0.26, 0.05, 0.3, PUR, 0, 0, 0, 0.025); k.tor(0, 0.56, -0.02, 0.19, 0.016, YEL);
  },
  gumball(k) {
    k.cyl(0, 0.04, 0, 0.26, 0.24, 0.08, RED, 0, 0, 0, 28); k.cyl(0, 0.24, 0, 0.2, 0.17, 0.34, RED, 0, 0, 0, 28); k.cyl(0, 0.43, 0, 0.22, 0.22, 0.05, STEEL, 0, 0, 0, 28); k.box(0, 0.27, 0.185, 0.17, 0.2, 0.05, STEEL, 0, 0, 0, 0.015); k.disc(0, 0.3, 0.215, 0.05, 0.03, YEL, 16); k.box(0, 0.3, 0.235, 0.09, 0.022, 0.02, DK); k.box(0, 0.195, 0.215, 0.08, 0.06, 0.02, DK);
    const C = [RED, YEL, BLUE, GRN, PNK, ORG, WHT, PUR]; let j = 0;
    // the globe, drawn as the sweets pressed against the glass
    const rows = k.q === 2 ? 9 : k.q === 1 ? 7 : 5; for (let r = 0; r < rows; r++) { const a = -Math.PI * 0.42 + (r / (rows - 1)) * Math.PI * 0.72, y = 0.7 + Math.sin(a) * 0.235, R = Math.cos(a) * 0.235, n = Math.max(1, Math.round(R * 2 * Math.PI / (2.05 * 1.25 / rows * 0.62))); for (let i = 0; i < n; i++) { const t = (i + (r & 1) * 0.5) / n * 6.2832, q = 0.44 / rows; k.ball(Math.cos(t) * R, y, Math.sin(t) * R, q, q, q, C[(j = (j * 5 + 3 + i) % 8)], 0, 0, 0, 11); } }
    k.ball(0, 0.7, 0, 0.2, 0.2, 0.2, 0xe9dfe6, 0, 0, 0, 16); k.cyl(0, 0.965, 0, 0.17, 0.13, 0.08, RED, 0, 0, 0, 26); k.ball(0, 1.02, 0, 0.055, 0.045, 0.055, STEEL);
  },
  lolly(k) {
    k.rod(0, 0, 0, 0, 0.66, 0, 0.024, WHT); k.cyl(0, 0.86, 0, 0.3, 0.3, 0.09, WHT, Math.PI / 2, 0, 0, 36);
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) { const a = i / 6 * 6.2832; k.tube([[0, 0.86, s * 0.045], [Math.cos(a) * 0.12, 0.86 + Math.sin(a) * 0.12, s * 0.05], [Math.cos(a + 0.75) * 0.21, 0.86 + Math.sin(a + 0.75) * 0.21, s * 0.05], [Math.cos(a + 1.35) * 0.285, 0.86 + Math.sin(a + 1.35) * 0.285, s * 0.045]], 0.033, [RED, PNK, ORG][i % 3], 14); }
    k.tor(0, 0.86, 0, 0.3, 0.045, RED, 0, 0, 0, Math.PI * 2, 36);
  },
  // a coil walking down over its own arch
  spring(k) {
    const C = [RED, ORG, YEL, GRN, SKY, BLUE, PUR, PNK], n = k.q === 2 ? 30 : k.q === 1 ? 22 : 11;
    for (let i = 0; i < n; i++) { const t = i / (n - 1), a = Math.PI * t; k.tor(-Math.cos(a) * 0.36, 0.06 + Math.sin(a) * 0.58, 0, 0.2, k.q ? 0.017 : 0.026, C[Math.floor(t * 7.99)], Math.PI / 2, a - Math.PI / 2 + Math.PI / 2, 0, Math.PI * 2, 24); }
  },
  // a tin propeller plane
  plane(k) {
    k.cyl(0, 0.36, -0.12, 0.16, 0.07, 0.86, ORG, -Math.PI / 2, 0, 0, 24); k.ball(0, 0.36, 0.34, 0.16, 0.16, 0.14, YEL); k.ball(0, 0.46, 0.08, 0.1, 0.12, 0.17, 0x9fd4ee); k.box(0, 0.36, 0.12, 1.3, 0.045, 0.28, WHT, 0, 0, 0, 0.02); for (const s of [-1, 1]) { k.box(s * 0.52, 0.362, 0.12, 0.2, 0.05, 0.285, ORG, 0, 0, 0, 0.02); k.cut(star(5, 0.09, 0.04), 0.06, BLUE, s * 0.32, 0.36, 0.12, Math.PI / 2); k.wheel(s * 0.17, 0.08, 0.2, 0.08, 0.05, WHT); k.rod(s * 0.17, 0.1, 0.2, s * 0.1, 0.28, 0.16, 0.016, STEEL); }
    k.box(0, 0.4, -0.5, 0.46, 0.035, 0.15, WHT); k.cut([[-0.09, 0], [0.09, 0], [-0.02, 0.24], [-0.09, 0.24]], 0.035, BLUE, 0, 0.42, -0.5, 0, Math.PI / 2); k.disc(0, 0.36, 0.48, 0.045, 0.05, RED, 12); k.box(0, 0.36, 0.49, 0.055, 0.56, 0.02, DK, 0, 0, 0.5, 0.01);
  },
  beach(k) {
    const C = [RED, WHT, BLUE, WHT, YEL, WHT]; for (let i = 0; i < 6; i++) k.geo(new THREE.SphereGeometry(0.44, Math.max(2, k.seg(6) - 3), k.seg(20), i * Math.PI / 3, Math.PI / 3), _m.compose(_p.set(0, 0.44, 0), _q.setFromEuler(_e.set(0.5, 0.3, 0.35)), _s.set(1, 1, 1)), C[i]);
    k.group(0, 0.44, 0, 0.5, 0.3, 0.35, () => { k.cyl(0, 0.436, 0, 0.075, 0.075, 0.018, WHT); k.cyl(0, -0.436, 0, 0.075, 0.075, 0.018, WHT); });
  },
  xylo(k) {
    for (const s of [-1, 1]) k.rod(-0.55, 0.12 + 0.08, s * 0.17, 0.55, 0.12 + 0.08, s * 0.1, 0.03, WHT); for (const x of [-0.5, 0.5]) k.box(x, 0.09, 0, 0.07, 0.18, 0.4, BLUE); const C = [RED, ORG, YEL, LIME, GRN, TEAL, BLUE, PUR];
    for (let i = 0; i < 8; i++) { const L = 0.62 - i * 0.045; k.box(-0.455 + i * 0.13, 0.25, 0, 0.1, 0.035, L, C[i], 0, 0, 0, 0.014); for (const s of [-1, 1]) k.cyl(-0.455 + i * 0.13, 0.275, s * L * 0.38, 0.015, 0.015, 0.02, STEEL, 0, 0, 0, 8); }
    k.rod(-0.3, 0.34, 0.18, 0.28, 0.32, -0.1, 0.016, CREAM); k.ball(0.28, 0.32, -0.1, 0.05, 0.05, 0.05, RED, 0, 0, 0, 12); k.rod(-0.05, 0.32, 0.26, 0.42, 0.33, 0.08, 0.016, CREAM); k.ball(0.42, 0.33, 0.08, 0.05, 0.05, 0.05, BLUE, 0, 0, 0, 12);
  },
  scooter(k) {
    k.box(0, 0.13, -0.08, 0.15, 0.035, 0.62, TEAL, 0, 0, 0, 0.015); k.box(0, 0.152, -0.08, 0.12, 0.012, 0.46, DK, 0, 0, 0, 0); for (const z of [0.4, -0.46]) k.wheel(0, 0.1, z, 0.1, 0.05, WHT, PNK); k.rod(0, 0.12, 0.2, 0, 0.26, 0.34, 0.03, TEAL); k.rod(0, 0.1, 0.4, 0, 1.0, 0.26, 0.027, STEEL); k.rod(0, 0.3, 0.37, 0, 0.42, 0.35, 0.04, TEAL);
    k.rod(-0.22, 1.0, 0.26, 0.22, 1.0, 0.26, 0.022, STEEL); for (const s of [-1, 1]) { k.rod(s * 0.12, 1.0, 0.26, s * 0.25, 1.0, 0.26, 0.034, PNK); for (let i = 0; i < 3; i++) k.rod(s * 0.25, 1.0, 0.26, s * (0.33 + i * 0.02), 0.84 + i * 0.05, 0.22 + i * 0.04, 0.008, [YEL, PNK, SKY][i], 0.008, 4); } k.box(0, 0.23, -0.46, 0.08, 0.02, 0.2, TEAL, 0.3);
  },
  // a dog twisted out of one long balloon
  poodle(k) {
    const c = SKY, s1 = (x: number, y: number, z: number, L: number, r: number, ax: number, az = 0) => k.ball(x, y, z, r, L, r, c, ax, 0, az, 18);
    for (const s of [-1, 1]) { s1(s * 0.09, 0.2, 0.22, 0.2, 0.082, -0.06, s * 0.1); s1(s * 0.09, 0.2, -0.26, 0.2, 0.082, 0.06, s * 0.1); s1(s * 0.09, 0.93, 0.3, 0.12, 0.066, -0.45, -s * 0.5); }
    s1(0, 0.45, -0.02, 0.27, 0.105, Math.PI / 2); s1(0, 0.62, 0.27, 0.19, 0.09, 0.12); s1(0, 0.82, 0.45, 0.17, 0.085, Math.PI / 2 + 0.12); s1(0, 0.62, -0.36, 0.2, 0.06, -0.5); k.ball(0, 0.83, -0.47, 0.022, 0.03, 0.022, c, 0, 0, 0, 8); k.ball(0, 0.8, 0.62, 0.03, 0.03, 0.035, 0x2f86c8, 0, 0, 0, 8);
  },
  // a paper donkey full of sweets
  donkey(k) {
    const C = [PNK, YEL, SKY, LIME, ORG, PUR]; const wrap = (x: number, y: number, z: number, w: number, h: number, d: number, n: number, o: number) => { for (let i = 0; i < n; i++) k.box(x, y - h / 2 + (i + 0.5) * h / n, z, w + (i & 1 ? 0.02 : 0), h / n + 0.008, d + (i & 1 ? 0.02 : 0), C[(i + o) % 6], 0, 0, 0, 0.008); };
    for (const sx of [-1, 1]) for (const z of [0.24, -0.24]) wrap(sx * 0.12, 0.2, z, 0.12, 0.4, 0.13, 5, sx + 2);
    wrap(0, 0.54, 0, 0.36, 0.32, 0.7, 5, 1); k.group(0, 0.78, 0.36, 0.35, 0, 0, () => { wrap(0, 0.04, 0, 0.2, 0.34, 0.2, 5, 3); }); k.group(0, 1.0, 0.5, 0.2, 0, 0, () => { wrap(0, 0, 0.02, 0.21, 0.2, 0.42, 3, 0); }); for (const s of [-1, 1]) { k.box(s * 0.075, 1.18, 0.38, 0.06, 0.2, 0.04, PNK, -0.1, 0, -s * 0.14); k.disc(s * 0.108, 1.03, 0.56, 0.03, 0.01, WHT, 10); k.ball(s * 0.112, 1.03, 0.57, 0.018, 0.022, 0.022, DK, 0, 0, 0, 8); }
    for (let i = 0; i < 4; i++) k.rod(0, 0.62, -0.34, (i - 1.5) * 0.05, 0.32, -0.46, 0.012, C[i], 0.012, 5);
  },
  gift(k) {
    k.box(0, 0.34, 0, 0.78, 0.66, 0.78, BLUE, 0, 0, 0, 0.02); k.box(0, 0.7, 0, 0.84, 0.16, 0.84, BLUE, 0, 0, 0, 0.02); for (const [w, d] of [[0.17, 0.79], [0.79, 0.17]]) k.box(0, 0.34, 0, w, 0.67, d, YEL, 0, 0, 0, 0); for (const [w, d] of [[0.17, 0.855], [0.855, 0.17]]) k.box(0, 0.7, 0, w, 0.172, d, YEL, 0, 0, 0, 0);
    for (const s of [-1, 1]) { k.tor(s * 0.16, 0.88, 0, 0.12, 0.04, YEL, 0, 0, s * 0.5, Math.PI * 2, 18); k.cut([[0, 0.05], [0.24, -0.02], [0.2, -0.08], [0, -0.03]], 0.05, YEL, 0, 0.8, 0.1, 0, s > 0 ? 0 : Math.PI); } k.ball(0, 0.83, 0, 0.065, 0.06, 0.065, YEL);
  },
};
function star(n: number, R: number, r: number): [number, number][] { const o: [number, number][] = []; for (let i = 0; i < n * 2; i++) { const a = Math.PI / 2 + i * Math.PI / n, q = i & 1 ? r : R; o.push([Math.cos(a) * q, Math.sin(a) * q]); } return o; }

export const TOY_KINDS = Object.keys(POSE) as ToyKind[];
const cache = new Map<string, Toy>();
export function toy(kind: ToyKind, q: Detail): Toy {
  const key = kind + q; let t = cache.get(key);
  if (t) return t;
  const k = new Kit(q); POSE[kind](k);
  // stand it on the floor, centred: authoring only has to be close
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let i = 0; i < k.pos.length; i += 3) { const x = k.pos[i], y = k.pos[i + 1], z = k.pos[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  for (let i = 0; i < k.pos.length; i += 3) { k.pos[i] -= cx; k.pos[i + 1] -= y0; k.pos[i + 2] -= cz; }
  t = { pos: new Float32Array(k.pos), nor: new Float32Array(k.nor), col: new Float32Array(k.col), idx: new Uint32Array(k.idx), h: y1 - y0, w: x1 - x0, d: z1 - z0 };
  cache.set(key, t);
  return t;
}

/** Put one toy into a batch: at (x, y, z) in render space, `yaw` about y (0 faces +z), `s` its scale. */
export function stamp(b: Batch, t: Toy, x: number, y: number, z: number, yaw: number, s: number, tint = 1) {
  const c = Math.cos(yaw), n = Math.sin(yaw), base = b.pos.length / 3, P = t.pos, N = t.nor, C = t.col;
  for (let i = 0; i < P.length; i += 3) {
    b.pos.push(x + (P[i] * c + P[i + 2] * n) * s, y + P[i + 1] * s, z + (P[i + 2] * c - P[i] * n) * s);
    b.nor.push(N[i] * c + N[i + 2] * n, N[i + 1], N[i + 2] * c - N[i] * n);
    b.col.push(C[i] * tint, C[i + 1] * tint, C[i + 2] * tint); b.uv.push(0, 0);
  }
  for (let i = 0; i < t.idx.length; i++) b.idx.push(base + t.idx[i]);
}
/** One toy as its own geometry, for the ones that move. */
export function toyGeometry(kind: ToyKind, q: Detail): THREE.BufferGeometry {
  const t = toy(kind, q), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(t.pos.slice(), 3)); g.setAttribute('normal', new THREE.BufferAttribute(t.nor.slice(), 3)); g.setAttribute('color', new THREE.BufferAttribute(t.col.slice(), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(t.pos.length / 3 * 2), 2)); g.setIndex(new THREE.BufferAttribute(t.idx.slice(), 1)); g.computeBoundingSphere();
  return g;
}
/** The shared finish: moulded plastic. */
export const toyMaterial = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.44, metalness: 0 });

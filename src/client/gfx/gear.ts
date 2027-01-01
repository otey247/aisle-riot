// What can be bolted onto a cart, and what can be hung on a backpack: modelled here, out of the same few shapes and in the
// same materials as the rest of the toys, so there is nothing to load and no program to build. What each of them is called
// and what it takes to get it is in ../looks.ts; the order here is the order there.
import * as THREE from 'three';
import { clamp } from '../../sim/util';
import { Mold, X, cap, cone, cyl, lathe, rbox, shade, sph, tor } from './charkit';
import { X0, X1, Y1, ZF, ZR } from './cart';

const STEEL = 0xc9ced6, RUBBER = 0x1b1d21, YELLOW = 0xffc91f, RED = 0xd5202c, WHITE = 0xf4f2ec, CARD = 0xb98a54, BRASS = 0xe2ae2c, CONE = 0xf26a12;
type Col = THREE.Color | number;
type P3 = [number, number, number];

/** A bar from one point to the next, and round the corners between them. */
function bar(m: Mold, pts: P3[], r: number, col: Col, seg = 8) {
  const up = new THREE.Vector3(0, 1, 0), a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
  pts.forEach((p, i) => {
    if (i && i < pts.length - 1) m.add(sph(r, seg, 6), col, X(...p));
    if (!i) return;
    a.set(...pts[i - 1]); b.set(...p); const d = b.clone().sub(a), l = d.length();
    m.add(cyl(r, r, l, seg), col, new THREE.Matrix4().compose(a.add(b).multiplyScalar(0.5), q.setFromUnitVectors(up, d.divideScalar(l)), one));
  });
}
/** A sheet of cloth, paper or card: a point for every u and v from 0 to 1, seen from both sides. */
function sheet(nu: number, nv: number, at: (u: number, v: number) => P3): THREE.BufferGeometry {
  const p: number[] = [], ix: number[] = [], n = (nu + 1) * (nv + 1);
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) p.push(...at(i / nu, j / nv));
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * (nv + 1) + j, b = a + nv + 1; ix.push(a, b, a + 1, b, b + 1, a + 1); }
  const back = ix.map(i => i + n), g = new THREE.BufferGeometry(); for (let i = 0; i < back.length; i += 3) [back[i], back[i + 1]] = [back[i + 1], back[i]];
  g.setAttribute('position', new THREE.Float32BufferAttribute([...p, ...p], 3)); g.setIndex([...ix, ...back]); g.computeVertexNormals();
  return g;
}

// ---------- carts: in the cart's own frame (cart.ts) ----------
/** col: whose cart it is */
const PARTS: ((m: Mold, col: THREE.Color) => void)[] = [
  // streamers: a bunch of ribbons out of each end of the handle
  (m, col) => {
    const tones = [0xff4fa0, WHITE, col, 0x35c3e8, YELLOW];
    for (const s of [-1, 1]) for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2, r = 0.05 + 0.035 * ((i * 5) % 3), l = 0.27 + 0.05 * ((i * 7) % 4), w = 0.009;
      m.add(sheet(1, 7, (u, v) => { const k = v * l, out = r * Math.sin(Math.min(1, v * 1.5) * Math.PI / 2), t = a + v * 0.5; return [-0.62 - 0.02 - k * 0.22 + Math.cos(t) * out + (u - 0.5) * 2 * w, 1.016 - k * 0.94 + 0.055 * Math.sin(v * Math.PI) + Math.sin(a) * 0.012, s * (0.3 + 0.05 * Math.sin(v * 2.2)) + Math.sin(t) * out]; }), tones[i % tones.length]);
    }
    for (const s of [-1, 1]) m.add(cyl(0.024, 0.032, 0.05, 12), WHITE, X(-0.62, 1.016, s * 0.315, s * Math.PI / 2));
  },
  // a rubber duck on the front rim, looking where it is going
  m => {
    const x = X1 - 0.02, y = Y1 + 0.012;
    m.add(sph(0.088, 18, 12), YELLOW, X(x - 0.025, y + 0.06, 0, 0, 0, 0.1, 1.3, 0.86, 1)).add(cone(0.05, 0.09, 12), YELLOW, X(x - 0.135, y + 0.1, 0, 0, 0, 0.9, 1, 1, 0.75));
    m.add(sph(0.064, 16, 12), YELLOW, X(x + 0.045, y + 0.17, 0));
    m.add(sph(0.032, 12, 8), CONE, X(x + 0.108, y + 0.158, 0, 0, 0, -0.08, 1.15, 0.42, 1.1)).add(sph(0.024, 10, 6), CONE, X(x + 0.104, y + 0.145, 0, 0, 0, -0.25, 1.1, 0.36, 1));
    for (const s of [-1, 1]) { m.add(sph(0.013, 8, 6), RUBBER, X(x + 0.088, y + 0.19, s * 0.032)); m.add(sph(0.05, 12, 8), shade(YELLOW, 0.9), X(x - 0.04, y + 0.068, s * 0.078, 0, 0, 0.25, 1.25, 0.72, 0.42)); }
  },
  // mud flaps, with a star each
  (m, col) => {
    for (const s of [-1, 1]) {
      const z = s * 0.285, tilt = -0.2;
      m.add(cyl(0.009, 0.009, 0.2, 8), STEEL, X(-0.5, 0.25, z, Math.PI / 2)); m.add(rbox(0.01, 0.2, 0.18, 0.004), RUBBER, X(-0.52, 0.15, z, 0, 0, tilt)); m.add(rbox(0.013, 0.03, 0.182, 0.004), WHITE, X(-0.538, 0.066, z, 0, 0, tilt));
      const star = new THREE.Shape(); for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.024 : 0.056; if (i) star.lineTo(Math.cos(a) * r, Math.sin(a) * r); else star.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
      m.add(new THREE.ExtrudeGeometry(star, { depth: 0.006, bevelEnabled: false }), col, X(-0.523, 0.165, z, 0, 0, tilt).multiply(X(0, 0, 0, 0, -Math.PI / 2)));
    }
  },
  // a brass horn with a rubber bulb, on the left of the basket
  m => {
    const x = X0 + 0.1, y = Y1 + 0.075, z = -ZR - 0.02;
    m.add(cyl(0.012, 0.012, 0.07, 8), STEEL, X(x, y - 0.04, z)); m.add(rbox(0.06, 0.025, 0.05, 0.008), STEEL, X(x, y - 0.07, z + 0.01));
    m.add(lathe([[0.012, 0], [0.013, 0.12], [0.02, 0.2], [0.042, 0.26], [0.088, 0.3], [0.09, 0.305], [0.082, 0.303], [0.036, 0.262], [0.006, 0.2]], 22), BRASS, X(x - 0.03, y, z, 0, 0, -Math.PI / 2));
    m.add(tor(0.036, 0.011, 8, 20), BRASS, X(x + 0.02, y + 0.035, z)); m.add(cyl(0.017, 0.017, 0.03, 10), BRASS, X(x - 0.045, y, z, 0, 0, Math.PI / 2)); m.add(sph(0.047, 14, 10), RUBBER, X(x - 0.095, y, z, 0, 0, 0, 1.25, 1, 1));
  },
  // two lamps at the front (their glass is brighter than anything painted can be)
  m => {
    for (const s of [-1, 1]) {
      const x = X1 + 0.015, y = Y1 + 0.07, z = s * (ZF - 0.03);
      m.add(cyl(0.011, 0.011, 0.09, 8), STEEL, X(x - 0.03, y - 0.05, z)); m.add(lathe([[0, -0.075], [0.035, -0.066], [0.06, -0.035], [0.07, 0], [0.076, 0.012], [0.07, 0.02]], 20), STEEL, X(x, y, z, 0, 0, -Math.PI / 2));
      m.add(sph(0.066, 18, 10), new THREE.Color(1, 0.86, 0.5).multiplyScalar(3.2), X(x + 0.012, y, z, 0, 0, 0, 0.32, 1, 1)); m.add(tor(0.07, 0.008, 8, 22), STEEL, X(x + 0.017, y, z, 0, Math.PI / 2));
      for (const k of [-0.024, 0.024]) m.add(cyl(0.0035, 0.0035, 0.132, 6), STEEL, X(x + 0.037, y + k, z, Math.PI / 2));
    }
  },
  // a bull bar
  m => {
    for (const s of [-1, 1]) { bar(m, [[0.46, 0.17, s * 0.15], [0.57, 0.19, s * 0.16], [0.615, 0.27, s * 0.17], [0.615, 0.6, s * 0.17], [0.575, 0.69, s * 0.16], [0.5, 0.71, s * 0.15]], 0.02, STEEL); bar(m, [[0.615, 0.52, s * 0.17], [0.6, 0.52, s * 0.29], [0.54, 0.47, s * 0.325], [0.5, 0.36, s * 0.3], [0.56, 0.29, s * 0.27], [0.615, 0.29, s * 0.17]], 0.016, STEEL); }
    for (const y of [0.29, 0.52]) bar(m, [[0.615, y, -0.17], [0.615, y, 0.17]], 0.018, STEEL); bar(m, [[0.6, 0.655, -0.165], [0.6, 0.655, 0.165]], 0.016, STEEL);
    for (const z of [-0.06, 0.06]) bar(m, [[0.615, 0.29, z], [0.615, 0.52, z]], 0.012, STEEL);
    for (const s of [-1, 1]) m.add(cap(0.028, 0.11, 10), RUBBER, X(0.622, 0.405, s * 0.17));
    m.add(rbox(0.02, 0.1, 0.18, 0.008), YELLOW, X(0.632, 0.405, 0)); for (const z of [-0.055, 0, 0.055]) m.add(rbox(0.004, 0.1, 0.022, 0.001), RUBBER, X(0.643, 0.405, z, 0.5));
  },
  // a spoiler. (at the front: at the back is where whoever pushes it has their face)
  (m, col) => {
    for (const s of [-1, 1]) { bar(m, [[0.36, Y1, s * 0.2], [0.33, 1.15, s * 0.2]], 0.013, STEEL); bar(m, [[0.45, Y1, s * 0.2], [0.38, 1.15, s * 0.2]], 0.01, STEEL); }
    const s = new THREE.Shape(); s.moveTo(0.13, 0); s.quadraticCurveTo(0.12, 0.034, 0.03, 0.03); s.quadraticCurveTo(-0.07, 0.022, -0.13, 0.045); s.lineTo(-0.13, 0.036); s.quadraticCurveTo(-0.05, 0, 0.13, 0);
    m.add(new THREE.ExtrudeGeometry(s, { depth: 0.7, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -0.35), col, X(0.35, 1.15, 0, 0, 0, -0.1));
    for (const k of [-1, 1]) m.add(rbox(0.3, 0.12, 0.014, 0.006), RUBBER, X(0.345, 1.175, k * 0.355, 0, 0, -0.1)); m.add(rbox(0.05, 0.004, 0.68, 0.001), WHITE, X(0.3, 1.189, 0, 0, 0, -0.07));
  },
  // a sail: a bed sheet on a broom handle, along the left side (so that whoever drives can see past it)
  (m, col) => {
    const z = -ZR - 0.012, x0 = 0.24, x1 = -0.42, y0 = 1.2, y1 = 2.0;
    m.add(cyl(0.012, 0.014, 1.2, 8), 0xc99a5b, X(x0 + 0.015, 1.46, z)); bar(m, [[x0 + 0.03, y0 - 0.02, z], [x1 - 0.03, y0 + 0.03, z]], 0.011, 0xc99a5b); m.add(sph(0.022, 10, 8), RED, X(x0 + 0.015, 2.07, z));
    for (let i = 0; i < 5; i++) m.add(sheet(3, 6, (u, v) => { const k = (i + u) / 5, w = 1 - k; const a = x0 + (x1 - x0) * w * v; return [a, y0 + 0.02 + (y1 - y0) * k + 0.03 * v * w, z - 0.1 * Math.sin(v * Math.PI) * w - 0.012 * Math.sin(k * 9)]; }), i % 2 ? WHITE : col);
    m.add(cyl(0.004, 0.004, 0.72, 5), WHITE, X(x1 + 0.02, 1.07, z + 0.01, 0, 0, 0.02, 1, 0.42, 1));
  },
];
/** Everything that is on this cart, in one piece. on: a bit for each */
export function cartParts(on: number, col: THREE.Color): THREE.BufferGeometry {
  const m = new Mold(); PARTS.forEach((f, i) => { if (on & (1 << i)) f(m, col); }); return m.geometry();
}
export const CART_PARTS = PARTS.length;

// ---------- backs: meters, from the middle of the back of the bag; +X is forward, into it, and -X behind them ----------
export const BACKS = 6;
/** how each of them moves is in Back.update */
function backGeo(what: number, col: THREE.Color): THREE.BufferGeometry[] {
  const m = new Mold(), n = new Mold();
  switch (what) {
    case 1: { // a balloon on a string
      const s = 0.55; bar(m, [[0, 0, 0], [-0.03, s * 0.35, 0.012], [0.004, s * 0.7, -0.01], [0, s, 0]], 0.0035, WHITE, 5);
      m.add(lathe([[0, 0], [0.02, 0.012], [0.07, 0.08], [0.124, 0.17], [0.142, 0.25], [0.128, 0.32], [0.08, 0.372], [0, 0.392]], 24), col, X(0, s, 0)); m.add(cone(0.02, 0.026, 10), col, X(0, s - 0.006, 0)); m.add(sph(0.028, 10, 8), WHITE, X(-0.085, s + 0.3, 0.055, 0, 0, 0.7, 0.55, 1.1, 0.6));
      break;
    }
    case 2: { // cardboard wings, one and the other
      const w = new THREE.Shape(); w.moveTo(0, -0.02); w.bezierCurveTo(0.03, 0.13, 0.2, 0.3, 0.42, 0.29); w.bezierCurveTo(0.45, 0.2, 0.41, 0.14, 0.35, 0.115); w.bezierCurveTo(0.36, 0.05, 0.31, 0.005, 0.255, -0.005); w.bezierCurveTo(0.255, -0.07, 0.2, -0.105, 0.15, -0.1); w.bezierCurveTo(0.13, -0.155, 0.06, -0.17, 0, -0.12); w.closePath();
      for (const [k, s] of [[m, -1], [n, 1]] as const) {
        const face = X(0, 0, 0, 0, s > 0 ? -Math.PI / 2 : Math.PI / 2);
        k.add(new THREE.ExtrudeGeometry(w, { depth: 0.012, bevelEnabled: false, curveSegments: 8 }), CARD, face.clone().multiply(X(0, 0, -0.006)));
        const inner = new THREE.ShapeGeometry(w, 8), both = inner.clone(); both.setIndex([...inner.index!.array].reverse()); { const a = both.getAttribute('normal'); for (let i = 0; i < a.count; i++) a.setXYZ(i, 0, 0, -1); }
        k.add(inner, WHITE, face.clone().multiply(X(0.012, 0.004, 0.0068, 0, 0, 0, 0.9, 0.9, 1))); k.add(both, WHITE, face.clone().multiply(X(0.012, 0.004, -0.0068, 0, 0, 0, 0.9, 0.9, 1)));
        for (const [x0, y0, x1, y1] of [[0.05, 0.02, 0.33, 0.125], [0.04, -0.02, 0.24, 0.005], [0.03, -0.055, 0.14, -0.09]]) { const l = Math.hypot(x1 - x0, y1 - y0); k.add(rbox(l, 0.007, 0.018, 0.002), 0x3c4048, face.clone().multiply(X((x0 + x1) / 2, (y0 + y1) / 2, 0, 0, 0, Math.atan2(y1 - y0, x1 - x0)))); }
        k.add(rbox(0.05, 0.07, 0.024, 0.004), 0x9aa1ab, face.clone().multiply(X(0.012, -0.05, 0))); // (tape)
      }
      return [m.geometry(), n.geometry()];
    }
    case 3: // a traffic cone, pointing at whoever comes up behind
      m.add(rbox(0.024, 0.25, 0.25, 0.012), shade(CONE, 0.82), X(-0.012, 0, 0)); m.add(lathe([[0.1, 0], [0.094, 0.012], [0.03, 0.33], [0.022, 0.342], [0, 0.345]], 22), CONE, X(-0.02, 0, 0, 0, 0, Math.PI / 2));
      m.add(cyl(0.0755, 0.0885, 0.066, 22, true), WHITE, X(-0.02 - 0.075, 0, 0, 0, 0, Math.PI / 2)); m.add(cyl(0.0525, 0.0625, 0.05, 22, true), WHITE, X(-0.02 - 0.19, 0, 0, 0, 0, Math.PI / 2));
      break;
    case 4: // a key, to wind them up with
      m.add(cyl(0.016, 0.016, 0.13, 12), BRASS, X(-0.06, 0, 0, 0, 0, Math.PI / 2)); m.add(cyl(0.034, 0.038, 0.018, 18), shade(BRASS, 0.8), X(-0.006, 0, 0, 0, 0, Math.PI / 2)); m.add(cap(0.02, 0.03, 10), BRASS, X(-0.13, 0, 0));
      for (const s of [-1, 1]) m.add(tor(0.062, 0.021, 10, 24), BRASS, X(-0.13, 0, s * 0.088, 0, Math.PI / 2, 0, 1, 1.12, 0.8));
      break;
    case 5: { // a jet pack: two bottles, a lot of tape, and flames made of felt
      const bottle: [number, number][] = [[0, 0.17], [0.045, 0.165], [0.06, 0.14], [0.06, 0.07], [0.055, 0.05], [0.06, 0.03], [0.06, -0.06], [0.05, -0.1], [0.024, -0.135], [0.024, -0.165], [0.03, -0.17], [0, -0.17]];
      for (const s of [-1, 1]) {
        const at = X(-0.062, 0, s * 0.075); m.add(lathe(bottle.slice().reverse(), 20), 0xb9c0ca, at); m.add(cone(0.062, 0.1, 18), col, X(-0.062, 0.2, s * 0.075)); m.add(cyl(0.0615, 0.0615, 0.03, 20, true), 0x6d747f, X(-0.062, 0.105, s * 0.075)); m.add(cyl(0.0615, 0.0615, 0.03, 20, true), 0x6d747f, X(-0.062, -0.03, s * 0.075));
        const fin = new THREE.Shape(); fin.moveTo(0, 0.02); fin.lineTo(0.075, -0.09); fin.lineTo(0.075, -0.13); fin.lineTo(0, -0.08); fin.closePath(); m.add(new THREE.ExtrudeGeometry(fin, { depth: 0.01, bevelEnabled: false }), RED, X(-0.062, 0, s * 0.133, 0, s > 0 ? -Math.PI / 2 : Math.PI / 2).multiply(X(0, 0, -0.005)));
        for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2, long = i % 2 ? 0.13 : 0.19; n.add(cone(0.017, long, 6), i % 2 ? YELLOW : CONE, X(-0.062 + Math.cos(a) * 0.018, -long / 2, s * 0.075 + Math.sin(a) * 0.018, Math.PI - Math.sin(a) * 0.1, 0, -Math.cos(a) * 0.1)); }
      }
      m.add(rbox(0.05, 0.05, 0.1, 0.012), 0x3c4048, X(-0.075, 0.04, 0)); m.add(sph(0.014, 8, 6), RED, X(-0.103, 0.045, 0));
      return [m.geometry(), n.geometry()];
    }
    case 6: { // a cape, from the top of the bag down
      const at = (u: number, v: number, d: number): P3 => { const w = 0.17 + 0.085 * v, k = (u - 0.5) * 2, fold = Math.sin(u * Math.PI * 5 + 0.6) * 0.02 * v ** 1.2; return [-0.012 - 0.075 * v ** 1.6 + 0.03 * k * k * (1 - 0.4 * v) + fold + d, -0.7 * v + 0.012 * Math.sin(u * Math.PI * 5) * v, k * w]; };
      m.add(sheet(20, 10, (u, v) => at(u, v * 0.93, 0)), col); m.add(sheet(20, 1, (u, v) => at(u, 0.93 + 0.07 * v, 0)), WHITE); m.add(cap(0.013, 0.31, 8), WHITE, X(0, 0.002, 0, Math.PI / 2));
      const star = new THREE.Shape(); for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.042 : 0.1; if (i) star.lineTo(Math.cos(a) * r, Math.sin(a) * r); else star.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
      m.add(new THREE.ExtrudeGeometry(star, { depth: 0.006, bevelEnabled: false }), WHITE, X(-0.062, -0.29, 0, 0, 0, -0.1).multiply(X(0, 0, 0, 0, -Math.PI / 2)));
      break;
    }
  }
  return [m.geometry()];
}

/** where the top of the cape is, above the middle of the bag */
const HEM = 0.105;
const _q = new THREE.Quaternion(), _w = new THREE.Quaternion(), _e = new THREE.Euler();
/** What somebody has on their back. Put `root` where the back of the bag is. */
export class Back {
  readonly root = new THREE.Group(); readonly meshes: THREE.Mesh[] = [];
  private what = 0; private hue = -1; private a = 0; private av = 0; private b = 0; private bv = 0; private t = Math.random() * 9; private yaw = 0;
  constructor(private readonly mat: THREE.Material) { this.root.name = 'back'; }
  get on() { return this.what; }
  wear(what: number, col: THREE.Color) {
    const hue = col.getHex(); if (what === this.what && (!what || hue === this.hue)) return; this.clear(); this.what = what; this.hue = hue; if (!what) return;
    for (const g of backGeo(what, col)) { const m = new THREE.Mesh(g, this.mat); m.castShadow = true; this.meshes.push(m); this.root.add(m); }
    this.a = this.av = this.b = this.bv = 0;
  }
  /** speed: meters a second. up: off the floor. yaw: which way they are facing. flat: 0 on their feet, 1 lying down */
  update(dt: number, speed: number, up: boolean, yaw: number, flat = 0) {
    const [m, n] = this.meshes; if (!m || dt <= 0) return; this.t += dt * (1 + speed * 0.12);
    const h = Math.min(dt, 0.033), t = this.t, go = clamp(speed / 7, 0, 1.3), turn = clamp(Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw)) / dt, -6, 6); this.yaw = yaw;
    // (one spring for back and forth, and one for from side to side: whatever hangs or floats comes after whoever carries it)
    const spring = (k: number, c: number, wa: number, wb: number) => { this.av += ((wa - this.a) * k - this.av * c) * h; this.a += this.av * h; this.bv += ((wb - this.b) * k - this.bv * c) * h; this.b += this.bv * h; };
    switch (this.what) {
      case 1: { // it stays upright, whatever becomes of the one who holds the string
        spring(26, 3.2, go * 0.75 + 0.05 * Math.sin(t * 1.7), clamp(turn * 0.09, -0.5, 0.5) + 0.06 * Math.sin(t * 1.3));
        m.parent!.getWorldQuaternion(_w).invert(); m.quaternion.copy(_w.multiply(_q.setFromEuler(_e.set(this.b, -yaw, this.a + 0.12, 'YXZ')))); break;
      }
      case 2: { const f = up ? 17 : 2.2 + go * 7, k = 0.34 + (up ? 0.45 : 0.1 + go * 0.2) * Math.sin(t * f); m.rotation.y = k; n.rotation.y = -k; m.position.z = -0.028; n.position.z = 0.028; m.position.x = n.position.x = -0.02; break; }
      case 4: this.a += dt * (flat > 0.5 ? 0.4 : 1.6 + go * 7); m.rotation.x = this.a; break;
      case 5: { const k = up ? 1.5 : 0.7 + go * 0.45; this.a += (k - this.a) * Math.min(1, dt * 12); n.position.y = -0.165; n.scale.set(1, this.a * (1 + 0.13 * Math.sin(t * 31)), 1); break; }
      case 6: spring(60, 7, -(go * 0.85 + (up ? 0.6 : 0)) * (1 - flat) - 0.05 - 0.05 * go * Math.sin(t * 9), clamp(-turn * 0.05, -0.3, 0.3)); m.position.y = HEM; m.rotation.set(this.b, 0, Math.min(0.02, this.a)); break;
    }
  }
  private clear() { for (const m of this.meshes) { m.removeFromParent(); m.geometry.dispose(); } this.meshes.length = 0; }
  dispose() { this.clear(); this.root.removeFromParent(); }
}

/** A cup with a cart on it, for whoever wins a season (the picture in the locker). */
export function trophy(): THREE.BufferGeometry {
  const m = new Mold(), gold = 0xf3b71e;
  m.add(rbox(0.3, 0.1, 0.3, 0.012), 0x23262c, X(0, 0.05, 0)); m.add(rbox(0.004, 0.05, 0.16, 0.001), gold, X(0.151, 0.05, 0)); m.add(rbox(0.22, 0.035, 0.22, 0.01), 0x2f333b, X(0, 0.117, 0));
  m.add(lathe([[0.085, 0.134], [0.08, 0.15], [0.03, 0.175], [0.018, 0.21], [0.026, 0.235], [0.018, 0.26], [0.05, 0.29], [0.125, 0.36], [0.155, 0.45], [0.168, 0.55], [0.176, 0.556], [0.16, 0.55], [0.13, 0.45], [0.06, 0.36], [0, 0.35]], 32), gold);
  for (const s of [-1, 1]) m.add(tor(0.07, 0.014, 8, 20, Math.PI * 1.25), gold, X(0, 0.45, s * 0.165, 0, s > 0 ? -Math.PI / 2 : Math.PI / 2, 0).multiply(X(0, 0, 0, 0, 0, -Math.PI * 0.62)));
  // the cart
  const y = 0.56; m.add(rbox(0.17, 0.085, 0.11, 0.01), gold, X(0.01, y + 0.085, 0)); m.add(rbox(0.15, 0.012, 0.1, 0.004), gold, X(0.005, y + 0.03, 0)); bar(m, [[-0.07, y + 0.03, 0.045], [-0.085, y + 0.14, 0.045], [-0.115, y + 0.15, 0.045], [-0.115, y + 0.15, -0.045], [-0.085, y + 0.14, -0.045], [-0.07, y + 0.03, -0.045]], 0.008, gold);
  for (const x of [-0.055, 0.07]) for (const z of [-0.045, 0.045]) m.add(cyl(0.018, 0.018, 0.014, 12), gold, X(x, y + 0.012, z, Math.PI / 2));
  return m.geometry();
}

// The shape of each product on the shelf. Most are boxes, as in any toy shop. The ones you would know by the toy itself
// show it: bats, noodles and blasters strapped to a printed card, balls and marbles in a bag under a header, a bear
// behind the window of its box, bricks in their tub. Every shape fills the product's own size (ITEMS), which is what
// the shelves, carts and bins pack by, and keeps its printed front, with the name and the room it takes.
//
// Groups, in material order: 0 the pack's sides, 1 its top, 2 its printed front, 3 the toy (vertex colours).
import * as THREE from 'three';
import { ITEMS, ItemKind } from '../../sim/defs';
import { Kit, toy, Toy } from './toys';

type Rect = [number, number, number, number]; // u0, v0, u1, v1
class Pack {
  private parts: { pos: number[]; nor: number[]; uv: number[]; col: number[]; idx: number[] }[] = [0, 1, 2, 3].map(() => ({ pos: [], nor: [], uv: [], col: [], idx: [] }));
  quad(m: number, a: number[], b: number[], c: number[], d: number[], n: number[], uv: Rect = [0, 0, 1, 1]) {
    const p = this.parts[m], i = p.pos.length / 3;
    p.pos.push(...a, ...b, ...c, ...d); for (let k = 0; k < 4; k++) { p.nor.push(...n); p.col.push(1, 1, 1); }
    p.uv.push(uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]); p.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  /** a printed box: front (+z) and back carry the print, or part of it */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, print: Rect = [0, 0, 1, 1], back = 0) {
    this.quad(0, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]); this.quad(0, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
    this.quad(1, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]); this.quad(1, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]);
    this.quad(2, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], print); this.quad(back, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], back === 2 ? print : undefined);
  }
  /** the printed front wrapped round a tub, twice */
  tub(r0: number, r1: number, y0: number, y1: number, print: Rect, n = 20) {
    for (let i = 0; i < n; i++) {
      const a = i / n * 6.2832 - Math.PI / 2, b = (i + 1) / n * 6.2832 - Math.PI / 2, P = (t: number, r: number, y: number) => [Math.sin(t) * r, y, Math.cos(t) * r];
      const u = (k: number) => print[0] + (print[2] - print[0]) * k, h = n / 2, k = i % h;
      const m = (a + b) / 2; this.quad(2, P(a, r0, y0), P(b, r0, y0), P(b, r1, y1), P(a, r1, y1), [Math.sin(m), 0, Math.cos(m)], [u(k / h), print[1], u((k + 1) / h), print[3]]);
    }
  }
  kit(fn: (k: Kit) => void, x = 0, y = 0, z = 0, s = 1) { const k = new Kit(0); fn(k); this.take({ pos: k.pos, nor: k.nor, col: k.col, idx: k.idx }, x, y, z, s); }
  toy(t: Toy, x: number, y: number, z: number, s: number) { this.take(t, x, y, z, s); }
  private take(t: { pos: ArrayLike<number>; nor: ArrayLike<number>; col: ArrayLike<number>; idx: ArrayLike<number> }, x: number, y: number, z: number, s: number) {
    const p = this.parts[3], b = p.pos.length / 3;
    for (let i = 0; i < t.pos.length; i += 3) { p.pos.push(t.pos[i] * s + x, t.pos[i + 1] * s + y, t.pos[i + 2] * s + z); p.nor.push(t.nor[i], t.nor[i + 1], t.nor[i + 2]); p.col.push(t.col[i], t.col[i + 1], t.col[i + 2]); p.uv.push(0, 0); }
    for (let i = 0; i < t.idx.length; i++) p.idx.push(b + t.idx[i]);
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), all = { pos: [] as number[], nor: [] as number[], uv: [] as number[], col: [] as number[], idx: [] as number[] };
    this.parts.forEach((p, m) => {
      const b = all.pos.length / 3, from = all.idx.length;
      for (const k of ['pos', 'nor', 'uv', 'col'] as const) for (const v of p[k]) all[k].push(v);
      for (const i of p.idx) all.idx.push(b + i);
      if (all.idx.length > from) g.addGroup(from, all.idx.length - from, m);
    });
    g.setAttribute('position', new THREE.Float32BufferAttribute(all.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(all.nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(all.uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(all.col, 3));
    g.setIndex(all.idx); return g;
  }
}

const INK = 0x1d1f24, FOAM = 0x7fd13b, PINK = 0xff3fa4;
const MARBLES = [0x7fe3ff, 0xff5a4f, 0xf5f5f5, 0xffd23a, 0x49c26a, 0x9a6be0, 0x2f7de0];
/** Kinds whose shape shows the toy (they carry the fourth material group). */
export const SHOWN: ReadonlySet<ItemKind> = new Set<ItemKind>(['bat', 'noodle', 'blaster', 'balls', 'marbles', 'gunk', 'bricks', 'plush', 'pillow']);

export function stockShape(kind: ItemKind): THREE.BufferGeometry {
  const [w, h, d] = ITEMS[kind].size, X = w / 2, Y = h / 2, Z = d / 2, p = new Pack();
  // a card at the back, the toy strapped to its front
  const card = () => { p.box(-X, -Y, -Z, X, Y, -Z + 0.016); };
  switch (kind) {
    case 'bat':
      card();
      p.kit(k => { k.cyl(0, 0.14, 0, 0.066, 0.084, 0.42, FOAM, 0, 0, 0, 26); k.ball(0, 0.35, 0, 0.084, 0.06, 0.084, FOAM, 0, 0, 0, 24); k.cyl(0, -0.1, 0, 0.036, 0.066, 0.08, FOAM, 0, 0, 0, 24); k.cyl(0, -0.25, 0, 0.034, 0.034, 0.24, INK, 0, 0, 0, 18); k.ball(0, -0.375, 0, 0.048, 0.03, 0.048, INK, 0, 0, 0, 18); k.tor(0, 0.3, 0, 0.083, 0.012, 0xffd23a, Math.PI / 2); k.tor(0, -0.05, 0, 0.069, 0.012, 0xffffff, Math.PI / 2); for (const y of [0.18, -0.24]) k.box(0, y, 0, 0.19, 0.028, 0.19, 0xf4f2ec); }, 0, 0, 0.005);
      break;
    case 'noodle':
      card();
      p.kit(k => { k.cyl(0, 0, 0, 0.072, 0.072, 0.86, PINK, 0, 0, 0, 26); k.cyl(0, 0.432, 0, 0.03, 0.03, 0.004, 0x8a1c55, 0, 0, 0, 16); for (const y of [0.28, -0.28]) k.cyl(0, y, 0, 0.077, 0.077, 0.05, 0xff8fd0, 0, 0, 0, 24); }, 0, 0, 0.01);
      break;
    case 'blaster':
      card();
      p.kit(k => {
        k.box(0.0, 0.03, 0, 0.36, 0.115, 0.075, 0xff6a13); k.cyl(0.24, 0.035, 0, 0.03, 0.03, 0.16, 0xf4f2ec, 0, 0, Math.PI / 2, 18); k.cyl(0.32, 0.035, 0, 0.038, 0.038, 0.035, 0xff6a13, 0, 0, Math.PI / 2, 18);
        k.box(-0.13, -0.075, 0, 0.075, 0.16, 0.055, INK, 0, 0, -0.18); k.cyl(0.05, -0.05, 0, 0.06, 0.06, 0.07, 0xffd23a, Math.PI / 2, 0, 0, 24); k.box(-0.06, 0.1, 0, 0.2, 0.035, 0.045, 0x2f7de0); k.box(-0.23, 0.035, 0, 0.1, 0.1, 0.062, 0x2f7de0);
        for (let i = 0; i < 3; i++) { k.cyl(0.14 + i * 0.065, -0.1, -0.01, 0.014, 0.014, 0.09, 0x2f7de0, 0, 0, 0, 12); k.cyl(0.14 + i * 0.065, -0.05, -0.01, 0.017, 0.017, 0.02, 0xff6a13, 0, 0, 0, 12); }
      }, 0, 0, 0.015);
      break;
    case 'balls': {
      card(); // four in a net, stacked against the card
      const r = 0.108, C = [0xd5202c, 0xd5202c, 0x2f7de0, 0xffd23a, 0xd5202c];
      p.kit(k => { [[-0.115, -Y + r, -0.02], [0.115, -Y + r, -0.02], [0, -Y + r, 0.105], [0, -Y + r + 0.135, 0.0]].forEach(([x, y, z], i) => { k.ball(x, y, z, r, r, r, C[i + 1], 0, 0, 0, 24); k.tor(x, y, z, r + 0.002, 0.005, 0xf4f2ec, 0.4, 0.6 + i, 0, Math.PI * 2, 26); k.tor(x, y, z, r + 0.002, 0.005, 0xf4f2ec, 1.4, 0.3 + i, 0, Math.PI * 2, 26); }); });
      break;
    }
    case 'marbles':
      // the bag hangs from a folded header: the title half of the print
      p.box(-X, Y - 0.13, -0.012, X, Y, 0.012, [0, 0.56, 1, 1], 2); p.box(-X, -Y, -0.012, X, -Y + 0.05, 0.012, [0, 0, 1, 0.17], 2);
      p.kit(k => { k.ball(0, -0.03, 0, 0.108, 0.105, 0.066, 0x27408f, 0, 0, 0, 24); let j = 0; for (let r = -2; r <= 2; r++) { const n = 5 - Math.abs(r) + (r & 1 ? 0 : 0); for (let i = 0; i < n; i++) for (const s of [-1, 1]) { const x = (i - (n - 1) / 2) * 0.043, y = -0.03 + r * 0.038, q = Math.max(0, 1 - (x / 0.115) ** 2 - ((y + 0.03) / 0.112) ** 2); if (s > 0 || (i + r) & 1) k.geo(new THREE.IcosahedronGeometry(s > 0 ? 0.023 : 0.028, 0), new THREE.Matrix4().makeRotationY(i + r * 2).setPosition(x, y, s * 0.066 * Math.sqrt(q)), MARBLES[(j++ * 3 + i) % 7]); } } });
      break;
    case 'gunk':
      // an open tray of five, print on the front, balloons sitting up in it
      p.box(-X, -Y, -Z, X, -Y + h * 0.5, Z, [0, 0, 1, 0.5], 2); p.box(-X, -Y + h * 0.5, -Z, X, Y, -Z + 0.014, [0, 0.5, 1, 1]);
      p.kit(k => { [[-0.12, 0.05], [0.0, 0.07], [0.12, 0.05], [-0.065, -0.05], [0.065, -0.05]].forEach(([x, z], i) => { k.ball(x, 0.05 + (i > 2 ? 0.03 : 0), z, 0.066, 0.075, 0.066, 0x57e02a, 0, 0, 0, 22); k.cyl(x, 0.128 + (i > 2 ? 0.03 : 0), z, 0.024, 0.006, 0.03, 0x3fb81a, 0, 0, 0, 12); k.ball(x - 0.028, 0.078 + (i > 2 ? 0.03 : 0), z + 0.052, 0.012, 0.018, 0.008, 0xd8ffc4, 0, 0, 0, 10); }); });
      break;
    case 'bricks':
      p.tub(0.17, 0.2, -Y, Y - 0.1, [0, 0, 1, 1]);
      p.kit(k => { k.cyl(0, Y - 0.08, 0, 0.21, 0.21, 0.045, 0x6d35c4, 0, 0, 0, 40); k.cyl(0, Y - 0.05, 0, 0.17, 0.17, 0.02, 0x6d35c4, 0, 0, 0, 36); k.cyl(0, -Y + 0.012, 0, 0.176, 0.178, 0.024, 0x6d35c4, 0, 0, 0, 40); for (const x of [-0.07, 0.07]) for (const z of [-0.07, 0.07]) k.cyl(x, Y - 0.02, z, 0.042, 0.042, 0.04, 0xf7c300, 0, 0, 0, 18); });
      break;
    case 'plush': {
      // a window box: title above, name and size below, the bear looking out
      const t = 0.014, lo = -Y + 0.11, hi = Y - 0.1;
      p.box(-X, hi, -Z, X, Y, Z, [0, 1 - 0.1 / h, 1, 1], 2); p.box(-X, -Y, -Z, X, lo, Z, [0, 0, 1, 0.11 / h], 2); p.box(-X, lo, -Z, X, hi, -Z + t, [0, 0.11 / h, 1, 1 - 0.1 / h], 2);
      for (const s of [-1, 1]) p.box(s < 0 ? -X : X - t, lo, -Z + t, s < 0 ? -X + t : X, hi, Z, [0, 0.11 / h, 0.03, 1 - 0.1 / h]);
      const b = toy('bear', 0), s = Math.min((hi - lo - 0.005) / b.h, 0.27 / b.d, 0.36 / b.w); p.toy(b, 0, lo, 0.005, s);
      break;
    }
    case 'pillow':
      // a stack-me cushion with a face, in a printed band
      p.box(-X, -Y, -0.05, X, -Y + 0.15, 0.08, [0, 0, 1, 0.27], 2); p.box(-0.12, Y - 0.05, -0.02, 0.12, Y, 0.02, [0, 0.8, 0.5, 1], 2);
      p.kit(k => { k.ball(0, 0.02, 0, X, X - 0.03, Z - 0.02, PINK, 0, 0, 0, 30); k.tor(0, 0.02, 0, X - 0.022, 0.016, 0xff8fd0, 0, 0, 0, Math.PI * 2, 32); for (const f of [-1, 1]) k.group(0, 0.02, 0, 0, f > 0 ? 0 : Math.PI, 0, () => { for (const s of [-1, 1]) k.ball(s * 0.075, 0.06, 0.088, 0.018, 0.036, 0.014, INK, 0, 0, 0, 14); k.tor(0, 0.015, 0.09, 0.09, 0.011, INK, 0.12, 0, Math.PI, Math.PI, 26); }); });
      break;
    default: {
      const g = new THREE.BoxGeometry(w, h, d);
      // three draw groups instead of six: faces that share a material are adjacent in the index buffer
      g.clearGroups(); g.addGroup(0, 12, 0); g.addGroup(12, 12, 1); g.addGroup(24, 12, 2);
      return g;
    }
  }
  return p.geometry();
}

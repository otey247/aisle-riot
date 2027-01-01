// The cast: sixteen kid contestants modelled from primitives. Every part that moves with one bone is
// merged into a single vertex-coloured geometry, so a whole kid is about sixteen draw calls.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _nm = new THREE.Matrix3(), _c = new THREE.Color();
const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

type Col = THREE.ColorRepresentation;

// Indexed merge with per-part colour. Geometry passed in is consumed.
export class Mold {
  pos: number[] = []; nor: number[] = []; col: number[] = []; idx: number[] = [];
  add(geo: THREE.BufferGeometry, color: Col, m?: THREE.Matrix4): this {
    _c.set(color);
    const p = geo.getAttribute('position'), n = geo.getAttribute('normal');
    const base = this.pos.length / 3;
    if (m) _nm.getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i); if (m) _v.applyMatrix4(m);
      _n.fromBufferAttribute(n, i); if (m) _n.applyMatrix3(_nm).normalize();
      this.pos.push(_v.x, _v.y, _v.z); this.nor.push(_n.x, _n.y, _n.z); this.col.push(_c.r, _c.g, _c.b);
    }
    const ix = geo.index;
    if (ix) for (let i = 0; i < ix.count; i++) this.idx.push(base + ix.getX(i)); else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    geo.dispose();
    return this;
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

// translate * rotate(XYZ) * scale
export function X(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  _e.set(rx, ry, rz); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_p, _q, _s);
}
export const sph = (r: number, w = 16, h = 12) => new THREE.SphereGeometry(r, w, h);
export const cap = (r: number, len: number, rs = 12) => new THREE.CapsuleGeometry(r, len, 5, rs);
export const cyl = (rt: number, rb: number, h: number, rs = 14, open = false) => new THREE.CylinderGeometry(rt, rb, h, rs, 1, open);
export const cone = (r: number, h: number, rs = 12) => new THREE.ConeGeometry(r, h, rs);
export const tor = (R: number, t: number, ts = 8, rs = 20, arc = Math.PI * 2) => new THREE.TorusGeometry(R, t, ts, rs, arc);
export const rbox = (w: number, h: number, d: number, r = 0.02, seg = 2) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
export const lathe = (pts: [number, number][], seg = 20, phi0 = 0, phiLen = Math.PI * 2) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg, phi0, phiLen);
export const shade = (c: Col, k: number) => new THREE.Color(c).multiplyScalar(k);
export const mix = (a: Col, b: Col, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), t);

// ---------- the cast ----------
export type HairStyle = 'buzz' | 'tuft' | 'bob' | 'bunches' | 'puffs' | 'curls' | 'spikes' | 'braids' | 'pony';
export type Hat = 'cap' | 'propeller' | 'dino' | 'cat' | 'cone' | 'swim' | 'wizard' | 'frog' | 'bobble' | 'astro' | 'pirate' | 'crown' | 'chef' | 'robot' | 'unicorn' | 'ninja' | 'lamp';
export type Top = 'hoodie' | 'tee' | 'stripes' | 'dungarees' | 'onesie' | 'suit' | 'apron';
export interface Look { skin: number; hair: number; style: HairStyle; hat: Hat; top: Top; legs: 'shorts' | 'joggers'; bottom: number; shoe: number; alt: number; pack: number; tutu?: boolean }

const SKIN = [0xf7d4b5, 0xe9b98e, 0xc98e60, 0x9c6842, 0x6d462b];
const BLACK = 0x1f1c1c, DKBROWN = 0x4a2c17, BROWN = 0x7d4c25, BLOND = 0xe6c066, GINGER = 0xc8561f, PINKH = 0xf7a3c6;
const DENIM = 0x35548f, CHAR = 0x32363f, KHAKI = 0xb89c6c, NAVY = 0x252c4c, GREY = 0x8b9099, CREAM = 0xf1ede2, PACK = 0x2b2f38;
const INK = 0x1c1d22, WHITE = 0xf4f2ec, GOLD = 0xf2c230, KRAFT = 0xc79d64;

export const CAST: Look[] = [
  /* 0 You    */ { skin: 1, hair: BROWN, style: 'tuft', hat: 'cap', top: 'hoodie', legs: 'joggers', bottom: CHAR, shoe: WHITE, alt: CREAM, pack: PACK },
  /* 1 Jules  */ { skin: 0, hair: BLACK, style: 'spikes', hat: 'ninja', top: 'tee', legs: 'shorts', bottom: NAVY, shoe: 0x2a2c33, alt: WHITE, pack: PACK },
  /* 2 Ren    */ { skin: 2, hair: DKBROWN, style: 'tuft', hat: 'propeller', top: 'dungarees', legs: 'shorts', bottom: DENIM, shoe: 0xe0392b, alt: 0xffd23a, pack: PACK },
  /* 3 Mika   */ { skin: 3, hair: BLACK, style: 'buzz', hat: 'dino', top: 'onesie', legs: 'joggers', bottom: CHAR, shoe: 0xf2d24a, alt: 0xf2d24a, pack: 0x3d3326 },
  /* 4 Odette */ { skin: 1, hair: BLACK, style: 'bunches', hat: 'cat', top: 'tee', legs: 'shorts', bottom: 0x3b3f58, shoe: WHITE, alt: WHITE, pack: PACK },
  /* 5 Bram   */ { skin: 0, hair: GINGER, style: 'bob', hat: 'cone', top: 'hoodie', legs: 'joggers', bottom: GREY, shoe: 0x2a2c33, alt: WHITE, pack: PACK },
  /* 6 Sunny  */ { skin: 2, hair: BLACK, style: 'buzz', hat: 'swim', top: 'tee', legs: 'shorts', bottom: 0x1d5560, shoe: 0xffd23a, alt: 0xffd23a, pack: PACK },
  /* 7 Dex    */ { skin: 4, hair: BLACK, style: 'curls', hat: 'wizard', top: 'tee', legs: 'joggers', bottom: CHAR, shoe: GOLD, alt: GOLD, pack: PACK },
  /* 8 Pilar  */ { skin: 1, hair: DKBROWN, style: 'braids', hat: 'frog', top: 'dungarees', legs: 'shorts', bottom: KHAKI, shoe: 0xe0392b, alt: CREAM, pack: 0x3d3326 },
  /* 9 Koji   */ { skin: 0, hair: BLACK, style: 'tuft', hat: 'bobble', top: 'hoodie', legs: 'joggers', bottom: NAVY, shoe: WHITE, alt: WHITE, pack: PACK },
  /* 10 Wren  */ { skin: 3, hair: BROWN, style: 'buzz', hat: 'astro', top: 'suit', legs: 'joggers', bottom: WHITE, shoe: 0xdcdfe4, alt: 0xff6a13, pack: 0xc9ccd2 },
  /* 11 Tavi  */ { skin: 2, hair: BLACK, style: 'pony', hat: 'pirate', top: 'stripes', legs: 'shorts', bottom: 0x23201f, shoe: 0x23201f, alt: WHITE, pack: 0x3d3326 },
  /* 12 Lux   */ { skin: 0, hair: BLOND, style: 'bob', hat: 'crown', top: 'tee', legs: 'shorts', bottom: DENIM, shoe: GOLD, alt: GOLD, pack: PACK, tutu: true },
  /* 13 Nell  */ { skin: 4, hair: BLACK, style: 'puffs', hat: 'chef', top: 'apron', legs: 'joggers', bottom: CHAR, shoe: WHITE, alt: WHITE, pack: PACK },
  /* 14 Gus   */ { skin: 1, hair: BLOND, style: 'tuft', hat: 'robot', top: 'tee', legs: 'joggers', bottom: 0x4a5160, shoe: 0xe0392b, alt: KRAFT, pack: 0x3d3326 },
  /* 15 Faye  */ { skin: 0, hair: PINKH, style: 'pony', hat: 'unicorn', top: 'tee', legs: 'shorts', bottom: 0x6b4d8f, shoe: WHITE, alt: WHITE, pack: PACK, tutu: true },
];

// Skeleton measurements shared with the rig (metres, bone-local).
export const K = {
  hip: 0.72, pelvis: 0.74, legZ: 0.105, knee: -0.31, ankle: -0.3,
  torso: 0.74, shoulderY: 0.39, shoulderZ: 0.236, elbow: -0.22, hand: -0.215,
  headY: 0.72, HA: 0.27, HB: 0.25, HC: 0.275,
  toteX: -0.17, toteY: 0.08,
  eyeY: -0.015, eyeZ: 0.1, browY: 0.088, mouthY: -0.125,
};
/** the middle of the outside of the basket on their back (addPack) */
export const BAG = { x: K.toteX - 0.296, y: K.toteY + 0.165 };
const { HA, HB, HC } = K;
const surfX = (y: number, z: number, grow = 0) => Math.sqrt(Math.max(0, 1 - (y / (HB + grow)) ** 2 - (z / (HC + grow)) ** 2)) * (HA + grow);

export interface KidGeo {
  pelvis: THREE.BufferGeometry; thigh: THREE.BufferGeometry; shin: THREE.BufferGeometry; torso: THREE.BufferGeometry;
  upper: THREE.BufferGeometry; fore: THREE.BufferGeometry; head: THREE.BufferGeometry;
  prop: THREE.BufferGeometry | null; propAt: THREE.Vector3; propTilt: number;
  tails: THREE.BufferGeometry | null; bowl: boolean;
  hatTop: number; eyeOut: number; chestX: number;
}

// The backpack basket in the torso frame: open-topped so the haul shows. The skinned kids wear it too
// (without the moulded straps, which only fit the primitive torso).
function addPack(m: Mold, L: Look, col: Col, straps: boolean) {
  const ox = K.toteX, oy = K.toteY;
  const rr = (x0: number, x1: number, zh: number, r: number) => { const s = new THREE.Shape(); s.moveTo(x0 + r, -zh); s.lineTo(x1 - r, -zh); s.quadraticCurveTo(x1, -zh, x1, -zh + r); s.lineTo(x1, zh - r); s.quadraticCurveTo(x1, zh, x1 - r, zh); s.lineTo(x0 + r, zh); s.quadraticCurveTo(x0, zh, x0, zh - r); s.lineTo(x0, -zh + r); s.quadraticCurveTo(x0, -zh, x0 + r, -zh); return s; };
  const ring = (x0: number, x1: number, zh: number, r: number, t: number, h: number) => { const s = rr(x0, x1, zh, r); const hole = rr(x0 + t, x1 - t, zh - t, Math.max(0.005, r - t)); s.holes.push(hole as unknown as THREE.Path); return new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 5 }).rotateX(-Math.PI / 2); };
  const body = shade(col, 0.78), trim = mix(L.pack, col, 0.12);
  m.add(ring(-0.285, 0.005, 0.272, 0.09, 0.022, 0.3), body, X(ox, oy, 0));
  m.add(new THREE.ExtrudeGeometry(rr(-0.28, 0, 0.268, 0.088), { depth: 0.03, bevelEnabled: false, curveSegments: 5 }).rotateX(-Math.PI / 2), shade(col, 0.5), X(ox, oy - 0.012, 0));
  m.add(ring(-0.293, 0.011, 0.28, 0.096, 0.03, 0.045), trim, X(ox, oy - 0.02, 0));
  m.add(ring(-0.296, 0.012, 0.283, 0.098, 0.034, 0.04), col, X(ox, oy + 0.283, 0));
  // side pockets and a haul loop
  for (const s of [-1, 1]) m.add(rbox(0.15, 0.14, 0.05, 0.022), shade(col, 0.66), X(ox - 0.13, oy + 0.11, s * 0.272));
  m.add(tor(0.04, 0.01, 6, 12, Math.PI), trim, X(ox - 0.292, oy + 0.3, 0, 0, Math.PI / 2, 0));
  if (straps) for (const s of [-1, 1]) m.add(tor(0.2, 0.015, 6, 16, Math.PI * 1.12), trim, X(-0.03, 0.262, s * 0.115, 0, 0, -0.42, 1, 0.98, 1.7));
}
export function buildPack(L: Look, col: THREE.Color, straps = false): THREE.BufferGeometry {
  const m = new Mold();
  addPack(m, L, col, straps);
  return m.geometry();
}

export function buildKid(L: Look, colIn: THREE.Color): KidGeo {
  const col = colIn.clone();
  const skin = SKIN[L.skin], skinD = shade(skin, 0.86);
  const dung = L.top === 'dungarees', onesie = L.top === 'onesie', suit = L.top === 'suit';
  const sleeve: Col = dung ? L.alt : col;
  const longSleeve = L.top === 'hoodie' || onesie || suit || dung;
  const legCol: Col = dung || onesie || suit ? col : L.bottom;
  const handCol: Col = onesie ? col : suit ? L.alt : skin;
  const out: KidGeo = { pelvis: null!, thigh: null!, shin: null!, torso: null!, upper: null!, fore: null!, head: null!, prop: null, propAt: new THREE.Vector3(), propTilt: 0, tails: null, bowl: false, hatTop: 0.27, eyeOut: 0, chestX: 0.186 };

  // ----- pelvis -----
  {
    const m = new Mold();
    m.add(cap(0.165, 0.03, 14), legCol, X(0, 0, 0, 0, 0, 0, 0.92, 0.85, 1.12));
    if (L.tutu) for (let i = 0; i < 2; i++) m.add(lathe([[0.15, 0.04], [0.24 - i * 0.02, 0.0 - i * 0.045], [0.285 - i * 0.03, -0.075 - i * 0.045], [0.27 - i * 0.03, -0.09 - i * 0.045], [0.15, -0.03]], 22), i ? mix(col, WHITE, 0.8) : mix(col, WHITE, 0.55), X(0, 0.03, 0));
    if (L.hat === 'swim') {
      // inflatable duck ring
      m.add(tor(0.275, 0.085, 10, 26), 0xffd23a, X(0, 0.0, 0, Math.PI / 2, 0, 0));
      m.add(sph(0.085, 14, 10), 0xffd23a, X(0.33, 0.13, 0));
      m.add(cone(0.035, 0.08, 10), 0xff7a1a, X(0.425, 0.12, 0, 0, 0, -Math.PI / 2));
      for (const s of [-1, 1]) m.add(sph(0.014, 8, 6), INK, X(0.385, 0.16, s * 0.05));
    }
    if (L.hat === 'dino') {
      m.add(cone(0.095, 0.46, 12), col, X(-0.3, -0.03, 0, 0, 0, Math.PI / 2 + 0.28));
      for (let i = 0; i < 3; i++) m.add(cone(0.035 - i * 0.006, 0.07, 6), L.alt, X(-0.2 - i * 0.1, 0.07 - i * 0.045, 0, 0, 0, 0.3, 1, 1, 0.55));
    }
    out.pelvis = m.geometry();
  }
  // ----- thigh -----
  {
    const m = new Mold();
    m.add(cap(0.102, 0.13, 14), legCol, X(0, -0.15, 0));
    if (L.legs === 'shorts') m.add(cyl(0.104, 0.112, 0.05, 14), shade(legCol, 0.88), X(0, -0.235, 0));
    out.thigh = m.geometry();
  }
  // ----- shin + shoe -----
  {
    const m = new Mold();
    const bare = L.legs === 'shorts';
    m.add(cap(bare ? 0.076 : 0.09, 0.12, 14), bare ? skin : legCol, X(0, -0.135, 0));
    if (bare) m.add(cyl(0.08, 0.076, 0.08, 14), L.hat === 'pirate' ? 0xd5202c : WHITE, X(0, -0.25, 0));
    else m.add(tor(0.078, 0.024, 6, 14), shade(legCol, 0.82), X(0, -0.255, 0, Math.PI / 2, 0, 0));
    // chunky sneaker: upper, rubber toe cap, thick sole, strap
    const shoe = onesie ? col : L.shoe;
    m.add(cap(0.074, 0.105, 10), shoe, X(0.04, -0.332, 0, 0, 0, Math.PI / 2, 1, 1, 1.08));
    m.add(sph(0.076, 10, 8), onesie ? L.alt : WHITE, X(0.128, -0.347, 0, 0, 0, 0, 0.85, 0.78, 1.04));
    m.add(rbox(0.29, 0.05, 0.168, 0.022), suit ? 0x70757d : WHITE, X(0.05, -0.385, 0));
    m.add(rbox(0.07, 0.03, 0.158, 0.012, 1), mix(shoe, INK, 0.4), X(0.03, -0.268, 0, 0, 0, -0.1));
    out.shin = m.geometry();
  }
  // ----- upper arm -----
  {
    const m = new Mold();
    m.add(sph(0.083, 14, 10), sleeve, X(0, -0.01, 0));
    if (longSleeve) m.add(cap(0.076, 0.1), sleeve, X(0, -0.115, 0));
    else { m.add(cap(0.08, 0.03), sleeve, X(0, -0.065, 0)); m.add(cap(0.066, 0.1), skin, X(0, -0.13, 0)); }
    if (suit) m.add(tor(0.07, 0.014, 6, 14), L.alt, X(0, -0.1, 0, Math.PI / 2, 0, 0));
    out.upper = m.geometry();
  }
  // ----- forearm + hand -----
  {
    const m = new Mold();
    m.add(cap(longSleeve ? 0.072 : 0.062, 0.09, 14), longSleeve ? sleeve : skin, X(0, -0.095, 0));
    if (longSleeve) m.add(tor(0.062, 0.02, 6, 14), shade(sleeve, 0.82), X(0, -0.158, 0, Math.PI / 2, 0, 0));
    m.add(sph(0.078, 12, 10), handCol, X(0, K.hand, 0, 0, 0, 0, 0.95, 1, 0.84));
    m.add(sph(0.034, 8, 6), handCol, X(0.054, K.hand + 0.012, 0));
    out.fore = m.geometry();
  }
  // ----- torso, backpack -----
  {
    const m = new Mold();
    const prof: [number, number][] = [[0.001, -0.05], [0.12, -0.05], [0.185, -0.02], [0.208, 0.05], [0.21, 0.13], [0.2, 0.23], [0.182, 0.32], [0.15, 0.4], [0.1, 0.455], [0.045, 0.485], [0.001, 0.49]];
    const profR = (y: number) => { for (let i = 1; i < prof.length; i++) if (y <= prof[i][1]) { const a = prof[i - 1], b = prof[i]; return a[0] + (b[0] - a[0]) * ((y - a[1]) / (b[1] - a[1] || 1)); } return 0; };
    const TS = (y = 0) => X(0, y, 0, 0, 0, 0, 0.9, 1, 1.1);
    const band = (y0: number, y1: number, c: Col, grow = 0.004, phi0 = 0, phiLen = Math.PI * 2) => {
      const pts: [number, number][] = []; const n = 4;
      for (let i = 0; i <= n; i++) { const y = y0 + (y1 - y0) * i / n; pts.push([profR(y) + grow, y]); }
      m.add(lathe(pts, phiLen > 6 ? 22 : 12, phi0, phiLen), c, TS());
    };
    const front = (y0: number, y1: number, c: Col, half: number, grow = 0.006) => band(y0, y1, c, grow, Math.PI / 2 - half, half * 2);
    const base: Col = dung ? L.alt : col;
    m.add(lathe(prof, 22), base, TS());
    if (L.top === 'hoodie') {
      m.add(tor(0.186, 0.03, 8, 24), shade(col, 0.84), X(0, -0.02, 0, Math.PI / 2, 0, 0, 0.9, 1.1, 1));
      front(0.03, 0.13, shade(col, 0.86), 0.5);
      m.add(sph(1, 14, 10), shade(col, 0.92), X(-0.115, 0.455, 0, 0, 0, 0.3, 0.115, 0.085, 0.175));
      for (const s of [-1, 1]) m.add(cap(0.007, 0.07, 6), WHITE, X(0.158, 0.37, s * 0.04, 0, 0, 0.12));
    } else if (L.top === 'tee' || L.top === 'stripes' || L.top === 'apron') {
      m.add(tor(0.08, 0.015, 6, 18), L.top === 'tee' ? shade(col, 0.82) : WHITE, X(0, 0.468, 0, Math.PI / 2, 0, 0));
      if (L.top === 'stripes') for (const y of [0.0, 0.1, 0.2, 0.3]) band(y, y + 0.05, WHITE, 0.003);
      if (L.top === 'apron') {
        front(-0.045, 0.34, WHITE, 0.85);
        m.add(tor(0.1, 0.012, 6, 16, Math.PI), WHITE, X(0.05, 0.36, 0, 0, 0, -0.9).multiply(X(0, 0, 0, 0, Math.PI / 2, 0)));
        front(0.04, 0.13, 0xdedbd2, 0.4, 0.011);
      }
      if (L.hat === 'robot') {
        front(0.06, 0.37, KRAFT, 0.72, 0.012);
        for (let i = 0; i < 3; i++) m.add(cyl(0.02, 0.02, 0.016, 10), [0xe0392b, 0xffd23a, 0x2eaa55][i], X(0.2, 0.11, (i - 1) * 0.06, 0, 0, Math.PI / 2));
      }
    } else if (dung) {
      band(-0.05, 0.19, col, 0.007);
      front(0.19, 0.35, col, 0.48, 0.008);
      for (const s of [-1, 1]) {
        m.add(tor(0.19, 0.016, 6, 14, Math.PI * 0.62), col, X(-0.01, 0.262, s * 0.1, 0, 0, 0.35, 1, 1, 1.6));
        m.add(sph(0.017, 8, 6), GOLD, X(0.174, 0.33, s * 0.085));
      }
      front(0.21, 0.29, shade(col, 0.84), 0.2, 0.013);
    } else if (onesie) {
      front(0.0, 0.34, mix(col, 0xfff3b0, 0.6), 0.55, 0.005);
    } else if (suit) {
      m.add(tor(0.186, 0.026, 8, 24), 0x8d939c, X(0, -0.01, 0, Math.PI / 2, 0, 0, 0.9, 1.1, 1));
      m.add(tor(0.15, 0.05, 8, 22), WHITE, X(0, 0.46, 0, Math.PI / 2, 0, 0, 1, 1.12, 1));
      m.add(tor(0.15, 0.052, 6, 22), L.alt, X(0, 0.44, 0, Math.PI / 2, 0, 0, 1.02, 1.14, 0.3));
      m.add(rbox(0.04, 0.085, 0.13, 0.012, 1), 0x8d939c, X(0.185, 0.115, 0));
      for (let i = 0; i < 3; i++) m.add(sph(0.014, 8, 6), [0xe0392b, 0x2f7de0, 0xffd23a][i], X(0.208, 0.125, (i - 1) * 0.038));
    }
    if (L.hat === 'bobble') {
      m.add(tor(0.14, 0.052, 8, 20), L.alt, X(0, 0.462, 0, Math.PI / 2, 0, 0, 1, 1.15, 1));
      m.add(rbox(0.04, 0.2, 0.09, 0.018), L.alt, X(0.15, 0.36, 0.085, 0, 0, 0.15));
      for (const y of [0.3, 0.38]) m.add(rbox(0.044, 0.03, 0.094, 0.012, 1), col, X(0.15 + (0.36 - y) * 0.15, y, 0.085, 0, 0, 0.15));
    }
    // backpack basket: open-topped so the haul shows; straps over both shoulders
    addPack(m, L, col, true);
    out.torso = m.geometry();
    out.chestX = 0.9 * profR(0.27) + (dung || L.top === 'apron' || L.hat === 'robot' ? 0.016 : 0.006);
  }
  // ----- head, hair, headgear -----
  {
    const m = new Mold();
    m.add(sph(1, 26, 18), skin, X(0, 0, 0, 0, 0, 0, HA, HB, HC));
    for (const s of [-1, 1]) {
      m.add(sph(0.05, 10, 8), skin, X(-0.01, -0.03, s * (HC - 0.005), 0, 0, 0, 0.6, 1, 0.5));
      m.add(sph(0.046, 10, 8), mix(skin, 0xff6f7d, 0.3), X(surfX(-0.09, 0.15) - 0.006, -0.09, s * 0.15, 0, -s * 0.55, 0, 0.3, 0.75, 1));
    }
    m.add(sph(0.024, 10, 8), skinD, X(surfX(-0.055, 0) + 0.004, -0.055, 0));
    const hat = L.hat;
    const hatted = hat !== 'cat' && hat !== 'unicorn' && hat !== 'ninja' && hat !== 'crown';
    const shell = (c: Col, theta: number, tilt: number, grow: number, phi0 = 0, phiLen = Math.PI * 2, ws = 24) =>
      m.add(new THREE.SphereGeometry(1, ws, 12, phi0, phiLen, 0, theta), c, X(0, 0, 0, 0, 0, tilt, HA + grow, HB + grow, HC + grow));
    // a point on the scalp at angle a from the crown towards the back (negative = forwards), lifted by h
    const mid = (a: number, h = 0) => [-Math.sin(a) * (HA + h), Math.cos(a) * (HB + h)] as const;
    // --- hair ---
    {
      const c = L.hair, g = 0.014;
      const hide = hatted && hat !== 'cap' && hat !== 'robot';
      if (hat !== 'swim' && hat !== 'dino') switch (L.style) {
        case 'buzz': shell(c, 0.5 * Math.PI, 0.42, 0.006); break;
        case 'tuft':
          shell(c, 0.5 * Math.PI, 0.45, g);
          if (!hide) m.add(sph(1, 12, 8), c, X(0.2, 0.17, 0.03, 0, 0, -0.5, 0.1, 0.06, 0.17));
          break;
        case 'bob':
          shell(c, 0.63 * Math.PI, 0.72, 0.022);
          if (!hide) m.add(sph(1, 12, 8), c, X(0.19, 0.165, 0, 0, 0, -0.45, 0.1, 0.065, 0.21));
          break;
        case 'bunches': case 'puffs': {
          shell(c, 0.5 * Math.PI, 0.45, g);
          if (!hide) m.add(sph(1, 12, 8), c, X(0.19, 0.165, 0, 0, 0, -0.45, 0.1, 0.06, 0.2));
          const r = L.style === 'puffs' ? 0.135 : 0.1;
          for (const s of [-1, 1]) {
            m.add(sph(r, 14, 10), c, X(-0.04, L.style === 'puffs' ? 0.1 : 0.0, s * (HC + r * 0.62)));
            m.add(tor(0.035, 0.014, 6, 12), col, X(-0.035, L.style === 'puffs' ? 0.07 : 0.0, s * (HC + 0.01), 0, 0, 0));
          }
          break;
        }
        case 'curls':
          shell(c, 0.5 * Math.PI, 0.45, g);
          for (let i = 0; i < 22; i++) {
            const a = -0.55 + (i % 6) * 0.48 + ((i * 7) % 3) * 0.05, zz = ((Math.floor(i / 6) - 1.5) / 1.5) * 0.2 + ((i * 5) % 4 - 1.5) * 0.02;
            const [px, py] = mid(a, 0.015); const k = Math.sqrt(Math.max(0.05, 1 - (zz / HC) ** 2));
            m.add(sph(0.07, 9, 7), c, X(px * k, py * k, zz));
          }
          break;
        case 'spikes':
          shell(c, 0.5 * Math.PI, 0.45, g);
          for (let i = 0; i < 9; i++) {
            const a = -0.5 + (i % 3) * 0.5 + (Math.floor(i / 3) % 2) * 0.2, zz = (Math.floor(i / 3) - 1) * 0.12;
            const [px, py] = mid(a, 0.03); const k = Math.sqrt(1 - (zz / HC) ** 2);
            m.add(cone(0.06, 0.17, 7), c, X(px * k, py * k, zz, zz * 2.2, 0, a - 0.25));
          }
          break;
        case 'braids':
          shell(c, 0.58 * Math.PI, 0.55, g);
          for (const s of [-1, 1]) {
            for (let i = 0; i < 5; i++) m.add(sph(0.05 - i * 0.004, 9, 7), c, X(-0.1 - i * 0.008, -0.13 - i * 0.07, s * (0.2 + i * 0.012)));
            m.add(sph(0.03, 8, 6), col, X(-0.14, -0.475, s * 0.26));
          }
          break;
        case 'pony':
          shell(c, 0.52 * Math.PI, 0.45, g);
          if (!hide) for (const s of [-1, 1]) m.add(sph(1, 12, 8), c, X(0.185, 0.16, s * 0.085, s * 0.25, 0, -0.5, 0.1, 0.07, 0.13));
          m.add(tor(0.035, 0.015, 6, 12), col, X(-0.255, 0.07, 0, 0, Math.PI / 2, 0));
          m.add(sph(1, 12, 9), c, X(-0.36, -0.03, 0, 0, 0, -0.55, 0.075, 0.19, 0.085));
          break;
      }
    }
    // --- headgear ---
    switch (hat) {
      case 'cap': {
        shell(col, 0.5 * Math.PI, 0.5, 0.03);
        const [px, py] = mid(0.5, 0.032); m.add(sph(0.022, 8, 6), shade(col, 0.8), X(px, py, 0));
        // brim to the back, pointing down over the nape
        m.add(cyl(0.19, 0.19, 0.022, 20), shade(col, 0.78), X(-0.35, -0.145, 0, 0, 0, 0.42, 1.0, 1, 0.92));
        m.add(rbox(0.01, 0.05, 0.11, 0.004), WHITE, X(-0.275, -0.07, 0, 0, 0, -0.5));
        out.hatTop = 0.3; break;
      }
      case 'lamp': {
        shell(col, 0.52 * Math.PI, 0.4, 0.03);
        m.add(tor(0.3, 0.03, 8, 24), shade(col, 0.82), X(0, 0, 0, 0, 0, 0.4).multiply(X(0, 0, 0, Math.PI / 2, 0, 0, (HA + 0.03) / 0.3, (HC + 0.03) / 0.3, 1)));
        m.add(cyl(0.05, 0.05, 0.05, 14), 0x2a2c33, X(surfX(0.14, 0, 0.04), 0.14, 0, 0, 0, Math.PI / 2));
        m.add(cyl(0.038, 0.038, 0.012, 14), 0xfff6c0, X(surfX(0.14, 0, 0.04) + 0.03, 0.14, 0, 0, 0, Math.PI / 2));
        out.hatTop = 0.3; break;
      }
      case 'propeller': {
        for (let i = 0; i < 6; i++) shell(i % 2 ? L.alt : col, 0.5 * Math.PI, 0.3, 0.032, i * Math.PI / 3, Math.PI / 3, 5);
        m.add(cyl(0.15, 0.15, 0.02, 18), L.alt, X(0.3, 0.115, 0, 0, 0, -0.28, 1, 1, 1.1));
        const [px, py] = mid(0.3, 0.032);
        m.add(cyl(0.012, 0.012, 0.09, 8), 0xe0392b, X(px - 0.012, py + 0.04, 0, 0, 0, 0.3));
        const pr = new Mold();
        pr.add(sph(0.026, 10, 8), 0xffd23a);
        for (const s of [-1, 1]) pr.add(sph(1, 12, 8), s < 0 ? 0xe0392b : 0x2f7de0, X(s * 0.105, 0, 0, s * 0.35, 0, 0, 0.105, 0.008, 0.04));
        out.prop = pr.geometry(); out.propAt.set(px - 0.026, py + 0.085, 0); out.propTilt = 0.3;
        out.hatTop = 0.4; break;
      }
      case 'dino': {
        shell(col, 0.6 * Math.PI, 0.85, 0.036);
        for (let i = 0; i < 5; i++) { const a = -0.25 + i * 0.52; const [px, py] = mid(a, 0.07); m.add(cone(0.055, 0.13, 6), L.alt, X(px, py, 0, 0, 0, a, 1, 1, 0.5)); }
        for (const s of [-1, 1]) {
          m.add(sph(0.06, 10, 8), col, X(0.15, 0.245, s * 0.115));
          m.add(sph(0.036, 10, 8), WHITE, X(0.185, 0.255, s * 0.12));
          m.add(sph(0.017, 8, 6), INK, X(0.214, 0.258, s * 0.123));
        }
        for (let i = 0; i < 5; i++) { const zz = (i - 2) * 0.062; m.add(cone(0.022, 0.05, 6), WHITE, X(surfX(0.135, zz, 0.03), 0.118, zz, Math.PI, 0, 0)); }
        out.hatTop = 0.38; break;
      }
      case 'cat': {
        m.add(tor(HC + 0.026, 0.013, 6, 22, Math.PI), INK, X(0.0, 0, 0, 0, Math.PI / 2, 0, 1, HB / HC * 1.05, 1));
        for (const s of [-1, 1]) {
          m.add(cone(0.075, 0.13, 10), INK, X(0.0, 0.275, s * 0.135, s * 0.4, 0, 0, 0.55, 1, 1));
          m.add(cone(0.045, 0.085, 8), 0xff8fb3, X(0.018, 0.265, s * 0.132, s * 0.4, 0, 0, 0.4, 1, 1));
        }
        out.hatTop = 0.36; break;
      }
      case 'cone': {
        const t = X(0.0, 0.0, 0, 0.1, 0, 0.1), at = (g: THREE.BufferGeometry, c: Col, y: number) => m.add(g, c, t.clone().multiply(X(0, y, 0)));
        at(rbox(0.44, 0.03, 0.44, 0.012), 0xf2691c, 0.2);
        at(cyl(0.135, 0.175, 0.13, 20, true), 0xf2691c, 0.28);
        at(cyl(0.1, 0.135, 0.11, 20, true), WHITE, 0.4);
        at(cyl(0.062, 0.1, 0.12, 20, true), 0xf2691c, 0.515);
        at(cyl(0.05, 0.062, 0.04, 20), WHITE, 0.595);
        out.hatTop = 0.64; break;
      }
      case 'swim': {
        shell(L.alt, 0.52 * Math.PI, 0.42, 0.01);
        m.add(tor(HA + 0.012, 0.016, 6, 22, Math.PI * 0.72), col, X(0, 0, 0, 0, 0, 0.62, 1, HB / HA, 1));
        const y = 0.135, R = surfX(y, 0, 0.012);
        m.add(tor(0.262, 0.013, 6, 24), INK, X(0, y, 0, Math.PI / 2, 0, 0, HA / 0.27 * 0.9, HC / 0.27 * 0.9, 1));
        for (const s of [-1, 1]) {
          const zz = s * 0.078, xx = surfX(y, zz, 0.012);
          m.add(cyl(0.05, 0.05, 0.035, 14), INK, X(xx + 0.008, y, zz, 0, -s * 0.28, Math.PI / 2));
          m.add(cyl(0.038, 0.038, 0.012, 14), 0x8fd6ff, X(xx + 0.024, y, zz + s * 0.006, 0, -s * 0.28, Math.PI / 2));
        }
        void R; out.hatTop = 0.28; break;
      }
      case 'wizard': {
        const dk = shade(col, 0.62);
        const t = X(-0.02, 0.0, 0, 0, 0, 0.16), at = (g: THREE.BufferGeometry, c: Col, mm: THREE.Matrix4) => m.add(g, c, t.clone().multiply(mm));
        at(cyl(0.2, 0.38, 0.03, 26), dk, X(0, 0.185, 0));
        at(cyl(0.105, 0.205, 0.25, 22, true), dk, X(0, 0.32, 0));
        at(cone(0.105, 0.24, 18), dk, X(-0.062, 0.545, 0, 0, 0, 0.55));
        at(tor(0.2, 0.022, 6, 22), GOLD, X(0, 0.215, 0, Math.PI / 2, 0, 0));
        const stars: [number, number, number][] = [[0.17, 0.28, 0.05], [0.1, 0.38, -0.1], [-0.05, 0.33, 0.165], [-0.15, 0.3, -0.09], [0.02, 0.44, 0.105], [-0.13, 0.42, 0.04]];
        for (const [sx, sy, sz] of stars) at(new THREE.OctahedronGeometry(0.026), GOLD, X(sx * 1.02, sy, sz * 1.02, 0.4, 0.4, 0));
        out.hatTop = 0.68; break;
      }
      case 'frog': case 'bobble': {
        const c1 = col;
        shell(c1, 0.5 * Math.PI, 0.38, 0.032);
        m.add(tor(0.3, 0.034, 8, 26), hat === 'frog' ? shade(col, 0.8) : L.alt, X(0, 0, 0, 0, 0, 0.38).multiply(X(0, 0, 0, Math.PI / 2, 0, 0, (HA + 0.03) / 0.3, (HC + 0.03) / 0.3, 1)));
        if (hat === 'frog') {
          for (const s of [-1, 1]) {
            m.add(sph(0.075, 12, 10), col, X(0.07, 0.275, s * 0.115));
            m.add(sph(0.058, 12, 10), WHITE, X(0.1, 0.285, s * 0.118));
            m.add(sph(0.03, 8, 6), INK, X(0.148, 0.29, s * 0.12));
          }
          out.hatTop = 0.37;
        } else {
          for (const th of [0.2, 0.34]) m.add(new THREE.SphereGeometry(1, 24, 3, 0, Math.PI * 2, th * Math.PI, 0.05 * Math.PI), L.alt, X(0, 0, 0, 0, 0, 0.38, HA + 0.036, HB + 0.036, HC + 0.036));
          const [px, py] = mid(0.38, 0.09); m.add(new THREE.IcosahedronGeometry(0.085, 1), L.alt, X(px, py, 0));
          out.hatTop = 0.42;
        }
        break;
      }
      case 'astro': {
        m.add(new THREE.SphereGeometry(0.37, 22, 14, -0.52 * Math.PI, 1.04 * Math.PI, 0.18 * Math.PI, 0.82 * Math.PI), WHITE, X(0, 0.02, 0));
        for (const s of [-1, 1]) m.add(cyl(0.07, 0.07, 0.04, 14), L.alt, X(-0.02, -0.02, s * 0.365, Math.PI / 2, 0, 0));
        m.add(cyl(0.008, 0.008, 0.16, 6), 0x8d939c, X(-0.12, 0.42, 0.2, 0.2, 0, 0.2));
        m.add(sph(0.026, 8, 6), 0xe0392b, X(-0.135, 0.5, 0.215));
        out.bowl = true; out.hatTop = 0.42; break;
      }
      case 'pirate': {
        const dk = 0x25211f;
        shell(dk, 0.42 * Math.PI, 0.25, 0.04);
        // tricorn: a domed crown with three turned-up brim flaps meeting in a point over the nose
        m.add(lathe([[0.225, 0.15], [0.21, 0.26], [0.15, 0.325], [0.0, 0.345]], 16), dk);
        m.add(sph(1, 14, 8), dk, X(0, 0.17, 0, 0, 0, 0, 0.3, 0.03, 0.3));
        for (const a of [Math.PI / 3, Math.PI, -Math.PI / 3]) {
          const f = X(0, 0, 0, 0, a, 0).multiply(X(0.225, 0.25, 0, 0, 0, -0.32));
          m.add(sph(1, 16, 10), dk, f.clone().multiply(X(0, 0, 0, 0, 0, 0, 0.03, 0.105, 0.4)));
          m.add(sph(1, 16, 8), GOLD, f.clone().multiply(X(0, 0.07, 0, 0, 0, 0, 0.024, 0.04, 0.4)));
          if (a !== Math.PI) m.add(sph(1, 10, 8), WHITE, f.clone().multiply(X(0.028, -0.005, 0, 0, 0, 0, 0.01, 0.042, 0.042)));
        }
        // eyepatch and strap
        m.add(sph(1, 12, 8), INK, X(surfX(K.eyeY, K.eyeZ) + 0.012, K.eyeY, -K.eyeZ, 0, 0.38, 0, 0.02, 0.072, 0.068));
        m.add(tor(HA + 0.004, 0.008, 5, 26), INK, X(0, 0.02, 0, Math.PI / 2 - 0.42, 0, 0.1, 1, HC / HA, 1));
        out.hatTop = 0.37; break;
      }
      case 'crown': {
        const t = X(0, 0.2, 0, 0.16, 0, -0.06), at = (g: THREE.BufferGeometry, c: Col, mm: THREE.Matrix4) => m.add(g, c, t.clone().multiply(mm));
        at(lathe([[0.19, 0], [0.208, 0], [0.208, 0.075], [0.19, 0.075], [0.19, 0]], 20), GOLD, X());
        for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; at(cone(0.06, 0.1, 4), GOLD, X(Math.cos(a) * 0.199, 0.12, -Math.sin(a) * 0.199, 0, a, 0, 0.22, 1, 1)); }
        for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + Math.PI / 8; at(sph(0.02, 8, 6), i % 2 ? 0xe0392b : 0x2f7de0, X(Math.cos(a) * 0.209, 0.038, Math.sin(a) * 0.209)); }
        out.hatTop = 0.42; break;
      }
      case 'chef': {
        const t = X(-0.01, 0, 0, 0.06, 0, 0.1), at = (g: THREE.BufferGeometry, mm: THREE.Matrix4, c: Col = WHITE) => m.add(g, c, t.clone().multiply(mm));
        at(cyl(0.21, 0.2, 0.15, 22), X(0, 0.245, 0));
        at(sph(1, 18, 12), X(0, 0.41, 0, 0, 0, 0, 0.25, 0.15, 0.25));
        for (let i = 0; i < 7; i++) { const a = i * Math.PI * 2 / 7; at(sph(0.105, 12, 9), X(Math.cos(a) * 0.19, 0.4, Math.sin(a) * 0.19), i % 2 ? 0xe9e6de : WHITE); }
        out.hatTop = 0.56; break;
      }
      case 'robot': {
        const hw = 0.318, y0 = -0.255, y1 = 0.325, t = 0.022, dk = shade(KRAFT, 0.72);
        const bx = (x0: number, yy0: number, z0: number, x1: number, yy1: number, z1: number, c: Col = KRAFT) => m.add(new THREE.BoxGeometry(x1 - x0, yy1 - yy0, z1 - z0), c, X((x0 + x1) / 2, (yy0 + yy1) / 2, (z0 + z1) / 2));
        bx(-hw, y0, -hw, -hw + t, y1, hw); bx(-hw, y0, -hw, hw, y1, -hw + t); bx(-hw, y0, hw - t, hw, y1, hw); bx(-hw, y1 - t, -hw, hw, y1, hw);
        bx(hw - t, 0.13, -hw, hw, y1, hw); bx(hw - t, y0, -hw, hw, -0.2, hw); bx(hw - t, -0.2, -hw, hw, 0.13, -0.21); bx(hw - t, -0.2, 0.21, hw, 0.13, hw);
        bx(-hw - 0.003, 0.05, -hw - 0.003, hw + 0.003, 0.1, -hw + 0.0, 0xe2c08a); bx(-hw - 0.003, 0.05, hw, hw + 0.003, 0.1, hw + 0.003, 0xe2c08a); bx(-hw - 0.003, 0.05, -hw, -hw, 0.1, hw, 0xe2c08a);
        for (let i = 0; i < 3; i++) m.add(cyl(0.028, 0.028, 0.014, 12), [0xe0392b, 0xffd23a, 0x2eaa55][i], X(hw + 0.004, 0.225, (i - 1) * 0.085, 0, 0, Math.PI / 2));
        for (const s of [-1, 1]) { m.add(cyl(0.05, 0.05, 0.03, 12), 0x8d939c, X(-0.02, -0.03, s * (hw + 0.012), Math.PI / 2, 0, 0)); m.add(cyl(0.02, 0.02, 0.05, 8), 0x55595f, X(-0.02, -0.03, s * (hw + 0.03), Math.PI / 2, 0, 0)); }
        m.add(cyl(0.007, 0.007, 0.2, 6), 0x55595f, X(-0.1, y1 + 0.1, 0.12, 0.15, 0, 0)); m.add(sph(0.035, 10, 8), 0xe0392b, X(-0.1, y1 + 0.21, 0.135));
        for (let i = 0; i < 5; i++) bx(hw, -0.245, -0.12 + i * 0.05, hw + 0.003, -0.21, -0.1 + i * 0.05, dk);
        out.hatTop = 0.56; break;
      }
      case 'unicorn': {
        m.add(tor(HC + 0.026, 0.014, 6, 22, Math.PI), WHITE, X(0.0, 0, 0, 0, Math.PI / 2, 0, 1, HB / HC * 1.05, 1));
        const hx = 0.11, hy = 0.255, tilt = -0.4, ax = [-Math.sin(tilt), Math.cos(tilt)];
        m.add(cone(0.042, 0.24, 12), 0xfff1c9, X(hx + ax[0] * 0.12, hy + ax[1] * 0.12, 0, 0, 0, tilt));
        for (let i = 0; i < 3; i++) m.add(tor(0.036 - i * 0.009, 0.007, 5, 12), GOLD, X(hx + ax[0] * (0.035 + i * 0.06), hy + ax[1] * (0.035 + i * 0.06), 0, 0, 0, tilt).multiply(X(0, 0, 0, Math.PI / 2, 0, 0)));
        for (const s of [-1, 1]) m.add(cone(0.05, 0.1, 8), WHITE, X(0.0, 0.27, s * 0.14, s * 0.4, 0, 0, 0.55, 1, 1));
        const rain = [0xe0392b, 0xff8a1f, 0xffd23a, 0x2eaa55, 0x2f7de0, 0x8a4fd6];
        for (let i = 0; i < 6; i++) { const [px, py] = mid(0.25 + i * 0.36, 0.03); m.add(sph(0.062, 10, 8), rain[i], X(px, py, 0)); }
        out.hatTop = 0.5; break;
      }
      case 'ninja': {
        m.add(new THREE.SphereGeometry(1, 28, 5, 0, Math.PI * 2, Math.PI / 2 - 0.34, 0.6), col, X(0, 0, 0, 0, 0, 0, HA + 0.019, HB + 0.019, HC + 0.019));
        m.add(sph(0.045, 10, 8), shade(col, 0.85), X(-(HA + 0.03), 0.0, 0.03));
        const tl = new Mold();
        tl.add(rbox(0.26, 0.065, 0.014, 0.006), col, X(-0.13, -0.03, 0.02, 0, 0.12, 0.1));
        tl.add(rbox(0.2, 0.06, 0.014, 0.006), shade(col, 0.88), X(-0.1, -0.05, -0.02, 0, -0.16, -0.12));
        out.tails = tl.geometry(); out.eyeOut = 0.018; out.hatTop = 0.34; break;
      }
    }
    out.head = m.geometry();
  }
  return out;
}

// Face parts shared by the whole cast (head-local, facing +X).
export function faceGeos() {
  const eyes = new Mold();
  for (const s of [-1, 1]) {
    const zz = s * K.eyeZ, xx = surfX(K.eyeY, zz), ry = -Math.atan2(zz, xx);
    eyes.add(sph(1, 14, 10), 0x16161b, X(xx - 0.004, 0, zz, 0, ry, 0, 0.02, 0.064, 0.047));
    eyes.add(sph(1, 8, 6), 0xffffff, X(xx + 0.012, 0.026, zz - 0.014, 0, ry, 0, 0.008, 0.021, 0.017));
    eyes.add(sph(1, 8, 6), 0xffffff, X(xx + 0.013, -0.022, zz + 0.014, 0, ry, 0, 0.006, 0.01, 0.008));
  }
  const brow = cap(0.0085, 0.05, 6).rotateX(Math.PI / 2).scale(0.7, 1, 1);
  const smile = new THREE.TorusGeometry(0.058, 0.0095, 6, 14, Math.PI).rotateZ(Math.PI).rotateY(Math.PI / 2).translate(0, 0.024, 0);
  const mouthO = new Mold();
  mouthO.add(sph(1, 12, 8), 0x4a1614, X(0, 0, 0, 0, 0, 0, 0.016, 0.04, 0.034));
  mouthO.add(sph(1, 8, 6), 0xe0626b, X(0.006, -0.016, 0, 0, 0, 0, 0.012, 0.018, 0.022));
  return { eyes: eyes.geometry(), brow, smile, mouthO: mouthO.geometry() };
}
export const faceX = (y: number, z: number) => surfX(y, z);

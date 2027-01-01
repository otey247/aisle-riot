// Hats on other heads. Every contestant's headwear is part of their own model, rigid on the head bone, and the hair it
// covers was never made. So a hat is cut out of the model of whoever it belongs to, and put on another head like this:
//   - the head is measured in every direction from the middle of the skull, and so is the inside of the hat, and the hat
//     is made larger or smaller until the one goes into the other
//   - hair (and ears) that would come through the hat is tucked under it
//   - where the other head has no hair, because their own hat used to be there, some is grown: the skull's own surface,
//     a little further out, with the hair's texture on it
// All of it happens in the pose the models were made in, where every head is upright and looks along +Z. Nothing is
// downloaded for it: the sixteen models are there in any match. A hat keeps the material of the model it came from.
import * as THREE from 'three';
import type { KidPack } from './pack';
import { applyRecipe, partOf } from './look';
import { BARE, OWN, PAPER } from '../../looks';

export { BARE, OWN, PAPER };

// ---------- a surface as distances from a point ----------
const AZ = 48, EL = 28, N = AZ * EL, TAU = Math.PI * 2;
/** Distance to the nearest and the furthest bit of a surface in each direction; 0 where there is none. */
interface Shell { near: Float32Array; far: Float32Array }
const dirs = new Float32Array(N * 3);
for (let e = 0; e < EL; e++) for (let a = 0; a < AZ; a++) {
  const el = ((e + 0.5) / EL - 0.5) * Math.PI, az = ((a + 0.5) / AZ) * TAU, i = (e * AZ + a) * 3;
  dirs[i] = Math.sin(az) * Math.cos(el); dirs[i + 1] = Math.sin(el); dirs[i + 2] = Math.cos(az) * Math.cos(el);
}
const azOf = (x: number, z: number) => { const a = Math.atan2(x, z); return a < 0 ? a + TAU : a; };
const elOf = (x: number, y: number, z: number) => Math.atan2(y, Math.hypot(x, z));
const elAt = (y: number, r: number) => Math.min(EL - 1, Math.max(0, (Math.atan2(y, r) / Math.PI + 0.5) * EL));
const wrap = (a: number) => ((a % AZ) + AZ) % AZ;

type Tris = { pos: Float32Array; idx: ArrayLike<number> };
function shell({ pos, idx }: Tris, cx: number, cy: number, cz: number): Shell {
  const near = new Float32Array(N), far = new Float32Array(N), p = new Float64Array(9);
  for (let t = 0; t < idx.length; t += 3) {
    let e0 = 9, e1 = -9, a0 = 99, a1 = -99, b0 = 99, b1 = -99;
    for (let k = 0; k < 3; k++) {
      const v = idx[t + k] * 3, x = p[k * 3] = pos[v] - cx, y = p[k * 3 + 1] = pos[v + 1] - cy, z = p[k * 3 + 2] = pos[v + 2] - cz;
      const e = elOf(x, y, z), a = azOf(x, z), b = a > Math.PI ? a - TAU : a; // (b: the same, with the seam at the other side)
      e0 = Math.min(e0, e); e1 = Math.max(e1, e); a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
    }
    if (b1 - b0 < a1 - a0) { a0 = b0; a1 = b1; }
    const pole = a1 - a0 > Math.PI * 0.9; // over the top, or too close to it to say
    const E0 = pole && e0 + e1 < 0 ? 0 : Math.max(0, Math.floor((e0 / Math.PI + 0.5) * EL - 1.5)), E1 = pole && e0 + e1 > 0 ? EL - 1 : Math.min(EL - 1, Math.ceil((e1 / Math.PI + 0.5) * EL + 0.5));
    const A0 = pole ? 0 : Math.floor((a0 / TAU) * AZ - 1), A1 = pole ? AZ - 1 : Math.min(A0 + AZ - 1, Math.ceil((a1 / TAU) * AZ));
    // (ray from the middle against the triangle)
    const ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2], vx = p[6] - p[0], vy = p[7] - p[1], vz = p[8] - p[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, d = nx * p[0] + ny * p[1] + nz * p[2];
    for (let e = E0; e <= E1; e++) for (let a = A0; a <= A1; a++) {
      const i = e * AZ + wrap(a), x = dirs[i * 3], y = dirs[i * 3 + 1], z = dirs[i * 3 + 2], q = nx * x + ny * y + nz * z; if (Math.abs(q) < 1e-12) continue;
      const r = d / q; if (r <= 0.02) continue;
      const wx = x * r - p[0], wy = y * r - p[1], wz = z * r - p[2];
      const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz, wu = wx * ux + wy * uy + wz * uz, wv = wx * vx + wy * vy + wz * vz, D = uv * uv - uu * vv;
      const s = (uv * wv - vv * wu) / D, h = (uv * wu - uu * wv) / D; if (s < -0.02 || h < -0.02 || s + h > 1.02) continue;
      if (!near[i] || r < near[i]) near[i] = r; if (r > far[i]) far[i] = r;
    }
  }
  return { near, far };
}
/** what a shell says in this direction, between its points; 0 if any of them is empty */
function at(m: Float32Array, x: number, y: number, z: number): number {
  const a = (azOf(x, z) / TAU) * AZ - 0.5, e = Math.min(EL - 1.001, Math.max(0, (elOf(x, y, z) / Math.PI + 0.5) * EL - 0.5));
  const a0 = Math.floor(a), e0 = Math.floor(e), fa = a - a0, fe = e - e0, i = wrap(a0), j = wrap(a0 + 1), r0 = e0 * AZ, r1 = Math.min(EL - 1, e0 + 1) * AZ;
  const p = m[r0 + i], q = m[r0 + j], r = m[r1 + i], s = m[r1 + j]; if (!p || !q || !r || !s) return 0;
  return (p * (1 - fa) + q * fa) * (1 - fe) + (r * (1 - fa) + s * fa) * fe;
}

// ---------- a model taken apart ----------
interface Part { lod: 0 | 1; mesh: THREE.SkinnedMesh; geo: THREE.BufferGeometry; pos: Float32Array; idx: ArrayLike<number> }
interface Head {
  pack: KidPack; bone: number; at: THREE.Vector3; // the head bone: its number in the skeleton, and where it is
  c: THREE.Vector3; // the middle of the skull
  cloth: Part[]; hair: Part[]; skin: Part[];
  skull: Shell;
  /** the cloth without the hat, and the hat without the cloth, for the near and the far model */
  bare: [THREE.BufferGeometry | null, THREE.BufferGeometry | null]; hat: [Tris | null, Tris | null];
  mat: THREE.Material | null; // the hat's
  /** hair for where there is none; null: there is enough */
  cap: [THREE.BufferGeometry | null, THREE.BufferGeometry | null] | null;
  capM: THREE.Material | null;
  /** hair without what of it lies flat on the forehead: under their own hat nobody saw that, and by itself it is a few dark scraps */
  trim: Map<Part, Part>;
}
const heads = new WeakMap<KidPack, Head>();
const floats = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => { const out = new Float32Array(a.count * 3); for (let i = 0; i < a.count; i++) { out[i * 3] = a.getX(i); out[i * 3 + 1] = a.getY(i); out[i * 3 + 2] = a.getZ(i); } return out; };

export function headOf(pack: KidPack): Head {
  const had = heads.get(pack); if (had) return had;
  const parts: Record<string, Part[]> = { cloth: [], hair: [], skin: [] }; let skel: THREE.Skeleton | null = null;
  pack.scene.traverse(o => {
    const m = o as THREE.SkinnedMesh; if (!m.isSkinnedMesh) return; skel ??= m.skeleton;
    const part = partOf(m.material as THREE.Material), list = parts[part]; if (!list) return;
    const lod = /LOD1/i.test((m.parent ? m.parent.name : '') + '/' + m.name) ? 1 : 0;
    list.push({ lod, mesh: m, geo: m.geometry, pos: floats(m.geometry.getAttribute('position')), idx: m.geometry.index!.array });
  });
  const bones = skel!.bones, bone = bones.findIndex(b => b.name === 'head'), M = skel!.boneInverses[bone].clone().invert(), hp = new THREE.Vector3().setFromMatrixPosition(M);
  const under = new Set<number>(); bones.forEach((b, i) => { for (let o: THREE.Object3D | null = b; o; o = o.parent) if (o.name === 'head') { under.add(i); break; } });
  const h: Head = { pack, bone, at: hp, c: new THREE.Vector3(hp.x, hp.y + 0.072, hp.z + 0.004), cloth: parts.cloth, hair: parts.hair, skin: parts.skin, skull: null!, bare: [null, null], hat: [null, null], mat: null, cap: null, capM: null, trim: new Map() };
  // the hat: whatever cloth goes with the head and with nothing else
  for (const p of h.cloth) {
    const si = p.geo.getAttribute('skinIndex'), sw = p.geo.getAttribute('skinWeight'), on = new Uint8Array(si.count);
    for (let v = 0; v < si.count; v++) { let t = 0; for (let k = 0; k < 4; k++) if (under.has(si.getComponent(v, k))) t += sw.getComponent(v, k); on[v] = +(t > 0.97); }
    // (a piece that is nearly all on the head is all hat: its rim may lean on the neck a little)
    const of = pieces(p), many = new Map<number, [number, number]>(); for (let v = 0; v < on.length; v++) { const m = many.get(of[v]) ?? many.set(of[v], [0, 0]).get(of[v])!; m[0] += on[v]; m[1]++; }
    for (let v = 0; v < on.length; v++) { const m = many.get(of[v])!; if (m[0] / m[1] > 0.6) on[v] = 1; }
    const hat: number[] = [], rest: number[] = []; for (let t = 0; t < p.idx.length; t += 3) (on[p.idx[t]] && on[p.idx[t + 1]] && on[p.idx[t + 2]] ? hat : rest).push(p.idx[t], p.idx[t + 1], p.idx[t + 2]);
    if (!hat.length) continue;
    h.hat[p.lod] = { pos: p.pos, idx: TIED.has(pack.name) ? untied(p, hat, of, h.c) : hat }; h.mat ??= p.mesh.material as THREE.Material;
    const g = shallow(p.geo); g.setIndex(rest); g.morphAttributes = {}; h.bare[p.lod] = g; // (a face moves no clothes: every shape of theirs is the same one)
  }
  h.skull = shell(only(h.skin[0], h), h.c.x, h.c.y, h.c.z);
  grow(h);
  heads.set(pack, h); return h;
}
/** Whose hair is held together by something that is on the head as well. It goes nowhere with the hat: on another head it would hang in the air. */
const TIED = new Set(['odette', 'nell']);
function untied(p: Part, hat: number[], of: Int32Array, c: THREE.Vector3): number[] {
  const all = new Map<number, [number, number, number]>(); for (const v of hat) { const q = all.get(of[v]) ?? all.set(of[v], [0, 0, 0]).get(of[v])!; q[0]++; q[1] += p.pos[v * 3] - c.x; q[2] += p.pos[v * 3 + 1] - c.y; }
  // (to one side, and not up on top)
  const tie = (v: number) => { const [n, x, y] = all.get(of[v])!; return Math.abs(x / n) > 0.045 && y / n < 0.06; }, out: number[] = [];
  for (let t = 0; t < hat.length; t += 3) if (!tie(hat[t])) out.push(hat[t], hat[t + 1], hat[t + 2]);
  return out;
}
/** which piece of a mesh each of its corners belongs to (pieces that touch are one) */
function pieces(p: { pos: Float32Array; idx: ArrayLike<number> }): Int32Array {
  const n = p.pos.length / 3, up = new Int32Array(n), first = new Map<string, number>(); for (let i = 0; i < n; i++) up[i] = i;
  const root = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, join = (a: number, b: number) => { a = root(a); b = root(b); if (a !== b) up[Math.max(a, b)] = Math.min(a, b); };
  for (let i = 0; i < n; i++) { const k = `${Math.round(p.pos[i * 3] * 5e3)},${Math.round(p.pos[i * 3 + 1] * 5e3)},${Math.round(p.pos[i * 3 + 2] * 5e3)}`, f = first.get(k); if (f === undefined) first.set(k, i); else join(f, i); }
  for (let t = 0; t < p.idx.length; t += 3) { join(p.idx[t], p.idx[t + 1]); join(p.idx[t], p.idx[t + 2]); }
  for (let i = 0; i < n; i++) up[i] = root(i); return up;
}
/** a geometry of its own over the same attributes */
function shallow(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const o = new THREE.BufferGeometry(); for (const [k, a] of Object.entries(g.attributes)) o.setAttribute(k, a);
  o.morphAttributes = g.morphAttributes; o.morphTargetsRelative = g.morphTargetsRelative; o.setIndex(g.index); o.boundingBox = g.boundingBox; o.boundingSphere = g.boundingSphere; return o;
}
/** the skin above the chin */
function only(p: Part, h: Head): Tris { const idx: number[] = []; for (let t = 0; t < p.idx.length; t += 3) if (p.pos[p.idx[t] * 3 + 1] > h.at.y - 0.03 && p.pos[p.idx[t + 1] * 3 + 1] > h.at.y - 0.03) idx.push(p.idx[t], p.idx[t + 1], p.idx[t + 2]); return { pos: p.pos, idx }; }

// ---------- hair where there is none ----------
/** how far down hair grows, by the angle from straight ahead (radians up from the middle of the skull) */
function hairline(x: number, z: number): number {
  const a = Math.abs(Math.atan2(x, z)) / Math.PI, P = [[0, 0.72], [0.18, 0.62], [0.34, 0.3], [0.5, 0.18], [0.6, -0.16], [0.8, -0.38], [1, -0.45]];
  for (let i = 1; i < P.length; i++) if (a <= P[i][0]) { const t = (a - P[i - 1][0]) / (P[i][0] - P[i - 1][0]); return P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t; }
  return P[P.length - 1][1];
}
/** whose fringe was only ever half out of the forehead (their own hat is over it) */
const SCRAPS = new Set(['ren', 'koji']);
const CURLY = new Set(['nell', 'wren', 'koji', 'gus']), CAP = 0.009;
function grow(h: Head) {
  const hair = h.hair.find(p => p.lod === 0); if (!hair) return;
  const there = shell(hair, h.c.x, h.c.y, h.c.z), bald = new Uint8Array(N); let n = 0, all = 0;
  for (let i = 0; i < N; i++) {
    const x = dirs[i * 3], y = dirs[i * 3 + 1], z = dirs[i * 3 + 2]; if (!h.skull.far[i] || Math.asin(y) < hairline(x, z)) continue;
    const w = Math.cos(Math.asin(y)); all += w; if (!(there.far[i] > h.skull.far[i] + 0.0032)) { bald[i] = 1; n += w; }
  }
  if (n / all < 0.04) return;
  // how thick the hair is where there is some, near the edge of where there is none
  let thick = 0, k = 0; for (let i = 0; i < N; i++) if (!bald[i] && there.far[i] && dirs[i * 3 + 1] > -0.2 && [i - 1, i + 1, i - AZ, i + AZ].some(j => bald[j])) { thick += there.far[i] - h.skull.far[i]; k++; }
  const t0 = k ? Math.min(0.014, Math.max(0.005, thick / k)) : CAP;
  // the color of the hair that is there
  const col = hair.geo.getAttribute('color'), mean = [1, 1, 1]; if (col) { const top: number[][] = []; for (let v = 0; v < col.count; v++) if (hair.pos[v * 3 + 1] > h.c.y + 0.01) top.push([col.getX(v), col.getY(v), col.getZ(v)]); if (top.length) for (let c = 0; c < 3; c++) mean[c] = top.map(q => q[c]).sort((a, b) => a - b)[top.length >> 1]; }
  // the head without its bumps, and how far out the hair is to be: all of it where there is none, and just under what there is
  const calm = (m: Float32Array) => { const o = new Float32Array(N); for (let i = 0; i < N; i++) { let t = 0, k = 0; const e = (i / AZ) | 0, a = i % AZ; for (let de = -1; de <= 1; de++) for (let da = -1; da <= 1; da++) { const f = Math.min(EL - 1, Math.max(0, e + de)), v = m[f * AZ + wrap(a + da)]; if (v) { t += v; k++; } } o[i] = k ? t / k : 0; } return o; };
  const bone = calm(h.skull.near.map((v, i) => (dirs[i * 3 + 1] > 0.15 ? h.skull.far[i] : v))), up = calm(Float32Array.from(bald, (b, i) => (h.skull.far[i] ? (b ? 1 : 0.12) : 0)));
  // it goes down to where the hair that is there ends, and as far as hair usually does where there is none
  const ends = new Float32Array(AZ); for (let a = 0; a < AZ; a++) { const x = dirs[a * 3 + (EL >> 1) * AZ * 3], z = dirs[a * 3 + 2 + (EL >> 1) * AZ * 3], usual = hairline(x, z); let low = 9; for (let e = 0; e < EL; e++) { const el = ((e + 0.5) / EL - 0.5) * Math.PI; const i = e * AZ + a, over = there.far[i] ? there.far[i] - h.skull.far[i] : -1; if (h.skull.far[i] && el < usual + 0.5 && ((el > usual - 0.34 && over > -0.001) || (el > usual - 0.62 && over > 0.0028))) { low = el; break; } /* (thin and low down is an eyebrow) */ } ends[a] = low < 9 ? low + 0.03 : usual; }
  const endAt = (az: number) => { const a = (az / TAU) * AZ - 0.5, i = Math.floor(a), f = a - i, q = (j: number) => (ends[wrap(j - 1)] + ends[wrap(j)] * 2 + ends[wrap(j + 1)]) / 4; return q(i) * (1 - f) + q(i + 1) * f; };
  const curly = CURLY.has(h.pack.name), out: Head['cap'] = [null, null], seed = h.pack.name.length * 7 + h.pack.name.charCodeAt(1);
  for (const lod of [0, 1] as const) {
    const A = lod ? 24 : 64, R = lod ? 7 : 15, P: number[] = [], U: number[] = [], C: number[] = [], T: number[] = [], idx: number[] = [];
    for (let r = 0; r <= R; r++) for (let a = 0; a <= A; a++) {
      const az = (a / A) * TAU, sx = Math.sin(az), sz = Math.cos(az), jag = (((a % A) * 7919 + seed * 31) % 13) / 13 - 0.5, line = endAt(az) + (r === R ? jag * 0.09 : 0), el = Math.PI / 2 - (Math.PI / 2 - line) * Math.pow(r / R, 0.9), ce = Math.cos(el), se = Math.sin(el);
      const q = at(bone, sx * ce, se, sz * ce) || at(bone, 0.001, 1, 0.001), k = Math.max(0.12, at(up, sx * ce, se, sz * ce)), edge = Math.min(1, (R - r) / (R * 0.2)), t = r === R ? -0.0015 : t0 * k * (0.35 + 0.65 * edge) + 0.0008;
      const d = q + t; P.push(h.c.x + sx * ce * d, h.c.y + se * d, h.c.z + sz * ce * d);
      const w = (az / TAU) * (curly ? 2 : 4), saw = Math.abs((w % 1) * 2 - 1), down = r / R; // (from the crown down, there and back, so that nothing leaves its part of the sheet)
      if (curly) U.push(0.06 + saw * 0.36, 0.82 + down * 0.13); else U.push(0.56 + saw * 0.38, 0.565 + down * 0.15);
      const shade = 0.86 + 0.14 * edge; C.push(mean[0] * shade, mean[1] * shade, mean[2] * shade); T.push(-sz, 0, sx, 1);
      if (r < R && a < A) { const i = r * (A + 1) + a, j = i + A + 1; idx.push(i, j, i + 1, i + 1, j, j + 1); }
    }
    const g = skinned(h.bone, P, P.slice(), U, idx); g.computeVertexNormals();
    { const nn = g.getAttribute('normal'); for (let r = 0; r <= R; r++) { const i = r * (A + 1), j = i + A, x = nn.getX(i) + nn.getX(j), y = nn.getY(i) + nn.getY(j), z = nn.getZ(i) + nn.getZ(j), l = Math.hypot(x, y, z) || 1; for (const v of [i, j]) nn.setXYZ(v, x / l, y / l, z / l); } for (let a = 0; a <= A; a++) nn.setXYZ(a, 0, 1, 0); }
    out[lod] = g; if (col) g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); if (hair.geo.getAttribute('tangent')) g.setAttribute('tangent', new THREE.Float32BufferAttribute(T, 4));
  }
  h.cap = out; h.capM = hair.mesh.material as THREE.Material;
  if (SCRAPS.has(h.pack.name)) for (const p of h.hair) {
    const flat = (v: number) => { const x = p.pos[v * 3] - h.c.x, y = p.pos[v * 3 + 1] - h.c.y, z = p.pos[v * 3 + 2] - h.c.z, r = Math.hypot(x, y, z), el = Math.asin(y / r); return z > 0.35 * r && el > -0.05 && el < hairline(x, z) + 0.12 && r - at(h.skull.far, x, y, z) < 0.011; };
    const idx: number[] = []; for (let t = 0; t < p.idx.length; t += 3) if (!(flat(p.idx[t]) && flat(p.idx[t + 1]) && flat(p.idx[t + 2]))) idx.push(p.idx[t], p.idx[t + 1], p.idx[t + 2]);
    if (idx.length < p.idx.length) { const geo = shallow(p.geo); geo.setIndex(idx); h.trim.set(p, { ...p, geo, idx }); }
  }
}
/** something rigid on a head: skinned to that one bone, so it is drawn with the programs the clothes already have */
function skinned(bone: number, P: number[] | Float32Array, Q: number[] | Float32Array, U: number[] | Float32Array, idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), n = P.length / 3, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4); for (let i = 0; i < n; i++) { si[i * 4] = bone; sw[i * 4] = 1; }
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Q, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4)); g.setIndex(idx); g.computeBoundingBox(); return g;
}

// ---------- one hat on one head ----------
export interface Worn {
  /** the hat on this head, near and far; none for a bare one */
  hat: [THREE.BufferGeometry | null, THREE.BufferGeometry | null]; mat: THREE.Material | null;
  /** in place of the wearer's own clothes, hair and skin (by their own geometry) */
  swap: Map<THREE.BufferGeometry, THREE.BufferGeometry>;
  cap: Head['cap']; capM: THREE.Material | null;
  /** the highest point of it all, in the pose the model was made in */
  top: number;
  /** for the check: how much larger the hat was made, and how it was moved */
  fit: { s: number; dy: number; dz: number };
  /** a band with nothing over the top: hair may lie on it, as it does on a band */
  open: boolean;
}
const worn = new WeakMap<KidPack, Map<number, Worn>>();
const GAP = 0.0055; // hair stays this far inside a hat
export function wear(on: KidPack, hat: number, from: KidPack | null): Worn {
  let all = worn.get(on); if (!all) worn.set(on, all = new Map()); const had = all.get(hat); if (had) return had;
  const w = headOf(on), out: Worn = { hat: [null, null], mat: null, swap: new Map(), cap: w.cap, capM: w.capM, top: 0, fit: { s: 1, dy: 0, dz: 0 }, open: false };
  for (const p of w.cloth) if (w.bare[p.lod]) out.swap.set(p.geo, w.bare[p.lod]!);
  for (const [p, q] of w.trim) out.swap.set(p.geo, q.geo);
  let inside: Shell | null = null;
  if (hat === PAPER) { const { geo, tris } = paper(w); out.hat = [geo, geo]; out.mat = paperM(); inside = shell(tris, w.c.x, w.c.y, w.c.z); }
  else if (from && hat !== BARE) {
    const h = headOf(from), own = h.hat[0] ?? h.hat[1]; if (own) {
      const cover = shell(own, h.c.x, h.c.y, h.c.z), ratio: number[] = [];
      for (let i = 0; i < N; i++) if (cover.near[i] && dirs[i * 3 + 1] > 0.12 && w.skull.far[i] && h.skull.far[i] && !(dirs[i * 3 + 2] > 0.75 && dirs[i * 3 + 1] < 0.5)) ratio.push(w.skull.far[i] / h.skull.far[i]);
      ratio.sort((a, b) => a - b); const s = Math.min(1.12, Math.max(0.92, (ratio[Math.floor(ratio.length * 0.8)] ?? 1) * 1.005)), up = (q: Head) => at(q.skull.far, 0.001, 1, 0.001), front = (q: Head) => at(q.skull.far, 0, 0.55, 0.83), back = (q: Head) => at(q.skull.far, 0, 0.45, -0.89);
      const dy = Math.max(-0.006, Math.min(0.02, up(w) - up(h) * s)), dz = Math.max(-0.012, Math.min(0.012, ((front(w) - back(w)) - (front(h) - back(h)) * s) * 0.42)); out.fit = { s, dy, dz };
      for (const lod of [0, 1] as const) { const t = h.hat[lod]; if (t) out.hat[lod] = moved(h, w, t, s, dy, dz, lod); }
      out.hat[1] ??= out.hat[0]; out.mat = h.mat;
      const g = out.hat[0] ?? out.hat[1]!; inside = shell({ pos: g.getAttribute('position').array as Float32Array, idx: g.index!.array }, w.c.x, w.c.y, w.c.z);
    }
  }
  if (inside) {
    let all = 0, over = 0; for (let i = 0; i < N; i++) if (dirs[i * 3 + 1] > 0.6) { all++; over += +(inside.near[i] > 0); } out.open = hat !== PAPER && over / all < 0.4;
    for (const o of [...w.hair, ...w.skin]) { const p = w.trim.get(o) ?? o, g = tuck(p, w, inside, p.geo.getAttribute('position'), partOf(p.mesh.material as THREE.Material) === 'skin', p.idx); if (g) out.swap.set(o.geo, g); }
    if (w.cap) out.cap = w.cap.map(g => (g ? tuck({ geo: g, pos: g.getAttribute('position').array as Float32Array }, w, inside!, g.getAttribute('position'), false) ?? g : null)) as Head['cap'];
  }
  for (const g of [out.hat[0], out.cap?.[0], ...w.hair.map(p => out.swap.get(p.geo) ?? p.geo)]) if (g) { const a = g.getAttribute('position'); for (let i = 0; i < a.count; i++) out.top = Math.max(out.top, a.getY(i)); }
  all.set(hat, out); return out;
}
/** a hat from the head it was made for to another one */
function moved(h: Head, w: Head, t: Tris, s: number, dy: number, dz: number, lod: 0 | 1): THREE.BufferGeometry {
  const src = h.cloth.find(p => p.lod === lod)!.geo, id = new Map<number, number>(), idx: number[] = [], P: number[] = [], Q: number[] = [], U: number[] = [];
  for (let k = 0; k < t.idx.length; k++) { let q = id.get(t.idx[k]); if (q === undefined) { q = id.size; id.set(t.idx[k], q); } idx.push(q); }
  const nor = src.getAttribute('normal'), uv = src.getAttribute('uv');
  for (const v of id.keys()) { P.push((t.pos[v * 3] - h.c.x) * s + w.c.x, (t.pos[v * 3 + 1] - h.c.y) * s + w.c.y + dy, (t.pos[v * 3 + 2] - h.c.z) * s + w.c.z + dz); Q.push(nor.getX(v), nor.getY(v), nor.getZ(v)); U.push(uv.getX(v), uv.getY(v)); }
  const g = skinned(w.bone, P, Q, U, idx);
  // (and whatever else its material asks for: a second set of coordinates for the weave, colors, tangents)
  for (const [name, a] of Object.entries(src.attributes)) if (!g.getAttribute(name)) { const n = a.itemSize, out = new Float32Array(id.size * n); let o = 0; for (const v of id.keys()) for (let c = 0; c < n; c++) out[o++] = a.getComponent(v, c); g.setAttribute(name, new THREE.BufferAttribute(out, n)); }
  return g;
}
/** whatever would come through the hat, brought in under it; null: nothing would */
function tuck(p: { geo: THREE.BufferGeometry; pos: Float32Array }, w: Head, inside: Shell, attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, skin: boolean, idx?: ArrayLike<number>): THREE.BufferGeometry | null {
  let to: Float32Array | null = null;
  // a bun or a bunch does not go into a hat: it comes out from under it, lower down
  let down: Float32Array | null = null;
  if (!skin && idx) {
    const of = pieces({ pos: p.pos, idx }), all = new Map<number, number[]>(); for (let v = 0; v < attr.count; v++) (all.get(of[v]) ?? all.set(of[v], []).get(of[v])!).push(v);
    for (const vs of all.values()) {
      let mx = 0, my = 0, mz = 0, top = -9, out = 0; for (const v of vs) { const x = p.pos[v * 3] - w.c.x, y = p.pos[v * 3 + 1] - w.c.y, z = p.pos[v * 3 + 2] - w.c.z; mx += x; my += y; mz += z; top = Math.max(top, y); const b = at(w.skull.far, x, y, z); out += +(b > 0 && Math.hypot(x, y, z) > b + 0.02); }
      const n = vs.length; mx /= n; my /= n; mz /= n; if (n < 24 || out / n < 0.45 || Math.hypot(mx, mz) < 0.07) continue;
      let rim = 9; const r = Math.hypot(mx, mz); for (let e = EL - 1; e > 4; e--) { const i = e * AZ + wrap(Math.floor((azOf(mx, mz) / TAU) * AZ)); if (inside.near[i]) rim = dirs[i * 3 + 1] * inside.near[i]; else if (rim < 9) break; }
      const by = Math.min(0, rim - 0.004 - top); if (rim < 9 && by < -0.062 && inside.far[Math.floor(elAt(my, r)) * AZ + wrap(Math.floor((azOf(mx, mz) / TAU) * AZ))]) continue; // (a hat that goes down all the way hides it)
      down ??= new Float32Array(attr.count).fill(9); for (const v of vs) down[v] = rim < 9 ? Math.max(-0.062, by) : 0;
    }
  }
  for (let v = 0; v < attr.count; v++) {
    if (down && down[v] < 9) { if (down[v]) { to ??= p.pos.slice(); to[v * 3 + 1] += down[v]; } continue; }
    const x = p.pos[v * 3] - w.c.x, y = p.pos[v * 3 + 1] - w.c.y, z = p.pos[v * 3 + 2] - w.c.z, r = Math.hypot(x, y, z); if (y < (skin ? -0.075 : -0.17) || r < 0.05) continue; // (a hood goes down to the shoulders, and long hair with it)
    if (skin && z > 0.045 && y < 0.05) continue; // (a face stays as it is)
    const h = at(inside.near, x, y, z); if (!h || r <= h - GAP) continue;
    const bone = at(w.skull.far, x, y, z), want = skin ? h - GAP - 0.002 : Math.max(h - GAP, Math.min(h - 0.001, bone + 0.0012)); if (want >= r) continue;
    to ??= p.pos.slice(); const k = want / r; to[v * 3] = w.c.x + x * k; to[v * 3 + 1] = w.c.y + y * k; to[v * 3 + 2] = w.c.z + z * k;
  }
  if (!to) return null; const g = shallow(p.geo); g.setAttribute('position', new THREE.BufferAttribute(to, 3)); return g;
}

// ---------- the paper crown ----------
let paperMat: THREE.MeshStandardMaterial | null = null;
function paperM(): THREE.MeshStandardMaterial {
  if (paperMat) return paperMat;
  const c = document.createElement('canvas'); c.width = 1024; c.height = 128; const g = c.getContext('2d')!;
  g.fillStyle = '#f7d84a'; g.fillRect(0, 0, 1024, 128); g.fillStyle = '#d5251f'; g.fillRect(0, 100, 1024, 9);
  g.fillStyle = '#15181e'; g.font = '46px Anton, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; for (let i = 0; i < 4; i++) g.fillText('TRY AGAIN', 128 + i * 256, 74);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4; t.flipY = false;
  paperMat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.82, name: 'paper_cloth' }); applyRecipe(paperMat, 'cloth'); paperMat.side = THREE.FrontSide; return paperMat;
}
/** a strip of card with ten points, held together at the back, sat level on whatever head it is */
function paper(w: Head): { geo: THREE.BufferGeometry; tris: Tris } {
  const n = 40, P: number[] = [], Q: number[] = [], U: number[] = [], idx: number[] = []; let R = 0;
  // as wide as the head is there, and a little wider where there is a lot of hair (what is still outside then goes under)
  const h0 = w.hair.find(p => p.lod === 0) ?? w.hair[0], locks = h0 ? shell({ pos: h0.pos, idx: h0.idx }, w.c.x, w.c.y, w.c.z) : null;
  const y0 = 0.036, rad = (a: number) => { let m = 0; for (const y of [0.3, 0.4, 0.5]) { const x = Math.sin(a), z = Math.cos(a), k = Math.sqrt(1 - y * y); const b = at(w.skull.far, x * k, y, z * k), l = locks ? at(locks.far, x * k, y, z * k) : 0; m = Math.max(m, (b + Math.min(0.01, Math.max(0, l - b) * 0.6)) * k); } return m; };
  for (let i = 0; i < n; i++) R = Math.max(R, rad((i / n) * TAU));
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU + Math.PI, r = Math.max(rad(a), R * 0.8) + 0.005, x = Math.sin(a), z = Math.cos(a), tall = i % 4 === 2 ? 0.066 : i % 4 === 0 ? 0.034 : 0.05, tilt = 0.012 * z;
    for (const [y, o] of [[0, 0], [tall, 0.007]]) { P.push(w.c.x + x * (r + o), w.c.y + y0 + y + tilt, w.c.z + z * (r + o)); Q.push(x, 0, z); U.push((i / n) * 1, 1 - y / 0.068); }
    if (i < n) { const b = i * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
  }
  // (and its inside, with nothing on it)
  const m = P.length / 3; for (let v = 0; v < m; v++) { P.push(P[v * 3] - Q[v * 3] * 0.0006, P[v * 3 + 1], P[v * 3 + 2] - Q[v * 3 + 2] * 0.0006); Q.push(-Q[v * 3], 0, -Q[v * 3 + 2]); U.push(0.002, 0.97); }
  for (let k = 0, all = idx.length; k < all; k += 3) idx.push(idx[k] + m, idx[k + 2] + m, idx[k + 1] + m);
  const geo = skinned(w.bone, P, Q, U, idx); return { geo, tris: { pos: geo.getAttribute('position').array as Float32Array, idx } };
}

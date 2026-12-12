#!/usr/bin/env node
// Seat and rise panel of every leg garment, made rigid on the pelvis (child safety, lead decision 3: no garment
// follows the body at the seat or the groin; a loose, smooth rise in every pose).
//
//   node tools/chars-seat.mjs <kidsDir> [--check]      patch every <kid>/<kid>.gltf in place (or only report)
//   import { patchSeat, seatMask, seatReport } from './chars-seat.mjs'
//
// Why: the art track's leg garments (trousers, shorts, the legs of the onesie, the suit and the dungarees) are
// skinned by height alone: 80 % thigh at the crotch line, 45 % at 6 cm over it, the same all the way round. In the
// bind pose the seat is one smooth panel, but as soon as the thighs turn (lying face down, a squat, a sprint, a
// sit) each half of the seat follows its own thigh and the garment reads as two lobes with a centre line.
// What this does: inside a panel the thigh bones lose their influence and the pelvis takes it, so the panel keeps
// its bind shape in every pose, like the seat and rise of real, loose trousers (a hammock between the legs):
//   back   from 8 cm under the crotch line (full from 2 cm under it) up to the waist, across the whole seat
//          (full within the hip joints' width, half at the outer silhouette);
//   front  a gusset from 5 cm under the crotch line (full from the line) up to the waist, full within 5 cm of the
//          centre line and gone at 8.5 cm, so the cloth over each thigh still lifts with it when a kid sits.
// The rise itself is re-cut too. The art track's legs are two tubes that touch along the centre line, with the
// crotch seam tucked 2.5 to 4.5 cm up between them: seen from behind and below (a kid lying face down, a kid
// knocked onto their back) that is a tight crease running into the seat. The under side of the rise becomes a
// gusset instead: the seam drops to 1.2 cm under the crotch line, the tubes' inner walls move out to 1.6 cm each
// side of the centre from the crotch line down (back to their own shape 10 cm under it), and the seam's back end
// goes 2.5 cm down and out to the seat's own depth, so the seat carries on between the legs' backs instead of ending
// on a ledge. The front keeps its depth. A dropped, flat rise: loose trousers.
// That web looks down between the legs, which is toward the feet of a kid lying face down: lit as the under side it
// is, it shows from behind as a dark slot at the base of the seat. So from the middle of the rise to its back end
// its normals turn to the seat's own (straight back, a little down): it is shaded as the seat it carries on from.
// Only vertices of the leg garment change (the UV rectangle the pack's meta.json names first under
// safety.inside_uv) plus any cloth vertex that shares a position with one (lining rims), at both LODs. UVs and
// triangles are untouched, normals are rebuilt where a vertex moved, weights stay four normalised bytes. The glTF
// is marked (asset.extras.aisleRiot.seatPanel) and a marked file is left alone.
// tools/chars-safety.mjs then checks what shipped: inside the full part of the panel no vertex keeps more than
// 15 % thigh weight, the bind-pose seat has no cleft, and the rise is a gusset (no crease, no ridge): rules 5 to 7.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SEAT = { strength: 0.92, backFull: 0.02, backEnd: 0.08, frontFull: 0, frontEnd: 0.05, frontX0: 0.05, frontX1: 0.085, sideKeep: 0.5, sideX: 0.035, maxThigh: 0.15,
  gusset: 0.016, dropBack: 0.025, dropMid: 0.012, insetBack: 0.005, webNz: -0.5, webFull: 0.3, insetWall: 0.003, version: 5 };
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** How rigid on the pelvis a leg-garment vertex at bind position (x, y, z) is to be, 0..1. S is meta.safety. */
export function seatMask(S, x, y, z) {
  const cy = S.crotch_y, zc = (S.min[2] + S.max[2]) / 2, hx = S.max[0], ax = Math.abs(x);
  const back = sstep(cy - SEAT.backEnd, cy - SEAT.backFull, y) * (1 - (1 - SEAT.sideKeep) * sstep(hx, hx + SEAT.sideX, ax));
  const front = sstep(cy - SEAT.frontEnd, cy - SEAT.frontFull, y) * (1 - sstep(SEAT.frontX0, SEAT.frontX1, ax));
  const f = sstep(zc - 0.02, zc + 0.03, z);
  return back * (1 - f) + front * f;
}

const N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }, SZ = { 5126: 4, 5125: 4, 5123: 2, 5122: 2, 5121: 1, 5120: 1 };
export function accessor(j, buf, ai) {
  const a = j.accessors[ai], v = j.bufferViews[a.bufferView], n = N[a.type], ct = a.componentType, sz = SZ[ct];
  const stride = v.byteStride || n * sz, off = (v.byteOffset || 0) + (a.byteOffset || 0);
  const at = (k, c) => off + k * stride + c * sz;
  const norm = a.normalized ? (ct === 5121 ? 255 : ct === 5123 ? 65535 : 1) : 1;
  return {
    count: a.count, n, ct, norm,
    get: (k, c) => (ct === 5126 ? buf.readFloatLE(at(k, c)) : ct === 5125 ? buf.readUInt32LE(at(k, c)) : ct === 5123 ? buf.readUInt16LE(at(k, c)) / norm : buf.readUInt8(at(k, c)) / norm),
    raw: (k, c) => (ct === 5126 ? buf.readFloatLE(at(k, c)) : ct === 5125 ? buf.readUInt32LE(at(k, c)) : ct === 5123 ? buf.readUInt16LE(at(k, c)) : buf.readUInt8(at(k, c))),
    set: (k, c, x) => { if (ct === 5126) buf.writeFloatLE(x, at(k, c)); else if (ct === 5125) buf.writeUInt32LE(x, at(k, c)); else if (ct === 5123) buf.writeUInt16LE(x, at(k, c)); else buf.writeUInt8(x, at(k, c)); },
  };
}
export const openBuf = (j) => { const uri = j.buffers[0].uri; return Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64'); };

/** The leg-garment vertices of every cloth primitive: [{mesh, P, UV, J, W, leg: Uint8Array, names}] */
function clothLegs(j, buf, S) {
  const names = j.skins[0].joints.map(n => j.nodes[n].name), r = S.inside_uv?.[0];
  const out = [];
  if (!r) return out;
  for (const mesh of j.meshes) for (const pr of mesh.primitives) {
    if (!/(^|_)cloth$/.test(j.materials[pr.material]?.name ?? '')) continue;
    const P = accessor(j, buf, pr.attributes.POSITION), UV = accessor(j, buf, pr.attributes.TEXCOORD_0);
    const J = accessor(j, buf, pr.attributes.JOINTS_0), W = accessor(j, buf, pr.attributes.WEIGHTS_0);
    const Nn = accessor(j, buf, pr.attributes.NORMAL), I = accessor(j, buf, pr.indices);
    const leg = new Uint8Array(P.count), key = (k) => `${Math.round(P.get(k, 0) * 5000)},${Math.round(P.get(k, 1) * 5000)},${Math.round(P.get(k, 2) * 5000)}`;
    const at = new Set();
    for (let k = 0; k < P.count; k++) {
      const u = UV.get(k, 0), v = UV.get(k, 1);
      if (u >= r[0] && u <= r[2] && v >= r[1] && v <= r[3]) { leg[k] = 1; at.add(key(k)); }
    }
    for (let k = 0; k < P.count; k++) if (!leg[k] && at.has(key(k))) leg[k] = 2; // a lining rim sewn to the garment
    out.push({ mesh: mesh.name, pr, P, Nn, I, J, W, leg, names });
  }
  return out;
}

/** Is leg-garment vertex k on the under side of the rise (the crotch seam, the inner wall of a leg)? By its normal:
 *  it faces down, or it faces the centre plane. */
function isUnder(P, Nn, k) {
  const x = P.get(k, 0), nx = Nn.get(k, 0), ny = Nn.get(k, 1);
  return ny < -0.55 || (Math.abs(x) < 0.06 && Math.abs(x) > 0.002 && nx * Math.sign(x) < -0.45);
}
/** How much of the re-cut a vertex at height y takes: all of it from 3 cm under the crotch line to 7 cm over it. */
const riseBand = (S, y) => sstep(S.crotch_y - 0.10, S.crotch_y - 0.03, y) * (1 - sstep(S.crotch_y + 0.07, S.crotch_y + 0.09, y));

/** Re-cut the rise of one cloth primitive as a gusset (see the top of the file). Returns the vertices moved. */
function recutRise(j, S, { pr, P, Nn, I, leg }) {
  const g = SEAT.gusset;
  // the garment's own depth at the seat: the seam's ends move out from its middle
  let zb = 1e9, zf = -1e9;
  for (let k = 0; k < P.count; k++) if (leg[k] === 1 && Math.abs(P.get(k, 0)) < 0.01 && P.get(k, 1) > S.crotch_y + 0.02 && P.get(k, 1) < S.crotch_y + 0.12) { zb = Math.min(zb, P.get(k, 2)); zf = Math.max(zf, P.get(k, 2)); }
  if (zb > zf) return 0;
  const mid = (zb + zf) / 2, moved = new Uint8Array(P.count);
  // the seam as it is: how far it runs back and forward
  let sb = mid, sf = mid;
  for (let k = 0; k < P.count; k++) if (leg[k] === 1 && Math.abs(P.get(k, 0)) < 0.002 && riseBand(S, P.get(k, 1)) > 0.001 && isUnder(P, Nn, k)) { sb = Math.min(sb, P.get(k, 2)); sf = Math.max(sf, P.get(k, 2)); }
  let n = 0;
  for (let k = 0; k < P.count; k++) {
    if (leg[k] !== 1) continue;
    const x = P.get(k, 0), y = P.get(k, 1), z = P.get(k, 2), ax = Math.abs(x);
    if (ax >= g || !isUnder(P, Nn, k)) continue;
    const w = riseBand(S, y);
    if (w <= 0.001) continue;
    if (ax < 0.002) {
      // the seam: down a little all along (the cloth hangs between the legs instead of tucking up), and its back
      // end further down and out to the seat's own depth (a web that carries the seat on between the legs' backs).
      // The front end keeps its depth: nothing may stand out at the front of the rise.
      // (the back third and more of the seam goes all the way: what was a pocket 7 cm deep between the legs' backs,
      // dark from behind whatever lights it, is a flat web at the seat's depth)
      const back = z < mid, t = Math.min(1, Math.abs(z - mid) / Math.max(1e-4, Math.abs((back ? sb : sf) - mid))), tb = sstep(0, SEAT.webFull, t);
      const zt = back ? mid + tb * (zb + SEAT.insetBack - mid) : z;
      const yt = S.crotch_y - (back ? SEAT.dropMid + (SEAT.dropBack - SEAT.dropMid) * tb : SEAT.dropMid);
      P.set(k, 1, y + Math.min(0, yt - y) * w);
      P.set(k, 2, z + (zt - z) * w);
    } else {
      P.set(k, 0, Math.sign(x) * (ax + (g - ax) * w)); // an inner wall: out to the gusset's edge
      // and the wall's back corner at the crotch line, behind the seam's old end: out to the seat's own depth, so
      // the seat runs flush from one leg's back to the other's (no valley between two round tubes)
      if (z < sb - 0.01 && y > S.crotch_y - 0.015) P.set(k, 2, z + (zb + SEAT.insetBack - z) * w);
      // and the rest of the wall's top row behind the middle of the rise: out with the seam beside it
      else if (z < mid && y > S.crotch_y - 0.015) {
        const u = sstep(0, SEAT.webFull, Math.min(1, (mid - z) / Math.max(1e-4, mid - sb)));
        P.set(k, 2, z + (mid + u * (zb + SEAT.insetBack - mid) - z) * w);
      }
    }
    moved[k] = 1; n++;
  }
  if (!n) return 0;
  // a wall vertex that went out with the seam may now stand behind the seat itself, where the seat's own triangles
  // (which look back, and which it is no corner of) cover the same spot: the web would fold out through the seat and
  // show its other side from behind, a dark fleck (LOD1, whose triangles are large). It stops just inside the seat.
  const at = (k) => `${Math.round(P.get(k, 0) * 5000)},${Math.round(P.get(k, 1) * 5000)},${Math.round(P.get(k, 2) * 5000)}`;
  const seatTris = [];
  for (let t = 0; t < I.count; t += 3) {
    const a = I.raw(t, 0), b = I.raw(t + 1, 0), c = I.raw(t + 2, 0);
    if (leg[a] !== 1 || leg[b] !== 1 || leg[c] !== 1) continue;
    const ax = P.get(a, 0), ay = P.get(a, 1), az = P.get(a, 2);
    if (az > mid || Math.abs(ax) > 0.08 || ay < S.crotch_y - 0.08 || ay > S.crotch_y + 0.12) continue;
    const ux = P.get(b, 0) - ax, uy = P.get(b, 1) - ay, uz = P.get(b, 2) - az, vx = P.get(c, 0) - ax, vy = P.get(c, 1) - ay, vz = P.get(c, 2) - az;
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx, l = Math.hypot(fx, fy, fz);
    if (l < 1e-12 || fz > -0.5 * l) continue; // not a triangle that looks back
    seatTris.push({ a, b, c, ax, ay, az, ux, uy, vx, vy, fx, fy, fz, keys: [at(a), at(b), at(c)] });
  }
  for (let k = 0; k < P.count; k++) {
    if (!moved[k] || Math.abs(P.get(k, 0)) < 0.002 || P.get(k, 2) >= mid) continue;
    const x = P.get(k, 0), y = P.get(k, 1), q = at(k);
    let zs = -1e9;
    for (const T of seatTris) {
      if (T.keys.includes(q)) continue;
      const d = T.ux * T.vy - T.uy * T.vx; if (Math.abs(d) < 1e-12) continue;
      const px = x - T.ax, py = y - T.ay, s = (px * T.vy - py * T.vx) / d, r = (T.ux * py - T.uy * px) / d;
      if (s < -0.02 || r < -0.02 || s + r > 1.02) continue;
      zs = Math.max(zs, T.az - (T.fx * px + T.fy * py) / T.fz); // the seat's depth at this spot
    }
    if (zs > -1e8 && P.get(k, 2) < zs + SEAT.insetWall) P.set(k, 2, zs + SEAT.insetWall);
  }
  // normals again for what moved and its neighbours: area-weighted face normals, shared by vertices at one position
  const touch = new Uint8Array(P.count), key = (k) => `${Math.round(P.get(k, 0) * 5000)},${Math.round(P.get(k, 1) * 5000)},${Math.round(P.get(k, 2) * 5000)}`;
  for (let t = 0; t < I.count; t += 3) { const a = I.raw(t, 0), b = I.raw(t + 1, 0), c = I.raw(t + 2, 0); if (moved[a] || moved[b] || moved[c]) touch[a] = touch[b] = touch[c] = 1; }
  const want = new Map();
  for (let k = 0; k < P.count; k++) if (touch[k]) want.set(key(k), [0, 0, 0]);
  const keys = new Array(P.count);
  for (let k = 0; k < P.count; k++) { const q = key(k); if (want.has(q)) keys[k] = q; }
  for (let t = 0; t < I.count; t += 3) {
    const a = I.raw(t, 0), b = I.raw(t + 1, 0), c = I.raw(t + 2, 0);
    if (!keys[a] && !keys[b] && !keys[c]) continue;
    const ax = P.get(a, 0), ay = P.get(a, 1), az = P.get(a, 2);
    const ux = P.get(b, 0) - ax, uy = P.get(b, 1) - ay, uz = P.get(b, 2) - az, vx = P.get(c, 0) - ax, vy = P.get(c, 1) - ay, vz = P.get(c, 2) - az;
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    for (const v of [a, b, c]) if (keys[v]) { const s = want.get(keys[v]); s[0] += fx; s[1] += fy; s[2] += fz; }
  }
  for (let k = 0; k < P.count; k++) {
    if (!touch[k]) continue;
    const s = want.get(keys[k]), l = Math.hypot(s[0], s[1], s[2]);
    if (l > 1e-12) { Nn.set(k, 0, s[0] / l); Nn.set(k, 1, s[1] / l); Nn.set(k, 2, s[2] / l); }
  }
  // the web's back half is shaded as the seat (see the top of the file): by position alone, so vertices at one
  // position keep one normal
  for (let k = 0; k < P.count; k++) {
    if (leg[k] !== 1 || !touch[k]) continue;
    const x = P.get(k, 0), y = P.get(k, 1), z = P.get(k, 2);
    if (z >= mid || Math.abs(x) > g + 0.012 || y < S.crotch_y - 0.05 || y > S.crotch_y + 0.03) continue;
    const t = sstep(0.15, 0.7, (mid - z) / Math.max(1e-4, mid - zb));
    if (t <= 0.001) continue;
    const nx = Nn.get(k, 0) * (1 - t), ny = Nn.get(k, 1) * (1 - t) - 0.2425 * t, nz = Nn.get(k, 2) * (1 - t) - 0.9701 * t, l = Math.hypot(nx, ny, nz);
    if (l > 1e-6) { Nn.set(k, 0, nx / l); Nn.set(k, 1, ny / l); Nn.set(k, 2, nz / l); }
  }
  // the accessor's bounds
  const a = j.accessors[pr.attributes.POSITION], lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let k = 0; k < P.count; k++) for (let c = 0; c < 3; c++) { const v = Math.fround(P.get(k, c)); lo[c] = Math.min(lo[c], v); hi[c] = Math.max(hi[c], v); }
  a.min = lo; a.max = hi;
  return n;
}

/** Patch one parsed glTF in place. Returns null when there is nothing to do, else { verts, maxBefore, maxAfter }. */
export function patchSeat(j, meta) {
  const S = meta?.safety;
  if (!S?.min || !S?.max || S.crotch_y === undefined || !j.skins?.[0]) return null;
  if (j.asset?.extras?.aisleRiot?.seatPanel) return null;
  const buf = openBuf(j);
  let verts = 0, maxBefore = 0, maxAfter = 0, recut = 0;
  for (const prim of clothLegs(j, buf, S)) recut += recutRise(j, S, prim);
  for (const { P, J, W, leg, names } of clothLegs(j, buf, S)) {
    const pelvis = names.indexOf('pelvis'), isThigh = names.map(n => /^thigh_[lr]$/.test(n));
    if (pelvis < 0) continue;
    const scale = W.ct === 5126 ? 1 : W.ct === 5123 ? 65535 : 255;
    for (let k = 0; k < P.count; k++) {
      if (!leg[k]) continue;
      const m = seatMask(S, P.get(k, 0), P.get(k, 1), P.get(k, 2));
      if (m <= 0.001) continue;
      const jj = [0, 1, 2, 3].map(c => J.raw(k, c)), ww = [0, 1, 2, 3].map(c => W.get(k, c));
      let th = 0; for (let c = 0; c < 4; c++) if (ww[c] > 0 && isThigh[jj[c]]) th += ww[c];
      if (th <= 0) continue;
      if (m > 0.99) maxBefore = Math.max(maxBefore, th);
      const keep = 1 - SEAT.strength * m;
      let moved = 0;
      for (let c = 0; c < 4; c++) if (ww[c] > 0 && isThigh[jj[c]]) { moved += ww[c] * (1 - keep); ww[c] *= keep; }
      let pc = -1; for (let c = 0; c < 4; c++) if (ww[c] > 0 && jj[c] === pelvis) pc = c;
      if (pc < 0) { // no pelvis slot yet: take an empty one, or the lightest
        let lo = 0; for (let c = 1; c < 4; c++) if (ww[c] < ww[lo]) lo = c;
        moved += ww[lo]; ww[lo] = 0; jj[lo] = pelvis; pc = lo;
      }
      ww[pc] += moved;
      // back to integers that sum to the full scale exactly (the largest takes the rounding)
      const sum = ww[0] + ww[1] + ww[2] + ww[3];
      const q = ww.map(x => (scale === 1 ? x / sum : Math.round((x / sum) * scale)));
      if (scale !== 1) { let big = 0; for (let c = 1; c < 4; c++) if (q[c] > q[big]) big = c; q[big] += scale - (q[0] + q[1] + q[2] + q[3]); }
      for (let c = 0; c < 4; c++) { J.set(k, c, q[c] > 0 ? jj[c] : 0); W.set(k, c, q[c]); }
      let after = 0; for (let c = 0; c < 4; c++) if (q[c] > 0 && isThigh[jj[c]]) after += q[c] / scale;
      if (m > 0.99) maxAfter = Math.max(maxAfter, after);
      verts++;
    }
  }
  if (!verts) return null;
  j.buffers[0].uri = 'data:application/octet-stream;base64,' + buf.toString('base64');
  j.asset = j.asset ?? { version: '2.0' };
  j.asset.extras = { ...(j.asset.extras ?? {}), aisleRiot: { ...(j.asset.extras?.aisleRiot ?? {}), seatPanel: { version: SEAT.version, strength: SEAT.strength, verts, recut } } };
  return { verts, recut, maxBefore, maxAfter };
}

/** What a shipped glTF's seat looks like, for the gate: per LOD the largest thigh weight inside the full part of
 *  the panel, and the deepest cleft of the bind-pose seat (how far a back vertex sits inside the convex outline of
 *  its ring, 4.5 to 16.5 cm over the crotch line, above the saddle between the legs; mm). */
export function seatReport(j, meta) {
  const S = meta?.safety, out = [];
  if (!S?.min || !S?.max || S.crotch_y === undefined || !j.skins?.[0]) return out;
  const buf = openBuf(j), zc = (S.min[2] + S.max[2]) / 2;
  for (const { mesh, P, Nn, J, W, leg, names } of clothLegs(j, buf, S)) {
    const isThigh = names.map(n => /^thigh_[lr]$/.test(n));
    let maxThigh = 0, inPanel = 0;
    // the rise, from positions alone: on the under side (between the seat's and the fly's own depth), how close to
    // the centre plane a leg's inner wall comes at the crotch line (a crease when the two legs touch), and how far
    // the seam stands over those walls (a ridge tucked up between the legs)
    let zb = 1e9, zf = -1e9;
    for (let k = 0; k < P.count; k++) if (leg[k] === 1 && Math.abs(P.get(k, 0)) < 0.01 && P.get(k, 1) > S.crotch_y + 0.05 && P.get(k, 1) < S.crotch_y + 0.12) { zb = Math.min(zb, P.get(k, 2)); zf = Math.max(zf, P.get(k, 2)); }
    const mid = (zb + zf) / 2, half = (zf - zb) / 2;
    let wall = 1, seamY = -1e9, wallY = 0, walls = 0, webNz = -1;
    for (let k = 0; k < P.count; k++) {
      if (leg[k] !== 1) continue;
      const x = Math.abs(P.get(k, 0)), y = P.get(k, 1), z = P.get(k, 2);
      // the back end of the web between the legs: which way it is shaded (-1 straight back, as the seat is)
      if (x < 0.02 && y > S.crotch_y - 0.045 && y < S.crotch_y + 0.005 && z < mid - 0.75 * half) webNz = Math.max(webNz, Nn.get(k, 2));
      if (Math.abs(z - mid) > half * 0.6 || y < S.crotch_y - 0.045 || y > S.crotch_y + 0.07) continue;
      if (x < 0.002) seamY = Math.max(seamY, y);
      else if (x < 0.06 && y > S.crotch_y - 0.015) { wall = Math.min(wall, x); wallY += y; walls++; }
    }
    const back = [];
    for (let k = 0; k < P.count; k++) {
      if (leg[k] !== 1) continue;
      const x = P.get(k, 0), y = P.get(k, 1), z = P.get(k, 2);
      if (seatMask(S, x, y, z) > 0.99) {
        inPanel++;
        let th = 0; for (let c = 0; c < 4; c++) { const w = W.get(k, c); if (w > 0 && isThigh[J.raw(k, c)]) th += w; }
        maxThigh = Math.max(maxThigh, th);
      }
      if (z < zc - 0.03 && y > S.crotch_y + 0.045 && y < S.crotch_y + 0.165 && Math.abs(x) < S.max[0]) back.push([x, y, z]);
    }
    // cleft: rings of the garment are level in the bind pose; in each 1.5 cm band the back outline is x -> -z
    let cleft = 0;
    for (let y0 = S.crotch_y + 0.045; y0 < S.crotch_y + 0.165; y0 += 0.015) {
      const ring = back.filter(p => p[1] >= y0 && p[1] < y0 + 0.015).map(p => [p[0], -p[2]]).sort((a, b) => a[0] - b[0]);
      if (ring.length < 4) continue;
      const hull = []; // upper hull (largest -z)
      for (const p of ring) { while (hull.length >= 2) { const a = hull[hull.length - 2], b = hull[hull.length - 1]; if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0) hull.pop(); else break; } hull.push(p); }
      for (const p of ring) {
        let h = p[1];
        for (let i = 1; i < hull.length; i++) { const a = hull[i - 1], b = hull[i]; if (p[0] >= a[0] && p[0] <= b[0] && b[0] > a[0]) h = Math.max(h, a[1] + (b[1] - a[1]) * (p[0] - a[0]) / (b[0] - a[0])); }
        cleft = Math.max(cleft, h - p[1]);
      }
    }
    out.push({ mesh, inPanel, maxThigh: +maxThigh.toFixed(3), cleftMm: +(cleft * 1000).toFixed(1),
      gussetMm: +(wall * 1000).toFixed(1), webNz: +webNz.toFixed(2), ridgeMm: seamY > -1e8 && walls ? +((seamY - wallY / walls) * 1000).toFixed(1) : 0, patched: !!j.asset?.extras?.aisleRiot?.seatPanel });
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dir = resolve(process.argv[2] || 'assets/characters/kids'), check = process.argv.includes('--check');
  for (const kid of readdirSync(dir).sort()) {
    const gf = resolve(dir, kid, kid + '.gltf'), mf = resolve(dir, kid, kid + '.meta.json');
    if (!existsSync(gf) || !existsSync(mf)) continue;
    const j = JSON.parse(readFileSync(gf, 'utf8')), meta = JSON.parse(readFileSync(mf, 'utf8'));
    const r = check ? null : patchSeat(j, meta);
    if (r) writeFileSync(gf, JSON.stringify(j));
    console.log(kid.padEnd(7), r ? `patched ${r.verts} verts, rise re-cut on ${r.recut} (panel thigh weight ${r.maxBefore.toFixed(2)} -> ${r.maxAfter.toFixed(2)})` : check ? '' : 'left alone', seatReport(j, meta).map(x => `${x.mesh.replace(/^.*_/, '')}: panel ${x.inPanel} verts, thigh <= ${x.maxThigh}, cleft ${x.cleftMm} mm, gusset ${x.gussetMm} mm, ridge ${x.ridgeMm} mm`).join('; '));
  }
}

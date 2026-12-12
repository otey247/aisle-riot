#!/usr/bin/env node
// Costume trims the game makes to the art track's packs on the way in (lead decision 1: ship-ready beats
// ambitious; lead decision 3: nothing between the legs, nothing white or bunched at the groin).
//
//   node tools/chars-trim.mjs <kidsDir> [--check]      trim every <kid>/<kid>.gltf in place (or only report)
//   import { patchTrim, trimReport, TRIM } from './chars-trim.mjs'
//
// 1. Ruffle skirts (the item 'tutu': Lux and Faye) are CUT. They are three rigid rings on the pelvis over a pair
//    of shorts: seated they sit on the lap as a band (Faye's is white and read as underwear at the groin), lying
//    down they stand up round the ribs and cover nothing, standing they read as a pool float. The rings' triangles
//    leave the index buffer; the shorts and the tee under them are complete garments and stay as they are.
// 2. A tail (the item 'dino_tail': Mika) is a rigid island on the pelvis, 35 cm long and drooping: from a low
//    camera in front it showed as a dark shape hanging between the legs. It becomes 40 % shorter and turns up
//    about its root at the sacrum, so it points back and a little up and stays well above the crotch line.
// Both are found by shape, not by name: islands of the cloth primitive skinned to the pelvis alone, a ring round
// the waist for a skirt, a narrow shape reaching back behind the pelvis box for a tail; at both LODs. The glTF
// is marked (asset.extras.aisleRiot.trim) and a marked file is left alone. tools/chars-safety.mjs checks what
// shipped (rule 8: no skirt ring left on a kid that came with one; rule 9: a tail stays 5 cm or more above the
// crotch line, is no longer than 25 cm and does not point down).
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { accessor, openBuf } from './chars-seat.mjs';

export const TRIM = { version: 1, tailLen: 0.6, tailUpDeg: 12, tailClear: 0.05, tailMax: 0.25 };

/** Islands (triangles joined by shared positions) of every cloth primitive. */
function islands(j, buf, S) {
  const names = j.skins[0].joints.map(n => j.nodes[n].name), pelvis = names.indexOf('pelvis'), r = S.inside_uv?.[0];
  const out = [];
  for (const mesh of j.meshes) for (const pr of mesh.primitives) {
    if (!/(^|_)cloth$/.test(j.materials[pr.material]?.name ?? '')) continue;
    const P = accessor(j, buf, pr.attributes.POSITION), UV = accessor(j, buf, pr.attributes.TEXCOORD_0), Nn = accessor(j, buf, pr.attributes.NORMAL);
    const J = accessor(j, buf, pr.attributes.JOINTS_0), W = accessor(j, buf, pr.attributes.WEIGHTS_0), I = accessor(j, buf, pr.indices);
    const ids = new Map(), id = new Int32Array(P.count);
    for (let k = 0; k < P.count; k++) { const s = `${Math.round(P.get(k, 0) * 2e4)},${Math.round(P.get(k, 1) * 2e4)},${Math.round(P.get(k, 2) * 2e4)}`; let v = ids.get(s); if (v === undefined) ids.set(s, v = ids.size); id[k] = v; }
    const par = Int32Array.from({ length: ids.size }, (_, i) => i);
    const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    const tri = []; for (let t = 0; t < I.count; t += 3) tri.push([I.raw(t, 0), I.raw(t + 1, 0), I.raw(t + 2, 0)]);
    for (const [a, b, c] of tri) { const ra = find(id[a]); par[find(id[b])] = ra; par[find(id[c])] = ra; }
    const comps = new Map();
    tri.forEach(([a, b, c], t) => {
      const root = find(id[a]); let m = comps.get(root);
      if (!m) comps.set(root, m = { tris: [], verts: new Set(), lo: [9, 9, 9], hi: [-9, -9, -9], uvSpan: 0, u: [9, 9, -9, -9], pel: 0, leg: false });
      m.tris.push(t);
      for (const v of [a, b, c]) if (!m.verts.has(v)) {
        m.verts.add(v);
        for (let k = 0; k < 3; k++) { const x = P.get(v, k); m.lo[k] = Math.min(m.lo[k], x); m.hi[k] = Math.max(m.hi[k], x); }
        const u = UV.get(v, 0), w = UV.get(v, 1);
        m.u = [Math.min(m.u[0], u), Math.min(m.u[1], w), Math.max(m.u[2], u), Math.max(m.u[3], w)];
        if (r && u >= r[0] && u <= r[2] && w >= r[1] && w <= r[3]) m.leg = true;
        for (let k = 0; k < 4; k++) if (J.raw(v, k) === pelvis) m.pel += W.get(v, k);
      }
    });
    for (const m of comps.values()) { m.pel /= m.verts.size; m.uvSpan = Math.max(m.u[2] - m.u[0], m.u[3] - m.u[1]); }
    out.push({ mesh: mesh.name, pr, P, Nn, I, tri, comps: [...comps.values()] });
  }
  return out;
}
const hasItem = (meta, name) => (meta.items ?? []).some(i => i.name === name);
/** A rigid ring round the waist over the leg garment: a tier of a ruffle skirt. */
const isSkirt = (S, m) => !m.leg && m.pel >= 0.9 && m.tris.length >= 20 && m.lo[0] < -0.1 && m.hi[0] > 0.1 && m.lo[1] > S.crotch_y && m.hi[1] < (S.navel_y ?? S.max[1]) + 0.06 && m.uvSpan < 0.03;
/** A narrow rigid island reaching back behind the pelvis box: a tail. */
const isTail = (S, m) => !m.leg && m.pel >= 0.99 && m.tris.length >= 20 && m.lo[0] > -0.09 && m.hi[0] < 0.09 && m.lo[2] < S.min[2] - 0.05 && m.hi[1] < (S.navel_y ?? S.max[1]) + 0.06;

/** Root and tip of a tail island (centroids of its 3 cm nearest the body and furthest from it), its axis and length. */
function tailAxis(P, m) {
  const R = [0, 0, 0], T = [0, 0, 0]; let nr = 0, nt = 0;
  for (const v of m.verts) {
    const z = P.get(v, 2);
    if (z > m.hi[2] - 0.03) { R[1] += P.get(v, 1); R[2] += z; nr++; }
    if (z < m.lo[2] + 0.03) { T[1] += P.get(v, 1); T[2] += z; nt++; }
  }
  R[1] /= nr; R[2] /= nr; T[1] /= nt; T[2] /= nt;
  const len = Math.hypot(T[1] - R[1], T[2] - R[2]), a = [0, (T[1] - R[1]) / len, (T[2] - R[2]) / len];
  return { R, a, len, elevDeg: Math.atan2(a[1], -a[2]) * 180 / Math.PI };
}

/** Trim a parsed glTF in place. Returns { skirtTris, tail } or null if there was nothing to do (or it is done). */
export function patchTrim(j, meta) {
  const S = meta?.safety;
  if (!S?.min || S.crotch_y === undefined || !j.skins?.[0]) return null;
  if (j.asset?.extras?.aisleRiot?.trim) return null;
  const skirt = hasItem(meta, 'tutu'), tail = hasItem(meta, 'dino_tail');
  if (!skirt && !tail) return null;
  const buf = openBuf(j);
  let skirtTris = 0, tailInfo = null;
  for (const { pr, P, Nn, I, tri, comps } of islands(j, buf, S)) {
    if (skirt) {
      const drop = new Set();
      for (const m of comps) if (isSkirt(S, m)) for (const t of m.tris) drop.add(t);
      if (drop.size) {
        let o = 0;
        tri.forEach((abc, t) => { if (!drop.has(t)) for (const v of abc) I.set(o++, 0, v); });
        for (let k = o; k < I.count; k++) I.set(k, 0, 0); // (the slack of the index view: unused)
        j.accessors[pr.indices].count = o;
        skirtTris += drop.size;
      }
    }
    if (tail) for (const m of comps) {
      if (!isTail(S, m)) continue;
      const { R, a, len, elevDeg } = tailAxis(P, m);
      const th = (TRIM.tailUpDeg - elevDeg) * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
      // every vertex at the island's positions (a seam doubles some)
      for (const v of m.verts) {
        let y = P.get(v, 1) - R[1], z = P.get(v, 2) - R[2];
        const along = y * a[1] + z * a[2], k = along > 0 ? TRIM.tailLen : 1; // the root, inside the suit, keeps its size
        y += along * (k - 1) * a[1]; z += along * (k - 1) * a[2];
        P.set(v, 1, R[1] + y * c - z * s); P.set(v, 2, R[2] + y * s + z * c);
        let ny = Nn.get(v, 1), nz = Nn.get(v, 2); const nx = Nn.get(v, 0);
        const na = ny * a[1] + nz * a[2]; ny += na * (1 / k - 1) * a[1]; nz += na * (1 / k - 1) * a[2];
        const ry = ny * c - nz * s, rz = ny * s + nz * c, l = Math.hypot(nx, ry, rz) || 1;
        Nn.set(v, 0, nx / l); Nn.set(v, 1, ry / l); Nn.set(v, 2, rz / l);
      }
      const acc = j.accessors[pr.attributes.POSITION], lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (let k = 0; k < P.count; k++) for (let q = 0; q < 3; q++) { const x = Math.fround(P.get(k, q)); lo[q] = Math.min(lo[q], x); hi[q] = Math.max(hi[q], x); }
      acc.min = lo; acc.max = hi;
      tailInfo = { wasLenM: +len.toFixed(3), wasElevDeg: +elevDeg.toFixed(1) };
    }
  }
  if (!skirtTris && !tailInfo) return null;
  j.buffers[0].uri = 'data:application/octet-stream;base64,' + buf.toString('base64');
  j.asset = j.asset ?? { version: '2.0' };
  j.asset.extras = { ...(j.asset.extras ?? {}), aisleRiot: { ...(j.asset.extras?.aisleRiot ?? {}), trim: { version: TRIM.version, skirtTris, tail: tailInfo } } };
  return { skirtTris, tail: tailInfo };
}

/** What a pack holds now: per cloth primitive, skirt-ring triangles left and the tail's measures (if any). */
export function trimReport(j, meta) {
  const S = meta?.safety, out = [];
  if (!S?.min || S.crotch_y === undefined || !j.skins?.[0]) return out;
  const buf = openBuf(j);
  for (const { mesh, P, comps } of islands(j, buf, S)) {
    const r = { mesh, skirtTris: 0, tail: null, trimmed: !!j.asset?.extras?.aisleRiot?.trim };
    for (const m of comps) {
      if (isSkirt(S, m)) r.skirtTris += m.tris.length;
      if (isTail(S, m)) { const t = tailAxis(P, m); r.tail = { lenM: +t.len.toFixed(3), elevDeg: +t.elevDeg.toFixed(1), overCrotchMm: Math.round((m.lo[1] - S.crotch_y) * 1000), tris: m.tris.length }; }
    }
    out.push(r);
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dir = resolve(process.argv[2] ?? 'assets/characters/kids'), check = process.argv.includes('--check');
  for (const k of readdirSync(dir).sort()) {
    const gf = resolve(dir, k, `${k}.gltf`), mf = resolve(dir, k, `${k}.meta.json`);
    if (!existsSync(gf) || !existsSync(mf)) continue;
    const j = JSON.parse(readFileSync(gf, 'utf8')), meta = JSON.parse(readFileSync(mf, 'utf8'));
    if (!hasItem(meta, 'tutu') && !hasItem(meta, 'dino_tail')) continue;
    if (!check) { const r = patchTrim(j, meta); if (r) writeFileSync(gf, JSON.stringify(j)); }
    console.log(k.padEnd(7), JSON.stringify(trimReport(j, meta)));
  }
}

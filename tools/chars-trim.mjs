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
// 2. A tail (the item 'dino_tail': Mika) is CUT. It is a rigid island on the pelvis, 35 cm long and drooping: from
//    a low camera in front it showed as a dark shape hanging between the legs. Shortened to 21 cm and turned up it
//    was clear of the crotch line standing, and still hung under the pelvis between the raised legs for the whole
//    of a backward fall (it is rigid on the pelvis, so it points wherever the pelvis does). The rule is absolute,
//    so it goes, with the row of spikes that stood on it: the dinosaur is the hood, its spikes and the green suit.
// Both are found by shape, not by name: islands of the cloth primitive skinned to the pelvis alone, a ring round
// the waist for a skirt, a narrow shape reaching back behind the pelvis box for a tail (and the few-triangle
// islands on the centre line behind the back for its spikes); at both LODs. The glTF
// is marked (asset.extras.aisleRiot.trim) and a marked file is left alone. tools/chars-safety.mjs checks what
// shipped (rule 8: no skirt ring left on a kid that came with one; rule 9: no tail left on a kid that came with
// one).
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { accessor, openBuf } from './chars-seat.mjs';

export const TRIM = { version: 2 };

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

/** A few triangles on the centre line behind the back, rigid on the pelvis: a spike of a tail's ridge. */
const isSpike = (S, m) => !m.leg && m.pel >= 0.99 && m.tris.length <= 12 && m.lo[0] > -0.03 && m.hi[0] < 0.03 && m.hi[2] < S.min[2] + 0.06 && m.lo[1] > S.crotch_y && m.hi[1] < (S.navel_y ?? S.max[1]) + 0.1;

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
    // the triangles of a skirt's rings and of a tail leave the index buffer; their vertices stay, unused
    const drop = new Set(); let nSkirt = 0, nTail = 0;
    for (const m of comps) {
      if (skirt && isSkirt(S, m)) { for (const t of m.tris) drop.add(t); nSkirt += m.tris.length; }
      else if (tail && isTail(S, m)) {
        const { len, elevDeg } = tailAxis(P, m);
        for (const t of m.tris) drop.add(t); nTail += m.tris.length;
        tailInfo = { ...(tailInfo ?? {}), wasLenM: +len.toFixed(3), wasElevDeg: +elevDeg.toFixed(1), tris: (tailInfo?.tris ?? 0) + m.tris.length };
      }
      else if (tail && isSpike(S, m)) {
        for (const t of m.tris) drop.add(t); nTail += m.tris.length;
        tailInfo = { ...(tailInfo ?? {}), tris: (tailInfo?.tris ?? 0) + m.tris.length };
      }
    }
    if (drop.size) {
      let o = 0;
      tri.forEach((abc, t) => { if (!drop.has(t)) for (const v of abc) I.set(o++, 0, v); });
      for (let k = o; k < I.count; k++) I.set(k, 0, 0); // (the slack of the index view: unused)
      j.accessors[pr.indices].count = o;
      skirtTris += nSkirt;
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
      if (isTail(S, m)) { const t = tailAxis(P, m); r.tail = { lenM: +t.len.toFixed(3), elevDeg: +t.elevDeg.toFixed(1), overCrotchMm: Math.round((m.lo[1] - S.crotch_y) * 1000), tris: m.tris.length + (r.tail?.tris ?? 0) }; }
      else if (hasItem(meta, 'dino_tail') && isSpike(S, m)) r.tail = { ...(r.tail ?? {}), tris: m.tris.length + (r.tail?.tris ?? 0) };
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

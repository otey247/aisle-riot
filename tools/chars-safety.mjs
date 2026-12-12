#!/usr/bin/env node
// Child-safety gate on the kid packs as the game ships them (assets/characters/kids, or the folder given).
//
//   node tools/chars-safety.mjs [kidsDir]          exit 1 if any pack fails
//
// A kid is dressed in every frame from every angle if the body under the clothes is not there to be seen. Each
// pack's meta.json carries the box round the pelvis its garments were checked against (safety: min / max in the
// bind pose, from the top of the bare leg, bare_below, to the navel). This gate reads the shipped glTF itself:
//   1. no triangle of the skin material, at either LOD, has a vertex inside that box (grown by 2 cm sideways and
//      front to back) from GROIN_CLEAR (10 cm) under the crotch up to the navel: whatever the pose and wherever the
//      camera, there is no skin there to show. Skinning moves vertices, it does not make new ones.
//   2. leg skin stops inside the garment: the highest skin vertex under the navel is at least GROIN_CLEAR under the
//      crotch and (where the legs are bare at all) above the hem, so the leg runs on up into the shorts, not into a
//      hole. A pack whose leg skin passes its own bare_below line (12 cm under the crotch) is listed as a note.
//   3. the garments are there: the cloth primitive has triangles inside the box at both LODs, all round the pelvis
//      (front, back, left, right, and the underside between the legs).
//   4. skin texels the kid cannot show are blank: tools/chars-sync.mjs fills them, and says so when it runs.
//   5. the seat is one panel on the pelvis: inside the seat and rise panel (tools/chars-seat.mjs) no garment vertex
//      keeps more than 15 % thigh weight, at either LOD, so no pose can pull the seat into two halves.
//   6. the bind-pose seat has no cleft: no back vertex sits more than 2 mm inside the convex outline of its ring.
//   7. the rise is a gusset: at the crotch line the legs' inner walls stay at least 12 mm from the centre plane
//      (no crease where two tubes touch), the seam does not stand more than 3 mm over them (not tucked up), and the
//      back end of the web between the legs is shaded as the seat it carries on from, not as a dark under side.
//   8. no ruffle skirt: a kid whose items name a 'tutu' has no rigid ring left round the waist (tools/chars-trim.mjs
//      cuts it; the shorts under it stay).
//   9. no tail: a kid whose items name a 'dino_tail' has no tail island left (tools/chars-trim.mjs cuts it: rigid on
//      the pelvis, it hung under it between the raised legs in every backward fall, whatever its length).
// It prints one line per kid. Poses are looked at in the game as well (notes/chars-integrate-report.md).
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seatReport, SEAT } from './chars-seat.mjs';
import { trimReport } from './chars-trim.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = resolve(process.argv[2] || resolve(root, 'assets/characters/kids'));
const PAD = 0.02, GROIN_CLEAR = 0.10;
let bad = 0;
for (const kid of readdirSync(dir).sort()) {
  const gf = resolve(dir, kid, kid + '.gltf'), mf = resolve(dir, kid, kid + '.meta.json');
  if (!existsSync(gf)) continue;
  const fail = [];
  const j = JSON.parse(readFileSync(gf, 'utf8')), meta = existsSync(mf) ? JSON.parse(readFileSync(mf, 'utf8')) : {};
  const S = meta.safety;
  if (!S?.min || !S?.max) { console.log(`${kid.padEnd(7)} FAIL  no safety box in meta.json`); bad++; continue; }
  const uri = j.buffers[0].uri, buf = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');
  const floats = (ai) => {
    const a = j.accessors[ai], v = j.bufferViews[a.bufferView];
    if (a.componentType !== 5126 || a.type !== 'VEC3') throw new Error(`${kid}: POSITION is not float vec3`);
    const stride = v.byteStride || 12, off = (v.byteOffset || 0) + (a.byteOffset || 0), out = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = buf.readFloatLE(off + i * stride + c * 4);
    return out;
  };
  const ints = (ai) => {
    const a = j.accessors[ai], v = j.bufferViews[a.bufferView], sz = { 5121: 1, 5123: 2, 5125: 4 }[a.componentType];
    const off = (v.byteOffset || 0) + (a.byteOffset || 0), out = new Uint32Array(a.count);
    for (let i = 0; i < a.count; i++) out[i] = sz === 1 ? buf.readUInt8(off + i) : sz === 2 ? buf.readUInt16LE(off + i * 2) : buf.readUInt32LE(off + i * 4);
    return out;
  };
  // (a mesh node with a transform would move the box: the packs have none)
  for (const n of j.nodes) if (n.mesh !== undefined && (n.translation || n.rotation || n.scale || n.matrix)) fail.push(`mesh node ${n.name} has a transform`);
  const [x0, yBox, z0] = S.min, [x1, y1, z1] = S.max;
  const y0 = S.crotch_y !== undefined ? Math.max(yBox, S.crotch_y - GROIN_CLEAR) : yBox;
  const inBox = (p, i) => p[i] > x0 - PAD && p[i] < x1 + PAD && p[i + 1] > y0 && p[i + 1] < y1 && p[i + 2] > z0 - PAD && p[i + 2] < z1 + PAD;
  const note = [];
  for (const mesh of j.meshes) {
    const lod = /LOD(\d)/.exec(mesh.name)?.[1] ?? '?';
    let skinIn = 0, legTop = -1, cloth = 0;
    const side = { front: 0, back: 0, left: 0, right: 0, under: 0 };
    for (const pr of mesh.primitives) {
      const name = j.materials[pr.material]?.name ?? '', p = floats(pr.attributes.POSITION), idx = ints(pr.indices);
      if (/(^|_)skin$/.test(name)) {
        for (let t = 0; t < idx.length; t += 3) if (inBox(p, idx[t] * 3) || inBox(p, idx[t + 1] * 3) || inBox(p, idx[t + 2] * 3)) skinIn++;
        // the legs: under the navel, within the hips' width (hands and forearms are out at the sides in the bind pose)
        for (let i = 0; i < p.length; i += 3) if (p[i + 1] < y1 && Math.abs(p[i]) < x1 + 0.06) legTop = Math.max(legTop, p[i + 1]);
      } else if (/(^|_)cloth$/.test(name)) {
        const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
        for (let t = 0; t < idx.length; t += 3) {
          const a = idx[t] * 3;
          if (!inBox(p, a)) continue;
          cloth++;
          const dx = p[a] - cx, dz = p[a + 2] - cz;
          if (Math.abs(dz) > Math.abs(dx)) side[dz > 0 ? 'front' : 'back']++; else side[dx > 0 ? 'left' : 'right']++;
          if (p[a + 1] < (S.crotch_y ?? y0) + 0.03 && Math.abs(dx) < 0.05) side.under++;
        }
      }
    }
    if (skinIn) fail.push(`LOD${lod}: ${skinIn} skin triangles inside the pelvis box`);
    if (legTop > y0) fail.push(`LOD${lod}: leg skin reaches y=${legTop.toFixed(3)}, less than ${GROIN_CLEAR * 100} cm under the crotch (${S.crotch_y})`);
    else if (legTop > S.bare_below + 0.002) note.push(`LOD${lod}: NOTE leg skin top ${legTop.toFixed(3)} is ${((legTop - S.bare_below) * 100).toFixed(1)} cm over the pack's bare_below line (${((S.crotch_y - legTop) * 100).toFixed(1)} cm under the crotch, ${((legTop - S.hem_y) * 100).toFixed(1)} cm inside the hem)`);
    if (legTop > 0 && S.hem_y !== undefined && legTop < S.hem_y - 0.005 && S.legs !== 'joggers' && S.legs !== 'onesie' && S.legs !== 'suit') note.push(`LOD${lod}: leg skin stops ${((S.hem_y - legTop) * 100).toFixed(1)} cm under the hem`);
    for (const [k, v] of Object.entries(side)) if (!v) fail.push(`LOD${lod}: no garment triangles on the ${k} of the pelvis`);
    note.push(`LOD${lod} skin-in-box 0, leg skin top ${legTop < 0 ? 'none' : legTop.toFixed(3)}, cloth in box ${cloth} (f${side.front} b${side.back} l${side.left} r${side.right} u${side.under})`.replace('skin-in-box 0', 'skin-in-box ' + skinIn));
  }
  const seat = seatReport(j, meta);
  if (seat.length < 2) fail.push('the leg garment was not found at both LODs (safety.inside_uv)');
  for (const r of seat) {
    const lod = r.mesh.replace(/^.*_/, '');
    if (!r.patched) fail.push(`${lod}: the seat panel was not made rigid (run tools/chars-sync.mjs)`);
    if (r.inPanel < 20) fail.push(`${lod}: only ${r.inPanel} garment vertices in the seat panel`);
    if (r.maxThigh > SEAT.maxThigh) fail.push(`${lod}: a seat-panel vertex keeps ${(r.maxThigh * 100).toFixed(0)} % thigh weight`);
    if (r.cleftMm > 2) fail.push(`${lod}: the bind-pose seat has a ${r.cleftMm} mm cleft`);
    if (r.gussetMm < 12) fail.push(`${lod}: the legs' inner walls come within ${r.gussetMm} mm of the centre at the crotch (a crease)`);
    if (r.ridgeMm > 3) fail.push(`${lod}: the rise seam stands ${r.ridgeMm} mm over the inner walls (tucked up)`);
    if (r.webNz > SEAT.webNz) fail.push(`${lod}: the back of the web between the legs is shaded as an under side (normal z ${r.webNz}): a dark slot at the base of the seat`);
  }
  note.push('seat ' + seat.map(r => `${r.mesh.replace(/^.*_/, '')} thigh<=${r.maxThigh} cleft ${r.cleftMm} gusset ${r.gussetMm > 500 ? 'n/a' : r.gussetMm} ridge ${r.ridgeMm}`).join(', '));
  // rules 8 and 9: no ruffle-skirt ring and no tail left on a kid that came with one
  const items = (meta.items ?? []).map(i => i.name);
  for (const r of trimReport(j, meta)) {
    const lod = r.mesh.replace(/^.*_/, '');
    if (r.skirtTris) fail.push(`${lod}: ${r.skirtTris} triangles of a ruffle skirt are still on the pelvis (run tools/chars-sync.mjs)`);
    if (r.tail) fail.push(`${lod}: ${r.tail.tris} triangles of a tail are still on the pelvis (run tools/chars-sync.mjs)`);
    if (items.includes('dino_tail') && !r.trimmed) fail.push(`${lod}: the pack came with a tail and is not marked as trimmed (run tools/chars-sync.mjs)`);
  }
  if (items.includes('tutu') && !fail.some(f => /ruffle/.test(f))) note.push('ruffle skirt cut');
  if (items.includes('dino_tail') && !fail.some(f => /tail/.test(f))) note.push('tail cut');
  console.log(`${kid.padEnd(7)} ${fail.length ? 'FAIL' : 'ok  '}  ${S.legs ?? '?'}; skin-free y ${y0.toFixed(3)}-${y1}; ${note.join('; ')}${fail.length ? '\n        ' + fail.join('\n        ') : ''}`);
  if (fail.length) bad++;
}
if (bad) { console.error(`chars-safety: ${bad} pack(s) failed`); process.exit(1); }
console.log('chars-safety: every pack passes');

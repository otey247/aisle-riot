#!/usr/bin/env node
// Mirror the character packs the art track ships into assets/characters/ and write the two _meta fragments.
// Run it again whenever the art track changes a pack: the result depends on the ship folder alone.
//
//   node tools/chars-sync.mjs [shipDir] [--check]     (default J:/aisle-riot-work/ship/characters)
//
// --check changes nothing: it lists what a sync would add, remove or change and exits 1 if anything would.
//
// - kids/<name>/ (one folder per contestant, lower-case name; "you" is contestant 0), anims/, shared/ and
//   props/ are copied with their relative layout, so a glTF that points at ../../shared/x.webp keeps working.
//   Only shipped formats are copied (gltf, json, webp, png, jpg); scripts, review files, close-up atlases
//   (*_1k.webp) that no pack's glTF points at and the pipeline's texture-memory report (kids/cast_gpu.json) stay
//   behind. A pack whose glTF uses the 1k atlas ships it together with the 512 one its meta.json names under
//   lowTextures (the game's low tier swaps to that).
// - assets/_meta/groups.chars.json: the clips, the shared textures and the sixteen kids are in the 'title' group,
//   so they stream in while the title screen shows and are in before the first match (a match that starts sooner
//   fetches what it still needs at once, ahead of the rest of the group); props/ no pack points at are 'lazy'.
// - assets/_meta/credits.chars.json comes from the art track's credits.json: its comma-separated file lists
//   are split into one entry per shipped file (paths under characters/), entries for files that do not ship
//   are dropped, and the pack assembly itself (made for the game) is credited ORIGINAL.
// - skin maps keep only what a kid on the floor ever shows: texels that no remaining skin triangle maps to (the
//   body under the clothes, whose faces the pipeline deletes) are filled flat (mean skin tone, flat normal),
//   so no shipped file carries body detail beyond a clothed child's face, neck, arms and legs (ffmpeg needed).
// - the seat and rise panel of every leg garment is re-weighted onto the pelvis (tools/chars-seat.mjs), so no
//   garment follows the thighs at the seat or the groin in any pose.
// - costume trims (tools/chars-trim.mjs): the ruffle skirts are cut (the shorts under them stay), a tail is
//   shortened and turned up so it cannot hang between the legs.
// - tools/chars-safety.mjs then checks every mirrored pack (no skin geometry round the pelvis, garments all round
//   it); a pack that fails makes the sync exit 4, and must not be committed.
// The copy is a mirror: assets/characters/ is cleared first, so files the art track removed go too. What changed
// against the last sync (added, removed, changed files) is listed at the end.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, copyFileSync, rmSync, existsSync, mkdtempSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { resolve, dirname, relative, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { patchSeat } from './chars-seat.mjs';
import { patchTrim } from './chars-trim.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2), check = argv.includes('--check');
const ship = resolve(argv.find(a => !a.startsWith('--')) || 'J:/aisle-riot-work/ship/characters');
const live = resolve(root, 'assets/characters'), liveMeta = resolve(root, 'assets/_meta');
// --check builds the mirror in a scratch folder and compares
const scratch = check ? mkdtempSync(join(tmpdir(), 'chars-sync-')) : null;
const dest = scratch ? resolve(scratch, 'characters') : live;
const meta = scratch ? resolve(scratch, '_meta') : liveMeta;
const SHIP_EXT = new Set(['.gltf', '.json', '.webp', '.png', '.jpg', '.jpeg']);
const AREAS = ['kids', 'anims', 'shared', 'props'];
const posix = (p) => p.split('\\').join('/');

if (!existsSync(ship)) { console.error(`chars-sync: no ship folder at ${ship}`); process.exit(1); }

function* walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) yield* walk(abs); else yield abs;
  }
}

// every image a pack's glTF points at (relative to the ship folder): a *_1k file in this set ships
const referenced = new Set();
for (const area of AREAS) {
  const src = resolve(ship, area);
  if (!existsSync(src)) continue;
  for (const abs of walk(src)) {
    if (extname(abs).toLowerCase() !== '.gltf') continue;
    let j; try { j = JSON.parse(readFileSync(abs, 'utf8')); } catch { continue; }
    for (const im of j.images ?? []) if (im.uri && !im.uri.startsWith('data:')) referenced.add(posix(relative(ship, resolve(dirname(abs), decodeURIComponent(im.uri)))));
  }
}

const digest = (dir) => {
  const m = new Map();
  if (existsSync(dir)) for (const abs of walk(dir)) m.set(posix(relative(dir, abs)), createHash('sha1').update(readFileSync(abs)).digest('hex'));
  return m;
};
const before = digest(live), beforeMeta = ['credits.chars.json', 'groups.chars.json'].map(f => (existsSync(resolve(liveMeta, f)) ? readFileSync(resolve(liveMeta, f), 'utf8') : ''));
rmSync(dest, { recursive: true, force: true });
const copied = [];
for (const area of AREAS) {
  const src = resolve(ship, area);
  if (!existsSync(src)) continue;
  for (const abs of walk(src)) {
    const rel = posix(relative(ship, abs));
    if (!SHIP_EXT.has(extname(rel).toLowerCase())) continue;
    if (/(^|\/)(review|_review|preview|src|work)\//i.test(rel)) continue;
    // a close-up variant (x_1k.webp) that no pack points at is never loaded: it would only add bytes and requests
    // to the title group
    if (/_1k\.(webp|png|jpe?g)$/i.test(rel) && !referenced.has(rel)) continue;
    // the pipeline's texture-memory summary is a report, not something the game reads
    if (rel === 'kids/cast_gpu.json') continue;
    const out = resolve(dest, rel);
    mkdirSync(dirname(out), { recursive: true });
    copyFileSync(abs, out);
    copied.push(rel);
  }
}
const kids = [...new Set(copied.map(p => /^kids\/([a-z0-9_-]+)\/\1\.gltf$/.exec(p)?.[1]).filter(Boolean))];
// the seat and rise panel of every leg garment goes rigid on the pelvis (tools/chars-seat.mjs says why)
const seated = [], trimmed = [];
for (const k of kids) {
  const gf = resolve(dest, `kids/${k}/${k}.gltf`), mf = resolve(dest, `kids/${k}/${k}.meta.json`);
  if (!existsSync(mf)) continue;
  const j = JSON.parse(readFileSync(gf, 'utf8')), meta = JSON.parse(readFileSync(mf, 'utf8')), r = patchSeat(j, meta);
  if (r) seated.push(`${k} ${r.verts}`);
  // costume trims: ruffle skirts cut, a tail shortened and turned up (tools/chars-trim.mjs says why)
  const t = patchTrim(j, meta);
  if (t) trimmed.push(`${k}${t.skirtTris ? ` skirt cut (${t.skirtTris} triangles)` : ''}${t.tail ? ` tail ${t.tail.wasLenM} m at ${t.tail.wasElevDeg} deg shortened and turned up` : ''}`);
  if (r || t) writeFileSync(gf, JSON.stringify(j));
}
const blanked = blankHiddenSkin();

// ---- credits ----
// credits.json plus the item groups' fragments beside it (credits.items.<group>.json), same shape
const shipCredits = readdirSync(ship).filter(f => /^credits(\.[a-z0-9_.-]+)?\.json$/i.test(f)).sort()
  .flatMap(f => { const j = JSON.parse(readFileSync(resolve(ship, f), 'utf8')); return Array.isArray(j) ? j : []; });
const have = new Set(copied);
const out = [];
const credited = new Set();
for (const c of shipCredits) {
  // "a.gltf (note, with commas), b.webp": notes in brackets are not file names
  const files = String(c.file ?? '').replace(/\([^)]*\)/g, '').split(',').map(s => s.trim()).filter(Boolean);
  for (const f of files) {
    // a folder credit ("shared/") covers everything copied under it
    const hits = f.endsWith('/') ? copied.filter(p => p.startsWith(f)) : have.has(f) ? [f] : [];
    for (const h of hits) {
      out.push({ file: 'characters/' + h, title: c.title, author: c.author, ...(c.source_url ? { source_url: c.source_url } : {}), license: c.license });
      credited.add(h);
    }
  }
}
const cap = (s) => s[0].toUpperCase() + s.slice(1);
for (const k of kids) {
  for (const f of [`kids/${k}/${k}.gltf`, `kids/${k}/${k}.meta.json`]) {
    if (!have.has(f)) continue;
    out.push({
      file: 'characters/' + f,
      title: `${cap(k)}: kid character assembled for Aisle Riot (body shaping, outfit, hair, face rig, LODs and packing by the character pipeline)`,
      author: 'Aisle Riot team', license: 'ORIGINAL',
    });
    credited.add(f);
  }
}
for (const f of ['anims/kid_retarget.json', 'anims/kid_clips_list.json']) {
  if (!have.has(f)) continue;
  out.push({ file: 'characters/' + f, title: 'Per-kid retarget tables and clip metadata computed by the character pipeline', author: 'Aisle Riot team', license: 'ORIGINAL' });
  credited.add(f);
}
// the cast-wide textures under shared/ (texshared.py: MakeHuman CC0 inputs, re-toned, atlased and extended with
// procedural detail made for the game), for as long as the art track's credits.json does not list them itself
const MH = 'https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip';
const SHARED_SRC = [
  [/^shared\/skin\//, [{ title: 'Shared kid skin maps: young_caucasian_female / young_african_female skin textures (MakeHuman system assets), re-toned for children and extended procedurally by the character pipeline (texshared.py)', author: 'makehuman_system (MakeHuman team); Aisle Riot team', source_url: MH, license: 'CC0-1.0' }]],
  [/^shared\/eyes\//, [{ title: 'Shared kid eye atlas: HighPolyEyes brown eye, teeth and tongue textures (MakeHuman system assets), recoloured per iris by the character pipeline (texshared.py)', author: 'makehuman_system (MakeHuman team); Aisle Riot team', source_url: MH, license: 'CC0-1.0' }]],
  [/^shared\/lashes\//, [{ title: 'Shared brow and lash atlas: MakeHuman eyebrow cards (system assets) plus procedural lash strips made for the game (texshared.py)', author: 'makehuman_system (MakeHuman team); Aisle Riot team', source_url: MH, license: 'CC0-1.0' }]],
  [/^shared\/hair\//, [{ title: 'Shared hair sheet: short02 hair diffuse and normal (MakeHuman system assets), re-tinted and extended by the character pipeline (texshared.py)', author: 'makehuman_system (MakeHuman team); Aisle Riot team', source_url: MH, license: 'CC0-1.0' }]],
  [/^shared\/cloth\//, [
    { title: 'Shared fabric detail atlas: basic tucked T-shirt bump map (toigo_basic_tucked_t-shirt, MakeHuman shirts01 pack), processed by the character pipeline (texshared.py)', author: 'MargaretToigo', source_url: 'http://www.makehumancommunity.org/node/1203', license: 'CC0-1.0' },
    { title: 'Shared fabric detail atlas: wool pants texture (toigo_wool_pants, MakeHuman pants01 pack), processed by the character pipeline (texshared.py)', author: 'MargaretToigo', source_url: 'http://www.makehumancommunity.org/node/1194', license: 'CC0-1.0' },
    { title: 'Shared fabric detail atlas: shoes05 / shoes06 sneaker textures (MakeHuman system assets) and procedural weave made for the game (texshared.py)', author: 'makehuman_system (MakeHuman team); Aisle Riot team', source_url: MH, license: 'CC0-1.0' },
  ]],
];
for (const f of copied.filter(p => !credited.has(p) && p.startsWith('shared/'))) {
  const hit = SHARED_SRC.find(([re]) => re.test(f));
  if (!hit) continue;
  for (const c of hit[1]) out.push({ file: 'characters/' + f, ...c });
  credited.add(f);
}
// a close-up variant (x_1k.webp) is the same picture as x.webp at a higher resolution: same credits
for (const f of copied.filter(p => !credited.has(p) && /_1k\.(webp|png)$/.test(p))) {
  const base = 'characters/' + f.replace(/_1k(\.\w+)$/, '$1');
  const same = out.filter(c => c.file === base);
  if (!same.length) continue;
  for (const c of same) out.push({ ...c, file: 'characters/' + f });
  credited.add(f);
}
// maps the pipeline bakes from scratch (flat ORM masks and the like) that the art track's list leaves out
const baked = copied.filter(p => !credited.has(p) && /^kids\/[a-z0-9_-]+\/[a-z0-9_-]+_(bc|n|orm)(_1k)?\.(webp|png)$/.test(p));
for (const f of baked) {
  out.push({ file: 'characters/' + f, title: 'Texture map baked by the character pipeline (gen_kid.py)', author: 'Aisle Riot team', license: 'ORIGINAL' });
  credited.add(f);
}
const uncredited = copied.filter(p => !credited.has(p));

mkdirSync(meta, { recursive: true });
writeFileSync(resolve(meta, 'credits.chars.json'), JSON.stringify(out, null, 2) + '\n');
// (build.mjs takes the first rule that matches, in file order: the title rules come first)
const groups = { title: ['characters/anims/**', 'characters/shared/**', 'characters/kids/**'], lazy: ['characters/**'] };
writeFileSync(resolve(meta, 'groups.chars.json'), JSON.stringify(groups, null, 2) + '\n');

// ---- hidden skin ----
// For every glTF, the UV triangles of each *_skin material, gathered per image file (an image shared between
// kids gets the union). Then each image is decoded, every texel farther than PAD from a used one is filled, and
// it is encoded again.
function blankHiddenSkin() {
  const PAD = 10 / 1024; // margin round the used islands, as a fraction of the texture (bilinear taps and mips)
  const tris = new Map(); // image path (relative to dest) -> Float32Array chunks of uv triangles
  for (const rel of copied.filter(p => p.endsWith('.gltf'))) {
    const file = resolve(dest, rel), j = JSON.parse(readFileSync(file, 'utf8'));
    const uri = j.buffers?.[0]?.uri ?? '';
    if (!uri.startsWith('data:')) continue;
    const buf = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');
    const read = (ai) => {
      const a = j.accessors[ai], v = j.bufferViews[a.bufferView];
      const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type], ct = a.componentType, sz = { 5126: 4, 5125: 4, 5123: 2, 5122: 2, 5121: 1, 5120: 1 }[ct];
      const stride = v.byteStride || n * sz, off = (v.byteOffset || 0) + (a.byteOffset || 0), out = new Float64Array(a.count * n);
      for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
        const p = off + k * stride + c * sz;
        // normalised integers (the packs store UVs as uint16 / 65535) come back as the floats they stand for
        out[k * n + c] = ct === 5126 ? buf.readFloatLE(p) : ct === 5125 ? buf.readUInt32LE(p)
          : ct === 5123 ? buf.readUInt16LE(p) / (a.normalized ? 65535 : 1) : ct === 5122 ? Math.max(-1, buf.readInt16LE(p) / (a.normalized ? 32767 : 1))
          : ct === 5120 ? Math.max(-1, buf.readInt8(p) / (a.normalized ? 127 : 1)) : buf.readUInt8(p) / (a.normalized ? 255 : 1);
      }
      return out;
    };
    const imageOf = (ti) => {
      const t = j.textures?.[ti]; if (!t) return null;
      const src = t.extensions?.EXT_texture_webp?.source ?? t.source, img = j.images?.[src];
      return img?.uri ? posix(relative(dest, resolve(dirname(file), decodeURIComponent(img.uri)))) : null;
    };
    j.materials?.forEach((m, mi) => {
      if (!/(^|_)skin$/i.test(m.name ?? '')) return;
      const imgs = [m.pbrMetallicRoughness?.baseColorTexture, m.pbrMetallicRoughness?.metallicRoughnessTexture, m.normalTexture, m.occlusionTexture]
        .map(t => (t ? imageOf(t.index) : null)).filter(Boolean);
      for (const mesh of j.meshes ?? []) for (const pr of mesh.primitives) {
        if (pr.material !== mi || pr.attributes.TEXCOORD_0 === undefined || pr.indices === undefined) continue;
        const uv = read(pr.attributes.TEXCOORD_0), idx = read(pr.indices), t = new Float32Array(idx.length * 2);
        for (let k = 0; k < idx.length; k++) { t[k * 2] = uv[idx[k] * 2]; t[k * 2 + 1] = uv[idx[k] * 2 + 1]; }
        for (const im of new Set(imgs)) { if (!tris.has(im)) tris.set(im, []); tris.get(im).push(t); }
      }
    });
  }
  const done = [];
  for (const [im, chunks] of tris) {
    const abs = resolve(dest, im);
    if (!existsSync(abs) || !/\.(webp|png)$/i.test(im)) continue;
    const probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', abs]).toString().trim();
    const [W, H] = probe.split(',').map(Number);
    const rgba = execFileSync('ffmpeg', ['-v', 'error', '-i', abs, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 });
    // coverage at full resolution, then grown by PAD
    const cov = new Uint8Array(W * H);
    for (const t of chunks) for (let i = 0; i < t.length; i += 6) {
      const ax = t[i] * W, ay = t[i + 1] * H, bx = t[i + 2] * W, by = t[i + 3] * H, cx = t[i + 4] * W, cy = t[i + 5] * H;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), sg = area < 0 ? -1 : 1, eps = -0.75 * Math.abs(area) / Math.max(1e-9, Math.hypot(bx - ax, by - ay) + Math.hypot(cx - bx, cy - by) + Math.hypot(ax - cx, ay - cy));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = sg * ((cx - bx) * (py - by) - (cy - by) * (px - bx)), w1 = sg * ((ax - cx) * (py - cy) - (ay - cy) * (px - cx)), w2 = sg * ((bx - ax) * (py - ay) - (by - ay) * (px - ax));
        if (w0 >= eps && w1 >= eps && w2 >= eps) cov[y * W + x] = 1;
      }
    }
    const r = Math.max(1, Math.round(PAD * W));
    const grow = (src) => { // separable max filter, radius r
      const a = new Uint8Array(W * H), b = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) { let run = -1e9; for (let x = 0; x < W; x++) { if (src[y * W + x]) run = x; if (x - run <= r) a[y * W + x] = 1; } run = 1e9; for (let x = W - 1; x >= 0; x--) { if (src[y * W + x]) run = x; if (run - x <= r) a[y * W + x] = 1; } }
      for (let x = 0; x < W; x++) { let run = -1e9; for (let y = 0; y < H; y++) { if (a[y * W + x]) run = y; if (y - run <= r) b[y * W + x] = 1; } run = 1e9; for (let y = H - 1; y >= 0; y--) { if (a[y * W + x]) run = y; if (run - y <= r) b[y * W + x] = 1; } }
      return b;
    };
    const keep = grow(cov);
    const isNormal = /_n\.(webp|png)$/i.test(im);
    const sum = [0, 0, 0, 0]; let n = 0, alpha = false;
    for (let i = 0; i < W * H; i++) { if (rgba[i * 4 + 3] < 255) alpha = true; if (!cov[i]) continue; n++; for (let c = 0; c < 4; c++) sum[c] += rgba[i * 4 + c]; }
    const fill = isNormal ? [128, 128, 255, 255] : sum.map(v => Math.round(v / Math.max(1, n)));
    let cleared = 0;
    for (let i = 0; i < W * H; i++) if (!keep[i]) cleared++;
    // no skin triangle on the map at all: the UVs were misread (a new accessor format?), not a kid without skin
    if (n === 0 || cleared > 0.97 * W * H) { console.error(`chars-sync: ${im}: no skin triangles found on it; not filled`); process.exitCode = 3; continue; }
    for (let i = 0; i < W * H; i++) if (!keep[i]) for (let c = 0; c < 4; c++) rgba[i * 4 + c] = fill[c];
    const tmp = abs + '.tmp.' + (im.endsWith('.png') ? 'png' : 'webp');
    // encode the way the art track did: a lossless source (VP8L) stays lossless, a lossy one stays lossy
    const head = readFileSync(abs).subarray(0, 64).toString('latin1');
    const lossless = head.includes('VP8L');
    const enc = im.endsWith('.png') ? [] : lossless ? ['-c:v', 'libwebp', '-lossless', '1'] : ['-c:v', 'libwebp', '-quality', isNormal ? '90' : '92'];
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', '-', ...enc, '-pix_fmt', lossless ? 'bgra' : alpha ? 'yuva420p' : 'yuv420p', tmp], { input: rgba });
    copyFileSync(tmp, abs); rmSync(tmp);
    done.push(`${im} (${(100 * cleared / (W * H)).toFixed(0)}% filled)`);
  }
  return done;
}

const size = (list) => list.reduce((s, p) => s + statSync(resolve(dest, p)).size, 0), mib = (b) => (b / 1048576).toFixed(2) + ' MiB';
const bytes = size(copied);
console.log(`chars-sync: ${copied.length} files (${mib(bytes)}) from ${ship}${check ? ' (check only: nothing written)' : ''}`);
console.log('  ' + AREAS.map(a => `${a} ${mib(size(copied.filter(p => p.startsWith(a + '/'))))}`).join(', ')
  + `; title group ${mib(size(copied.filter(p => !p.startsWith('props/'))))}`);
console.log(`  kids: ${kids.join(', ') || '(none)'}; credits: ${out.length} entries`);
if (baked.length) console.log('  not in the art track credits, credited as pipeline bakes: ' + baked.join(', '));
if (seated.length) console.log('  seat panel made rigid on the pelvis (kid, vertices): ' + seated.join(', '));
if (trimmed.length) console.log('  costume trims: ' + trimmed.join('; '));
if (blanked.length) console.log('  hidden skin filled: ' + blanked.join(', '));
if (uncredited.length) { console.warn('  uncredited: ' + uncredited.join(', ')); process.exitCode = 2; }

// ---- child-safety gate on what was just mirrored ----
try {
  execFileSync(process.execPath, [resolve(root, 'tools/chars-safety.mjs'), resolve(dest, 'kids')], { stdio: ['ignore', 'pipe', 'pipe'] });
  console.log('  chars-safety: every pack passes');
} catch (e) {
  console.error('  chars-safety FAILED: do not commit these packs\n' + String(e.stdout ?? '').split('\n').filter(l => /FAIL|^\s{8}/.test(l)).join('\n'));
  process.exitCode = 4;
}

// ---- what changed against the last sync ----
{
  const after = digest(dest);
  const added = [...after.keys()].filter(p => !before.has(p)), removed = [...before.keys()].filter(p => !after.has(p));
  const changed = [...after.keys()].filter(p => before.has(p) && before.get(p) !== after.get(p));
  const metaChanged = ['credits.chars.json', 'groups.chars.json'].filter((f, i) => readFileSync(resolve(meta, f), 'utf8') !== beforeMeta[i]);
  const short = (l) => (l.length > 12 ? l.slice(0, 12).join(', ') + `, ... (${l.length})` : l.join(', '));
  if (!added.length && !removed.length && !changed.length && !metaChanged.length) console.log('  no change against assets/characters');
  else {
    if (added.length) console.log('  added: ' + short(added));
    if (removed.length) console.log('  removed: ' + short(removed));
    if (changed.length) console.log('  changed: ' + short(changed));
    if (metaChanged.length) console.log('  _meta rewritten: ' + metaChanged.join(', '));
    if (check && !process.exitCode) process.exitCode = 1;
  }
  if (scratch) rmSync(scratch, { recursive: true, force: true });
}

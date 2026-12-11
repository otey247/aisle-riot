#!/usr/bin/env node
// Copy the character packs the art track ships into assets/characters/ and write the two _meta fragments.
//
//   node tools/chars-assets.mjs [shipDir]        (default J:/aisle-riot-work/ship/characters)
//
// - kids/<name>/ (one folder per contestant, lower-case name; "you" is contestant 0), anims/, shared/ and
//   props/ are copied with their relative layout, so a glTF that points at ../../shared/x.webp keeps working.
//   Only shipped formats are copied (gltf, json, webp, png, jpg); scripts and review files stay behind.
// - assets/_meta/groups.chars.json puts every character file in the 'title' group: the kids stream in while
//   the title screen shows and are ready before the first match.
// - assets/_meta/credits.chars.json comes from the art track's credits.json: its comma-separated file lists
//   are split into one entry per shipped file (paths under characters/), entries for files that do not ship
//   are dropped, and the pack assembly itself (made for the game) is credited ORIGINAL.
// The copy is a mirror: assets/characters/ is cleared first, so files the art track removed go too.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { resolve, dirname, relative, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ship = resolve(process.argv[2] || 'J:/aisle-riot-work/ship/characters');
const dest = resolve(root, 'assets/characters');
const meta = resolve(root, 'assets/_meta');
const SHIP_EXT = new Set(['.gltf', '.json', '.webp', '.png', '.jpg', '.jpeg']);
const AREAS = ['kids', 'anims', 'shared', 'props'];
const posix = (p) => p.split('\\').join('/');

if (!existsSync(ship)) { console.error(`chars-assets: no ship folder at ${ship}`); process.exit(1); }

function* walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) yield* walk(abs); else yield abs;
  }
}

rmSync(dest, { recursive: true, force: true });
const copied = [];
for (const area of AREAS) {
  const src = resolve(ship, area);
  if (!existsSync(src)) continue;
  for (const abs of walk(src)) {
    const rel = posix(relative(ship, abs));
    if (!SHIP_EXT.has(extname(rel).toLowerCase())) continue;
    if (/(^|\/)(review|_review|preview|src|work)\//i.test(rel)) continue;
    const out = resolve(dest, rel);
    mkdirSync(dirname(out), { recursive: true });
    copyFileSync(abs, out);
    copied.push(rel);
  }
}
const kids = [...new Set(copied.map(p => /^kids\/([a-z0-9_-]+)\/\1\.gltf$/.exec(p)?.[1]).filter(Boolean))];

// ---- credits ----
const shipCredits = JSON.parse(readFileSync(resolve(ship, 'credits.json'), 'utf8'));
const have = new Set(copied);
const out = [];
const credited = new Set();
for (const c of shipCredits) {
  const files = String(c.file ?? '').split(',').map(s => s.trim()).filter(Boolean);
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
// maps the pipeline bakes from scratch (flat ORM masks and the like) that the art track's list leaves out
const baked = copied.filter(p => !credited.has(p) && /^kids\/[a-z0-9_-]+\/[a-z0-9_-]+_(bc|n|orm)\.(webp|png)$/.test(p));
for (const f of baked) {
  out.push({ file: 'characters/' + f, title: 'Texture map baked by the character pipeline (gen_kid.py)', author: 'Aisle Riot team', license: 'ORIGINAL' });
  credited.add(f);
}
const uncredited = copied.filter(p => !credited.has(p));

mkdirSync(meta, { recursive: true });
writeFileSync(resolve(meta, 'credits.chars.json'), JSON.stringify(out, null, 2) + '\n');
writeFileSync(resolve(meta, 'groups.chars.json'), JSON.stringify({ title: ['characters/**'] }, null, 2) + '\n');

const bytes = copied.reduce((s, p) => s + statSync(resolve(dest, p)).size, 0);
console.log(`chars-assets: ${copied.length} files (${(bytes / 1048576).toFixed(2)} MiB) from ${ship}`);
console.log(`  kids: ${kids.join(', ') || '(none)'}; credits: ${out.length} entries`);
if (baked.length) console.log('  not in the art track credits, credited as pipeline bakes: ' + baked.join(', '));
if (uncredited.length) { console.warn('  uncredited: ' + uncredited.join(', ')); process.exitCode = 2; }

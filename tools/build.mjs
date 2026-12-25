// Bundle one entry into a single self-contained HTML page (inline JS, CSS and fonts), and ship the asset
// files next to it.
//   node tools/build.mjs [entry=src/client/main.ts] [out=dist/index.html] [--dev] [--assets <dir>]
//
// Assets: every file under assets/ (or --assets <dir>) is copied to <out dir>/assets/ with the same relative
// path, and assets/manifest.json lists them: { version, files: [{ path, bytes, group }], total, groups }.
// The page also carries a copy of the manifest, so it knows what exists without a request, plus
// assets/credits.json (shown in the Credits panel). With no asset files the build is one HTML file, as before.
//   assets/groups.json  optional load groups: { "boot": ["ui/**"], "title": ["audio/music/title.mp3"] }
//                       boot loads behind the splash, title right after the title screen appears, the rest
//                       (lazy) on first use or in the background later. Globs: ** any path, * within a folder.
//   assets/_meta/{groups,credits}.<area>.json  per-area fragments merged into the two files above (not shipped).
//   assets/credits.json [{ file, title, author, source_url, license }]: one entry per third-party work (file
//                       may name a folder ending in /). title, author and license are required; NC, ND, SA,
//                       GPL and unknown licences fail the build, unfamiliar spellings warn (use SPDX ids).
//   Shipped types: .webp .png .jpg .jpeg .mp3 .wav .gltf .json .txt, each at most 32 MiB. Anything else fails
//   the build (PLAN.md: no .glb/.bin/.ktx2/.hdr/.exr/.ogg/.m4a/.avif). Dotfiles and *.md are skipped.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, rmSync, copyFileSync } from 'node:fs';
import { dirname, resolve, relative, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { netDefine } from './net-version.mjs';

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : undefined; };
const args = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--assets');
const dev = argv.includes('--dev');
const entry = args[0] ?? 'src/client/main.ts';
const out = args[1] ?? 'dist/index.html';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ---------- assets ----------
const SHIP = new Set(['.webp', '.png', '.jpg', '.jpeg', '.mp3', '.wav', '.gltf', '.json', '.txt']);
const META = new Set(['groups.json', 'credits.json', 'manifest.json']); // build inputs/outputs at the top level, not game files
const MAX_BYTES = 32 * 1024 * 1024;
const GROUPS = ['boot', 'title', 'lazy'];

const srcAssets = resolve(root, opt('assets') ?? 'assets');
const outFile = resolve(root, out);
const outAssets = resolve(dirname(outFile), 'assets');

function walk(dir, list = []) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = resolve(dir, name);
    if (statSync(p).isDirectory()) walk(p, list); else list.push(p);
  }
  return list;
}
const posix = (p) => p.split(sep).join('/');
const globRe = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?|\*|\?/g, (m) => (m.startsWith('**') ? '(?:.*/)?' + (m === '**' ? '.*' : '') : m === '*' ? '[^/]*' : '[^/]')) + '$');

function readJson(file, what) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { console.error(`${what}: ${e.message}`); process.exit(1); }
}

const files = [], errors = [];
let credits = [], rules = [];
if (existsSync(srcAssets) && statSync(srcAssets).isDirectory()) {
  const gfile = resolve(srcAssets, 'groups.json');
  if (existsSync(gfile)) {
    const g = readJson(gfile, 'assets/groups.json');
    for (const [group, globs] of Object.entries(g)) {
      if (!GROUPS.includes(group)) errors.push(`groups.json: unknown group "${group}" (boot, title, lazy)`);
      else for (const glob of [].concat(globs)) rules.push({ group, re: globRe(String(glob)) });
    }
  }
  const cfile = resolve(srcAssets, 'credits.json');
  if (existsSync(cfile)) {
    credits = readJson(cfile, 'assets/credits.json');
    if (!Array.isArray(credits)) errors.push('credits.json must be an array of { file, title, author, source_url, license }');
  }
  // Fragments, so separate areas never edit the same file: assets/_meta/groups.<area>.json and
  // assets/_meta/credits.<area>.json are merged (in file-name order) after the top-level files. _meta is not shipped.
  const metaDir = resolve(srcAssets, '_meta');
  if (existsSync(metaDir) && statSync(metaDir).isDirectory()) {
    for (const name of readdirSync(metaDir).sort()) {
      const m = /^(groups|credits)\.[\w-]+\.json$/.exec(name);
      if (!m) { if (!name.startsWith('.') && !name.endsWith('.md')) errors.push(`_meta/${name}: expected groups.<area>.json or credits.<area>.json`); continue; }
      const v = readJson(resolve(metaDir, name), `assets/_meta/${name}`);
      if (m[1] === 'groups') {
        for (const [group, globs] of Object.entries(v)) {
          if (!GROUPS.includes(group)) errors.push(`_meta/${name}: unknown group "${group}" (boot, title, lazy)`);
          else for (const glob of [].concat(globs)) rules.push({ group, re: globRe(String(glob)) });
        }
      } else if (Array.isArray(v) && Array.isArray(credits)) credits = credits.concat(v);
      else errors.push(`_meta/${name} must be an array of { file, title, author, source_url, license }`);
    }
  }
  for (const abs of walk(srcAssets)) {
    const rel = posix(relative(srcAssets, abs));
    const ext = extname(rel).toLowerCase();
    if (!rel.includes('/') && META.has(rel)) continue;
    if (rel.startsWith('_meta/')) continue;
    if (ext === '.md' || /(^|\/)(thumbs\.db|desktop\.ini)$/i.test(rel)) continue;
    const bytes = statSync(abs).size;
    if (!SHIP.has(ext)) { errors.push(`${rel}: ${ext || 'no extension'} is not a shipped format`); continue; }
    if (bytes > MAX_BYTES) { errors.push(`${rel}: ${(bytes / 1048576).toFixed(1)} MiB is over the 32 MiB per-file limit`); continue; }
    const group = rules.find(r => r.re.test(rel))?.group ?? 'lazy';
    files.push({ abs, path: rel, bytes, group });
  }
}
// credits: what it is, who made it, under which licence. Licences the shipping rules exclude fail the build.
const warnings = [];
if (Array.isArray(credits)) {
  // ORIGINAL: made for this game (composed, recorded or generated here), owned by the game's author.
  const LIC_OK = /^(CC0(-1\.0)?|PUBLIC-DOMAIN|MIT|APACHE-2\.0|CC-BY(-[1-4]\.0)?|OFL(-1\.1)?|ORIGINAL)$/;
  const LIC_BAD = /(^|-)(NC|ND|SA)(-|$)|GPL|PROPRIETARY|ALL-RIGHTS|UNKNOWN|EDITORIAL/;
  credits.forEach((c, i) => {
    const at = `credits.json[${i}]` + (c && typeof c.file === 'string' ? ` (${c.file})` : '');
    if (!c || typeof c !== 'object' || Array.isArray(c)) { errors.push(`${at}: not an object`); return; }
    for (const k of ['title', 'author', 'license']) if (typeof c[k] !== 'string' || !c[k].trim()) errors.push(`${at}: "${k}" is missing`);
    if (c.source_url != null && (typeof c.source_url !== 'string' || !/^https?:\/\/\S+$/i.test(c.source_url))) errors.push(`${at}: source_url is not an http(s) URL`);
    const lic = typeof c.license === 'string' ? c.license.trim().toUpperCase().replace(/[\s_]+/g, '-') : '';
    if (LIC_BAD.test(lic)) errors.push(`${at}: "${c.license}" is not a licence the game ships (CC0, MIT, Apache-2.0, CC-BY)`);
    else if (lic && !LIC_OK.test(lic)) warnings.push(`${at}: unfamiliar licence "${c.license}"; use an SPDX id (CC0-1.0, CC-BY-4.0, MIT, Apache-2.0)`);
    if (typeof c.file === 'string' && c.file && !files.some(f => f.path === c.file || (c.file.endsWith('/') && f.path.startsWith(c.file)))) warnings.push(`${at}: no such file under assets/`);
  });
}
for (const w of warnings) console.warn('assets: ' + w);
if (errors.length) { console.error('assets: ' + errors.join('\n  ')); process.exit(1); }
files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
const groups = Object.fromEntries(GROUPS.map(g => [g, { files: 0, bytes: 0 }]));
for (const f of files) { groups[f.group].files++; groups[f.group].bytes += f.bytes; }
const manifest = { version: 1, files: files.map(({ path, bytes, group }) => ({ path, bytes, group })), total: files.reduce((s, f) => s + f.bytes, 0), groups };

// replace the output's assets folder; only ever delete inside this repository, and never the source folder
const insideRepo = outAssets.startsWith(root + sep) && outAssets !== srcAssets && !srcAssets.startsWith(outAssets + sep);
if (existsSync(outAssets)) {
  if (insideRepo) rmSync(outAssets, { recursive: true, force: true });
  else if (outAssets !== srcAssets) console.warn(`assets: ${outAssets} is outside the repo, so old files there are left alone`);
}
if (files.length && outAssets !== srcAssets) {
  for (const f of files) {
    const dst = resolve(outAssets, f.path);
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(f.abs, dst);
  }
  if (Array.isArray(credits)) writeFileSync(resolve(outAssets, 'credits.json'), JSON.stringify(credits, null, 2) + '\n');
  writeFileSync(resolve(outAssets, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
}
// JSON inside <script type="application/json">: only "<" can end the element early
const inlineJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

// ---------- bundle ----------
const font = (file) => 'data:font/woff2;base64,' + readFileSync(resolve(root, 'node_modules', file)).toString('base64');
const faces = [
  ['Anton', '400', '@fontsource/anton/files/anton-latin-400-normal.woff2'],
  ['Barlow Condensed', '500', '@fontsource/barlow-condensed/files/barlow-condensed-latin-500-normal.woff2'],
  ['Barlow Condensed', '600', '@fontsource/barlow-condensed/files/barlow-condensed-latin-600-normal.woff2'],
  ['Barlow Condensed', '700', '@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2'],
  ['Inter Tight', '100 900', '@fontsource-variable/inter-tight/files/inter-tight-latin-wght-normal.woff2'],
].map(([fam, wt, file]) => `@font-face{font-family:'${fam}';font-style:normal;font-weight:${wt};font-display:block;src:url(${font(file)}) format('woff2');}`).join('\n');

const res = await build({
  entryPoints: [resolve(root, entry)],
  bundle: true, write: false, outdir: resolve(root, 'out/bundle'),
  // licence headers of bundled code (three.js, MIT) stay in the page, gathered at the end of the script
  format: 'iife', target: 'es2022', minify: !dev, legalComments: 'eof',
  loader: { '.css': 'css' }, logLevel: 'warning',
  define: { DEV: dev ? 'true' : 'false', ...netDefine() },
});
let js = '', css = '';
for (const f of res.outputFiles) { if (f.path.endsWith('.js')) js += f.text; else if (f.path.endsWith('.css')) css += f.text; }
js = js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Aisle Riot</title>
<meta name="claude:search" content="Aisle Riot is a 3D slapstick party brawler set in a giant toy superstore dressed up as an early-1990s kids TV game show. Sixteen kid contestants race carts through the aisles, grab toys and shove each other around while a game-show host and the store PA call the action. Modes include Toy Run, Last Shopper Standing and a practice aisle, in a bright TV-lit store with music, a studio crowd and sound effects. A third-person arcade game in the spirit of supermarket-dash game shows.">
<style>
${faces}
html,body{margin:0;height:100%;background:#0b0c0f;overflow:hidden;overscroll-behavior:none}
body{font-family:'Inter Tight',system-ui,sans-serif;color:#fff;-webkit-font-smoothing:antialiased;user-select:none;-webkit-user-select:none}
#app{position:fixed;inset:0}
#boot{position:fixed;inset:0;z-index:99;background:#0b0c0f;display:flex;flex-direction:column;align-items:center;justify-content:center;transition:opacity .45s}
#boot.gone{opacity:0;pointer-events:none}
.boot-w{font-family:'Anton',Impact,sans-serif;font-size:min(22vmin,180px);line-height:.92;color:#fff;text-align:left}
.boot-w span{color:#f5c400}
.boot-s{margin-top:4vmin;font-family:'Barlow Condensed',system-ui,sans-serif;font-weight:600;letter-spacing:.34em;font-size:min(3.2vmin,22px);color:#fff;max-width:80vw;text-align:center;font-variant-numeric:tabular-nums}
${css}
</style>
</head>
<body>
<div id="app"></div>
<div id="boot"><div class="boot-w">AISLE<br><span>RIOT</span></div><div class="boot-s" id="boot-s">STOCKING THE SHELVES</div></div>
<script type="application/json" id="ar-assets">${inlineJson(manifest)}</script>
<script type="application/json" id="ar-credits">${inlineJson(Array.isArray(credits) ? credits : [])}</script>
<script>
${js}
</script>
</body>
</html>
`;
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, html);
const mib = (b) => (b / 1048576).toFixed(1) + ' MiB';
console.log(`${out}  ${(html.length / 1024).toFixed(0)} KiB`);
console.log(files.length
  ? `assets: ${files.length} files, ${mib(manifest.total)} (boot ${mib(groups.boot.bytes)}, title ${mib(groups.title.bytes)}, lazy ${mib(groups.lazy.bytes)}) -> ${posix(relative(root, outAssets)) || outAssets}`
  : 'assets: none (single-file build)');

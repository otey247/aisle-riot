// Bundle one entry into a single self-contained HTML page (inline JS, CSS and fonts).
//   node tools/build.mjs [entry=src/client/main.ts] [out=dist/index.html] [--dev]
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const dev = process.argv.includes('--dev');
const entry = args[0] ?? 'src/client/main.ts';
const out = args[1] ?? 'dist/index.html';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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
  format: 'iife', target: 'es2022', minify: !dev, legalComments: 'none',
  loader: { '.css': 'css' }, logLevel: 'warning',
  define: { DEV: dev ? 'true' : 'false' },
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
<style>
${faces}
html,body{margin:0;height:100%;background:#0b0c0f;overflow:hidden;overscroll-behavior:none}
body{font-family:'Inter Tight',system-ui,sans-serif;color:#fff;-webkit-font-smoothing:antialiased;user-select:none;-webkit-user-select:none}
#app{position:fixed;inset:0}
#boot{position:fixed;inset:0;z-index:99;background:#0b0c0f;display:flex;flex-direction:column;align-items:center;justify-content:center;transition:opacity .45s}
#boot.gone{opacity:0;pointer-events:none}
.boot-w{font-family:'Anton',Impact,sans-serif;font-size:min(22vmin,180px);line-height:.92;color:#fff;text-align:left}
.boot-w span{color:#f5c400}
.boot-s{margin-top:4vmin;font-family:'Barlow Condensed',system-ui,sans-serif;font-weight:600;letter-spacing:.34em;font-size:min(3.2vmin,22px);color:#fff;max-width:80vw;text-align:center}
${css}
</style>
</head>
<body>
<div id="app"></div>
<div id="boot"><div class="boot-w">AISLE<br><span>RIOT</span></div><div class="boot-s" id="boot-s">STOCKING THE SHELVES</div></div>
<script>
${js}
</script>
</body>
</html>
`;
mkdirSync(dirname(resolve(root, out)), { recursive: true });
writeFileSync(resolve(root, out), html);
console.log(`${out}  ${(html.length / 1024).toFixed(0)} KiB`);

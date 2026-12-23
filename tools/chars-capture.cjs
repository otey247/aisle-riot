// Drives the skinned-kid harness (out/chars.html, tools/chars-harness.ts), or the dev game page, on the GPU and saves stills.
//   node tools/chars-capture.cjs <url> <outDir> <script.js> [w=1600] [h=900]     (CAPTURE_GL=swiftshader for the CPU rasterizer)
// <script.js> exports async (h) => { ... } where h = { page, ev(fn, ...args), shot(name), log(...) }.
// Every frame is drawn by the harness (no requestAnimationFrame loop), so stills are reproducible.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

(async () => {
  const [url, outDir, script, w = '1600', h = '900'] = process.argv.slice(2);
  fs.mkdirSync(outDir, { recursive: true });
  // CAPTURE_GL=swiftshader: the CPU rasterizer that 'auto' quality starts on the low tier for
  const args = process.env.CAPTURE_GL === 'swiftshader' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
  const b = await chromium.launch({ headless: true, args });
  const page = await b.newPage({ viewport: { width: +w, height: +h } });
  const errs = [];
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => errs.push('PAGEERROR: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 5).join('\n')));
  await page.goto(url);
  // CAPTURE_READY: the page expression to wait for (the harness sets window.ready; for the game page use
  // "window.__game && window.__game.state === 'title'")
  await page.waitForFunction(process.env.CAPTURE_READY || 'window.ready === true', null, { timeout: 120000 });
  const hlp = {
    page,
    ev: (fn, ...args) => page.evaluate(fn, ...args),
    shot: async (name) => { await page.screenshot({ path: path.join(outDir, name + '.png') }); console.log('shot', name); },
    log: (...a) => console.log(...a),
  };
  try { await require(path.resolve(script))(hlp); }
  catch (e) { console.error('SCRIPT ERROR', e); }
  if (errs.length) console.log('--- console ---\n' + [...new Set(errs)].slice(0, 25).join('\n'));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

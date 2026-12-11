// GPU-accelerated scripted capture of the dev build.
//   node tools/capture.cjs <html> <outDir> [scenario=tour] [w=1600] [h=900]
// Scenarios: title | tour (title + match start + chase + action shots) | perf
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const [html, outDir, scenario = 'tour', w = '1600', h = '900'] = process.argv.slice(2);
  const b = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--enable-gpu-rasterization'] });
  const p = await b.newPage({ viewport: { width: +w, height: +h } });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  p.on('pageerror', e => errs.push('PAGEERROR: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')));
  await p.goto('file:///' + path.resolve(html).replace(/\\/g, '/'));
  const gl = await p.evaluate(() => { const c = document.createElement('canvas').getContext('webgl2'); const d = c && c.getExtension('WEBGL_debug_renderer_info'); return d ? c.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'none'; });
  console.log('GL renderer:', gl);
  await p.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 120000 });
  const shot = async (n) => { await p.screenshot({ path: path.join(outDir, n + '.png') }); console.log('shot', n); };
  const frames = (n) => p.evaluate((n) => new Promise(r => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  await p.waitForTimeout(2500); await shot('01-title');
  if (scenario === 'title') { await b.close(); return; }
  await p.evaluate(() => { const g = window.__game; g.input.requestLock = () => {}; g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); });
  await p.waitForTimeout(1500); await shot('02-intro');
  await p.waitForTimeout(3000); await shot('03-intro2');
  await p.evaluate(() => { const g = window.__game; let n = 0; while (g.w.ms.phase !== 'play' && n++ < 4000) g.w.step(); g.view.interp.reset(g.w); });
  await p.waitForFunction(() => window.__game.view.mode === 'chase', null, { timeout: 60000 }).catch(() => console.log('no chase mode'));
  await p.waitForTimeout(1500); await shot('04-play-start');
  await p.keyboard.down('KeyW'); await p.keyboard.down('ShiftLeft'); await p.waitForTimeout(2500); await shot('05-sprint');
  await p.keyboard.up('ShiftLeft'); await p.mouse.move(800 + 300, 450); await p.waitForTimeout(1500); await shot('06-turn');
  await p.keyboard.up('KeyW');
  // let bots play for a while to get action on screen
  await p.evaluate(() => { const g = window.__game; for (let i = 0; i < 60 * 25; i++) g.w.step(); g.view.interp.reset(g.w); });
  await p.waitForTimeout(2000); await shot('07-later');
  const fps = await p.evaluate(() => new Promise(r => { let k = 0; const t0 = performance.now(); const f = () => (++k >= 120 ? r(120000 / (performance.now() - t0)) : requestAnimationFrame(f)); requestAnimationFrame(f); }));
  console.log('fps ~', fps.toFixed(1));
  const info = await p.evaluate(() => { const g = window.__game; const r = g.view.renderer || (g.view.r); return r && r.info ? { calls: r.info.render.calls, tris: r.info.render.triangles, geos: r.info.memory.geometries, tex: r.info.memory.textures } : 'n/a'; });
  console.log('render info', JSON.stringify(info));
  if (errs.length) console.log('--- errors ---\n' + [...new Set(errs)].slice(0, 15).join('\n'));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

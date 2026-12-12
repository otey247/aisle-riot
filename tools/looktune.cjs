// Look development: one page load, then the same viewpoints under several settings, for side-by-side sheets.
//   node tools/looktune.cjs <dev url> <outDir> <tier> <views,...> <variants.json> [w=1280] [h=720]
// variants.json: [{ "name": "a", "js": "__look.LOOK.fixture.probe = 0.9; __look.fixture();" }, ...]; each variant's
// js runs in the page (DEV build: window.__look = { LOOK, fixture: updateFixtureLight, view }) before its grabs, and
// variants stack (reset what you change). Writes <outDir>/<view>.png: one row per variant, views side by side.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const LAUNCH = { headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--enable-gpu-rasterization'] };
const VIEWS = {
  court: { px: 40, py: 40, pz: 3.4, lx: 33.3, ly: 28, lz: 5.6, fov: 60 },
  studio: { px: 42, py: 53, pz: 2.2, lx: 42, ly: 30, lz: 5.2, fov: 64 },
  dept: { px: 26.5, py: 26.2, pz: 5.4, lx: 12, ly: 10, lz: 0.6, fov: 60 },
  aisle: { px: 13.9, py: 56.2, pz: 1.55, lx: 13.9, ly: 44, lz: 0.95, fov: 64 },
  shelf: { px: 36.2, py: 2.75, pz: 1.45, lx: 36.2, ly: 0.4, lz: 0.95, fov: 56 },
  gondola: { px: 56.6, py: 39.8, pz: 1.65, lx: 60.0, ly: 36.2, lz: 1.15, fov: 58 },
  register: { px: 46.2, py: 61.4, pz: 2.3, lx: 47.7, ly: 64.2, lz: 1.55, fov: 50 },
  checkout: { px: 42, py: 67.5, pz: 2.5, lx: 33.5, ly: 61.5, lz: 0.9, fov: 60 },
  racking: { px: 5.5, py: 10.5, pz: 2.2, lx: 5.5, ly: 0, lz: 3.7, fov: 62 },
  pos: { px: 48.9, py: 62.1, pz: 2.1, lx: 47.6, ly: 64.1, lz: 1.6, fov: 48 },
  wide: { px: 70, py: 75, pz: 6.5, lx: 50, ly: 50, lz: 1.0, fov: 62 },
  wall: { px: 70, py: 20, pz: 1.7, lx: 83.5, ly: 20, lz: 4.0, fov: 70 },
};

function parityInit() {
  let s = 1234567;
  Math.random = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let vt = 1000, id = 0;
  const q = new Map();
  performance.now = () => vt;
  window.requestAnimationFrame = (cb) => { q.set(++id, cb); return id; };
  window.cancelAnimationFrame = (h) => { q.delete(h); };
  window.__step = (n = 1) => { for (let i = 0; i < n; i++) { vt += 1000 / 60; const list = [...q.values()]; q.clear(); for (const cb of list) { try { cb(vt); } catch (e) { console.error('frame error: ' + ((e && e.stack) || e)); } } } };
}

(async () => {
  const [url, outDir, tier, viewList, varFile, W = '1280', H = '720'] = process.argv.slice(2);
  const w = +W, h = +H, views = viewList.split(','), variants = JSON.parse(fs.readFileSync(varFile, 'utf8'));
  fs.mkdirSync(outDir, { recursive: true });
  const b = await chromium.launch(LAUNCH);
  const p = await b.newPage({ viewport: { width: w, height: h } });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', e => errs.push('PAGEERROR: ' + e.message));
  await p.addInitScript((s) => { try { localStorage.setItem('aisle-riot.settings', s); } catch { /* storage off */ } }, JSON.stringify({ version: 5, quality: tier }));
  await p.addInitScript(parityInit);
  await p.goto(url);
  const step = (n = 1) => p.evaluate((n) => window.__step(n), n);
  let k = 0;
  while (!(await p.evaluate(() => !!(window.__game && window.__game.state === 'title')))) { await step(1); await p.waitForTimeout(10); if (++k > 4000) throw new Error('no title'); }
  const t0 = Date.now();
  for (;;) {
    const s = await p.evaluate(() => { const st = window.__game.assets.stats(); return { g: st.groups, pending: st.active + st.queued }; });
    if ((['title', 'lazy'].every(k => s.g[k].done + s.g[k].failed >= s.g[k].files) && s.pending === 0) || Date.now() - t0 > 60000) break;
    await step(1); await p.waitForTimeout(100);
  }
  await p.evaluate(() => { const st = window.__game.view.store; window.__envReady = false; const r = st && st.ready ? st.ready() : null; if (r) r.then(() => { window.__envReady = true; }); else window.__envReady = true; });
  while (!(await p.evaluate(() => window.__envReady))) { await step(2); await p.waitForTimeout(30); }
  await step(30);
  const grabs = {};
  for (const v of variants) {
    if (v.js) await p.evaluate(v.js);
    // the probe follows what it sees: retake it so emissive or albedo changes land in the ambient light too
    if (v.probe) { await p.evaluate(() => { const vw = window.__game.view; vw.rig.invalidateProbe(performance.now()); }); await step(90); }
    await step(4);
    for (const name of views) {
      await p.evaluate((v) => { const view = window.__game.view; view.setMode('still'); Object.assign(view.still, v); }, VIEWS[name]);
      await step(3);
      const d = await p.evaluate(() => { window.__step(1); return window.__game.view.renderer.domElement.toDataURL('image/png'); });
      const f = path.join(outDir, `${name}-${v.name}.png`);
      fs.writeFileSync(f, Buffer.from(d.split(',')[1], 'base64'));
      (grabs[name] = grabs[name] || []).push(f);
    }
    console.log('variant', v.name);
  }
  // one sheet per view: variants top to bottom, at half size
  for (const [name, files] of Object.entries(grabs)) {
    const url = await p.evaluate(async (list) => {
      const imgs = await Promise.all(list.map(src => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = src; })));
      const cw = imgs[0].width / 2, ch = imgs[0].height / 2, c = document.createElement('canvas');
      c.width = cw; c.height = ch * imgs.length;
      const g = c.getContext('2d');
      imgs.forEach((im, i) => { g.drawImage(im, 0, i * ch, cw, ch); });
      return c.toDataURL('image/png');
    }, files.map(f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64')));
    fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(url.split(',')[1], 'base64'));
  }
  if (errs.length) console.log('errors:\n' + [...new Set(errs)].slice(0, 10).join('\n'));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

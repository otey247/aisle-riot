// GPU time per frame at fixed viewpoints, on a virtual clock: every build renders the same frames, so A/B numbers
// differ by the build and the machine's load, not by where the camera or the contestants happened to be.
//   node tools/lookgpu.cjs <out.json> <tiers> <runs> <label>=<dev url>[|<js after settle>] ... [--frames=90]
// Each frame is stepped by hand inside a TIME_ELAPSED query (EXT_disjoint_timer_query_webgl2); reported per view:
// the 20th percentile and the median GPU ms (other agents' work on a shared GPU only ever adds time) and the median
// CPU ms of the step. Builds alternate order run to run.
const { chromium } = require('playwright');
const fs = require('fs');
const LAUNCH = { headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--enable-gpu-rasterization'] };
const VIEWS = {
  aisle: { px: 13.9, py: 56.2, pz: 1.55, lx: 13.9, ly: 44, lz: 0.95, fov: 64 },
  dept: { px: 26.5, py: 26.2, pz: 5.4, lx: 12, ly: 10, lz: 0.6, fov: 60 },
  court: { px: 40, py: 40, pz: 3.4, lx: 33.3, ly: 28, lz: 5.6, fov: 60 },
  studio: { px: 42, py: 53, pz: 2.2, lx: 42, ly: 30, lz: 5.2, fov: 64 },
  gondola: { px: 56.6, py: 39.8, pz: 1.65, lx: 60.0, ly: 36.2, lz: 1.15, fov: 58 },
};
function parityInit() {
  let s = 1234567;
  Math.random = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let vt = 1000, id = 0; const q = new Map();
  const realNow = performance.now.bind(performance);
  window.__realNow = realNow;
  performance.now = () => vt;
  window.requestAnimationFrame = (cb) => { q.set(++id, cb); return id; };
  window.cancelAnimationFrame = (h) => { q.delete(h); };
  window.__step = (n = 1) => { for (let i = 0; i < n; i++) { vt += 1000 / 60; const list = [...q.values()]; q.clear(); for (const cb of list) { try { cb(vt); } catch (e) { console.error('frame error: ' + ((e && e.stack) || e)); } } } };
}
async function page(b, url, js, tier, frames) {
  const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
  await p.addInitScript((s) => { localStorage.setItem('aisle-riot.settings', s); }, JSON.stringify({ version: 5, quality: tier }));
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
  if (js) await p.evaluate(js);
  const out = {};
  for (const [name, v] of Object.entries(VIEWS)) {
    await p.evaluate((v) => { const view = window.__game.view; view.setMode('still'); Object.assign(view.still, v); }, v);
    await step(20);
    out[name] = await p.evaluate(async (frames) => {
      const gl = window.__game.view.renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      const qs = [], cpu = [];
      for (let i = 0; i < frames; i++) {
        const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
        const c0 = window.__realNow(); window.__step(1); cpu.push(window.__realNow() - c0);
        gl.endQuery(ext.TIME_ELAPSED_EXT); qs.push(q);
        if (i % 8 === 7) await new Promise(r => setTimeout(r, 0));
      }
      const gpu = [];
      for (const q of qs) {
        for (let n = 0; n < 400 && !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); n++) await new Promise(r => setTimeout(r, 5));
        if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(ext.GPU_DISJOINT_EXT)) gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
        gl.deleteQuery(q);
      }
      const pct = (a, f) => { const s = [...a].sort((x, y) => x - y); return s.length ? +s[Math.floor((s.length - 1) * f)].toFixed(3) : null; };
      const r = window.__game.view.renderer.info.render;
      return { gpuP20: pct(gpu, 0.2), gpuMed: pct(gpu, 0.5), cpuMed: pct(cpu, 0.5), n: gpu.length, calls: r.calls, tris: r.triangles };
    }, frames);
  }
  await p.close();
  return out;
}
(async () => {
  const args = process.argv.slice(2), frames = +((args.find(a => a.startsWith('--frames=')) || '--frames=90').slice(9));
  const [outFile, tierList, runs, ...specs] = args.filter(a => !a.startsWith('--'));
  const builds = specs.map(s => { const i = s.indexOf('='), rest = s.slice(i + 1), j = rest.indexOf('|'); return { label: s.slice(0, i), url: j < 0 ? rest : rest.slice(0, j), js: j < 0 ? null : rest.slice(j + 1) }; });
  const res = [];
  const b = await chromium.launch(LAUNCH);
  for (let run = 0; run < +runs; run++) for (const tier of tierList.split(',')) for (const bd of (run % 2 ? [...builds].reverse() : builds)) {
    const r = await page(b, bd.url, bd.js, tier, frames);
    res.push({ run, tier, build: bd.label, ...r });
    console.log(run, tier.padEnd(6), bd.label.padEnd(12), Object.entries(r).map(([k, v]) => `${k} ${v.gpuP20}/${v.gpuMed}g ${v.cpuMed}c ${v.calls}`).join(' | '));
    fs.writeFileSync(outFile, JSON.stringify(res, null, 1));
  }
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

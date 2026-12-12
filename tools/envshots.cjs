// Environment review captures: the same fixed viewpoints on every quality tier, rendered on a virtual clock once
// the asset groups have landed, so before/after runs line up frame for frame. Plus a real-time perf probe.
//   node tools/envshots.cjs <url> <outDir> [tiers=low,medium,high,ultra] [w=1600] [h=900]   viewpoint grabs
//   node tools/envshots.cjs perf <url> <outDir> [tiers=...] [w] [h]                          frame times, GPU ms, hitches
//   node tools/envshots.cjs sheet <out.png> <cols> <a.png> <b.png> ...                       contact sheet (half size)
// Serve the build over http (node tools/serve.mjs <dir> <port>): file:// blocks the asset fetches.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const LAUNCH = { headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--enable-gpu-rasterization'] };
const settingsFor = (q) => JSON.stringify({ version: 5, quality: q });

// sim x, y, height → look-at sim x, y, height (view.still)
const VIEWS = {
  court: { px: 40, py: 40, pz: 3.4, lx: 33.3, ly: 28, lz: 5.6, fov: 60 },
  studio: { px: 42, py: 53, pz: 2.2, lx: 42, ly: 30, lz: 5.2, fov: 64 },
  dept: { px: 26.5, py: 26.2, pz: 5.4, lx: 12, ly: 10, lz: 0.6, fov: 60 },
  aisle: { px: 13.9, py: 56.2, pz: 1.55, lx: 13.9, ly: 44, lz: 0.95, fov: 64 },
  shelf: { px: 36.2, py: 2.75, pz: 1.45, lx: 36.2, ly: 0.4, lz: 0.95, fov: 56 },
  gondola: { px: 56.6, py: 39.8, pz: 1.65, lx: 60.0, ly: 36.2, lz: 1.15, fov: 58 },
  register: { px: 46.2, py: 61.4, pz: 2.3, lx: 47.7, ly: 64.2, lz: 1.55, fov: 50 },
  bear: { px: 42, py: 9.5, pz: 3.0, lx: 42, ly: 1.4, lz: 4.0, fov: 55 },
  poster: { px: 32.2, py: 61.2, pz: 1.75, lx: 30.3, ly: 56.5, lz: 1.6, fov: 55 },
  checkout: { px: 42, py: 67.5, pz: 2.5, lx: 33.5, ly: 61.5, lz: 0.9, fov: 60 },
  racking: { px: 5.5, py: 10.5, pz: 2.2, lx: 5.5, ly: 0, lz: 3.7, fov: 62 },
  // review close-ups: a checkout's register and pole display, grime at a gondola base, a block partition's base course
  pos: { px: 48.9, py: 62.1, pz: 2.1, lx: 47.6, ly: 64.1, lz: 1.6, fov: 48 },
  grime: { px: 18.4, py: 44.0, pz: 1.3, lx: 20.6, ly: 49.0, lz: 0.05, fov: 56 },
  block: { px: 24.6, py: 67.6, pz: 1.5, lx: 27.5, ly: 69.6, lz: 0.75, fov: 58 },
};

function parityInit() {
  let s = 1234567;
  Math.random = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  // re-seeded right before startMatch: two builds that draw a different number of randoms while they boot (a
  // texture, a prop) then still start the same match, so the chase view compares like with like
  window.__reseed = (v) => { s = v; };
  let vt = 1000, id = 0;
  const q = new Map();
  performance.now = () => vt;
  window.requestAnimationFrame = (cb) => { q.set(++id, cb); return id; };
  window.cancelAnimationFrame = (h) => { q.delete(h); };
  window.__step = (n = 1) => {
    for (let i = 0; i < n; i++) {
      vt += 1000 / 60;
      const list = [...q.values()]; q.clear();
      for (const cb of list) { try { cb(vt); } catch (e) { console.error('frame error: ' + ((e && e.stack) || e)); } }
    }
  };
}

async function settle(p, step) {
  // asset groups fetched, queue drained, and whatever the store says it is still decoding
  const t0 = Date.now();
  for (;;) {
    const s = await p.evaluate(() => { const a = window.__game.assets; const st = a.stats(); return { st, n: a.manifest ? a.manifest.files.length : 0 }; });
    const g = s.st.groups, pending = s.st.active + s.st.queued;
    const done = ['title', 'lazy'].every(k => g[k].done + g[k].failed >= g[k].files);
    if ((done && pending === 0) || Date.now() - t0 > 60000) break;
    if (step) await step(1);
    await p.waitForTimeout(100);
  }
  // the store's own upgrades (materials, props) need frames to upload and compile: keep stepping until it says so
  await p.evaluate(() => { const st = window.__game.view.store; window.__envReady = false; const r = st && typeof st.ready === 'function' ? st.ready() : null; if (r) r.then(() => { window.__envReady = true; }); else window.__envReady = true; });
  const t1 = Date.now();
  while (!(await p.evaluate(() => window.__envReady)) && Date.now() - t1 < 30000) { if (step) await step(2); await p.waitForTimeout(30); }
  if (step) await step(2);
  await p.waitForTimeout(400);
  return Date.now() - t0;
}

async function shots(url, outDir, tiers, w, h) {
  const b = await chromium.launch(LAUNCH);
  const report = {};
  for (const q of tiers) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    const errs = [];
    p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
    p.on('pageerror', e => errs.push('PAGEERROR: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')));
    await p.addInitScript((s) => { try { localStorage.setItem('aisle-riot.settings', s); } catch { /* storage off */ } }, settingsFor(q));
    await p.addInitScript(parityInit);
    await p.goto(url);
    const step = (n = 1) => p.evaluate((n) => window.__step(n), n);
    let k = 0;
    while (!(await p.evaluate(() => !!(window.__game && window.__game.state === 'title')))) { await step(1); await p.waitForTimeout(10); if (++k > 4000) throw new Error('no title'); }
    const waited = await settle(p, step);
    const rep = report[q] = { quality: await p.evaluate(() => window.__game.view.quality), assetsMs: waited, grabs: {}, errors: errs };
    const grab = async (name) => {
      const r = await p.evaluate(() => {
        window.__step(1);
        const g = window.__game, r = g.view.renderer;
        const out = { url: r.domElement.toDataURL('image/png'), calls: r.info.render.calls, tris: r.info.render.triangles, programs: r.info.programs.length, tex: r.info.memory.textures, geo: r.info.memory.geometries };
        // the same frame without the contestants: their wandering makes the totals above drift between runs
        const grp = g.view.actors && g.view.actors.group, par = grp && grp.parent;
        if (par) par.remove(grp);
        window.__step(1);
        out.sCalls = r.info.render.calls; out.sTris = r.info.render.triangles;
        if (par) par.add(grp);
        return out;
      });
      fs.writeFileSync(path.join(outDir, `${name}-${q}.png`), Buffer.from(r.url.split(',')[1], 'base64'));
      delete r.url; rep.grabs[name] = r;
      console.log(q.padEnd(7), name.padEnd(9), JSON.stringify(r));
    };
    await step(30); await grab('title');
    for (const [name, v] of Object.entries(VIEWS)) {
      await p.evaluate((v) => { const view = window.__game.view; view.setMode('still'); Object.assign(view.still, v); }, v);
      await step(3); await grab(name);
    }
    await p.evaluate(() => { const g = window.__game; g.input.requestLock = () => {}; if (window.__reseed) window.__reseed(7654321); g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); });
    await step(30);
    await p.evaluate(() => { const g = window.__game; let n = 0; while (g.w.ms.phase !== 'play' && n++ < 4000) g.w.step(); g.view.interp.reset(g.w); });
    await step(70); await grab('chase');
    rep.programs = await p.evaluate(() => window.__game.view.renderer.info.programs.length);
    rep.mem = await p.evaluate(() => { const m = window.__game.view.renderer.info.memory; return { textures: m.textures, geometries: m.geometries }; });
    if (errs.length) console.log('--- errors ---\n' + [...new Set(errs)].slice(0, 20).join('\n'));
    await p.close();
  }
  fs.writeFileSync(path.join(outDir, 'shots.json'), JSON.stringify(report, null, 1));
  await b.close();
}

// Real time: GPU ms per frame (EXT_disjoint_timer_query_webgl2 around the game's frame callback), CPU ms of the
// callback, fps, and the worst frame while the assets land (upgrade hitches).
function perfInit() {
  const raf = window.requestAnimationFrame.bind(window);
  const P = window.__perf = { frames: [], gpu: [], pending: [], ext: null, gl: null, on: true };
  window.requestAnimationFrame = (cb) => raf((t) => {
    if (!P.on) return cb(t);
    const g = window.__game, gl = P.gl || (g && g.view && g.view.renderer && (P.gl = g.view.renderer.getContext()));
    if (gl && P.ext === null) P.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') || false;
    let q = null;
    if (gl && P.ext) { q = gl.createQuery(); gl.beginQuery(P.ext.TIME_ELAPSED_EXT, q); }
    const c0 = performance.now();
    try { cb(t); } finally {
      const c1 = performance.now();
      if (q) { gl.endQuery(P.ext.TIME_ELAPSED_EXT); P.pending.push(q); }
      P.frames.push({ t, cpu: c1 - c0 });
      if (gl && P.ext) {
        while (P.pending.length && gl.getQueryParameter(P.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
          const qq = P.pending.shift();
          if (!gl.getParameter(P.ext.GPU_DISJOINT_EXT)) P.gpu.push(gl.getQueryParameter(qq, gl.QUERY_RESULT) / 1e6);
          gl.deleteQuery(qq);
        }
      }
    }
  });
}

async function perf(url, outDir, tiers, w, h) {
  const b = await chromium.launch(LAUNCH);
  const report = {};
  for (const q of tiers) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    const errs = [];
    p.on('pageerror', e => errs.push('PAGEERROR: ' + e.message));
    p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await p.addInitScript((s) => { try { localStorage.setItem('aisle-riot.settings', s); } catch { /* storage off */ } }, settingsFor(q));
    await p.addInitScript(perfInit);
    await p.goto(url);
    await p.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 120000 });
    const t0 = await p.evaluate(() => performance.now());
    const waited = await settle(p, null);
    await p.waitForTimeout(1500);
    // worst frames from the title coming up until the upgrades are in
    const boot = await p.evaluate((t0) => { const f = window.__perf.frames.filter(x => x.t >= t0); const d = []; for (let i = 1; i < f.length; i++) d.push(f[i].t - f[i - 1].t); d.sort((a, b) => b - a); return { frames: f.length, worst: d.slice(0, 5).map(x => +x.toFixed(1)), cpuWorst: f.map(x => x.cpu).sort((a, b) => b - a).slice(0, 5).map(x => +x.toFixed(1)) }; }, t0);
    const measure = async (label, setup) => {
      await p.evaluate(setup);
      await p.waitForTimeout(800);
      await p.evaluate(() => { const P = window.__perf; P.frames.length = 0; P.gpu.length = 0; });
      await p.waitForTimeout(3000);
      const r = await p.evaluate(() => {
        const P = window.__perf, f = P.frames, d = [];
        for (let i = 1; i < f.length; i++) d.push(f[i].t - f[i - 1].t);
        const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
        const r = window.__game.view.renderer;
        return { fps: d.length ? +(1000 / (d.reduce((s, x) => s + x, 0) / d.length)).toFixed(1) : 0, frameMedMs: +med(d).toFixed(2), cpuMedMs: +med(f.map(x => x.cpu)).toFixed(2), gpuMedMs: P.gpu.length ? +med(P.gpu).toFixed(2) : null, gpuSamples: P.gpu.length, calls: r.info.render.calls, tris: r.info.render.triangles, programs: r.info.programs.length, textures: r.info.memory.textures, geometries: r.info.memory.geometries };
      });
      console.log(q.padEnd(7), label.padEnd(8), JSON.stringify(r));
      return r;
    };
    const rep = report[q] = { assetsMs: waited, boot, errors: errs };
    rep.title = await measure('title', () => {});
    rep.aisle = await measure('aisle', () => { const v = window.__game.view; v.setMode('still'); Object.assign(v.still, { px: 13.9, py: 56.2, pz: 1.55, lx: 13.9, ly: 44, lz: 0.95, fov: 64 }); });
    rep.dept = await measure('dept', () => { const v = window.__game.view; v.setMode('still'); Object.assign(v.still, { px: 26.5, py: 26.2, pz: 5.4, lx: 12, ly: 10, lz: 0.6, fov: 60 }); });
    rep.chase = await measure('chase', () => { const g = window.__game; g.input.requestLock = () => {}; if (window.__reseed) window.__reseed(7654321); g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); let n = 0; while (g.w.ms.phase !== 'play' && n++ < 4000) g.w.step(); g.view.interp.reset(g.w); g.autopilot(true); });
    if (errs.length) console.log('--- errors ---\n' + [...new Set(errs)].slice(0, 20).join('\n'));
    await p.close();
  }
  fs.writeFileSync(path.join(outDir, 'perf.json'), JSON.stringify(report, null, 1));
  await b.close();
}

async function sheet(out, cols, files) {
  const b = await chromium.launch({ headless: true });
  const p = await b.newPage();
  const url = await p.evaluate(async ([list, cols]) => {
    const load = (u) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
    const imgs = await Promise.all(list.map(load));
    const w = imgs[0].width / 2, h = imgs[0].height / 2, rows = Math.ceil(imgs.length / cols);
    const c = document.createElement('canvas'); c.width = w * cols; c.height = h * rows;
    const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    imgs.forEach((im, i) => g.drawImage(im, (i % cols) * w, Math.floor(i / cols) * h, w, h));
    return c.toDataURL('image/png');
  }, [files.map(f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64')), cols]);
  fs.writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
  await b.close();
}

(async () => {
  const a = process.argv.slice(2);
  if (a[0] === 'sheet') return sheet(a[1], +a[2], a.slice(3));
  const mode = a[0] === 'perf' ? 'perf' : 'shots';
  const [url, outDir, tiers = 'low,medium,high,ultra', w = '1600', h = '900'] = mode === 'perf' ? a.slice(1) : a;
  fs.mkdirSync(outDir, { recursive: true });
  await (mode === 'perf' ? perf : shots)(url, outDir, tiers.split(','), +w, +h);
})().catch(e => { console.error(e); process.exit(1); });

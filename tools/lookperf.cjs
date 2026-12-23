// Look-dev perf A/B: interleaved runs of two or more builds on each tier, in real time.
//   node tools/lookperf.cjs <out.json> <tiers> <runs> <label>=<url>[|<js after settle>] ... [--size=1600x900]
// Per run, tier and build (the builds' order alternates run to run): boot to title (ms, from navigation; shownMs: to the
// splash going, shownStall: the longest frame in the 2 s after it), GPU texture
// memory once the assets have settled and after a match (WebGL allocation hooks, MB), then at the title, three fixed
// views and a chase match: median CPU ms of the frame callback, median GPU ms (EXT_disjoint_timer_query_webgl2),
// draw calls, triangles and programs; last, the worst frames after a quality switch one tier down and back up.
// The machine is shared and its timings noisy: compare ranges across runs, not single numbers.
const { chromium } = require('playwright');
const fs = require('fs');

const LAUNCH = { headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--enable-gpu-rasterization'] };
const VIEWS = {
  aisle: { px: 13.9, py: 56.2, pz: 1.55, lx: 13.9, ly: 44, lz: 0.95, fov: 64 },
  dept: { px: 26.5, py: 26.2, pz: 5.4, lx: 12, ly: 10, lz: 0.6, fov: 60 },
  court: { px: 40, py: 40, pz: 3.4, lx: 33.3, ly: 28, lz: 5.6, fov: 60 },
};
const DOWN = { low: 'medium', medium: 'low', high: 'medium', ultra: 'high' };

function hooks() {
  // frame callback CPU and GPU time
  const raf = window.requestAnimationFrame.bind(window);
  const P = window.__perf = { frames: [], gpu: [], render: [], pending: [], ext: null, gl: null };
  window.requestAnimationFrame = (cb) => raf((t) => {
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
  // texture memory: bytes allocated per live texture object
  const G = WebGL2RenderingContext.prototype;
  const BPP = { 0x8058: 4, 0x8C43: 4, 0x881A: 8, 0x8814: 16, 0x8229: 1, 0x822B: 2, 0x81A5: 2, 0x81A6: 4, 0x88F0: 4, 0x8CAC: 4, 0x8051: 4, 0x8C41: 4, 0x822D: 2, 0x822F: 4, 0x822E: 4, 0x8230: 8, 0x8D62: 2, 0x8056: 2, 0x8057: 2, 0x1908: 4, 0x1907: 4, 0x8C3A: 4, 0x8C3D: 4 };
  const live = new Map(), bound = new Map(), lvl = new Map();
  let unit = 0x84C0;
  const oA = G.activeTexture; G.activeTexture = function (u) { unit = u; return oA.call(this, u); };
  const oB = G.bindTexture; G.bindTexture = function (t, tex) { bound.set(unit + ':' + t, tex); return oB.call(this, t, tex); };
  const cur = (t) => bound.get(unit + ':' + (t >= 0x8515 && t <= 0x851A ? 0x8513 : t));
  const oD = G.deleteTexture; G.deleteTexture = function (tex) { live.delete(tex); lvl.delete(tex); return oD.call(this, tex); };
  const oS2 = G.texStorage2D; G.texStorage2D = function (t, levels, fmt, w, h) {
    const tex = cur(t); let b = 0; for (let i = 0; i < levels; i++) b += Math.max(1, w >> i) * Math.max(1, h >> i) * (BPP[fmt] || 4);
    if (t === 0x8513) b *= 6; if (tex) live.set(tex, b); return oS2.apply(this, arguments);
  };
  const oS3 = G.texStorage3D; G.texStorage3D = function (t, levels, fmt, w, h, d) {
    const tex = cur(t); let b = 0; for (let i = 0; i < levels; i++) b += Math.max(1, w >> i) * Math.max(1, h >> i) * (t === 0x806F ? Math.max(1, d >> i) : d) * (BPP[fmt] || 4);
    if (tex) live.set(tex, b); return oS3.apply(this, arguments);
  };
  const oI2 = G.texImage2D; G.texImage2D = function (t, level, fmt) {
    const tex = cur(t); let w = 0, h = 0;
    if (arguments.length >= 8 && typeof arguments[3] === 'number') { w = arguments[3]; h = arguments[4]; }
    else { const src = arguments[arguments.length - 1]; if (src) { w = src.width || src.videoWidth || 0; h = src.height || src.videoHeight || 0; } }
    if (tex) { let m = lvl.get(tex); if (!m) lvl.set(tex, m = new Map()); m.set(t + ':' + level, w * h * (BPP[fmt] || 4)); let s = 0; for (const v of m.values()) s += v; live.set(tex, s); }
    return oI2.apply(this, arguments);
  };
  window.__texMB = () => { let s = 0; for (const b of live.values()) s += b; return +(s / 1048576).toFixed(1); };
  // when the boot splash starts to go (main.ts adds 'gone'), in page time
  window.__goneAt = 0;
  const watchSplash = () => {
    const s = document.getElementById('boot');
    if (s) new MutationObserver(() => { if (!window.__goneAt && s.classList.contains('gone')) window.__goneAt = performance.now(); }).observe(s, { attributes: true, attributeFilter: ['class'] });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchSplash); else watchSplash();
}

async function settle(p) {
  const t0 = Date.now();
  for (;;) {
    const s = await p.evaluate(() => { const st = window.__game.assets.stats(); return { g: st.groups, pending: st.active + st.queued }; });
    if ((['title', 'lazy'].every(k => s.g[k].done + s.g[k].failed >= s.g[k].files) && s.pending === 0) || Date.now() - t0 > 60000) break;
    await p.waitForTimeout(100);
  }
  await p.evaluate(() => { const st = window.__game.view.store; window.__envReady = false; const r = st && st.ready ? st.ready() : null; if (r) r.then(() => { window.__envReady = true; }); else window.__envReady = true; });
  const t1 = Date.now();
  while (!(await p.evaluate(() => window.__envReady)) && Date.now() - t1 < 30000) await p.waitForTimeout(50);
  await p.waitForTimeout(1500);
  return Date.now() - t0;
}

async function measure(p, setup, ms = 2500, arg = null) {
  if (setup) await p.evaluate(setup, arg);
  await p.waitForTimeout(700);
  await p.evaluate(() => { const P = window.__perf; P.frames.length = 0; P.gpu.length = 0; P.render.length = 0; });
  await p.waitForTimeout(ms);
  return p.evaluate(() => {
    const P = window.__perf, f = P.frames, med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
    const r = window.__game.view.renderer;
    return { cpu: +med(f.map(x => x.cpu)).toFixed(2), render: +med(P.render).toFixed(2), gpu: P.gpu.length ? +med(P.gpu).toFixed(2) : null, calls: r.info.render.calls, tris: r.info.render.triangles, programs: r.info.programs.length };
  });
}

async function one(b, url, js, tier, w, h) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  const errs = [];
  p.on('pageerror', e => errs.push('PAGEERROR: ' + e.message));
  await p.addInitScript((s) => { try { localStorage.setItem('aisle-riot.settings', s); } catch { /* storage off */ } }, JSON.stringify({ version: 5, quality: tier }));
  await p.addInitScript(hooks);
  const t0 = Date.now();
  await p.goto(url);
  await p.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 120000, polling: 20 });
  const r = { bootMs: Date.now() - t0, errors: errs };
  // the title as shown: page ms to the splash going, and the longest frame in the 2 s after (a build that compiles at
  // its first draw stalls there; one that holds the splash until its programs are compiled does not)
  await p.waitForFunction(() => window.__goneAt > 0, null, { timeout: 120000, polling: 20 });
  await p.waitForTimeout(2000);
  Object.assign(r, await p.evaluate(() => {
    const g = window.__goneAt, f = [g, ...window.__perf.frames.map(x => x.t).filter(t => t > g && t < g + 2000)];
    let w = 0; for (let i = 1; i < f.length; i++) w = Math.max(w, f[i] - f[i - 1]);
    return { shownMs: Math.round(g), shownStall: Math.round(w) };
  }));
  r.settleMs = await settle(p);
  // CPU time of View.render alone (the frame callback also steps the sim, audio and HUD)
  await p.evaluate(() => { const v = window.__game.view, o = v.render.bind(v), P = window.__perf; v.render = (...a) => { const t = performance.now(); try { return o(...a); } finally { P.render.push(performance.now() - t); } }; });
  if (js) await p.evaluate(js);
  r.texMB = await p.evaluate(() => window.__texMB());
  r.title = await measure(p, null);
  for (const [name, v] of Object.entries(VIEWS)) r[name] = await measure(p, (v) => { const view = window.__game.view; view.setMode('still'); Object.assign(view.still, v); }, 2500, v);
  r.chase = await measure(p, () => { const g = window.__game; g.input.requestLock = () => {}; g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); let n = 0; while (g.w.ms.phase !== 'play' && n++ < 4000) g.w.step(); g.view.interp.reset(g.w); g.autopilot(true); }, 3000);
  r.texMBMatch = await p.evaluate(() => window.__texMB());
  // a quality switch mid-match (what the watchdog does): worst frame intervals in the 3 s after it, counted from the
  // switch itself, and how long the picture stayed on the old tier's last frame while the new one compiled (heldMs;
  // builds that do not hold draw at once and stall instead)
  const sw = async (q) => {
    await p.evaluate(() => { window.__perf.frames.length = 0; });
    await p.evaluate((q) => {
      const g = window.__game, v = g.view, t0 = window.__sw0 = performance.now();
      window.__heldMs = 0;
      g.settings.quality = q; g.host.applySettings();
      if (v.settled) v.settled().then(() => { window.__heldMs = performance.now() - t0; });
    }, q);
    await p.waitForTimeout(3000);
    return p.evaluate(() => {
      const f = [window.__sw0, ...window.__perf.frames.map(x => x.t)], d = [];
      for (let i = 1; i < f.length; i++) d.push(f[i] - f[i - 1]);
      d.sort((a, b) => b - a);
      return { worst: d.slice(0, 3).map(x => +x.toFixed(1)), heldMs: Math.round(window.__heldMs) };
    });
  };
  r.switchDown = await sw(DOWN[tier]);
  r.switchUp = await sw(tier);
  await p.close();
  return r;
}

(async () => {
  const args = process.argv.slice(2), size = (args.find(a => a.startsWith('--size=')) || '--size=1600x900').slice(7).split('x').map(Number);
  const [out, tierList, runs, ...specs] = args.filter(a => !a.startsWith('--'));
  const builds = specs.map(s => { const i = s.indexOf('='), rest = s.slice(i + 1), j = rest.indexOf('|'); return { label: s.slice(0, i), url: j < 0 ? rest : rest.slice(0, j), js: j < 0 ? null : rest.slice(j + 1) }; });
  const tiers = tierList.split(','), res = [];
  const b = await chromium.launch(LAUNCH);
  for (let run = 0; run < +runs; run++) for (const tier of tiers) {
    const order = run % 2 ? [...builds].reverse() : builds;
    for (const bd of order) {
      const r = await one(b, bd.url, bd.js, tier, size[0], size[1]);
      res.push({ run, tier, build: bd.label, ...r });
      console.log(JSON.stringify({ run, tier, build: bd.label, bootMs: r.bootMs, shownMs: r.shownMs, shownStall: r.shownStall, texMB: r.texMB, texMBMatch: r.texMBMatch, title: r.title, aisle: r.aisle, dept: r.dept, court: r.court, chase: r.chase, switchDown: r.switchDown, switchUp: r.switchUp, errors: r.errors.length }));
      fs.writeFileSync(out, JSON.stringify(res, null, 1));
    }
  }
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

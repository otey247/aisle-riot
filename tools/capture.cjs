// GPU-accelerated scripted capture of the dev build.
//   node tools/capture.cjs <html-or-url> <outDir> [scenario=tour] [w=1600] [h=900]
//   node tools/capture.cjs compare <dirA> <dirB>        pixel + shader comparison of two parity runs
// Scenarios:
//   title   the title screen after the attract camera settles
//   tour    title + match start + chase + action shots (real time), fps and render stats
//   parity  deterministic frames for before/after comparisons: seeded Math.random, a virtual clock and a
//           held requestAnimationFrame, so every run renders exactly the same frames. Writes p*.png canvas
//           grabs (no DOM), shaders.json (every compiled program's source) and parity.json (hashes, stats).
// Serve builds that load assets/ over http (node tools/serve.mjs <dir> <port>); file:// blocks fetch.
// Environment: CAPTURE_SETTINGS='{"version":5,"quality":"ultra"}' seeds the saved settings before the page loads;
// CAPTURE_GL=swiftshader renders on the CPU rasterizer instead of the GPU.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const LAUNCH = process.env.CAPTURE_GL === 'swiftshader'
  ? { headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] }
  : { headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--enable-gpu-rasterization'] };
const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

// Installed before any page script runs (parity only).
function parityInit() {
  let s = 1234567;
  Math.random = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  // the match draws from a stream that boot, asset timing and title frames have not moved: re-seeded right before
  // startMatch, so two runs (or two builds) compare the same match even when loading took a different path
  window.__reseed = (v) => { s = v; };
  let vt = 1000, id = 0;
  const q = new Map();
  performance.now = () => vt;
  window.requestAnimationFrame = (cb) => { q.set(++id, cb); return id; };
  window.cancelAnimationFrame = (h) => { q.delete(h); };
  // run n animation frames, 1/60 s apart, on the virtual clock
  window.__step = (n = 1) => {
    for (let i = 0; i < n; i++) {
      vt += 1000 / 60;
      const list = [...q.values()]; q.clear();
      for (const cb of list) { try { cb(vt); } catch (e) { console.error('frame error: ' + ((e && e.stack) || e)); } }
    }
  };
  window.__parity = true;
}

async function compare(dirA, dirB) {
  const b = await chromium.launch({ headless: true });
  const p = await b.newPage();
  let same = 0, diff = 0, noise = 0;
  // a run that hit a settle limit may have grabbed a half-loaded store: its differences may be that, not the build
  for (const d of [dirA, dirB]) {
    const pj = path.join(d, 'parity.json'), t = fs.existsSync(pj) ? JSON.parse(fs.readFileSync(pj, 'utf8')).settleTimedOut : null;
    for (const w of t || []) console.warn(`WARNING: ${d} hit a settle limit: ${w}`);
  }
  for (const f of fs.readdirSync(dirA).filter(f => /^p.*\.png$/.test(f)).sort()) {
    const fb = path.join(dirB, f);
    if (!fs.existsSync(fb)) { console.log(f.padEnd(18), 'MISSING in B'); diff++; continue; }
    const A = fs.readFileSync(path.join(dirA, f)), B = fs.readFileSync(fb);
    if (A.equals(B)) { console.log(f.padEnd(18), 'identical'); same++; continue; }
    const r = await p.evaluate(async ([a, bb]) => {
      const load = (u) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
      const [ia, ib] = await Promise.all([load(a), load(bb)]);
      if (ia.width !== ib.width || ia.height !== ib.height) return { size: true };
      const c = document.createElement('canvas'); c.width = ia.width; c.height = ia.height;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(ia, 0, 0); const da = g.getImageData(0, 0, c.width, c.height);
      g.drawImage(ib, 0, 0); const db = g.getImageData(0, 0, c.width, c.height);
      const out = g.createImageData(c.width, c.height);
      let n = 0, max = 0;
      const tx = Math.ceil(c.width / 16), tiles = new Uint16Array(tx * Math.ceil(c.height / 16));
      for (let i = 0; i < da.data.length; i += 4) {
        const d = Math.max(Math.abs(da.data[i] - db.data[i]), Math.abs(da.data[i + 1] - db.data[i + 1]), Math.abs(da.data[i + 2] - db.data[i + 2]));
        if (d) { n++; if (d > max) max = d; const px = (i >> 2) % c.width, py = ((i >> 2) / c.width) | 0; tiles[(py >> 4) * tx + (px >> 4)]++; }
        const v = d ? Math.min(255, 60 + d * 8) : 0; out.data[i] = v; out.data[i + 1] = 0; out.data[i + 2] = 0; out.data[i + 3] = 255;
      }
      g.putImageData(out, 0, 0);
      let densest = 0; for (const t of tiles) if (t > densest) densest = t;
      return { n, max, densest, total: da.data.length / 4, png: c.toDataURL('image/png') };
    }, ['data:image/png;base64,' + A.toString('base64'), 'data:image/png;base64,' + B.toString('base64')]);
    if (r.size) { console.log(f.padEnd(18), 'DIFFERENT SIZE'); diff++; continue; }
    // the GPU path has run-to-run noise: single pixels off by one level, from a few dozen to ~0.1% of the frame,
    // scattered (no 16 px tile has held more than 6), flipping between runs of the same build. A real change, even a
    // one-level one, clusters on whatever it touched: an 8x8 patch already puts 64 in one tile
    const isNoise = r.max <= 1 && r.n / r.total < 2e-3 && r.densest <= 12;
    if (isNoise) noise++; else diff++;
    console.log(f.padEnd(18), `${isNoise ? 'noise  ' : 'DIFFERS'}: ${r.n} px (${(100 * r.n / r.total).toFixed(3)}%), max channel delta ${r.max}, densest 16 px tile ${r.densest}`);
    fs.writeFileSync(path.join(dirB, 'diff-' + f), Buffer.from(r.png.split(',')[1], 'base64'));
  }
  // shader programs: compare the multiset of (vertex, fragment) sources
  const sa = path.join(dirA, 'shaders.json'), sb = path.join(dirB, 'shaders.json');
  if (fs.existsSync(sa) && fs.existsSync(sb)) {
    const key = (x) => sha1(x.vs + '\u0000' + x.fs);
    const A = JSON.parse(fs.readFileSync(sa, 'utf8')), B = JSON.parse(fs.readFileSync(sb, 'utf8'));
    const ca = new Map(), cb = new Map();
    for (const x of A) ca.set(key(x), (ca.get(key(x)) || 0) + 1);
    for (const x of B) cb.set(key(x), (cb.get(key(x)) || 0) + 1);
    const onlyA = A.filter(x => !cb.has(key(x))), onlyB = B.filter(x => !ca.has(key(x)));
    console.log(`shaders: A ${A.length} programs, B ${B.length}; sources only in A: ${onlyA.length}, only in B: ${onlyB.length}`);
    for (const x of onlyA) console.log('  only A:', x.name, x.custom);
    for (const x of onlyB) console.log('  only B:', x.name, x.custom);
    if (onlyA.length || onlyB.length) diff++;
  }
  await b.close();
  console.log(diff ? `RESULT: ${diff} difference(s), ${same} identical, ${noise} within GPU noise`
    : noise ? `RESULT: ${same} frames identical, ${noise} within GPU noise (scattered single pixels, max 1 level)` : `RESULT: all ${same} frames pixel-identical`);
  process.exit(diff ? 2 : 0);
}

async function parity(p, outDir, errs) {
  const step = (n = 1) => p.evaluate((n) => window.__step(n), n);
  let k = 0;
  while (!(await p.evaluate(() => !!(window.__game && window.__game.state === 'title')))) {
    await step(1); await p.waitForTimeout(10);
    if (++k > 4000) throw new Error('the title screen never came up');
  }
  console.log('title after', k, 'boot frames');
  // Let every asset land before the first grab, without stepping the clock: the title and lazy groups load in real
  // time, so a grab taken while they arrive shows whichever packaging happened to be decoded (two runs of one build
  // differed there). Then frames only if the store still needs them to apply what landed.
  // A run that gives up waiting still captures, but says so and exits 3: a stalled group grabbed mid-load would
  // otherwise read as a parity difference between builds.
  const t0 = Date.now(), timedOut = [];
  for (;;) {
    const s = await p.evaluate(() => { const st = window.__game.assets.stats(), g = st.groups; return { pending: st.active + st.queued, done: ['title', 'lazy'].every(k => !g[k] || g[k].done + g[k].failed >= g[k].files), groups: JSON.stringify(g) }; });
    if (s.done && s.pending === 0) break;
    if (Date.now() - t0 > 60000) { timedOut.push(`assets: ${s.pending} pending after 60 s, groups ${s.groups}`); break; }
    await p.waitForTimeout(100);
  }
  await p.evaluate(() => { const st = window.__game.view.store; window.__envReady = false; const r = st && typeof st.ready === 'function' ? st.ready() : null; if (r) r.then(() => { window.__envReady = true; }); else window.__envReady = true; });
  let settleFrames = 0;
  for (const t1 = Date.now(); !(await p.evaluate(() => window.__envReady));) {
    if (Date.now() - t1 >= 30000) { timedOut.push(`store.ready() unresolved after 30 s (${settleFrames} frames stepped)`); break; }
    await p.waitForTimeout(250);
    if (!(await p.evaluate(() => window.__envReady))) { await step(1); settleFrames++; }
  }
  console.log('assets settled in', Date.now() - t0, 'ms,', settleFrames, 'frames stepped');
  for (const w of timedOut) console.warn('WARNING: settle limit reached, the grabs may show a half-loaded store: ' + w);
  if (timedOut.length) process.exitCode = 3;
  console.log('view', JSON.stringify(await p.evaluate(() => { const v = window.__game.view; return { quality: v.quality, setting: window.__game.settings.quality, gpu: v.gpu }; })));
  const out = { grabs: {}, settleTimedOut: timedOut };
  const grab = async (name) => {
    const r = await p.evaluate(() => {
      window.__step(1);
      const g = window.__game, r = g.view.renderer;
      return { url: r.domElement.toDataURL('image/png'), calls: r.info.render.calls, tris: r.info.render.triangles, q: g.view.quality, mode: g.view.mode };
    });
    const buf = Buffer.from(r.url.split(',')[1], 'base64');
    fs.writeFileSync(path.join(outDir, name + '.png'), buf);
    out.grabs[name] = { sha1: sha1(buf), calls: r.calls, tris: r.tris, quality: r.q, mode: r.mode };
    console.log('grab', name.padEnd(12), r.q.padEnd(7), r.mode.padEnd(6), 'calls', r.calls, 'tris', r.tris);
  };
  await step(40); await grab('p1-title');
  // the studio audience (instanced crowd vertex shader) from inside the Demo Court; the title shell leaves a still camera alone
  await p.evaluate(() => { const v = window.__game.view; v.setMode('still'); Object.assign(v.still, { px: 40, py: 40, pz: 3.4, lx: 33.3, ly: 28, lz: 5.6, fov: 60 }); });
  await step(12); await grab('p2-crowd');
  await p.evaluate(() => { const g = window.__game; g.input.requestLock = () => {}; if (window.__reseed) window.__reseed(7654321); g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); });
  await step(60); await grab('p3-intro');
  await p.evaluate(() => { const g = window.__game; let n = 0; while (g.w.ms.phase !== 'play' && n++ < 4000) g.w.step(); g.view.interp.reset(g.w); });
  await step(70); await grab('p4-chase');
  // cut-out: back the shopper up to a stocked bay and look out into the aisle, so the shelf sits between lens and shopper
  const bay = await p.evaluate(() => {
    const g = window.__game, w = g.w, s = w.shoppers[0];
    let best = null, bd = 1e9;
    for (const b of w.map.bays) { if (!b.items.length || (b.nx === 0 && b.ny === 0)) continue; const d = Math.hypot(b.x - s.x, b.y - s.y); if (d < bd) { bd = d; best = b; } }
    if (!best) return null;
    s.x = best.x + best.nx * 1.05; s.y = best.y + best.ny * 1.05; s.vx = 0; s.vy = 0;
    g.view.interp.reset(w);
    g.view.camYaw = Math.atan2(best.ny, best.nx) + 0.55; g.view.camPitch = 0.32;
    return best.kind;
  });
  console.log('cut-out bay:', bay);
  await step(40); await grab('p5-cutout');
  for (const q of ['medium', 'low']) {
    await p.evaluate((q) => { const g = window.__game; g.settings.quality = q; g.host.applySettings(); }, q);
    // a tier change holds the last frame while its programs compile (View.settled): the frames after it are the new tier's
    await p.evaluate(() => { const v = window.__game.view; return v.settled ? v.settled() : null; });
    await step(20); await grab('p6-' + q);
  }
  const progs = await p.evaluate(() => {
    const r = window.__game.view.renderer, gl = r.getContext();
    return r.info.programs.map(pr => ({ name: pr.name, custom: pr.cacheKey.split(',').pop(), vs: gl.getShaderSource(pr.vertexShader), fs: gl.getShaderSource(pr.fragmentShader) }));
  });
  progs.sort((a, b) => (a.name + a.custom + a.vs + a.fs < b.name + b.custom + b.vs + b.fs ? -1 : 1));
  fs.writeFileSync(path.join(outDir, 'shaders.json'), JSON.stringify(progs, null, 1));
  out.programs = progs.length;
  out.customKeys = [...new Set(progs.map(x => x.custom))].filter(Boolean).sort();
  out.errors = [...new Set(errs)];
  fs.writeFileSync(path.join(outDir, 'parity.json'), JSON.stringify(out, null, 1));
  console.log('programs', progs.length, 'custom keys', JSON.stringify(out.customKeys));
}

(async () => {
  if (process.argv[2] === 'compare') return compare(process.argv[3], process.argv[4]);
  const [html, outDir, scenario = 'tour', w = '1600', h = '900'] = process.argv.slice(2);
  fs.mkdirSync(outDir, { recursive: true });
  const b = await chromium.launch(LAUNCH);
  const p = await b.newPage({ viewport: { width: +w, height: +h } });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  p.on('pageerror', e => errs.push('PAGEERROR: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')));
  if (process.env.CAPTURE_SETTINGS) await p.addInitScript((s) => { try { localStorage.setItem('aisle-riot.settings', s); } catch { /* storage off */ } }, process.env.CAPTURE_SETTINGS);
  if (scenario === 'parity') await p.addInitScript(parityInit);
  await p.goto(/^https?:/.test(html) ? html : 'file:///' + path.resolve(html).replace(/\\/g, '/'));
  const gl = await p.evaluate(() => { const c = document.createElement('canvas').getContext('webgl2'); const d = c && c.getExtension('WEBGL_debug_renderer_info'); return d ? c.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'none'; });
  console.log('GL renderer:', gl);
  if (scenario === 'parity') {
    await parity(p, outDir, errs);
    if (errs.length) console.log('--- errors ---\n' + [...new Set(errs)].slice(0, 15).join('\n'));
    await b.close();
    return;
  }
  await p.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 120000 });
  console.log('view', JSON.stringify(await p.evaluate(() => { const v = window.__game.view; return { quality: v.quality, setting: window.__game.settings.quality, gpu: v.gpu }; })));
  const shot = async (n) => { await p.screenshot({ path: path.join(outDir, n + '.png') }); console.log('shot', n); };
  await p.waitForTimeout(2500); await shot('01-title');
  const assetInfo = await p.evaluate(() => { const a = window.__game.assets; return a && a.stats ? a.stats() : null; });
  if (assetInfo) console.log('assets', JSON.stringify(assetInfo));
  if (scenario === 'title') { if (errs.length) console.log('--- errors ---\n' + [...new Set(errs)].slice(0, 15).join('\n')); await b.close(); return; }
  await p.evaluate(() => { const g = window.__game; g.input.requestLock = () => {}; if (window.__reseed) window.__reseed(7654321); g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); });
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
  const info = await p.evaluate(() => { const g = window.__game; const r = g.view.renderer || (g.view.r); return r && r.info ? { calls: r.info.render.calls, tris: r.info.render.triangles, geos: r.info.memory.geometries, tex: r.info.memory.textures, quality: g.view.quality } : 'n/a'; });
  console.log('render info', JSON.stringify(info));
  if (errs.length) console.log('--- errors ---\n' + [...new Set(errs)].slice(0, 15).join('\n'));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

// Per-frame CPU of the UI layer (ui.frame + ui.event) in a running episode, for A/B checks of HUD changes.
// usage: node tools/fun-perf.cjs <urlA> <urlB> [mode=toyrun] [seconds=20] [rounds=2] [w=1280] [h=720]
// Runs A, B, A, B ... (interleaved: the machine is shared and timings drift), each in a fresh page: starts the
// episode, skips to play, turns on the autopilot, then times every ui.frame / ui.event call with performance.now().
// Prints mean / p50 / p95 / max per run in microseconds, plus the page's own frame time for context.
const { chromium } = require('playwright');
const [urlA, urlB, mode = 'toyrun', secs = '20', rounds = '2', W = '1280', H = '720'] = process.argv.slice(2);
if (!urlA || !urlB) { console.log('usage: node tools/fun-perf.cjs <urlA> <urlB> [mode] [seconds] [rounds] [w] [h]'); process.exit(1); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function one(browser, url, label) {
  const page = await browser.newPage({ viewport: { width: +W, height: +H } });
  // FUN_PROFILE: a saved profile JSON put in place before the page loads (e.g. a veteran, to compare without lessons)
  if (process.env.FUN_PROFILE) await page.addInitScript((p) => { try { localStorage.setItem('aisle-riot.profile', p); } catch { /* none */ } }, process.env.FUN_PROFILE);
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(url);
  await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 90000 });
  await sleep(1500);
  await page.evaluate((m) => window.__game.startMatch({ mode: m, minutes: 10, difficulty: 1 }), mode);
  await page.evaluate(() => { window.__game.input.requestLock = () => {}; });
  await page.waitForFunction(() => window.__game.w.ms.phase === 'play', null, { timeout: 60000 });
  await page.evaluate(() => window.__game.autopilot(true));
  await sleep(2000);
  await page.evaluate(() => {
    const ui = window.__game.ui, f0 = ui.frame.bind(ui), e0 = ui.event.bind(ui);
    const T = window.__perf = { frame: [], event: 0, events: 0, dt: [], last: 0 };
    ui.frame = (fi) => { const t = performance.now(); f0(fi); T.frame.push(performance.now() - t); if (T.last) T.dt.push(t - T.last); T.last = t; };
    ui.event = (ev, fi) => { const t = performance.now(); e0(ev, fi); T.event += performance.now() - t; T.events++; };
  });
  await sleep(+secs * 1000);
  const r = await page.evaluate(() => {
    const T = window.__perf, a = T.frame.slice().sort((x, y) => x - y), n = a.length;
    const q = (p) => a[Math.min(n - 1, Math.floor(p * n))];
    const d = T.dt.slice().sort((x, y) => x - y);
    return { n, mean: a.reduce((s, x) => s + x, 0) / n, p50: q(0.5), p95: q(0.95), max: a[n - 1], evMs: T.event, events: T.events, frameMs: d[Math.floor(d.length / 2)] };
  });
  await page.close();
  const us = (x) => (x * 1000).toFixed(0).padStart(5);
  console.log(`${label} frames=${r.n} ui.frame mean ${us(r.mean)} us  p50 ${us(r.p50)}  p95 ${us(r.p95)}  max ${us(r.max)}  | events ${r.events} total ${(r.evMs).toFixed(1)} ms | page frame p50 ${r.frameMs.toFixed(1)} ms | errors ${errors.length}`);
  return r;
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--enable-gpu-rasterization'] });
  try {
    for (let i = 0; i < +rounds; i++) { await one(browser, urlA, `A#${i + 1}`); await one(browser, urlB, `B#${i + 1}`); }
  } finally { await browser.close(); }
})();

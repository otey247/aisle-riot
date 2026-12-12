// Per-frame CPU of the UI layer (ui.frame + ui.event) in a running episode, for A/B checks of HUD changes.
// usage: node tools/fun-perf.cjs <urlA> <urlB> [mode=toyrun] [seconds=20] [rounds=2] [cond=idle] [w=1280] [h=720]
//   cond  idle  the player stands at the start (nothing they do changes from run to run)
//         auto  the sim autopilot drives the player (more of the HUD moves; the bots answer to it)
//   env   FUN_SEED     the episode's seed (default 424242; Math.random is stubbed around startMatch)
//         FUN_PROFILE  'new' (practice done, no episodes: the coach's lesson cards are up), 'veteran' (five episodes,
//                      a win in each show: no cards), or a saved profile JSON; default 'new'
// Runs A B B A, A B B A ... (interleaved: the machine is shared and timings drift), each in a fresh page with the
// same seed and profile: starts the episode, steps it to the horn in place, waits two seconds, then times every
// ui.frame / ui.event call with performance.now(). Prints mean / p50 / p95 / max per run in microseconds, the page's
// own frame time, how much of the window a lesson card was up, then the per-build ranges.
const { chromium } = require('playwright');
const [urlA, urlB, mode = 'toyrun', secs = '20', rounds = '2', cond = 'idle', W = '1280', H = '720'] = process.argv.slice(2);
if (!urlA || !urlB || !['idle', 'auto'].includes(cond)) { console.log('usage: node tools/fun-perf.cjs <urlA> <urlB> [mode] [seconds] [rounds] [idle|auto] [w] [h]'); process.exit(1); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const SEED = +(process.env.FUN_SEED || 424242);
const PROFILES = {
  new: { version: 1, xp: 300, matches: 0, wins: 0, bestToyRun: 0, bestPlace: 0, stamps: ['graduate'], outfit: 'outfit-floor', decal: 'decal-plain', practiceDone: true, seenHints: [] },
  veteran: { version: 1, xp: 1500, matches: 5, wins: 2, bestToyRun: 20, bestPlace: 1, stamps: ['graduate', 'first-win', 'last-standing'], outfit: 'outfit-floor', decal: 'decal-plain', practiceDone: true, seenHints: [] },
};
const PROFILE = JSON.stringify(PROFILES[process.env.FUN_PROFILE || 'new'] ?? JSON.parse(process.env.FUN_PROFILE));

async function one(browser, url, label) {
  const page = await browser.newPage({ viewport: { width: +W, height: +H } });
  await page.addInitScript((p) => { try { localStorage.setItem('aisle-riot.profile', p); } catch { /* none */ } }, PROFILE);
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(url);
  await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 90000 });
  await sleep(1500);
  await page.evaluate(([m, seed, auto]) => {
    const g = window.__game, r = Math.random; Math.random = () => seed / 1e9;
    try { g.startMatch({ mode: m, minutes: 10, difficulty: 1 }); } finally { Math.random = r; }
    g.input.requestLock = () => {};
    let n = 0; while (g.w.ms.phase !== 'play' && n++ < 4000) g.w.step();
    g.view.interp.reset(g.w);
    if (auto) g.autopilot(true);
  }, [mode, SEED, cond === 'auto']);
  await sleep(2000);
  await page.evaluate(() => {
    const ui = window.__game.ui, f0 = ui.frame.bind(ui), e0 = ui.event.bind(ui);
    const T = window.__perf = { frame: [], event: 0, events: 0, dt: [], last: 0, card: 0 };
    const c = document.querySelector('.tut.coach');
    ui.frame = (fi) => { const t = performance.now(); f0(fi); T.frame.push(performance.now() - t); if (T.last) T.dt.push(t - T.last); T.last = t; if (c && !c.classList.contains('off')) T.card++; };
    ui.event = (ev, fi) => { const t = performance.now(); e0(ev, fi); T.event += performance.now() - t; T.events++; };
  });
  await sleep(+secs * 1000);
  const r = await page.evaluate(() => {
    const T = window.__perf, a = T.frame.slice().sort((x, y) => x - y), n = a.length;
    const q = (p) => a[Math.min(n - 1, Math.floor(p * n))];
    const d = T.dt.slice().sort((x, y) => x - y);
    return { n, mean: a.reduce((s, x) => s + x, 0) / n, p50: q(0.5), p95: q(0.95), max: a[n - 1], evMs: T.event, events: T.events, frameMs: d[Math.floor(d.length / 2)], card: T.card / n, simT: window.__game.w.time };
  });
  await page.close();
  const us = (x) => (x * 1000).toFixed(0).padStart(5);
  console.log(`${label} frames=${r.n} ui.frame mean ${us(r.mean)} us  p50 ${us(r.p50)}  p95 ${us(r.p95)}  max ${us(r.max)}  | events ${r.events} total ${(r.evMs).toFixed(1)} ms | page frame p50 ${r.frameMs.toFixed(1)} ms | card up ${(r.card * 100).toFixed(0)}% | errors ${errors.length}`);
  return r;
}

(async () => {
  console.log(`seed ${SEED} · ${mode} · ${cond} · profile ${process.env.FUN_PROFILE || 'new'} · ${secs} s windows · ${W}x${H}`);
  const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--enable-gpu-rasterization'] });
  const runs = { A: [], B: [] };
  try {
    for (let i = 0; i < +rounds; i++) {
      for (const k of i % 2 ? ['B', 'A', 'A', 'B'] : ['A', 'B', 'B', 'A']) runs[k].push(await one(browser, k === 'A' ? urlA : urlB, `${k}#${runs[k].length + 1}`));
    }
  } finally { await browser.close(); }
  const span = (k, f, d = 0) => { const v = runs[k].map(f); return `${Math.min(...v).toFixed(d)}..${Math.max(...v).toFixed(d)}`; };
  for (const k of ['A', 'B']) console.log(`${k}: ui.frame mean ${span(k, (r) => r.mean * 1000)} us · p95 ${span(k, (r) => r.p95 * 1000)} us · page frame p50 ${span(k, (r) => r.frameMs, 1)} ms · card up ${span(k, (r) => r.card * 100)}%`);
})();

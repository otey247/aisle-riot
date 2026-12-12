// Fun-track checks of the centre banners, the floor coach, the one-minute call, the lead calls and the Last Shopper
// skip, scripted against the dev build (window.__game) on the GPU path. Each check prints PASS / FAIL lines and
// writes <outDir>/<check>.json plus screenshots; run the same check on a baseline build for a before/after.
//   node tools/fun-checks.cjs <url> <outDir> <check> [w=1280] [h=720]
// Checks:
//   banner    the opening countdown, GO!, FINAL MINUTE and the last-ten count: the centre banner's opacity every
//             frame, as the spans it stays above 0.99 / 0.5 / 0.15
//   lessons   a hit landed in a Toy Run leaves the Last Shopper card for the Last Shopper; GET OUT BEFORE IT SHUTS
//             takes the card in a department under a closing warning and clears on stepping out before it shuts
//             (and not when the player is still inside at the close)
//   cardtime  a card nobody acts on steps away after 45 s, comes back once in the next episode, then counts as read;
//             a full cart passes over the push lesson
//   rebind    the lesson card's key chips follow a rebound key
//   skip      the Last Shopper skip: a hold carried through the knockout does nothing, nor one pressed as it lands;
//             a fresh hold skips, paced to a few seconds with the floor counted down on the pill; a press stops it;
//             HOLDS LATCH arms on a press and a second press cancels; results match an unskipped run
//   tie       the one-minute call (FINAL MINUTE line and alert) on a tie, a sole lead, a small and a large gap
//   spectate  no interact prompt for the shopper being watched
//   lineup    the practice receipt's FIRST EPISODE, by keyboard and by a scripted pad: tonight's contestants with
//             ROLL TAPE focused, then the episode; BACK from the sheet leaves the title on START TOY RUN
//   leadcalls (5+ minutes) a Toy Run on autopilot: every lead call on the alert line with the player's place and gap
//             (FUN_MINUTES=10 for a ten-minute episode, FUN_SEED for another seed; default 8080)
//   veteran   three episodes make a veteran of the show they were in: a first Last Shopper after three Toy Runs
//             still gets its cards (and the other way round), each at most once; a seasoned profile gets none
//   leadwindow  a lead change that goes unsaid does not restart the 25 s between rival lead calls
//   buzzerstamp the practice aisle's STEP CLEAR stamp shows for a cleared step, but not across the BUZZER! banner
//   finalcard the lesson card steps aside while FINAL MINUTE is up and comes back after it
//   ffcalm    the fast-forward's picture as the screen shows it: a held time-lapse that changes a few times a
//             second at most (not at all with Reduce Motion), against normal spectating
//   winface   the Last Shopper ending shows the winner's face: seconds of the first five after the buzzer with the
//             lens in front of the winner, behind them, and blocked, skipped and unskipped (FUN_SEEDS)
//   endcut    the ending camera: a far winner is cut to, a near one moved to, and a skipped Last Shopper cuts
//             straight to the winner
// Test-only pokes at the world (teleports, composure top-ups, synthetic standings) are marked where they happen.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const [url, outDir, check, W = '1280', H = '720'] = process.argv.slice(2);
if (!url || !outDir || !check) { console.log('usage: node tools/fun-checks.cjs <url> <outDir> <check> [w] [h]'); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ARGS = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--enable-gpu-rasterization'];
// a new player: practice done, no episodes yet
const NEW = { version: 1, xp: 300, matches: 0, wins: 0, bestToyRun: 0, bestPlace: 0, stamps: ['graduate'], outfit: 'outfit-floor', decal: 'decal-plain', practiceDone: true, seenHints: [] };
let browser;
const out = { check, url, results: [], notes: [], console: [] };
function ok(cond, label, detail = '') { out.results.push({ ok: !!cond, label, detail }); console.log(`${cond ? 'PASS' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`); }
function note(s) { out.notes.push(s); console.log('  ' + s); }

async function open({ profile = NEW, settings = null, pad = false } = {}) {
  const page = await browser.newPage({ viewport: { width: +W, height: +H } });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') out.console.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => out.console.push(`[pageerror] ${e}`));
  await page.addInitScript(([p, s, pad]) => {
    if (pad) {
      // a scripted standard pad (as tools/pad-test.cjs)
      const mk = (index) => ({ id: 'Scripted Pad ' + index, index, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), vibrationActuator: { playEffect: () => Promise.resolve('complete') } });
      window.__pads = [mk(0), null, null, null]; window.__pad = window.__pads[0];
      navigator.getGamepads = () => window.__pads;
    }
    if (sessionStorage.getItem('fun-checks')) return;
    sessionStorage.setItem('fun-checks', '1');
    if (p) localStorage.setItem('aisle-riot.profile', p); else localStorage.removeItem('aisle-riot.profile');
    if (s) localStorage.setItem('aisle-riot.settings', s);
  }, [profile ? JSON.stringify(profile) : null, settings ? JSON.stringify(settings) : null, pad]);
  await page.goto(url);
  await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 180000 });
  await sleep(1500);
  return page;
}
const shot = (page, name) => page.screenshot({ path: path.join(outDir, name + '.png') });
// a seeded episode (Math.random stubbed around startMatch), pointer lock off, optionally run to the horn in place
const start = (page, mode, seed, { minutes = 5, toPlay = true, auto = false } = {}) => page.evaluate(([mode, seed, minutes, toPlay, auto]) => {
  const g = window.__game, r = Math.random; Math.random = () => seed / 1e9;
  try { g.startMatch({ mode, minutes, difficulty: 1 }); } finally { Math.random = r; }
  g.input.requestLock = () => {};
  if (auto) g.autopilot(true);
  if (toPlay) { let n = 0; while (g.w.ms.phase !== 'play' && n++ < 4000) g.w.step(); g.view.interp.reset(g.w); }
}, [mode, seed, minutes, toPlay, auto]);
const card = (page) => page.evaluate(() => {
  const c = document.querySelector('.tut.coach');
  return c && !c.classList.contains('off') ? { text: c.innerText.replace(/\s+/g, ' ').trim(), keys: [...c.querySelectorAll('.key')].map((k) => k.textContent), clear: c.classList.contains('is-clear') } : null;
});
const hints = (page) => page.evaluate(() => window.__game.host.profile.seenHints.slice());
const simTime = (page) => page.evaluate(() => window.__game.w.time);
// run the sim in place (test-only), topping the player's composure up so an idle player is not knocked out of a
// Last Shopper Standing on the way
const stepTo = (page, t, keepAlive = true) => page.evaluate(([t, keepAlive]) => {
  const g = window.__game, w = g.w, s = w.shoppers[g.me]; let n = 0;
  while (w.time < t && w.ms.phase === 'play' && n++ < 60 * 900) { w.step(); if (keepAlive && s.comp < 60) s.comp = 100; }
  g.view.interp.reset(w);
  return w.time;
}, [t, keepAlive]);
// a point on a marked aisle (open floor) inside a department, nearest the department's centre
const aislePoint = (page, d) => page.evaluate((d) => {
  const w = window.__game.w, D = 28, cx = (d % 3 + 0.5) * D, cy = (((d / 3) | 0) + 0.5) * D;
  let best = null, bd = 1e9;
  for (const b of w.map.lanes) {
    const mx = (b.x0 + b.x1) / 2, my = (b.y0 + b.y1) / 2, horiz = b.x1 - b.x0 > b.y1 - b.y0;
    for (let k = 0; k <= 40; k++) {
      const x = horiz ? b.x0 + (b.x1 - b.x0) * k / 40 : mx, y = horiz ? my : b.y0 + (b.y1 - b.y0) * k / 40;
      const dd = (x < D ? 0 : x < 2 * D ? 1 : 2) + 3 * (y < D ? 0 : y < 2 * D ? 1 : 2);
      if (dd !== d || x < 2 || y < 2 || x > 82 || y > 82) continue;
      const e = Math.hypot(x - cx, y - cy); if (e < bd) { bd = e; best = { x, y }; }
    }
  }
  return best;
}, d);
// test-only: put the player at a point and let the world see it
const teleport = (page, p) => page.evaluate((p) => {
  const g = window.__game, w = g.w, s = w.shoppers[g.me];
  s.x = p.x; s.y = p.y; s.vx = 0; s.vy = 0; w.step(); g.view.interp.reset(w); g.view.snapBehind(s.yaw);
  return { dept: s.dept, state: s.state };
}, p);
const results = (page) => page.evaluate(() => {
  const w = window.__game.w;
  return { tick: w.tick, time: +w.time.toFixed(3), winners: w.ms.winners.slice(), shoppers: w.shoppers.map((s) => [s.id, s.place, s.outAt === undefined ? -1 : +(+s.outAt).toFixed(3), s.score, s.stat.kos]) };
});

// ---------------------------------------------------------------------------------------------------------------
async function banner() {
  const page = await open({ profile: { ...NEW, matches: 1 } });
  await page.evaluate(() => {
    const R = window.__bn = { on: false, s: [] };
    const tick = () => { requestAnimationFrame(tick); if (!R.on) return; const b = document.querySelector('.big'); if (!b) return; R.s.push({ t: performance.now(), o: +getComputedStyle(b).opacity, n: b.querySelector('.big-n').textContent, sub: b.querySelector('.big-s').textContent }); };
    requestAnimationFrame(tick);
  });
  await start(page, 'toyrun', 313370000, { toPlay: false, auto: true });
  await page.waitForFunction(() => window.__game.w.ms.phase === 'countdown', null, { timeout: 60000, polling: 'raf' });
  await page.evaluate(() => { window.__bn.on = true; });
  await page.waitForFunction(() => window.__game.w.ms.phase === 'play', null, { timeout: 30000, polling: 'raf' });
  const tGo = Date.now();
  for (const ms of [150, 500, 900, 1250]) { const d = ms - (Date.now() - tGo); if (d > 0) await sleep(d); await shot(page, `banner-go-${ms}ms`); }
  await sleep(1200);
  // the one-minute call
  const dur = await page.evaluate(() => window.__game.w.ms.duration);
  await stepTo(page, dur - 63, false);
  await page.waitForFunction(() => window.__game.w.ms.duration - window.__game.w.time <= 60, null, { timeout: 30000, polling: 'raf' });
  const tF = Date.now();
  for (const ms of [150, 600, 1100, 1600, 2000]) { const d = ms - (Date.now() - tF); if (d > 0) await sleep(d); await shot(page, `banner-final-${ms}ms`); }
  await sleep(1000);
  // the last ten seconds
  await stepTo(page, dur - 11.5, false);
  await page.waitForFunction(() => window.__game.w.ms.duration - window.__game.w.time <= 10, null, { timeout: 30000, polling: 'raf' });
  await sleep(250); await shot(page, 'banner-count-end');
  await sleep(3200);
  const s = await page.evaluate(() => { window.__bn.on = false; return window.__bn.s; });
  // split the samples into one run per banner
  const runs = []; let cur = null;
  for (const x of s) { if (!cur || cur.n !== x.n || x.t - cur.last > 400) { cur = { n: x.n, sub: x.sub, s: [] }; runs.push(cur); } cur.s.push(x); cur.last = x.t; }
  const spans = [];
  for (const r of runs) {
    const vis = r.s.filter((x) => x.o > 0.02); if (!vis.length) continue;
    const t0 = vis[0].t, span = (th) => { const a = r.s.filter((x) => x.o >= th); return a.length ? Math.round(a[a.length - 1].t - a[0].t) : 0; };
    const sub = (r.s.find((x) => x.o > 0.5) || r.s[0]).sub;
    spans.push({ n: r.n, sub, full: span(0.99), half: span(0.5), faint: span(0.15), from: Math.round(r.s.filter((x) => x.o >= 0.99)[0]?.t - t0 || 0) });
  }
  for (const x of spans) note(`"${x.n}"${x.sub ? ' / ' + x.sub : ''}: opacity>=0.99 for ${x.full} ms (from ${x.from} ms), >=0.5 for ${x.half} ms, >=0.15 for ${x.faint} ms`);
  const go = spans.find((x) => x.n === 'GO!'), fin = spans.find((x) => x.n === 'FINAL MINUTE'), cd = spans.filter((x) => /^\d+$/.test(x.n) && !x.sub);
  ok(go && go.full >= 700, 'GO! is up at full strength for at least 0.7 s', go ? `${go.full} ms` : 'not seen');
  ok(fin && fin.full >= 1400, 'FINAL MINUTE is up at full strength for at least 1.4 s', fin ? `${fin.full} ms` : 'not seen');
  ok(cd.length >= 2 && cd.every((x) => x.half <= 650), 'the last-ten count stays a beat (under 0.65 s above half strength)', cd.map((x) => x.half).join(', '));
  out.spans = spans;
  await page.close();
}

// ---------------------------------------------------------------------------------------------------------------
async function lessons() {
  // 1. a jab landed in a Toy Run
  let page = await open();
  await page.evaluate(() => { const g = window.__game, ue = g.ui.event.bind(g.ui); window.__hits = 0; g.ui.event = (e, f) => { if ((e.type === 'jabHit' || e.type === 'chargeHit' || e.type === 'tackleHit') && e.a === g.me) window.__hits++; return ue(e, f); }; });
  await start(page, 'toyrun', 4242);
  await sleep(1200);
  let hits = 0;
  for (let k = 0; k < 14 && !hits; k++) {
    // test-only: the rival stands still right in front of the player
    await page.evaluate(() => { const g = window.__game, s = g.w.shoppers[g.me], t = g.w.shoppers[1]; const a = g.view.camYaw; t.x = s.x + Math.cos(a) * 1.0; t.y = s.y + Math.sin(a) * 1.0; t.z = s.z; t.vx = t.vy = 0; t.bot = false; t.state = 'foot'; t.cmd = g.emptyCmd(); g.view.interp.reset(g.w); s.yaw = a; });
    await page.mouse.move(+W / 2, +H / 2); await page.mouse.down(); await sleep(90); await page.mouse.up(); await sleep(450);
    hits = await page.evaluate(() => window.__hits);
  }
  const h1 = await hints(page);
  ok(hits > 0, 'a jab landed in the Toy Run', `${hits} hit(s)`);
  ok(!h1.includes('ob-last'), 'the Toy Run hit leaves the Last Shopper card unlearned', JSON.stringify(h1));
  await shot(page, 'lessons-1-toyrun-jab');
  await start(page, 'lss', 777);
  await sleep(1200);
  const c1 = await card(page);
  ok(c1 && /LAST ONE STANDING/.test(c1.text), 'the first Last Shopper Standing shows LAST ONE STANDING', c1 ? c1.text.slice(0, 80) : 'no card');
  await shot(page, 'lessons-2-first-lss-card');
  // 2. a department under a closing warning (the first pair is warned 30 s before it shuts at 3:00)
  const pair = await page.evaluate(() => window.__game.w.ms.closures[0].depts.slice());
  await stepTo(page, 152);
  const inside = await aislePoint(page, pair[0]);
  const safeDept = await page.evaluate((pair) => { const w = window.__game.w; for (const d of [4, 1, 3, 5, 7, 0, 2, 6, 8]) if (!pair.includes(d) && !(w.warn[d] > 0) && !w.closed[d]) return d; return -1; }, pair);
  const safe = await aislePoint(page, safeDept);
  let r = await teleport(page, inside);
  await sleep(700);
  const c2 = await card(page);
  note(`warned pair ${pair}; player teleported to dept ${r.dept} (${r.state}); safe dept ${safeDept}`);
  ok(c2 && /GET OUT BEFORE IT SHUTS/.test(c2.text), 'inside a warned department the card is GET OUT BEFORE IT SHUTS, ahead of the rules card', c2 ? c2.text.slice(0, 80) : 'no card');
  await shot(page, 'lessons-3-warned-dept-card');
  r = await teleport(page, safe);
  await sleep(350);
  const c3 = await card(page), h2 = await hints(page);
  await shot(page, 'lessons-4-stepped-out-stamp');
  ok(h2.includes('ob-close'), 'stepping out onto open floor before it shuts learns it', JSON.stringify(h2));
  ok(c3 && c3.clear, 'the card shows the clear stamp as it goes', c3 ? c3.text.slice(0, 60) : 'no card');
  await sleep(1800);
  const c4 = await card(page);
  ok(c4 && /LAST ONE STANDING/.test(c4.text), 'then the rules card comes back', c4 ? c4.text.slice(0, 60) : 'no card');
  await page.close();
  // 3. still inside when the shutters drop: not learned
  page = await open();
  await start(page, 'lss', 778);
  const pair2 = await page.evaluate(() => window.__game.w.ms.closures[0].depts.slice());
  await stepTo(page, 152);
  await teleport(page, await aislePoint(page, pair2[1]));
  await sleep(500);
  await stepTo(page, 182);
  await sleep(300);
  await shot(page, 'lessons-5-caught-inside');
  const safe2 = await aislePoint(page, await page.evaluate((pair) => { const w = window.__game.w; for (const d of [4, 1, 3, 5, 7]) if (!pair.includes(d) && !(w.warn[d] > 0) && !w.closed[d]) return d; return -1; }, pair2));
  await teleport(page, safe2);
  await sleep(500);
  const h3 = await hints(page);
  ok(!h3.includes('ob-close'), 'still inside at the close and out afterwards: not learned', JSON.stringify(h3));
  await page.close();
}

// ---------------------------------------------------------------------------------------------------------------
async function cardtime() {
  // sweep and load already learned: PUSH IT TO THE SHELVES is the card from the horn; the player stands still
  const page = await open({ profile: { ...NEW, seenHints: ['ob-sweep', 'ob-load'] } });
  const seq = [];
  for (let ep = 1; ep <= 3; ep++) {
    await start(page, 'toyrun', 5000 + ep);
    const t0 = Date.now(), on = {}; let last = null, pushGone = -1, prev = t0;
    while (Date.now() - t0 < (ep < 3 ? 56000 : 12000)) {
      const c = await card(page), now = Date.now();
      const id = !c ? '' : /PUSH IT/i.test(c.text) ? 'push' : /TAKE THEIRS/i.test(c.text) ? 'steal' : c.text.slice(0, 32);
      if (c) on[id] = (on[id] || 0) + (now - prev) / 1000;
      prev = now;
      if (last && /PUSH IT/.test(last) && !(c && /PUSH IT/.test(c.text)) && pushGone < 0) pushGone = (Date.now() - t0) / 1000;
      last = c ? c.text : null;
      if (ep === 1 && !on.shot20 && now - t0 > 20000) { on.shot20 = 1; await shot(page, 'cardtime-ep1-20s'); }
      if (ep === 1 && !on.shot50 && now - t0 > 50000) { on.shot50 = 1; await shot(page, 'cardtime-ep1-50s'); }
      await sleep(250);
    }
    const h = await hints(page);
    const pushOn = on.push || 0; delete on.shot20; delete on.shot50;
    seq.push({ ep, pushOn, pushGone, cards: on, hints: h });
    for (const k in on) on[k] = +on[k].toFixed(1);
    note(`episode ${ep}: PUSH IT on screen ${pushOn.toFixed(1)} s${pushGone > 0 ? `, gone at ${pushGone.toFixed(1)} s` : ''}; cards ${JSON.stringify(on)}; seenHints ${JSON.stringify(h)}`);
  }
  ok(seq[0].pushOn >= 40 && seq[0].pushOn <= 50 && seq[0].hints.includes('ob-push~1') && !seq[0].hints.includes('ob-push'), 'episode 1: the push card steps away after about 45 s and is marked shown once', `${seq[0].pushOn.toFixed(1)} s`);
  ok(seq[1].pushOn >= 40 && seq[1].pushOn <= 50 && seq[1].hints.includes('ob-push'), 'episode 2: it comes back once, steps away again and counts as read', `${seq[1].pushOn.toFixed(1)} s`);
  ok(seq[2].pushOn === 0, 'episode 3: no push card', `${seq[2].pushOn.toFixed(1)} s`);
  out.seq = seq;
  // a full cart: the push lesson is passed over (test-only: the cart reports itself full)
  await page.evaluate(() => { const p = window.__game.host.profile; p.seenHints = p.seenHints.filter((h) => !h.startsWith('ob-push')); });
  await start(page, 'toyrun', 5100);
  await sleep(800);
  const before = await card(page);
  await page.evaluate(() => { const g = window.__game, w = g.w, c = w.carts[w.shoppers[g.me].cartId], b0 = w.bulkOf.bind(w); window.__bulk0 = b0; w.bulkOf = (ids) => (ids === c.items ? 16 : b0(ids)); });
  await sleep(600);
  const full = await card(page);
  await shot(page, 'cardtime-cart-full');
  await page.evaluate(() => { window.__game.w.bulkOf = window.__bulk0; });
  await sleep(600);
  const again = await card(page);
  ok(before && /PUSH IT/.test(before.text) && !(full && /PUSH IT/.test(full.text)) && again && /PUSH IT/.test(again.text), 'a full cart passes over the push card, which returns when there is room', `${before && before.text.slice(30, 60)} | ${full ? full.text.slice(30, 60) : 'no card'} | ${again && again.text.slice(30, 60)}`);
  await page.close();
}

// ---------------------------------------------------------------------------------------------------------------
async function rebind() {
  const page = await open();
  await start(page, 'lss', 779);
  await sleep(900);
  const c1 = await card(page);
  await page.evaluate(() => { const g = window.__game; g.settings.keys.taunt = ['KeyG']; g.settings.keys.brace = ['KeyC']; g.host.applySettings(); });
  await sleep(500);
  const c2 = await card(page);
  await shot(page, 'rebind-card');
  note(`before: ${c1 && c1.keys.join(' ')} · after rebinding taunt to G and guard to C: ${c2 && c2.keys.join(' ')}`);
  ok(c1 && c2 && c2.keys.includes('G') && c2.keys.includes('C') && !c2.keys.includes('T'), 'the card shows the rebound keys', c2 ? c2.text.slice(0, 120) : 'no card');
  await page.close();
}

// ---------------------------------------------------------------------------------------------------------------
async function skip() {
  const seed = 777;
  const pill = (page) => page.evaluate(() => { const e = document.querySelector('.spec-h'); return e ? { text: e.innerText.replace(/\s+/g, ' ').trim(), arming: e.classList.contains('arming'), fill: e.style.getPropertyValue('--p') } : null; });
  const prompt = (page) => page.evaluate(() => { const p = document.querySelector('.ar-ui .prompt'); return !!p && !p.classList.contains('off'); });
  // on the sim autopilot from the horn; run in place until the player is out, then wait `settle` ms (by default
  // past the 1.5 s after the knockout in which a press does not count yet)
  async function toOut(page, holdE = false, settle = 1900) {
    await start(page, 'lss', seed, { auto: true });
    if (holdE) { await page.keyboard.down('KeyE'); await sleep(300); }
    const o = await page.evaluate(() => { const g = window.__game, w = g.w, s = w.shoppers[g.me]; let i = 0; while (s.state !== 'out' && w.ms.phase === 'play' && i < 60 * 900) { w.step(); i++; } g.view.interp.reset(w); return { t: w.time, st: s.state, alive: w.shoppers.filter((x) => x.state !== 'out').length }; });
    await sleep(settle);
    return o;
  }
  // sim seconds gained over `ms` of real time
  async function rate(page, ms) { const a = await simTime(page); await sleep(ms); const b = await simTime(page); return b - a; }
  const toEnd = (page) => page.evaluate(() => { const w = window.__game.w; let i = 0; while (w.ms.phase === 'play' && i < 60 * 1200) { w.step(); i++; } });
  const res = {};
  // no skip: the reference results
  let page = await open();
  let o = await toOut(page);
  note(`seed ${seed}: the player is out at sim ${o.t.toFixed(1)} s with ${o.alive} still in`);
  await toEnd(page); await sleep(400);
  res.none = await results(page);
  await page.close();
  // 1. interact held through the knockout (mid-sweep), never pressed again
  page = await open();
  o = await toOut(page, true);
  const r1 = await rate(page, 3500);
  const p1 = await pill(page);
  await shot(page, 'skip-1-held-through-knockout');
  await page.keyboard.up('KeyE');
  ok(r1 < 6, 'a hold carried through the knockout does not start a skip', `${r1.toFixed(1)} sim s in 3.5 s real; pill "${p1 && p1.text}"`);
  await page.close();
  // 1b. a press made as the knockout lands (the sweep it broke, pressed again by reflex) and held
  page = await open();
  o = await toOut(page, false, 250);
  const p1b0 = await pill(page);
  await page.keyboard.down('KeyE');
  const r1b = await rate(page, 3500);
  const p1b1 = await pill(page);
  await shot(page, 'skip-1b-pressed-at-the-knockout');
  await page.keyboard.up('KeyE');
  ok(r1b < 6, 'a press in the first moments after the knockout, held, does not start a skip', `${r1b.toFixed(1)} sim s in 3.5 s real`);
  ok(p1b0 && !p1b0.text && p1b1 && /SKIP TO THE BUZZER/.test(p1b1.text), 'the pill offers the skip only once a press counts', `"${p1b0 && p1b0.text}" then "${p1b1 && p1b1.text}"`);
  await page.close();
  // 2. a fresh hold after the knockout
  page = await open();
  o = await toOut(page);
  await sleep(800);
  const idle = await pill(page), pr = await prompt(page);
  await shot(page, 'skip-2a-spectate-hint');
  ok(idle && /HOLD · SKIP TO THE BUZZER/.test(idle.text), 'the spectate pill offers HOLD · SKIP TO THE BUZZER', idle && idle.text);
  ok(!pr, 'no interact prompt for the watched shopper');
  // the pill's text every frame: the run itself is over in well under a second
  await page.evaluate(() => { const R = window.__pill = []; const f = () => { const e = document.querySelector('.spec-h'); const t = e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; if (R[R.length - 1] !== t) R.push(t); if (R.length < 50) requestAnimationFrame(f); }; requestAnimationFrame(f); });
  // and the run itself: how long it takes, and the count on the pill
  await page.evaluate(() => {
    const R = window.__ff = { t0: 0, t1: 0, sim0: 0, sim1: 0, left: [] };
    const f = () => {
      const g = window.__game, e = document.querySelector('.spec-h'), t = e ? e.innerText.replace(/\s+/g, ' ').trim() : '', on = /FAST FORWARD/.test(t);
      if (on && !R.t0) { R.t0 = performance.now(); R.sim0 = g.w.time; }
      if (on) { const m = /(\d+) LEFT/.exec(t); if (m && R.left[R.left.length - 1] !== +m[1]) R.left.push(+m[1]); }
      if (R.t0 && g.w.ms.phase !== 'play') { R.t1 = performance.now(); R.sim1 = g.w.time; return; }
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  let t0 = Date.now();
  await page.keyboard.down('KeyE'); await sleep(450);
  const arm = await pill(page); await shot(page, 'skip-2b-arming');
  await sleep(390); await shot(page, 'skip-2c-fast-forward');
  await page.keyboard.up('KeyE');
  await sleep(900); await shot(page, 'skip-2c-fast-forward-1s');
  await sleep(900); await shot(page, 'skip-2c-fast-forward-2s');
  await page.waitForFunction(() => window.__game.w.ms.phase !== 'play', null, { timeout: 120000 }).catch(() => {});
  const seq = await page.evaluate(() => window.__pill.slice());
  const ff = seq.find((t) => /FAST FORWARD/.test(t));
  note(`the pill, frame by frame: ${seq.filter(Boolean).join(' → ')}`);
  const real2 = (Date.now() - t0) / 1000;
  await sleep(2500); await shot(page, 'skip-2d-ending');
  res.hold = await results(page);
  ok(arm && arm.arming && /SKIPPING/.test(arm.text), 'holding fills the pill while it arms', arm && `${arm.text} (${arm.fill})`);
  ok(ff && /STOP/.test(ff), 'then FAST FORWARD, with the key to stop it', ff || 'not seen');
  ok(real2 < 20, 'the rest of the episode runs ahead to the buzzer', `${real2.toFixed(1)} s real for ${(res.hold.time - o.t).toFixed(0)} s of sim`);
  const ffr = await page.evaluate(() => window.__ff), ffs = (ffr.t1 - ffr.t0) / 1000;
  note(`the fast-forward: ${(ffr.sim1 - ffr.sim0).toFixed(0)} sim s in ${ffs.toFixed(2)} s; the pill counted ${ffr.left.join(', ')} LEFT`);
  ok(ffs >= 2 && ffs <= 6, 'the fast-forward lasts long enough to follow and to stop (2 to 6 s)', `${ffs.toFixed(2)} s for ${(ffr.sim1 - ffr.sim0).toFixed(0)} sim s`);
  ok(ffr.left.length >= 3 && ffr.left.every((v, i) => !i || v < ffr.left[i - 1]), 'its pill counts the floor down', ffr.left.join(' → ') || 'no count');
  await page.close();
  // 3. a press while it runs stops it
  page = await open();
  o = await toOut(page);
  const tA = await simTime(page);
  await page.keyboard.down('KeyE'); await sleep(1000); await page.keyboard.up('KeyE');
  await sleep(120);
  await page.keyboard.down('KeyE'); await sleep(60); await page.keyboard.up('KeyE');
  await sleep(200);
  const tC = await simTime(page);
  const after = await rate(page, 2500);
  const p3 = await pill(page);
  await shot(page, 'skip-3-stopped');
  const ended3 = await page.evaluate(() => window.__game.w.ms.phase !== 'play');
  ok(tC - tA > 4 && !ended3 && after < 4, 'a press stops the fast-forward where it is', `${(tC - tA).toFixed(1)} sim s over the 1.4 s hold, run and press, then ${after.toFixed(1)} sim s in 2.5 s; pill "${p3 && p3.text}"${ended3 ? '; the episode had ended' : ''}`);
  await toEnd(page); await sleep(400);
  res.stopped = await results(page);
  await page.close();
  // 4. HOLDS LATCH: one press arms it, it starts by itself
  const latch = { version: 5, holdToggle: true };
  page = await open({ settings: latch });
  o = await toOut(page);
  await sleep(600);
  const lidle = await pill(page); await shot(page, 'skip-4a-latch-hint');
  t0 = Date.now();
  await page.keyboard.down('KeyE'); await sleep(70); await page.keyboard.up('KeyE');
  await sleep(330);
  const larm = await pill(page); await shot(page, 'skip-4b-latch-arming');
  await page.waitForFunction(() => window.__game.w.ms.phase === 'ended', null, { timeout: 120000 }).catch(() => {});
  const real4 = (Date.now() - t0) / 1000;
  await sleep(600);
  res.latch = await results(page);
  ok(lidle && /SKIP TO THE BUZZER/.test(lidle.text) && !/HOLD/.test(lidle.text), 'HOLDS LATCH: the pill offers a press', lidle && lidle.text);
  ok(larm && /CANCEL/.test(larm.text) && larm.arming, 'HOLDS LATCH: a press arms it with a CANCEL', larm && larm.text);
  ok(real4 < 20, 'HOLDS LATCH: one press runs it to the buzzer', `${real4.toFixed(1)} s real`);
  await page.close();
  // 5. HOLDS LATCH: a second press cancels
  page = await open({ settings: latch });
  o = await toOut(page);
  await page.keyboard.down('KeyE'); await sleep(70); await page.keyboard.up('KeyE');
  await sleep(300);
  await page.keyboard.down('KeyE'); await sleep(70); await page.keyboard.up('KeyE');
  const r5 = await rate(page, 3000);
  await shot(page, 'skip-5-latch-cancelled');
  ok(r5 < 5, 'HOLDS LATCH: a second press inside the countdown cancels', `${r5.toFixed(1)} sim s in 3 s real`);
  await page.close();
  // (the tick keeps counting through the ending sequence after the buzzer; the clock stops at it)
  const same = (a, b) => a && b && a.time === b.time && JSON.stringify(a.shoppers) === JSON.stringify(b.shoppers) && JSON.stringify(a.winners) === JSON.stringify(b.winners);
  ok(same(res.none, res.hold) && same(res.none, res.stopped) && same(res.none, res.latch), 'every way through gives the same results (buzzer time, places, out times, scores, KOs)', `buzzer at sim ${res.none.time} s, winners ${JSON.stringify(res.none.winners)}`);
  out.res = res;
}

// ---------------------------------------------------------------------------------------------------------------
async function tie() {
  const page = await open({ profile: { ...NEW, matches: 1 } });
  await start(page, 'toyrun', 2468);
  const dur = await page.evaluate(() => window.__game.w.ms.duration);
  await stepTo(page, dur - 61.5, false);
  // test-only: the world holds still (the HUD keeps running) so the staged standings are not recomputed
  await page.evaluate(() => { window.__game.w.step = () => {}; });
  await sleep(600);
  const cases = [
    ['tied, named second', { me: 12, r1: 12 }, 'r1', /TIED FOR THE LEAD/, /YOU ARE TIED FOR THE LEAD ON 12/],
    ['tied, named first', { me: 12, r1: 12 }, 'me', /TIED FOR THE LEAD/, /YOU ARE TIED FOR THE LEAD ON 12/],
    ['sole leader', { me: 12 }, 'me', /YOU LEAD · HOLD ON TO IT/, /YOU LEAD WITH 12/],
    ['two ahead, tied', { r1: 12, r2: 12, me: 10 }, 'r1', /2 BOXES OFF THE LEAD/, /2 TIED FOR THE LEAD ON 12/],
    ['far behind', { r1: 20, me: 9 }, 'r1', /EVERY BOX COUNTS/, /LEADS WITH 20/],
  ];
  for (const [label, sc, lead, wantBig, wantAlert] of cases) {
    // test-only: the standings at the moment of the call
    await page.evaluate(([sc, lead]) => {
      const g = window.__game, S = g.w.shoppers, rivals = S.filter((s) => s.id !== g.me).map((s) => s.id);
      const id = (k) => (k === 'me' ? g.me : k === 'r1' ? rivals[0] : rivals[1]);
      S.forEach((s, i) => { s.score = 3 + (i % 5); });
      for (const [k, v] of Object.entries(sc)) S[id(k)].score = v;
      const a = id(lead);
      g.dispatch({ type: 'leader', a, n: S[a].score });
    }, [sc, lead]);
    await sleep(700);
    const r = await page.evaluate(() => {
      const b = document.querySelector('.big'), al = [...document.querySelectorAll('.alert:not(.off) .alert-t')].map((e) => e.textContent);
      return { big: b.querySelector('.big-n').textContent, sub: b.querySelector('.big-s').textContent, alert: al.find((t) => /ONE MINUTE LEFT/.test(t)) || '' };
    });
    await shot(page, 'tie-' + label.replace(/[^a-z]+/g, '-'));
    ok(wantBig.test(r.sub) && wantAlert.test(r.alert), `one-minute call, ${label}`, `"${r.big} / ${r.sub}" · "${r.alert}"`);
    await sleep(2600);
  }
  await page.close();
}

// ---------------------------------------------------------------------------------------------------------------
async function spectate() {
  const page = await open();
  await start(page, 'lss', 4321, { auto: true });
  await page.evaluate(() => { const g = window.__game, w = g.w, s = w.shoppers[g.me]; let i = 0; while (s.state !== 'out' && w.ms.phase === 'play' && i < 60 * 900) { w.step(); i++; } g.view.interp.reset(w); });
  await sleep(5000);
  let seen = 0, n = 0, sample = '';
  for (let i = 0; i < 40; i++) {
    const p = await page.evaluate(() => { const e = document.querySelector('.ar-ui .prompt'); return e && !e.classList.contains('off') ? e.innerText.replace(/\s+/g, ' ').trim() : ''; });
    n++; if (p) { if (!seen) await shot(page, 'spectate-prompt-seen'); seen++; sample = p; }
    if (i === 20) await shot(page, 'spectate-watching');
    await sleep(200);
  }
  ok(seen === 0, 'no interact prompt while spectating', `${seen}/${n} samples showed one${sample ? ': ' + sample : ''}`);
  await page.close();
}

// ---------------------------------------------------------------------------------------------------------------
async function lineup() {
  const fresh = { ...NEW, practiceDone: false, stamps: [], xp: 0 };
  for (const dev of ['kbm', 'pad']) {
    const page = await open({ profile: fresh, pad: dev === 'pad' });
    const frames = (n = 2) => page.evaluate((n) => new Promise((r) => { let k = 0; const f = () => (++k > n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
    const press = async () => {
      if (dev === 'pad') { await page.evaluate(() => { const b = window.__pad.buttons[0]; b.pressed = true; b.value = 1; }); await frames(3); await page.evaluate(() => { const b = window.__pad.buttons[0]; b.pressed = false; b.value = 0; }); await frames(3); }
      else { await page.keyboard.press('Enter'); }
    };
    const st = () => page.evaluate(() => { const g = window.__game, sh = document.querySelector('.ar-ui .sheet'), f = document.querySelector('.ar-ui .is-focus'); return { state: g.state, screen: g.ui.screen, mode: g.w && g.w.mode, sheet: sh && !sh.classList.contains('off') ? sh.dataset.sheet : '', focus: f ? f.textContent.replace(/\s+/g, ' ').trim().slice(0, 40) : '' }; });
    if (dev === 'pad') { await page.evaluate(() => { window.__pad.axes[1] = -0.7; }); await frames(6); await page.evaluate(() => { window.__pad.axes[1] = 0; }); await frames(6); }
    // the practice aisle, run ahead to its last step at the rocket (test-only poke, as the reviewer's pad pass)
    await page.evaluate(() => { const g = window.__game; g.startMatch({ mode: 'practice', minutes: 10, difficulty: 1 }); g.input.requestLock = () => {}; });
    await page.evaluate(() => { const g = window.__game; let i = 0; while (g.w.ms.phase !== 'play' && i++ < 3000) g.w.step(); const tut = g.w.ms.tut, me = g.w.shoppers[g.me]; tut.step = 6; tut.t = 0; me.x = 42; me.y = 35; i = 0; while (g.w.ms.phase !== 'ended' && i < 60 * 60) { g.w.step(); i++; } g.view.interp.reset(g.w); });
    await page.waitForFunction(() => window.__game.ui.screen === 'results', null, { timeout: 60000 }).catch(() => {});
    await sleep(1800);
    const s0 = await st(); await shot(page, `lineup-${dev}-1-receipt`);
    let presses = 0;
    await press(); presses++; await sleep(1800);
    const s1 = await st(); await shot(page, `lineup-${dev}-2-after-first-press`);
    if (s1.state !== 'play') { await press(); presses++; await sleep(1500); }
    const s2 = await st();
    await shot(page, `lineup-${dev}-3-after-second-press`);
    note(`${dev}: receipt ${JSON.stringify(s0)} -> ${JSON.stringify(s1)} -> ${JSON.stringify(s2)}`);
    ok(/FIRST EPISODE/.test(s0.focus), `${dev}: the receipt focuses FIRST EPISODE: TOY RUN`, s0.focus);
    ok(s1.screen === 'title' && s1.sheet === 'lineup' && /ROLL TAPE/.test(s1.focus), `${dev}: the press opens tonight's contestants with ROLL TAPE focused`, JSON.stringify(s1));
    ok(s2.state === 'play' && s2.mode === 'toyrun' && presses === 2, `${dev}: the next press rolls the first Toy Run`, `${presses} presses`);
    await page.close();
  }
  // BACK from the line-up leaves the title with Toy Run picked and START focused (the clock and rivals settings are
  // right above it); START opens the sheet again and ROLL TAPE rolls the episode
  const page = await open({ profile: fresh });
  const st = () => page.evaluate(() => { const g = window.__game, sh = document.querySelector('.ar-ui .sheet'), f = document.querySelector('.ar-ui .is-focus'); return { state: g.state, screen: g.ui.screen, mode: g.w && g.w.mode, sheet: sh && !sh.classList.contains('off') ? sh.dataset.sheet : '', focus: f ? f.textContent.replace(/\s+/g, ' ').trim().slice(0, 40) : '' }; });
  await page.evaluate(() => { const g = window.__game; g.startMatch({ mode: 'practice', minutes: 10, difficulty: 1 }); g.input.requestLock = () => {}; });
  await page.evaluate(() => { const g = window.__game; let i = 0; while (g.w.ms.phase !== 'play' && i++ < 3000) g.w.step(); const tut = g.w.ms.tut, me = g.w.shoppers[g.me]; tut.step = 6; tut.t = 0; me.x = 42; me.y = 35; i = 0; while (g.w.ms.phase !== 'ended' && i < 60 * 60) { g.w.step(); i++; } g.view.interp.reset(g.w); });
  await page.waitForFunction(() => window.__game.ui.screen === 'results', null, { timeout: 60000 }).catch(() => {});
  await sleep(1800);
  await page.keyboard.press('Enter'); await sleep(1800);
  const b0 = await st();
  await page.keyboard.press('Escape'); await sleep(900);
  const b1 = await st(); await shot(page, 'lineup-back-1-title');
  await page.keyboard.press('Enter'); await sleep(900);
  const b2 = await st();
  await page.keyboard.press('Enter'); await sleep(1500);
  const b3 = await st();
  note(`back: ${JSON.stringify(b0)} -> Esc ${JSON.stringify(b1)} -> Enter ${JSON.stringify(b2)} -> Enter ${JSON.stringify(b3)}`);
  ok(b0.sheet === 'lineup' && b1.screen === 'title' && b1.sheet === '' && /START TOY RUN/.test(b1.focus), 'BACK from the line-up: the title with START TOY RUN focused', JSON.stringify(b1));
  ok(b2.sheet === 'lineup' && /ROLL TAPE/.test(b2.focus) && b3.state === 'play' && b3.mode === 'toyrun', 'START opens the line-up again and ROLL TAPE rolls the Toy Run', `${b2.sheet} / ${b2.focus} -> ${b3.state} ${b3.mode}`);
  await page.close();
}

// ---------------------------------------------------------------------------------------------------------------
async function leadcalls() {
  const page = await open({ profile: { ...NEW, matches: 3, bestToyRun: 14 } });
  await start(page, 'toyrun', +(process.env.FUN_SEED || 8080), { minutes: +(process.env.FUN_MINUTES || 5), auto: true });
  const calls = []; const seen = new Set();
  while (true) {
    const r = await page.evaluate(() => {
      const g = window.__game, w = g.w, S = w.shoppers, me = S[g.me];
      const al = [...document.querySelectorAll('.alert:not(.off) .alert-t')].map((e) => e.textContent).filter((t) => /LEAD/.test(t));
      let lead = 0; for (const s of S) lead = Math.max(lead, s.score);
      let higher = 0; for (const s of S) if (s.score > me.score) higher++;
      return { t: w.time, phase: w.ms.phase, al, place: higher + 1, gap: lead - me.score };
    });
    for (const a of r.al) { const k = a.replace(/\d+ BOXES?$/, ''); if (!seen.has(k + Math.floor(r.t / 6))) { seen.add(k + Math.floor(r.t / 6)); if (!calls.some((c) => c.text === a && r.t - c.t < 6)) { calls.push({ t: +r.t.toFixed(1), text: a, place: r.place, gap: r.gap }); console.log(`  ${r.t.toFixed(1)} s  ${a}  (you: ${r.place}, ${r.gap} off the lead)`); if (calls.length <= 3 || /YOU/.test(a)) await shot(page, `leadcall-${Math.round(r.t)}s`); } } }
    if (r.phase !== 'play' && r.t > 10) break;
    await sleep(150);
  }
  const third = calls.filter((c) => / TAKES THE LEAD · /.test(c.text));
  const far = third.filter((c) => c.place > 3 && c.gap > 5);
  note(`${calls.length} lead calls (${third.length} about rivals); about rivals while the player was out of the race: ${far.length}`);
  ok(far.length === 0, 'no rival lead call while the player is outside the top three and more than five boxes back', far.map((c) => `${c.t}s ${c.place}th -${c.gap}`).join('; '));
  out.calls = calls;
  await page.close();
}

// ---------------------------------------------------------------------------------------------------------------
// (fix round 2, R2-1) three episodes make a veteran of the show they were in, not of the other one
async function veteran() {
  const TOYDONE = ['ob-sweep', 'ob-load', 'ob-push', 'ob-steal'];
  // 1. three Toy Runs, then a first Last Shopper Standing: its cards are still owed
  let page = await open({ profile: { ...NEW, matches: 3, bestToyRun: 14, seenHints: TOYDONE } });
  await start(page, 'lss', 777);
  await sleep(1200);
  let c = await card(page);
  ok(c && /LAST ONE STANDING/.test(c.text), 'three Toy Runs in, the first Last Shopper Standing shows its rules card', c ? c.text.slice(0, 70) : 'no card');
  await shot(page, 'veteran-1-first-lss-after-three-toyruns');
  const pair = await page.evaluate(() => window.__game.w.ms.closures[0].depts.slice());
  await stepTo(page, 152);
  await teleport(page, await aislePoint(page, pair[0]));
  await sleep(700);
  c = await card(page);
  ok(c && /GET OUT BEFORE IT SHUTS/.test(c.text), 'and GET OUT BEFORE IT SHUTS in a department under a closing warning', c ? c.text.slice(0, 70) : 'no card');
  await shot(page, 'veteran-2-closing-card');
  // the same profile back in a Toy Run: nothing left to teach there
  await start(page, 'toyrun', 4242);
  await sleep(1200);
  c = await card(page);
  ok(!c, 'the same profile gets no scoring cards in a Toy Run', c ? c.text.slice(0, 70) : 'no card');
  await page.close();
  // 2. a veteran of the Toy Run whose scoring lessons were never recorded (a profile from before the hints)
  page = await open({ profile: { ...NEW, matches: 3, bestToyRun: 14, seenHints: [] } });
  await start(page, 'toyrun', 4242);
  await sleep(1200);
  c = await card(page);
  ok(!c, 'three episodes and a Toy Run total past the tote: no scoring cards', c ? c.text.slice(0, 70) : 'no card');
  await page.close();
  // 3. the other way round: three Last Shoppers, then a first Toy Run
  page = await open({ profile: { ...NEW, matches: 3, bestToyRun: 0, seenHints: ['ob-last', 'ob-close'] } });
  await start(page, 'toyrun', 4242);
  await sleep(1200);
  c = await card(page);
  ok(c && /SWEEP A SHELF/.test(c.text), 'three Last Shoppers in, the first Toy Run shows how to score', c ? c.text.slice(0, 70) : 'no card');
  await shot(page, 'veteran-3-first-toyrun-after-three-lss');
  await page.close();
  // 4. a seasoned profile from before the hints that has won both shows: no cards anywhere
  page = await open({ profile: { ...NEW, xp: 9000, matches: 40, wins: 6, bestToyRun: 27, bestPlace: 1, stamps: ['graduate', 'first-win', 'last-standing', 'podium'], seenHints: [] } });
  await start(page, 'lss', 777);
  await sleep(1200);
  const c4a = await card(page);
  await shot(page, 'veteran-4-seasoned-lss');
  await start(page, 'toyrun', 4242);
  await sleep(1200);
  const c4b = await card(page);
  ok(!c4a && !c4b, 'forty episodes with a win in each show: no cards in either', `${c4a ? c4a.text.slice(0, 40) : 'no card'} | ${c4b ? c4b.text.slice(0, 40) : 'no card'}`);
  await page.close();
  // 5. a veteran's card nobody acts on runs out its 45 s once, and that is the end of it
  page = await open({ profile: { ...NEW, matches: 3, bestToyRun: 14, seenHints: TOYDONE } });
  await start(page, 'lss', 780);
  const t0 = Date.now(); let on = 0, prev = t0, gone = -1;
  while (Date.now() - t0 < 52000) {
    // test-only: the idle player is kept standing
    await page.evaluate(() => { const g = window.__game, s = g.w.shoppers[g.me]; if (s.comp < 70) s.comp = 100; });
    const k = await card(page), now = Date.now();
    if (k && /LAST ONE STANDING/.test(k.text)) on += (now - prev) / 1000; else if (on > 0 && gone < 0) gone = (now - t0) / 1000;
    prev = now;
    await sleep(250);
  }
  const h5 = await hints(page);
  await start(page, 'lss', 781);
  await sleep(1200);
  const c5 = await card(page);
  await shot(page, 'veteran-5-next-lss-no-card');
  ok(on >= 40 && on <= 50 && h5.includes('ob-last~1') && !c5, 'left alone, a veteran\'s rules card steps away after about 45 s and does not come back', `${on.toFixed(1)} s on screen, gone at ${gone.toFixed(1)} s; seenHints ${JSON.stringify(h5)}; next episode: ${c5 ? c5.text.slice(0, 40) : 'no card'}`);
  await page.close();
  // 6. a save as it was written before the hints existed (no practiceDone, no seenHints): nine episodes, a Toy Run
  //    win, no Last Shopper win. Nothing in a Toy Run; the Last Shopper rules card is owed once, and a hit clears it
  page = await open({ profile: { version: 1, xp: 2400, matches: 9, wins: 1, bestToyRun: 22, bestPlace: 1, stamps: ['first-win', 'podium'], outfit: 'outfit-floor', decal: 'decal-plain' } });
  await start(page, 'toyrun', 4242);
  await sleep(1200);
  const c6a = await card(page);
  await start(page, 'lss', 777);
  await sleep(1200);
  const c6b = await card(page);
  await shot(page, 'veteran-6-old-save-lss');
  // test-only: a rival stands still in front of the player, who jabs
  let hit6 = false;
  for (let k = 0; k < 14 && !hit6; k++) {
    await page.evaluate(() => { const g = window.__game, s = g.w.shoppers[g.me], t = g.w.shoppers[1]; const a = g.view.camYaw; t.x = s.x + Math.cos(a) * 1.0; t.y = s.y + Math.sin(a) * 1.0; t.z = s.z; t.vx = t.vy = 0; t.bot = false; t.state = 'foot'; t.cmd = g.emptyCmd(); g.view.interp.reset(g.w); s.yaw = a; });
    await page.mouse.move(+W / 2, +H / 2); await page.mouse.down(); await sleep(90); await page.mouse.up(); await sleep(450);
    hit6 = (await hints(page)).includes('ob-last');
  }
  await sleep(1600);
  const c6c = await card(page), h6 = await hints(page);
  ok(!c6a && c6b && /LAST ONE STANDING/.test(c6b.text), 'a save from before the hints: no card in a Toy Run, the rules card in its next Last Shopper', `${c6a ? c6a.text.slice(0, 40) : 'no card'} | ${c6b ? c6b.text.slice(22, 60) : 'no card'}`);
  ok(hit6 && !c6c, 'and a landed hit clears it for good', `seenHints ${JSON.stringify(h6)}; card after: ${c6c ? c6c.text.slice(0, 40) : 'none'}`);
  await page.close();
}

// ---------------------------------------------------------------------------------------------------------------
// (fix round 2, R2-2) a lead change that goes unsaid does not restart the 25 s between rival calls
async function leadwindow() {
  const page = await open({ profile: { ...NEW, matches: 3, bestToyRun: 14 } });
  await start(page, 'toyrun', 2468);
  // test-only: thirty seconds in the world holds still (the HUD keeps running) and the standings are staged
  const stage = (sc) => page.evaluate((sc) => {
    const g = window.__game, w = g.w, S = w.shoppers, rivals = S.filter((s) => s.id !== g.me).map((s) => s.id);
    if (!window.__frozen) { let n = 0; while (w.time < 30 && n++ < 60 * 60) w.step(); w.step = () => { w.events.length = 0; }; window.__frozen = 1; g.view.interp.reset(w); }
    S.forEach((s, i) => { s.score = 3 + (i % 4); });
    for (const [k, v] of Object.entries(sc)) S[k === 'me' ? g.me : rivals[+k.slice(1) - 1]].score = v;
    return rivals.slice(0, 3).map((id) => S[id].name.toUpperCase());
  }, sc);
  const lead = () => page.evaluate(() => [...document.querySelectorAll('.alert:not(.off) .alert-t')].map((e) => e.textContent).filter((t) => /LEAD/.test(t)).join(' | '));
  // A. a rival takes the lead while the player is nowhere near it: unsaid
  const names = await stage({ r1: 14, me: 2 });
  await sleep(1500);
  const a = await lead();
  ok(!a, `A. ${names[0]} leads with the player last and twelve back: no call`, a || 'none');
  // B. two seconds on the player is third and three off, and another rival takes the lead: this one is theirs to hear
  await sleep(500);
  await stage({ r1: 14, r2: 15, me: 12 });
  const tB = Date.now();
  await sleep(900);
  const b = await lead();
  await shot(page, 'leadwindow-B-called');
  ok(new RegExp(names[1] + ' TAKES THE LEAD · 15 BOXES').test(b), `B. two seconds later, in the race: ${names[1]} TAKES THE LEAD is called`, b || 'none');
  // C. five seconds after a call that was made, the next rival change waits
  await sleep(5000 - (Date.now() - tB));
  await stage({ r1: 17, r2: 15, me: 12 });
  await sleep(1200);
  const c = await lead();
  ok(!new RegExp(names[0] + ' TAKES').test(c), `C. five seconds after that call ${names[0]} takes it back: not called (one rival call in 25 s)`, c || 'none');
  // D. past the 25 s the next one is called again
  await sleep(Math.max(0, 26500 - (Date.now() - tB)));
  await stage({ r1: 17, r2: 18, me: 14 });
  await sleep(900);
  const d = await lead();
  await shot(page, 'leadwindow-D-called-again');
  ok(new RegExp(names[1] + ' TAKES THE LEAD · 18 BOXES').test(d), `D. ${((Date.now() - tB) / 1000).toFixed(0)} s after the call, the next change is called`, d || 'none');
  await page.close();
}

// ---------------------------------------------------------------------------------------------------------------
// (fix round 2, R2-3) the practice aisle: STEP CLEAR stamps a cleared step, but not across the BUZZER! banner
async function buzzerstamp() {
  const page = await open({ profile: { ...NEW, practiceDone: false, stamps: [], xp: 0 } });
  await page.evaluate(() => { const g = window.__game; g.startMatch({ mode: 'practice', minutes: 10, difficulty: 1 }); g.input.requestLock = () => {}; let i = 0; while (g.w.ms.phase !== 'play' && i++ < 3000) g.w.step(); g.view.interp.reset(g.w); });
  await sleep(1500);
  // every frame: the stamp and the banner, how strong each is and whether their boxes overlap
  await page.evaluate(() => {
    const R = window.__st = [];
    const f = () => {
      requestAnimationFrame(f);
      const s = document.querySelector('.coach-stamp'), b = document.querySelector('.big'), n = b.querySelector('.big-n'), tut = window.__game.w.ms.tut;
      if (!tut) return;
      const so = s.classList.contains('off') ? 0 : +getComputedStyle(s).opacity, bo = +getComputedStyle(b).opacity;
      const a = s.getBoundingClientRect(), c = n.getBoundingClientRect();
      R.push({ t: performance.now(), step: tut.step, so, bo, big: n.textContent, stamp: s.textContent, hit: so > 0.3 && bo > 0.3 && a.left < c.right && a.right > c.left && a.top < c.bottom && a.bottom > c.top });
    };
    requestAnimationFrame(f);
  });
  // test-only: the knockdown step runs out its clock, as it does when the rival stays out of reach (step 3 -> 4)
  await page.evaluate(() => { const tut = window.__game.w.ms.tut; tut.step = 3; tut.t = 39.6; });
  await page.waitForFunction(() => window.__game.w.ms.tut.step === 4, null, { timeout: 20000, polling: 'raf' });
  await sleep(450); await shot(page, 'buzzerstamp-1-step-clear');
  await sleep(1800);
  // then the taunt step does (step 4 -> 5): the buzzer sounds
  await page.evaluate(() => { window.__game.w.ms.tut.t = 24.6; });
  await page.waitForFunction(() => window.__game.w.ms.tut.step === 5, null, { timeout: 20000, polling: 'raf' });
  await sleep(300); await shot(page, 'buzzerstamp-2-buzzer');
  await sleep(1500);
  const rc = await page.evaluate(() => { const r = document.querySelector('.coach-rcpt'); return !!r && !r.classList.contains('off'); });
  const R = await page.evaluate(() => window.__st);
  const s4 = R.filter((x) => x.step === 4), s5 = R.filter((x) => x.step === 5);
  const up4 = s4.filter((x) => x.so > 0.9).length, up5 = s5.filter((x) => x.so > 0.3).length, hit5 = s5.filter((x) => x.hit).length;
  const bz = s5.filter((x) => x.big === 'BUZZER!' && x.bo > 0.9).length;
  note(`step 4: stamp "${(s4.find((x) => x.so > 0.9) || {}).stamp || ''}" at full strength for ${up4} frames; step 5: BUZZER! at full strength for ${bz} frames, stamp showing for ${up5}, overlapping the banner for ${hit5}`);
  ok(up4 > 20, 'a cleared step gets its STEP CLEAR stamp', `${up4} frames at full strength`);
  ok(bz > 10 && rc, 'the buzzer step shows BUZZER! and the receipt', `${bz} frames, receipt ${rc ? 'up' : 'missing'}`);
  ok(hit5 === 0, 'no stamp across the BUZZER! banner', `${hit5} frames overlapped`);
  await page.close();
}

// ---------------------------------------------------------------------------------------------------------------
// (fix round 2, R2-5) the lesson card steps aside while FINAL MINUTE has the screen, then comes back
async function finalcard() {
  const page = await open();
  await start(page, 'toyrun', 2468);
  await sleep(1000);
  const dur = await page.evaluate(() => window.__game.w.ms.duration);
  await stepTo(page, dur - 62, false);
  await page.evaluate(() => {
    const R = window.__fc = [];
    const f = () => { requestAnimationFrame(f); const g = window.__game, c = document.querySelector('.tut.coach'), b = document.querySelector('.big'); R.push({ t: performance.now(), card: !!c && !c.classList.contains('off'), bo: +getComputedStyle(b).opacity, big: b.querySelector('.big-n').textContent, left: g.w.ms.duration - g.w.time }); };
    requestAnimationFrame(f);
  });
  await sleep(700);
  const c0 = await card(page);
  await shot(page, 'finalcard-0-before-the-call');
  await page.waitForFunction(() => window.__game.w.ms.duration - window.__game.w.time <= 60, null, { timeout: 30000, polling: 'raf' });
  const t0 = Date.now();
  for (const ms of [200, 1000, 1800, 2700, 3600]) { const d = ms - (Date.now() - t0); if (d > 0) await sleep(d); await shot(page, `finalcard-${ms}ms`); }
  const c1 = await card(page);
  const R = await page.evaluate(() => window.__fc);
  const call = R.filter((x) => x.left <= 60), tCall = call.length ? call[0].t : 0;
  const up = call.filter((x) => x.big === 'FINAL MINUTE' && x.bo >= 0.5);
  const both = up.filter((x) => x.card).length;
  const back = call.find((x) => x.t - tCall > 300 && x.card);
  note(`card before the call: ${c0 ? c0.text.slice(0, 50) : 'none'}; FINAL MINUTE above half strength for ${up.length} frames, the card up in ${both} of them; card back ${back ? ((back.t - tCall) / 1000).toFixed(2) + ' s' : 'never'} after the call`);
  ok(c0 && up.length > 30, 'a lesson card is up before the call, and FINAL MINUTE shows', `${c0 ? c0.text.slice(22, 50) : 'no card'}; ${up.length} frames`);
  ok(both === 0, 'the card is off screen while FINAL MINUTE is up', `${both}/${up.length} frames had both`);
  ok(back && back.t - tCall < 3200 && c1, 'and comes back once the banner has gone', back ? `${((back.t - tCall) / 1000).toFixed(2)} s after the call` : 'not back');
  await page.close();
}

// ---------------------------------------------------------------------------------------------------------------
// (fix round 2, R2-6) the ending: a far winner is cut to (no travel over the floor), a near one is still moved to,
// and a fast-forward that ran to the buzzer cuts straight to the winner
async function endcut() {
  const sampler = (page) => page.evaluate(() => {
    const R = window.__ec = [];
    const f = () => {
      requestAnimationFrame(f);
      const g = window.__game, w = g.w, p = g.view.camera.position;
      let near = 1e9; for (const s of w.shoppers) if (s.state !== 'out') near = Math.min(near, Math.hypot(p.x - s.x, p.z - s.y, p.y - (s.z + 1.2)));
      // a gunk pour that is being drawn (fx.ts, test-only peek): between the lens and the orbit's subject, and within
      // 0.6 m of that line?
      let pour = false;
      if (g.view.mode === 'orbit') for (const d of g.view.fx.dumps) {
        if (!d.g.visible || !d.col.visible) continue;
        const o = g.view.orbit, L = Math.hypot(p.x - o.x, p.z - o.y) || 1, ux = (p.x - o.x) / L, uy = (p.z - o.y) / L, dx = d.x - o.x, dy = d.y - o.y, along = dx * ux + dy * uy;
        if (along > 0.3 && along < L - 0.2 && Math.abs(dy * ux - dx * uy) < 0.6) pour = true;
      }
      R.push({ t: performance.now(), x: p.x, y: p.y, z: p.z, mode: g.view.mode, blend: g.view.blendDur > 0, phase: w.ms.phase, state: g.state, near, pour });
    };
    requestAnimationFrame(f);
  });
  // frames after the buzzer in which the lens moves faster than 8 m/s (an orbit turns at 2.7 m/s; a cut is one frame).
  // jump: the longest move in one frame; drag: the rest of the fast travel (a blend across the store drags the lens
  // tens of metres over many frames; a cut leaves next to nothing, whatever the frame pacing)
  const travel = (R) => {
    const i0 = R.findIndex((x) => x.phase === 'ended'); if (i0 < 0) return null;
    const t0 = R[i0].t, E = R.slice(i0).filter((x) => x.t - t0 < 4500), res = R.find((x) => x.state === 'results');
    let fast = 0, ms = 0, path = 0, jump = 0;
    for (let i = 1; i < E.length; i++) { const d = Math.hypot(E[i].x - E[i - 1].x, E[i].y - E[i - 1].y, E[i].z - E[i - 1].z), dt = (E[i].t - E[i - 1].t) / 1000; if (dt > 0 && d / dt > 8) { fast++; ms += dt * 1000; path += d; jump = Math.max(jump, d); } }
    const orbit = E.find((x) => x.mode === 'orbit'), blendMs = E.filter((x) => x.mode === 'orbit' && x.blend).length ? E.filter((x) => x.mode === 'orbit' && x.blend).slice(-1)[0].t - orbit.t : 0;
    let pourMs = 0;
    for (let i = 1; i < E.length; i++) if (E[i].pour) pourMs += E[i].t - E[i - 1].t;
    return { pourMs: Math.round(pourMs), fast, ms: Math.round(ms), path: +path.toFixed(1), jump: +jump.toFixed(1), drag: +(path - jump).toFixed(1), resultsAt: res ? +((res.t - t0) / 1000).toFixed(1) : -1, orbitAt: orbit ? Math.round(orbit.t - t0) : -1, blendMs: Math.round(blendMs), near: +Math.min(...E.filter((x) => x.t - t0 < 1300).map((x) => x.near)).toFixed(2) };
  };
  const vet = { ...NEW, matches: 3, bestToyRun: 14 };
  // 1. a Toy Run the bots play while the player stands at the start: the winner is across the store
  let page = await open({ profile: vet });
  await start(page, 'toyrun', 2468);
  let dur = await page.evaluate(() => window.__game.w.ms.duration);
  await stepTo(page, dur - 2.5, false);
  await sampler(page);
  await page.waitForFunction(() => window.__game.w.ms.phase === 'ended', null, { timeout: 30000, polling: 'raf' });
  let t0 = Date.now();
  // (a screenshot stalls the page: each label is the earliest its frame can be from)
  for (const ms of [1350, 1650, 1950, 2300, 2800, 4000]) { const d = ms - (Date.now() - t0); if (d > 0) await sleep(d); await shot(page, `endcut-far-${ms}ms`); }
  await page.waitForFunction(() => window.__game.state === 'results', null, { timeout: 20000, polling: 'raf' }).catch(() => {});
  await sleep(300);
  let far = await page.evaluate(() => { const g = window.__game, w = g.w, a = w.shoppers[g.me], b = w.shoppers[w.ms.winners[0]]; return { winner: b.name, d: Math.hypot(a.x - b.x, a.y - b.y) }; });
  const tf = travel(await page.evaluate(() => window.__ec));
  note(`far: ${far.winner} wins ${far.d.toFixed(1)} m from the player; orbit from ${tf.orbitAt} ms, blending for ${tf.blendMs} ms; the lens moved faster than 8 m/s in ${tf.fast} frames (${tf.ms} ms, ${tf.path} m: one jump of ${tf.jump} m, ${tf.drag} m besides); results ${tf.resultsAt} s after the buzzer`);
  ok(far.d > 15 && tf.jump > 15 && tf.drag < 2 && tf.blendMs === 0, 'a winner across the store is cut to: no travel over the floor', `${far.d.toFixed(1)} m away; one jump of ${tf.jump} m and ${tf.drag} m of other fast travel in ${tf.fast} frames, blend ${tf.blendMs} ms`);
  await page.close();
  // 2. the same buzzer with the player standing by the leader (test-only teleport): the move is still a move
  page = await open({ profile: vet });
  await start(page, 'toyrun', 2468);
  await stepTo(page, dur - 2.5, false);
  await page.evaluate(() => { const g = window.__game, w = g.w, me = w.shoppers[g.me]; const top = w.shoppers.filter((s) => s.id !== g.me).sort((a, b) => b.score - a.score)[0]; me.x = top.x + 2.5; me.y = top.y + 1.5; me.vx = me.vy = 0; w.step(); g.view.interp.reset(w); g.view.snapBehind(me.yaw); });
  await sampler(page);
  await page.waitForFunction(() => window.__game.w.ms.phase === 'ended', null, { timeout: 30000, polling: 'raf' });
  t0 = Date.now();
  for (const ms of [1350, 1950, 2800]) { const d = ms - (Date.now() - t0); if (d > 0) await sleep(d); await shot(page, `endcut-near-${ms}ms`); }
  await sleep(1800);
  far = await page.evaluate(() => { const g = window.__game, w = g.w, a = w.shoppers[g.me], b = w.shoppers[w.ms.winners[0]]; return { winner: b.name, d: Math.hypot(a.x - b.x, a.y - b.y) }; });
  const tn = travel(await page.evaluate(() => window.__ec));
  note(`near: ${far.winner} wins ${far.d.toFixed(1)} m from the player; orbit from ${tn.orbitAt} ms, blending for ${tn.blendMs} ms`);
  ok(far.d < 12 && tn.blendMs > 1000, 'a winner close by is still moved to over 1.4 s', `${far.d.toFixed(1)} m away; blend ${tn.blendMs} ms`);
  await page.close();
  // 3. Last Shopper Standing, out, skipped to the buzzer: straight to the winner
  for (const seed of [4321, 777]) {
    page = await open();
    await start(page, 'lss', seed, { auto: true });
    await page.evaluate(() => { const g = window.__game, w = g.w, s = w.shoppers[g.me]; let i = 0; while (s.state !== 'out' && w.ms.phase === 'play' && i < 60 * 900) { w.step(); i++; } g.view.interp.reset(w); });
    await sleep(1900);
    await sampler(page);
    await page.keyboard.down('KeyE'); await sleep(1000); await page.keyboard.up('KeyE');
    await page.waitForFunction(() => window.__game.w.ms.phase === 'ended', null, { timeout: 60000, polling: 'raf' });
    t0 = Date.now();
    for (const ms of [60, 250, 500, 900, 1500, 2500]) { const d = ms - (Date.now() - t0); if (d > 0) await sleep(d); await shot(page, `endcut-skip-${seed}-${ms}ms`); }
    await page.waitForFunction(() => window.__game.state === 'results', null, { timeout: 20000, polling: 'raf' }).catch(() => {});
    await sleep(300);
    const ts = travel(await page.evaluate(() => window.__ec));
    note(`skip, seed ${seed}: orbit from ${ts.orbitAt} ms after the buzzer, blending for ${ts.blendMs} ms; nearest the lens came to a shopper's head in the first 1.3 s: ${ts.near} m; results ${ts.resultsAt} s after the buzzer`);
    ok(ts.orbitAt >= 0 && ts.orbitAt <= 120 && ts.blendMs === 0, `seed ${seed}: the skip's buzzer cuts straight to the winner`, `orbit from ${ts.orbitAt} ms; nearest head ${ts.near} m`);
    ok(ts.pourMs <= 120, `seed ${seed}: the gunk pour over the last one out is not between the lens and the winner`, `in the way for ${ts.pourMs} ms of the 1.5 s it stands`);
    await page.close();
  }
  // 4. the same pick, swept (test-only: a shopper is put down around a winner on open floor, facing every way, and
  //    reported out; then the ending's orbit is asked for as main.ts asks). The pour lands on the head of the one
  //    who fell: 0.95 m behind where they faced with this branch's rig, nearer their feet with a rig that falls
  //    differently, so three points along that line are tried. None may stand between the lens and the winner at
  //    any time in the pour's 1.5 s
  page = await open({ profile: vet });
  await start(page, 'lss', 777);
  const sweep = await page.evaluate(() => {
    const g = window.__game, w = g.w, v = g.view, win = w.shoppers[1], los = w.shoppers[2];
    let n = 0, bad = 0, worst = 0, turned = 0; const fails = [];
    for (const [wx, wy] of [[42, 42], [30, 52], [14, 70]]) for (const d of [0.8, 1.3, 2, 3.5]) for (let i = 0; i < 12; i++) for (let j = 0; j < 8; j++) for (const face of [0, 2.4]) {
      const th = i / 12 * Math.PI * 2, yaw = j / 8 * Math.PI * 2;
      win.x = wx; win.y = wy; win.yaw = th + face; // (facing the one who fell, or turned well away)
      los.x = wx + Math.cos(th) * d; los.y = wy + Math.sin(th) * d; los.yaw = yaw; los.state = 'out';
      for (const p of v.pours) p.t = 0;
      v.event({ type: 'eliminated', b: los.id, n: 2 }, w, g.me);
      const o = v.orbit;
      o.x = win.x; o.y = win.y; o.z = 1.3; o.r = 5.4; o.h = 2.6; o.speed = 0.5; o.fov = 50; o.collide = true; o.sight = true; o.a = win.yaw + 0.4;
      const asked = o.a;
      v.setMode('orbit', 0);
      let ms = 0;
      for (const back of [0.05, 0.4, 0.95]) {
        const cx = los.x - Math.cos(yaw) * back, cy = los.y - Math.sin(yaw) * back;
        let m = 0;
        for (let t = 0.3; t < 1.8; t += 0.05) {
          const a = o.a + o.speed * t, ux = Math.cos(a), uy = Math.sin(a), dx = cx - o.x, dy = cy - o.y, along = dx * ux + dy * uy;
          if (along > 0.3 && along < o.r - 0.2 && Math.abs(dy * ux - dx * uy) < 0.6) m += 50;
        }
        ms = Math.max(ms, m);
      }
      let da = Math.abs(o.a - asked) % (Math.PI * 2); if (da > Math.PI) da = Math.PI * 2 - da;
      n++; turned += da; if (ms > 0) { bad++; worst = Math.max(worst, ms); if (fails.length < 4) fails.push({ d, th: +th.toFixed(2), yaw: +yaw.toFixed(2), ms }); }
    }
    v.setMode('chase', 0);
    return { n, bad, worst, turned: +(turned / n * 180 / Math.PI).toFixed(0), fails };
  });
  note(`pick sweep: ${sweep.n} set-ups (3 places, 4 distances, 12 bearings, 8 facings, winner facing them or not; the pour tried at 0.05, 0.4 and 0.95 m behind the one who fell); the pour in the way in ${sweep.bad}, worst ${sweep.worst} ms; the start angle moved ${sweep.turned} degrees from the one asked for on average${sweep.fails.length ? '; e.g. ' + JSON.stringify(sweep.fails) : ''}`);
  ok(sweep.bad === 0, 'wherever the last one out fell and faced, the orbit starts clear of their pour', `${sweep.bad} of ${sweep.n} set-ups had it in the way (worst ${sweep.worst} ms)`);
  await page.close();
}

// The Last Shopper fast-forward must not strobe. Followed and drawn every frame, each frame of it was a different
// place in the store. Now the lens holds where it was and the picture is a time-lapse (ui/skip.ts SKIP_FRAME).
// Measured from page screenshots, which show what the screen shows: a frame that is held is not drawn again, so the
// canvas itself reads back empty on those frames.
async function ffcalm() {
  const seeds = (process.env.FUN_SEEDS || '4321,777').split(',').map(Number);
  const dec = await browser.newPage();
  await dec.setContent('<canvas id="c" width="32" height="18"></canvas>');
  // relative luminance of a screenshot on a 32 x 18 grid
  const grid = (buf) => dec.evaluate(async (b64) => {
    const im = new Image(); im.src = 'data:image/jpeg;base64,' + b64; await im.decode();
    const c = document.getElementById('c').getContext('2d', { willReadFrequently: true }); c.drawImage(im, 0, 0, 32, 18);
    const d = c.getImageData(0, 0, 32, 18).data, L = [], f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    for (let i = 0; i < d.length; i += 4) L.push(0.2126 * f(d[i]) + 0.7152 * f(d[i + 1]) + 0.0722 * f(d[i + 2]));
    return L;
  }, buf.toString('base64'));
  // screenshots as fast as they come while `go()` holds, each with its time
  // (a shot is kept only if `go()` still holds after it was taken)
  async function film(page, go, max = 6000) { const F = [], t0 = Date.now(); while (Date.now() - t0 < max && await go()) { const f = { t: Date.now() - t0, b: await page.screenshot({ type: 'jpeg', quality: 70 }) }; if (await go()) F.push(f); } return F; }
  // share of cells that change by 0.1 or more between two shots, the picture changes a second (shots where 5 %
  // of the screen or more changed), and the most opposing pairs of such changes any one cell makes in a second
  async function measure(F) {
    const G = []; for (const f of F) G.push(await grid(f.b));
    const secs = Math.max(0.001, (F[F.length - 1].t - F[0].t) / 1000);
    let cuts = 0, worst = 0, sum = 0, moved = 0; const dir = G[0].map(() => 0), flips = G[0].map(() => 0);
    for (let i = 1; i < G.length; i++) {
      let n = 0, abs = 0;
      for (let k = 0; k < G[i].length; k++) { const d = G[i][k] - G[i - 1][k]; abs += Math.abs(d); if (Math.abs(d) < 0.1) continue; n++; const s = Math.sign(d); if (dir[k] && s !== dir[k]) flips[k]++; dir[k] = s; }
      if (abs / G[i].length > 0.0004) moved++;
      const share = n / G[i].length; sum += share; if (share > worst) worst = share; if (share >= 0.05) cuts++;
    }
    return { shots: F.length, secs, fps: (F.length - 1) / secs, mean: sum / Math.max(1, G.length - 1), worst, cuts, cutsPerS: cuts / secs, moved: moved / Math.max(1, G.length - 1), flashPerS: Math.max(...flips) / secs };
  }
  const say = (m) => `${m.shots} shots in ${m.secs.toFixed(2)} s (${m.fps.toFixed(0)} a second): ${(m.mean * 100).toFixed(1)} % of the screen changes per shot on average, ${(m.worst * 100).toFixed(0)} % at worst; ${(m.moved * 100).toFixed(0)} % of shots differ from the one before; ${m.cuts} picture changes (${m.cutsPerS.toFixed(1)} a second); most flashes in one cell ${m.flashPerS.toFixed(1)} a second`;
  const pill = (page) => page.evaluate(() => { const e = document.querySelector('.spec-h'); return e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; });
  for (const calm of [false, true]) for (const seed of seeds) {
    const tag = `${calm ? 'reduce motion, ' : ''}seed ${seed}`;
    const page = await open(calm ? { settings: { version: 5, reduceMotion: true } } : {});
    await start(page, 'lss', seed, { auto: true });
    await page.evaluate(() => { const g = window.__game, w = g.w, s = w.shoppers[g.me]; let i = 0; while (s.state !== 'out' && w.ms.phase === 'play' && i < 60 * 900) { w.step(); i++; } g.view.interp.reset(w); });
    await sleep(2100);
    // normal spectating, for scale
    let t0 = Date.now();
    const base = await measure(await film(page, async () => Date.now() - t0 < 2500));
    note(`${tag}, spectating: ${say(base)}`);
    // the frames the view draws while the fast-forward is up (the cut to the wide shot is drawn before the veil is)
    await page.evaluate(() => {
      const g = window.__game, v = g.view, r = v.render.bind(v), R = window.__ffr = { n: 0, a: -1, b: -1, ta: 0, tb: 0 };
      v.render = (...a) => { R.n++; return r(...a); };
      const f = () => { if (document.querySelector('.hud').classList.contains('ffwd') && g.w.ms.phase === 'play') { if (R.a < 0) { R.a = R.n; R.ta = performance.now(); } R.b = R.n; R.tb = performance.now(); } requestAnimationFrame(f); };
      requestAnimationFrame(f);
    });
    await page.keyboard.down('KeyE');
    await page.waitForFunction(() => /FAST FORWARD/.test((document.querySelector('.spec-h') || {}).innerText || ''), null, { timeout: 5000 }).catch(() => {});
    await page.keyboard.up('KeyE');
    await sleep(320); // (the veil's fade is one dimming, not part of the picture's own changes)
    const F = await film(page, () => page.evaluate(() => { const g = window.__game; return g.w.ms.phase === 'play' && document.querySelector('.hud').classList.contains('ffwd'); }));
    if (F.length < 8) { ok(false, `${tag}: the fast-forward was filmed`, `${F.length} shots; pill "${await pill(page)}"`); await page.close(); continue; }
    const m = await measure(F);
    const mid = F[F.length >> 1].b; fs.writeFileSync(path.join(outDir, `ffcalm-${calm ? 'calm-' : ''}${seed}-mid.jpg`), mid); fs.writeFileSync(path.join(outDir, `ffcalm-${calm ? 'calm-' : ''}${seed}-first.jpg`), F[0].b); fs.writeFileSync(path.join(outDir, `ffcalm-${calm ? 'calm-' : ''}${seed}-last.jpg`), F[F.length - 1].b);
    const lum = (await grid(mid)).reduce((a, b) => a + b, 0) / 576;
    note(`${tag}, fast-forward: ${say(m)}; mean luminance of the held picture ${lum.toFixed(3)}`);
    ok(lum > 0.004, `${tag}: the held picture is a picture, not a blank canvas`, `mean luminance ${lum.toFixed(3)}`);
    await page.waitForFunction(() => window.__game.w.ms.phase !== 'play', null, { timeout: 20000 }).catch(() => {});
    const dr = await page.evaluate(() => window.__ffr), drawn = dr.b - dr.a, ran = (dr.tb - dr.ta) / 1000;
    if (calm) {
      ok(m.cuts === 0 && m.worst < 0.05, `${tag}: the picture holds as one still to the buzzer`, say(m));
      ok(drawn === 0, `${tag}: nothing is drawn after the cut to the wide shot`, `${drawn} frames drawn in ${ran.toFixed(2)} s`);
    } else {
      ok(m.cutsPerS <= 3, `${tag}: the picture changes three times a second at most`, say(m));
      ok(drawn >= 2 && drawn <= Math.ceil(ran / 0.45) + 1, `${tag}: a time-lapse, about two frames a second`, `${drawn} frames drawn in ${ran.toFixed(2)} s`);
    }
    ok(m.flashPerS <= 3, `${tag}: no cell flashes more than three times a second`, `${m.flashPerS.toFixed(1)} a second (spectating ${base.flashPerS.toFixed(1)})`);
    // the buzzer: the winner, drawn every frame again, the veil gone
    await page.waitForFunction(() => window.__game.w.ms.phase !== 'play', null, { timeout: 20000 }).catch(() => {});
    await sleep(900);
    const end = await page.evaluate(() => ({ mode: window.__game.view.mode, veil: document.querySelector('.hud').classList.contains('ffwd') }));
    await shot(page, `ffcalm-${calm ? 'calm-' : ''}${seed}-winner`);
    ok(end.mode === 'orbit' && !end.veil, `${tag}: the buzzer cuts to the winner and the veil lifts`, `camera ${end.mode}, veil ${end.veil}`);
    await page.close();
  }
  // the window resized under a held still (Reduce Motion): a canvas given a new size goes blank, so that frame is drawn
  {
    const page = await open({ settings: { version: 5, reduceMotion: true } });
    await start(page, 'lss', seeds[0], { auto: true });
    await page.evaluate(() => { const g = window.__game, w = g.w, s = w.shoppers[g.me]; let i = 0; while (s.state !== 'out' && w.ms.phase === 'play' && i < 60 * 900) { w.step(); i++; } g.view.interp.reset(w); });
    await sleep(2100);
    await page.keyboard.down('KeyE');
    await page.waitForFunction(() => /FAST FORWARD/.test((document.querySelector('.spec-h') || {}).innerText || ''), null, { timeout: 5000 }).catch(() => {});
    await page.keyboard.up('KeyE');
    await sleep(500);
    await page.setViewportSize({ width: Math.round(+W * 0.85), height: Math.round(+H * 0.85) });
    await sleep(350);
    const on = await page.evaluate(() => window.__game.w.ms.phase === 'play' && document.querySelector('.hud').classList.contains('ffwd'));
    const b = await page.screenshot({ type: 'jpeg', quality: 70 }); fs.writeFileSync(path.join(outDir, 'ffcalm-calm-resized.jpg'), b);
    const lum = (await grid(b)).reduce((x, y) => x + y, 0) / 576;
    ok(on && lum > 0.004, 'resized under the held still: the picture is drawn again, not left blank', `fast-forward still on: ${on}; mean luminance ${lum.toFixed(3)}`);
    await page.close();
  }
  // stopped half way: back behind a shopper, drawn every frame
  {
    const page = await open();
    await start(page, 'lss', seeds[0], { auto: true });
    await page.evaluate(() => { const g = window.__game, w = g.w, s = w.shoppers[g.me]; let i = 0; while (s.state !== 'out' && w.ms.phase === 'play' && i < 60 * 900) { w.step(); i++; } g.view.interp.reset(w); });
    await sleep(2100);
    await page.keyboard.down('KeyE');
    await page.waitForFunction(() => /FAST FORWARD/.test((document.querySelector('.spec-h') || {}).innerText || ''), null, { timeout: 5000 }).catch(() => {});
    await page.keyboard.up('KeyE');
    await sleep(900);
    await page.keyboard.press('KeyE');
    await sleep(700);
    const st = await page.evaluate(() => { const g = window.__game; return { phase: g.w.ms.phase, mode: g.view.mode, veil: document.querySelector('.hud').classList.contains('ffwd') }; });
    const t0 = Date.now();
    const m = await measure(await film(page, async () => Date.now() - t0 < 1500));
    await shot(page, 'ffcalm-stopped');
    ok(st.phase === 'play' && st.mode === 'chase' && !st.veil, 'stopped half way: back behind the watched shopper, the veil gone', `phase ${st.phase}, camera ${st.mode}, veil ${st.veil}`);
    ok(m.moved >= 0.5, 'and the picture runs again', say(m));
    await page.close();
  }
  await dec.close();
}

// The ending is the winner's shot: the lens should be in front of them for most of it, and on their face as the PA
// names them (about 2.6 s after the buzzer), not on their back.
async function winface() {
  const seeds = (process.env.FUN_SEEDS || '4321,777,2024,31337').split(',').map(Number);
  const out1 = (page) => page.evaluate(() => { const g = window.__game, w = g.w, s = w.shoppers[g.me]; let i = 0; while (s.state !== 'out' && w.ms.phase === 'play' && i < 60 * 900) { w.step(); i++; } g.view.interp.reset(w); return w.time; });
  // every frame after the buzzer: the angle between the winner's facing and the lens (0: face on)
  const sampler = (page) => page.evaluate(() => {
    const R = window.__wf = [];
    const f = () => {
      requestAnimationFrame(f);
      const g = window.__game, w = g.w; if (w.ms.phase !== 'ended') return;
      const s = w.shoppers[w.ms.winners.length ? w.ms.winners[0] : g.me], p = g.view.camera.position;
      let d = Math.abs(Math.atan2(p.z - s.y, p.x - s.x) - s.yaw) % (Math.PI * 2); if (d > Math.PI) d = Math.PI * 2 - d;
      R.push({ t: performance.now(), d: d * 180 / Math.PI, mode: g.view.mode, dist: Math.hypot(p.x - s.x, p.z - s.y) });
    };
    requestAnimationFrame(f);
  });
  const sum = (R) => {
    const t0 = R[0].t, E = R.filter((x) => x.t - t0 <= 5000); let front = 0, behind = 0;
    for (let i = 1; i < E.length; i++) { const dt = (E[i].t - E[i - 1].t) / 1000; if (E[i].d < 75) front += dt; else if (E[i].d > 110) behind += dt; }
    const at = (ms) => { const e = E.find((x) => x.t - t0 >= ms); return e ? Math.round(e.d) : -1; };
    return { front, behind, at26: at(2600), at40: at(4000) };
  };
  const all = { skip: [], full: [] };
  for (const seed of seeds) {
    // skipped to the buzzer
    let page = await open();
    await start(page, 'lss', seed, { auto: true });
    await out1(page); await sleep(1900);
    await sampler(page);
    await page.keyboard.down('KeyE'); await sleep(1000); await page.keyboard.up('KeyE');
    await page.waitForFunction(() => window.__game.w.ms.phase === 'ended', null, { timeout: 60000, polling: 'raf' });
    await sleep(2600); await shot(page, `winface-skip-${seed}-2600ms`);
    await sleep(2600);
    const tEnd = await page.evaluate(() => window.__game.w.time);
    let m = sum(await page.evaluate(() => window.__wf)); all.skip.push(m);
    note(`skipped, seed ${seed}: in front ${m.front.toFixed(2)} s, behind ${m.behind.toFixed(2)} s of the first 5; ${m.at26} deg off the face at 2.6 s, ${m.at40} deg at 4 s`);
    await page.close();
    // watched to the end (run in place to 2.5 s before the same buzzer)
    page = await open();
    await start(page, 'lss', seed, { auto: true });
    await out1(page);
    const end = await page.evaluate(() => { const g = window.__game, w = g.w; const c = () => w.ms.phase === 'play'; let i = 0; const ticks = []; while (c() && i < 60 * 1200) { w.step(); i++; } return w.time; });
    await page.close();
    page = await open();
    await start(page, 'lss', seed, { auto: true });
    await out1(page);
    await page.evaluate((to) => { const g = window.__game, w = g.w; let i = 0; while (w.time < to && w.ms.phase === 'play' && i < 60 * 1200) { w.step(); i++; } g.view.interp.reset(w); }, end - 2.5);
    await sampler(page);
    await page.waitForFunction(() => window.__game.w.ms.phase === 'ended', null, { timeout: 30000, polling: 'raf' }).catch(() => {});
    await sleep(2600); await shot(page, `winface-full-${seed}-2600ms`);
    await sleep(2600);
    const R = await page.evaluate(() => window.__wf);
    if (!R.length) { ok(false, `seed ${seed}: the watched ending was reached`, `buzzer expected at sim ${end.toFixed(1)} s`); await page.close(); continue; }
    m = sum(R); all.full.push(m);
    note(`watched, seed ${seed}: in front ${m.front.toFixed(2)} s, behind ${m.behind.toFixed(2)} s of the first 5; ${m.at26} deg off the face at 2.6 s, ${m.at40} deg at 4 s`);
    await page.close();
    void tEnd;
  }
  for (const k of ['skip', 'full']) {
    const A = all[k]; if (!A.length) continue;
    const mean = (f) => A.reduce((a, b) => a + f(b), 0) / A.length, lab = k === 'skip' ? 'skipped' : 'watched';
    const fr = mean((x) => x.front), be = mean((x) => x.behind), worst = Math.min(...A.map((x) => x.front));
    ok(fr >= 3 && worst >= 2.5, `${lab}: the winner's face is in shot for most of the first five seconds`, `in front ${fr.toFixed(2)} s on average (least ${worst.toFixed(2)} s), behind ${be.toFixed(2)} s, over ${A.length} seeds`);
    ok(A.every((x) => x.at26 >= 0 && x.at26 < 75), `${lab}: the lens is in front of the winner as the PA names them`, A.map((x) => x.at26 + ' deg').join(', '));
  }
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, args: ARGS });
  const fn = { banner, lessons, cardtime, rebind, skip, tie, spectate, lineup, leadcalls, veteran, leadwindow, buzzerstamp, finalcard, endcut, ffcalm, winface }[check];
  if (!fn) { console.log('unknown check ' + check); process.exit(1); }
  try { await fn(); } catch (e) { ok(false, 'driver error', String(e && e.stack || e).slice(0, 400)); }
  const errs = out.console.filter((l) => /\[(error|pageerror)\]/.test(l));
  console.log(`console: ${out.console.length} warnings/errors (${errs.length} errors)${out.console.length ? ' · ' + out.console.slice(0, 3).join(' | ') : ''}`);
  fs.writeFileSync(path.join(outDir, check + '.json'), JSON.stringify(out, null, 1));
  const fails = out.results.filter((r) => !r.ok).length;
  console.log(`${check}: ${out.results.length - fails}/${out.results.length} passed`);
  await browser.close();
  process.exit(fails ? 2 : 0);
})();

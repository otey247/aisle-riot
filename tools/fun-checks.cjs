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
//             a fresh hold skips; a press stops it; HOLDS LATCH arms on a press and a second press cancels; results
//             match an unskipped run
//   tie       the one-minute call (FINAL MINUTE line and alert) on a tie, a sole lead, a small and a large gap
//   spectate  no interact prompt for the shopper being watched
//   lineup    the practice receipt's FIRST EPISODE, by keyboard and by a scripted pad: tonight's contestants with
//             ROLL TAPE focused, then the episode; BACK from the sheet leaves the title on START TOY RUN
//   leadcalls (5+ minutes) a Toy Run on autopilot: every lead call on the alert line with the player's place and gap
//             (FUN_MINUTES=10 for a ten-minute episode, FUN_SEED for another seed; default 8080)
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
  let t0 = Date.now();
  await page.keyboard.down('KeyE'); await sleep(450);
  const arm = await pill(page); await shot(page, 'skip-2b-arming');
  await sleep(390); await shot(page, 'skip-2c-fast-forward');
  await page.keyboard.up('KeyE');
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
  const page = await open({ profile: { ...NEW, matches: 3 } });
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

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, args: ARGS });
  const fn = { banner, lessons, cardtime, rebind, skip, tie, spectate, lineup, leadcalls }[check];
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

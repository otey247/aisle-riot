// Plays the dev build as a new player would: real keyboard and mouse input through Playwright on the GPU,
// a screenshot at every step and after every moment that should give feedback (scores, hits, knockouts,
// leader calls, the final minute, the buzzer, the results).
//   node tools/fun-play.cjs <url> <outDir> <scenario> [w=1280] [h=720]
// Scenarios:
//   menus      boot, title, every mode, locker, settings tabs, how to play, credits, pause
//   practice   the Practice Aisle from the title, every step by hand, then the receipt
//   toyrun     a full Toy Run: the opening by hand, then the AI drives (window.__game.autopilot) to the buzzer
//   lss        a full Last Shopper Standing, same split
//   newplayer  menus + practice + toyrun in one session (a fresh profile)
//   quick      title -> practice step 1 only, for fast before/after checks
// Environment:
//   FUN_PROFILE / FUN_SETTINGS  JSON seeded into localStorage before the page loads (old-profile checks)
//   FUN_MINUTES=5               Toy Run clock option to pick
//   FUN_HAND=90                 seconds of hand play before the autopilot takes over (0: never)
//   FUN_FF=1                    fast-forward the quiet middle of a match (steps the sim; skips presentation)
// Writes <outDir>/NNN-name.png, timeline.json (state + events per shot), console.txt and profile.json (the saved
// profile as the session leaves it: pass it as FUN_PROFILE to play the next sitting as the same player).
// The pointer locks in headless Chromium and movementX follows Playwright mouse moves, so mouse look is real.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const [url, outDir, scenario = 'newplayer', W = '1280', H = '720'] = process.argv.slice(2);
if (!url || !outDir) { console.log('usage: node tools/fun-play.cjs <url> <outDir> <scenario> [w] [h]'); process.exit(1); }
const HAND = +(process.env.FUN_HAND ?? 90);
const MINUTES = +(process.env.FUN_MINUTES ?? 10);
const QUICK = process.env.FUN_QUICKSTART === '1'; // newplayer: start the first episode from the practice receipt
let quickStarted = false;
const SKIP = process.env.FUN_SKIP === '1'; // lss: hold interact to skip ahead once out
const FF = process.env.FUN_FF === '1';
const SENS_PX = 0.0023; // radians per pixel at sens 1 (input.ts)

const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--enable-gpu-rasterization'] });
  const ctx = await browser.newContext({ viewport: { width: +W, height: +H } });
  const seed = { s: process.env.FUN_SETTINGS || null, p: process.env.FUN_PROFILE || null };
  await ctx.addInitScript((seed) => {
    if (sessionStorage.getItem('fun-seeded')) return;
    sessionStorage.setItem('fun-seeded', '1');
    if (seed.s) localStorage.setItem('aisle-riot.settings', seed.s);
    if (seed.p) localStorage.setItem('aisle-riot.profile', seed.p);
  }, seed);
  const page = await ctx.newPage();
  const consoleLines = [];
  page.on('console', (m) => { const t = m.type(); if (t === 'error' || t === 'warning') consoleLines.push(`[${t}] ${m.text()}`); });
  page.on('pageerror', (e) => consoleLines.push(`[pageerror] ${e.message}`));
  const timeline = [];
  let shotN = 0;
  const T0 = Date.now();
  const ev = (fn, arg) => page.evaluate(fn, arg);

  const state = () => ev(() => {
    const g = window.__game; if (!g) return { boot: true };
    const w = g.w, out = { state: g.state, paused: g.paused, screen: g.ui && g.ui.screen };
    const s = w && w.shoppers && w.shoppers[g.me];
    if (s) {
      Object.assign(out, { mode: w.mode, phase: w.ms.phase, time: +w.time.toFixed(1), left: +(w.ms.duration - w.time).toFixed(1),
        me: { x: +s.x.toFixed(2), y: +s.y.toFixed(2), st: s.state, comp: Math.round(s.comp), score: s.score, place: s.place, tote: s.tote.length, cart: s.cartId, gadget: s.gadget && s.gadget.kind, verb: s.verb && (s.verb.label || s.verb.blocked), focus: s.focus && s.focus.kind },
        tut: w.ms.tut ? w.ms.tut.step : undefined, cam: g.view.mode });
    }
    return out;
  });
  async function shot(name, note) {
    const n = String(++shotN).padStart(3, '0');
    const file = `${n}-${name}.png`;
    await page.screenshot({ path: path.join(outDir, file) });
    const st = await state().catch(() => ({}));
    timeline.push({ file, t: +((Date.now() - T0) / 1000).toFixed(1), note: note || '', st });
    fs.writeFileSync(path.join(outDir, 'timeline.json'), JSON.stringify(timeline, null, 1));
    return file;
  }
  // every UI event and PA caption, so the driver can photograph the feedback that follows them
  async function probe() {
    await ev(() => {
      const g = window.__game; if (g.ui.__funWrapped) return;
      window.__fun = [];
      const ui = g.ui, ue = ui.event.bind(ui), uc = ui.caption.bind(ui);
      ui.event = (e, f) => { window.__fun.push({ t: performance.now(), type: e.type, a: e.a, b: e.b, n: e.n, k: e.k }); return ue(e, f); };
      ui.caption = (s, k) => { window.__fun.push({ t: performance.now(), type: 'caption', s, k }); return uc(s, k); };
      ui.__funWrapped = true;
    });
  }
  const drain = () => ev(() => { const a = window.__fun || []; window.__fun = []; return a; });

  // ---------- input ----------
  let mx = +W / 2, my = +H / 2;
  async function mouseDelta(dx, dy) {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 60));
    for (let i = 0; i < steps; i++) { mx += dx / steps; my += dy / steps; await page.mouse.move(mx, my); }
  }
  const sens = async () => ev(() => window.__game.settings.sens || 1);
  let SENS = 1;
  async function turn(dyaw, dpitch = 0) { await mouseDelta(dyaw / (SENS_PX * SENS), dpitch / (SENS_PX * SENS)); }
  async function faceYaw(yaw, pitch) {
    const c = await ev(() => ({ y: window.__game.view.camYaw, p: window.__game.view.camPitch }));
    await turn(wrap(yaw - c.y), pitch === undefined ? 0 : pitch - c.p);
  }
  async function facePoint(x, y, pitch) { const s = (await state()).me; await faceYaw(Math.atan2(y - s.y, x - s.x), pitch); }
  async function hold(code, ms) { await page.keyboard.down(code); await sleep(ms); await page.keyboard.up(code); }
  async function tap(code) { await page.keyboard.down(code); await sleep(70); await page.keyboard.up(code); }
  async function lmb(ms = 70) { await page.mouse.down({ button: 'left' }); await sleep(ms); await page.mouse.up({ button: 'left' }); }
  async function rmb(ms) { await page.mouse.down({ button: 'right' }); await sleep(ms); await page.mouse.up({ button: 'right' }); }
  async function walkTo(tx, ty, o = {}) {
    const r = o.r ?? 0.7, t0 = Date.now(), tmax = o.timeout ?? 20000;
    let pts = null, pi = 0, plan = 0;
    await page.keyboard.down('KeyW'); if (o.sprint) await page.keyboard.down('ShiftLeft');
    try {
      while (Date.now() - t0 < tmax) {
        const s = await ev(() => { const g = window.__game, s = g.w.shoppers[g.me]; return { x: s.x, y: s.y, yaw: g.view.camYaw, st: s.state, ph: g.w.ms.phase }; });
        if (s.ph === 'ended' || s.st === 'ko' || s.st === 'out') return false;
        if (Math.hypot(tx - s.x, ty - s.y) < r) return true;
        if (!pts || Date.now() - plan > 1200) {
          pts = await ev(([sx, sy, tx, ty]) => { const out = []; return window.__game.w.nav.findPath(sx, sy, tx, ty, false, window.__game.w.closed, out) ? out.slice() : null; }, [s.x, s.y, tx, ty]);
          pi = 0; plan = Date.now();
        }
        let wx = tx, wy = ty;
        if (pts && pts.length >= 2) {
          while (pi < pts.length / 2 - 1 && Math.hypot(pts[pi * 2] - s.x, pts[pi * 2 + 1] - s.y) < 0.9) pi++;
          wx = pts[pi * 2]; wy = pts[pi * 2 + 1];
        }
        const d = wrap(Math.atan2(wy - s.y, wx - s.x) - s.yaw);
        await turn(Math.max(-0.5, Math.min(0.5, d)));
        await sleep(30);
      }
      return false;
    } finally { await page.keyboard.up('KeyW'); if (o.sprint) await page.keyboard.up('ShiftLeft'); }
  }
  // nearest shelf bay with stock that the shopper can reach on foot, optionally of one kind
  const nearBay = (kind) => ev((kind) => {
    const g = window.__game, w = g.w, s = w.shoppers[g.me];
    let best = null, bd = 1e9;
    for (const b of w.map.bays) {
      if (!b.items.length || (kind && b.kind !== kind) || w.closed[b.dept]) continue;
      const d = Math.hypot(b.ax - s.x, b.ay - s.y);
      if (d < bd) { bd = d; best = { id: b.id, x: b.x, y: b.y, ax: b.ax, ay: b.ay, kind: b.kind, n: b.items.length }; }
    }
    return best;
  }, kind);

  async function waitFor(fn, arg, ms = 60000) { return page.waitForFunction(fn, arg, { timeout: ms, polling: 100 }); }
  async function waitPhase(phase, ms = 30000) { await waitFor((p) => window.__game.w && window.__game.w.ms.phase === p, phase, ms); }

  // ---------- event-driven captures while a match runs ----------
  const KEEP = new Set(['score', 'ko', 'knockdown', 'jabHit', 'chargeHit', 'tackleHit', 'leader', 'restock', 'restockWarn', 'closeWarn', 'close', 'carpet', 'eliminated', 'buzzer', 'end', 'snatch', 'retagDone', 'grab', 'pickup', 'binTake', 'buildDone', 'tauntDone', 'respawn', 'count', 'horn', 'tutorial', 'guardBreak']);
  const eventsLog = [];
  let lastShot = 0;
  async function watchEvents(meId, label) {
    const evs = await drain();
    const mine = [];
    for (const e of evs) {
      if (!KEEP.has(e.type) && e.type !== 'caption') continue;
      const rel = e.a === meId || e.b === meId;
      eventsLog.push({ ...e, rel, t: +((Date.now() - T0) / 1000).toFixed(1), label });
      if (e.type === 'caption') continue;
      const global = ['leader', 'restock', 'restockWarn', 'closeWarn', 'carpet', 'buzzer', 'end', 'tutorial', 'horn'].includes(e.type);
      if (rel || global) mine.push(e);
    }
    fs.writeFileSync(path.join(outDir, 'events.json'), JSON.stringify(eventsLog, null, 0));
    if (mine.length && Date.now() - lastShot > 1400) {
      const e = mine[mine.length - 1];
      await sleep(e.type === 'score' ? 160 : 260);
      lastShot = Date.now();
      return shot(`${label}-ev-${e.type}${e.rel ? '' : '-g'}`, mine.map((x) => `${x.type}(${x.a ?? ''},${x.b ?? ''},${x.n ?? ''})`).join(' '));
    }
    return null;
  }

  // ---------- scenarios ----------
  async function boot() {
    await page.goto(url);
    await sleep(350);
    await shot('boot-splash');
    await waitFor(() => window.__game && window.__game.state === 'title', null, 180000);
    await sleep(600);
    await probe();
    SENS = await sens();
    await sleep(1600);
    await shot('title');
  }
  async function menus() {
    // walk the mode list with the keyboard; the rules and options change with it
    for (let i = 0; i < 3; i++) { await tap('ArrowDown'); await sleep(450); await shot(`title-down${i + 1}`); }
    for (let i = 0; i < 3; i++) await tap('ArrowUp');
    await sleep(300);
    // sub menus: find the buttons by label and click them like a mouse user
    const clickText = async (txt) => {
      const loc = page.locator('.ar-ui .btn, .ar-ui .tab, .ar-ui .nav', { hasText: txt }).first();
      if (await loc.count()) { await loc.click({ timeout: 3000 }).catch(() => {}); return true; }
      return false;
    };
    for (const [label, name] of [['LOCKER', 'locker'], ['SETTINGS', 'settings'], ['HOW TO PLAY', 'howto'], ['CREDITS', 'credits']]) {
      if (await clickText(label)) {
        await sleep(700); await shot(`menu-${name}`);
        if (name === 'settings') {
          for (const tab of ['GAMEPLAY', 'VIDEO', 'AUDIO', 'ACCESSIBILITY']) { if (await clickText(tab)) { await sleep(450); await shot(`menu-settings-${tab.toLowerCase()}`); } }
        }
        await tap('Escape'); await sleep(500);
      }
    }
    await shot('title-back');
  }
  async function startFromTitle(mode, minutes) {
    // pick the mode with the mouse, set the clock, press start; Toy Run and LSS go through the line-up sheet first
    const t0 = Date.now();
    let clicks = 0;
    const m = page.locator(`.ar-ui .mode[data-mode="${mode}"]`).first();
    if (await m.count()) { await m.click({ timeout: 3000 }).catch(() => {}); }
    await sleep(400);
    if (mode === 'toyrun' && minutes === 5) { const c = page.locator('.ar-ui .opts .seg-o', { hasText: '5 MIN' }).first(); if (await c.count()) await c.click().catch(() => {}); await sleep(300); }
    await shot(`title-pick-${mode}`);
    const start = page.locator('.ar-ui .start').first();
    if (await start.count()) { await start.click().catch(() => {}); clicks++; }
    await sleep(800);
    let st = await state();
    if (st.state === 'title') {
      await shot(`title-lineup-${mode}`);
      const roll = page.locator('.ar-ui .btn-roll').first();
      if (await roll.count()) { await roll.click().catch(() => {}); clicks++; }
      else { await tap('Enter'); clicks++; }
      await sleep(500);
      st = await state();
    }
    console.log(`start ${mode}: ${clicks} activations, state ${st.state} after ${Date.now() - t0} ms`);
    return clicks;
  }
  async function intro(label) {
    // the flyover, the count and the horn: photograph the beats a new player sees
    await sleep(1200); await shot(`${label}-intro1`);
    await sleep(2400); await shot(`${label}-intro2`);
    await waitFor(() => window.__game.w.ms.phase !== 'intro', null, 20000).catch(() => {});
    await sleep(700); await shot(`${label}-count`);
    await waitPhase('play', 10000).catch(() => {});
    await sleep(250); await shot(`${label}-go`);
    await sleep(1600); await shot(`${label}-go2`);
  }

  async function practice() {
    const label = 'pr';
    await intro(label);
    const meId = await ev(() => window.__game.me);
    const tutStep = async () => (await state()).tut;
    // 0: sweep the shelf beside the door
    await walkTo(14.3, 2.2, { r: 0.8 });
    let b = await nearBay('game');
    await walkTo(b.ax, b.ay, { r: 0.45 });
    await facePoint(b.x, b.y, 0.45);
    await sleep(400); await shot(`${label}-s0-aim`);
    await page.keyboard.down('KeyE');
    for (let i = 0; i < 30 && (await tutStep()) === 0; i++) { await sleep(200); if (i === 4) await shot(`${label}-s0-sweeping`); await watchEvents(meId, label); }
    await page.keyboard.up('KeyE');
    await sleep(300); await shot(`${label}-s1-card`);
    // 1: grab the brick tub, open the tote with the gear wheel, build
    b = await nearBay('bricks');
    if (b) {
      await walkTo(b.ax, b.ay, { r: 0.45 });
      await facePoint(b.x, b.y, 0.45);
      await sleep(300);
      await tap('KeyE'); await sleep(600); await watchEvents(meId, label);
      await shot(`${label}-s1-grabbed`);
      await faceYaw((await ev(() => window.__game.view.camYaw)) + Math.PI, 0.35); // turn round to open floor
      await page.keyboard.down('KeyQ'); await sleep(450); await shot(`${label}-s1-wheel`);
      // flick toward the Brick Tub tile, wherever the wheel put it
      const dir = await ev(() => {
        const t = [...document.querySelectorAll('.wheel-tile')].find((t) => (t.querySelector('.ic')?.getAttribute('style') || '').includes('--ic-bricks'));
        if (!t) return null;
        const d = t.closest('.wheel-disc').getBoundingClientRect(), r = t.getBoundingClientRect();
        return { x: r.x + r.width / 2 - (d.x + d.width / 2), y: r.y + r.height / 2 - (d.y + d.height / 2) };
      });
      const dl = dir ? Math.hypot(dir.x, dir.y) || 1 : 1;
      await mouseDelta(dir ? dir.x / dl * 110 : 0, dir ? dir.y / dl * 110 : -110); await sleep(300); await shot(`${label}-s1-wheel-pick`);
      await page.keyboard.up('KeyQ'); await sleep(500); await shot(`${label}-s1-preview`);
      // a red preview: walk to open floor off the main aisle (what a player has to work out), then build
      for (let attempt = 0; attempt < 5 && (await tutStep()) === 1; attempt++) {
        const pv = await ev(() => { const s = window.__game.w.shoppers[window.__game.me]; return s.preview ? { ok: s.preview.ok, reason: s.preview.reason } : null; });
        if (!pv) break;
        if (!pv.ok) {
          const spot = await ev(() => {
            const g = window.__game, w = g.w, s = w.shoppers[g.me], m = w.map;
            const hit = (x, y, r, list) => list.some((b) => x > b.x0 - r && x < b.x1 + r && y > b.y0 - r && y < b.y1 + r);
            let best = null, bd = 1e9;
            for (let x = s.x - 12; x <= s.x + 12; x += 0.5) for (let y = s.y - 12; y <= s.y + 12; y += 0.5) {
              if (x < 3 || y < 3 || x > 81 || y > 81 || Math.hypot(x - 42, y - 42) < 5) continue;
              if (hit(x, y, 2.2, m.lanes) || hit(x, y, 2.0, m.solids) || hit(x, y, 2.0, m.pads) || hit(x, y, 2.0, m.doorZones)) continue;
              const d = Math.hypot(x - s.x, y - s.y);
              if (d < bd) { bd = d; best = { x, y }; }
            }
            return best;
          });
          if (!spot) break;
          const me = (await state()).me;
          const a = Math.atan2(spot.y - me.y, spot.x - me.x);
          await walkTo(spot.x - Math.cos(a) * 2.2, spot.y - Math.sin(a) * 2.2, { r: 0.5, timeout: 8000 });
          await facePoint(spot.x, spot.y, 0.5);
          await sleep(400);
          await shot(`${label}-s1-preview-moved${attempt}`, JSON.stringify(pv));
          continue;
        }
        await page.keyboard.down('KeyE');
        for (let i = 0; i < 20 && (await tutStep()) === 1; i++) { await sleep(200); if (i === 5) await shot(`${label}-s1-building`); }
        await page.keyboard.up('KeyE');
      }
      await watchEvents(meId, label);
      await sleep(400); await shot(`${label}-s2-card`);
    }
    // 2: the practice shopper wheels the cart away: chase, jab from the side, retag
    for (let k = 0; k < 40 && (await tutStep()) === 2; k++) {
      const t = await ev(() => { const w = window.__game.w, r = w.shoppers[1], c = w.carts[0], me = w.shoppers[0]; return { rx: r.x, ry: r.y, rst: r.state, cx: c.x, cy: c.y, cyaw: c.yaw, cown: c.owner, drv: c.driver, mx: me.x, my: me.y, cart: me.cartId, verb: me.verb && (me.verb.label || me.verb.blocked), focus: me.focus && me.focus.kind }; });
      if (t.drv === 1) {
        // come in from the side of the cart, then jab the driver
        const sx = t.cx - Math.sin(t.cyaw) * 1.2, sy = t.cy + Math.cos(t.cyaw) * 1.2;
        if (Math.hypot(t.mx - t.rx, t.my - t.ry) > 1.6) await walkTo(sx, sy, { r: 0.9, timeout: 2500, sprint: true });
        await facePoint(t.rx, t.ry, 0.2);
        await lmb(); await sleep(260); await lmb(); await sleep(260); await lmb(); await sleep(300);
        if (k === 1) await shot(`${label}-s2-jab`);
      } else if (t.cown !== 0) {
        // shaken off: hold interact on the handle to retag
        const hx = t.cx - Math.cos(t.cyaw) * 1.05, hy = t.cy - Math.sin(t.cyaw) * 1.05;
        await walkTo(hx, hy, { r: 0.5, timeout: 4000 });
        await facePoint(t.cx, t.cy, 0.35);
        await page.keyboard.down('KeyE'); await sleep(700); await shot(`${label}-s2-retag`); await sleep(1900); await page.keyboard.up('KeyE');
      } else await sleep(300);
      await watchEvents(meId, label);
    }
    await sleep(300); await shot(`${label}-s3-card`);
    await tap('KeyF'); await sleep(300); // let go of the cart if gripped
    // 3: put them on the floor: sprint tackle, then combo
    for (let k = 0; k < 14 && (await tutStep()) === 3; k++) {
      const r = await ev(() => { const r = window.__game.w.shoppers[1]; return { x: r.x, y: r.y }; });
      await walkTo(r.x, r.y, { r: 3.2, timeout: 3000, sprint: true });
      await facePoint(r.x, r.y, 0.2);
      if (k % 2 === 0) { await page.keyboard.down('KeyW'); await page.keyboard.down('ShiftLeft'); await sleep(350); await lmb(); await sleep(250); await page.keyboard.up('ShiftLeft'); await page.keyboard.up('KeyW'); }
      else { await walkTo(r.x, r.y, { r: 1.2, timeout: 1500 }); await lmb(); await sleep(240); await lmb(); await sleep(240); await lmb(); }
      await sleep(250);
      const f = await watchEvents(meId, label);
      if (k === 0 && !f) await shot(`${label}-s3-swing`);
    }
    await sleep(300); await shot(`${label}-s4-card`);
    // 4: taunt
    await sleep(500); await tap('KeyT'); await sleep(450); await shot(`${label}-s4-taunt`);
    for (let i = 0; i < 20 && (await tutStep()) === 4; i++) await sleep(200);
    await watchEvents(meId, label);
    await sleep(500); await shot(`${label}-s5-buzzer`);
    for (let i = 0; i < 40 && (await tutStep()) === 5; i++) await sleep(200);
    await sleep(600); await shot(`${label}-s6-closing`);
    // 6: closing time: follow the arrows to the rocket at the Demo Court
    await walkTo(42, 40, { r: 7.5, timeout: 40000, sprint: true });
    await shot(`${label}-s7-done`);
    await waitFor(() => window.__game.state !== 'play', null, 30000).catch(() => {});
    await sleep(800); await shot(`${label}-ending`);
    await results(label);
  }

  async function results(label) {
    await waitFor(() => window.__game.ui.screen === 'results', null, 40000).catch(() => {});
    await sleep(600); await shot(`${label}-results-0s`);
    await sleep(2400); await shot(`${label}-results-3s`);
    await sleep(3000); await shot(`${label}-results-6s`);
    await page.mouse.wheel(0, 900); await sleep(700); await shot(`${label}-results-scrolled`);
    await sleep(2500); await shot(`${label}-results-9s`);
  }

  async function handPlay(label, seconds) {
    // a new player's opening: sweep the nearest shelf into the tote, find the cart, fill it
    const meId = await ev(() => window.__game.me);
    const tEnd = Date.now() + seconds * 1000;
    let n = 0, prevTote = -1;
    while (Date.now() < tEnd) {
      const st = await state();
      if (st.phase !== 'play') break;
      if (st.me.st === 'ko' || st.me.st === 'out') { await sleep(500); await watchEvents(meId, label); continue; }
      const b = await nearBay();
      if (!b) { await sleep(500); continue; }
      await walkTo(b.ax, b.ay, { r: 0.5, timeout: 8000, sprint: n % 2 === 0 });
      await facePoint(b.x, b.y, 0.45);
      await page.keyboard.down('KeyE');
      for (let i = 0; i < 12; i++) { await sleep(200); if ((await watchEvents(meId, label)) === null && i === 3 && n < 2) await shot(`${label}-hand-sweep${n}`); }
      await page.keyboard.up('KeyE');
      n++;
      const me = (await state()).me;
      // bulky boxes fill the tote at two: load once anything is in it and the last sweep added nothing, or at three
      if (me.tote >= 3 || (me.tote >= 1 && me.tote === prevTote)) {
        // carry it to the cart and load it
        const c = await ev(() => { const w = window.__game.w, s = w.shoppers[window.__game.me]; const c = s.cartId >= 0 ? w.carts[s.cartId] : null; return c ? { x: c.x, y: c.y, yaw: c.yaw } : null; });
        if (c) {
          const hx = c.x - Math.cos(c.yaw) * 1.05, hy = c.y - Math.sin(c.yaw) * 1.05;
          await walkTo(hx, hy, { r: 0.6, timeout: 10000, sprint: true });
          await facePoint(c.x, c.y, 0.35);
          await page.keyboard.down('KeyE'); for (let i = 0; i < 10; i++) { await sleep(200); await watchEvents(meId, label); } await page.keyboard.up('KeyE');
          await shot(`${label}-hand-load${n}`);
          // grip the handle and push the cart to the next shelf, sweeping straight in
          await tap('KeyE'); await sleep(400);
          if ((await state()).me.st === 'cart') {
            const b2 = await nearBay();
            if (b2) {
              await walkTo(b2.ax, b2.ay, { r: 1.6, timeout: 9000 });
              await facePoint(b2.x, b2.y, 0.35);
              await page.keyboard.down('KeyE'); for (let i = 0; i < 12; i++) { await sleep(200); await watchEvents(meId, label); } await page.keyboard.up('KeyE');
              await shot(`${label}-hand-push${n}`);
            }
          }
          await tap('KeyF');
        }
      }
      prevTote = (await state()).me.tote;
    }
  }
  async function matchLoop(label, opts = {}) {
    const meId = await ev(() => window.__game.me);
    let lastPeriodic = Date.now();
    let ffDone = false, finalMinute = false, skipped = false, outSince = 0;
    while (true) {
      const st = await state();
      if (st.state !== 'play' || st.phase === 'ended') break;
      if (FF && !ffDone && st.time > 75) {
        // skip the quiet middle: step the sim straight to the last 75 seconds (Toy Run) or to the first closure warning
        const target = opts.ffTo ?? 0;
        if (target > st.time) { await ev((n) => { for (let i = 0; i < n; i++) window.__game.w.step(); }, Math.round((target - st.time) * 60)); await drain(); }
        ffDone = true;
      }
      if (st.left !== undefined && st.left < 62 && !finalMinute) { finalMinute = true; await sleep(1200); await shot(`${label}-final-minute`); }
      if (SKIP && st.me && st.me.st === 'out' && !skipped) {
        // out early: watch a few seconds, then hold interact to run ahead to the buzzer
        if (!outSince) outSince = Date.now();
        else if (Date.now() - outSince > 9000) {
          skipped = true;
          await shot(`${label}-spectate-hint`);
          await page.keyboard.down('KeyE'); await sleep(450); await shot(`${label}-skip-arming`); await sleep(750); await page.keyboard.up('KeyE');
          await sleep(300); await shot(`${label}-fast-forward`);
          timeline.push({ note: `skip requested at sim ${st.time}` });
        }
      }
      const f = await watchEvents(meId, label);
      if (!f && Date.now() - lastPeriodic > (opts.every ?? 15000)) { lastPeriodic = Date.now(); await shot(`${label}-t${Math.round(st.time)}`); }
      else if (f) lastPeriodic = Date.now();
      await sleep(120);
    }
    await sleep(300); await shot(`${label}-buzzer`);
    for (let i = 0; i < 4; i++) { await sleep(1300); await shot(`${label}-ending${i}`); }
  }

  async function match(mode) {
    const label = mode === 'toyrun' ? 'tr' : 'lss';
    if (!quickStarted) {
      const clicks = await startFromTitle(mode, MINUTES);
      timeline.push({ note: `activations to start ${mode}: ${clicks}` });
    }
    quickStarted = false;
    await intro(label);
    await ev(() => { window.__game.input.requestLock = () => {}; });
    if (HAND > 0) await handPlay(label, HAND);
    await ev(() => window.__game.autopilot(true));
    await shot(`${label}-autopilot`);
    const dur = await ev(() => window.__game.w.opts.duration);
    await matchLoop(label, { ffTo: mode === 'toyrun' ? dur - 80 : 170 });
    await results(label);
    // back to the title from the receipt
    const menu = page.locator('.ar-ui .btn', { hasText: 'MAIN MENU' }).first();
    if (await menu.count()) { await menu.click().catch(() => {}); await sleep(1500); await shot(`${label}-back-title`); }
  }
  async function pauseCheck() {
    await tap('Escape'); await sleep(700); await shot('pause');
    await tap('Escape'); await sleep(500);
  }

  try {
    await boot();
    if (scenario === 'menus' || scenario === 'newplayer') await menus();
    if (scenario === 'practice' || scenario === 'newplayer') {
      const clicks = await startFromTitle('practice');
      timeline.push({ note: `activations to start practice: ${clicks}` });
      await practice();
      if (QUICK && scenario === 'newplayer') {
        // the receipt's focused primary button: tonight's contestants on the title (ROLL TAPE focused), then the episode
        // (builds before the line-up step started the episode on the first press)
        let presses = 1;
        await tap('Enter');
        const lineup = () => { const sh = document.querySelector('.ar-ui .sheet'); return window.__game.state === 'play' ? 'play' : sh && !sh.classList.contains('off') && sh.dataset.sheet === 'lineup' ? 'lineup' : ''; };
        let where = await waitFor(lineup, null, 8000).then(h => h.jsonValue()).catch(() => '');
        if (where === 'lineup') { await sleep(1200); await shot('lineup-from-receipt'); await tap('Enter'); presses++; }
        let ok = await waitFor(() => window.__game.state === 'play', null, 8000).then(() => true).catch(() => false);
        if (!ok) { await page.locator('.ar-ui .btn-primary').first().click().catch(() => {}); ok = await waitFor(() => window.__game.state === 'play', null, 6000).then(() => true).catch(() => false); timeline.push({ note: 'Enter did not start the episode; clicked the primary button' }); }
        timeline.push({ note: `first episode from the practice receipt: ${ok ? 'started' : 'FAILED'} after ${presses} press(es)${where === 'lineup' ? ', through the line-up' : ''}` });
        quickStarted = ok;
      } else {
        const menu = page.locator('.ar-ui .btn', { hasText: 'MAIN MENU' }).first();
        if (await menu.count()) { await menu.click().catch(() => {}); await waitFor(() => window.__game.state === 'title', null, 15000).catch(() => {}); await sleep(1800); await shot('title-after-practice'); }
      }
    }
    if (scenario === 'quick') {
      await startFromTitle('practice');
      await intro('q');
      await pauseCheck();
    }
    if (scenario === 'toyrun' || scenario === 'newplayer') await match('toyrun');
    if (scenario === 'lss') await match('lss');
  } catch (e) {
    console.log('driver error: ' + (e && e.stack || e));
    await shot('driver-error').catch(() => {});
  }
  // the saved profile as this session leaves it: FUN_PROFILE for the next one (the same player, a later sitting)
  const saved = await ev(() => localStorage.getItem('aisle-riot.profile')).catch(() => null);
  if (saved) fs.writeFileSync(path.join(outDir, 'profile.json'), saved);
  fs.writeFileSync(path.join(outDir, 'console.txt'), consoleLines.join('\n'));
  fs.writeFileSync(path.join(outDir, 'timeline.json'), JSON.stringify(timeline, null, 1));
  console.log(`${shotN} shots, ${consoleLines.length} console warnings/errors -> ${outDir}`);
  await browser.close();
})();

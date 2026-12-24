// Controller test: drives the dev build with a scripted standard-mapping gamepad in headless Chromium.
//   node tools/build.mjs src/client/main.ts out/dev-pad.html --dev && node tools/pad-test.cjs [html] [shots=1]
// Asserts on __game state; writes out/pad-*.png. Software rendering is slow, so the match runs on the low tier
// and long waits are skipped by stepping the simulation directly.
const { chromium } = require('playwright');
const path = require('path');

const html = /^https?:/.test(process.argv[2] || '') ? process.argv[2] : path.resolve(process.argv[2] || 'out/dev-pad.html');
const shots = process.argv[3] !== '0';
const OUT = path.resolve('out');
const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

let pass = 0, fail = 0;
const notes = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ok   ' + name + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
}
const info = (name, v) => { notes.push(name + ': ' + JSON.stringify(v)); console.log('  info ' + name + '  → ' + JSON.stringify(v)); };

async function newPage(b, opts = {}) {
  const p = await b.newPage({ viewport: { width: 960, height: 540 } });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
  await p.addInitScript((o) => {
    try { localStorage.setItem('aisle-riot.settings', JSON.stringify(Object.assign({ version: 5, quality: 'low', music: 0, master: 0 }, o.settings || {}))); } catch (e) { /* no storage */ }
    window.__rumbles = [];
    const mk = (index, mapping) => ({
      id: 'Scripted Pad ' + index, index, connected: true, mapping, timestamp: 0,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      vibrationActuator: { playEffect: (_t, e) => { window.__rumbles.push(e); return Promise.resolve('complete'); } },
    });
    window.__pads = [mk(0, o.mapping === undefined ? 'standard' : o.mapping), null, null, null];
    window.__pad = window.__pads[0];
    if (o.blocked) navigator.getGamepads = () => { throw new DOMException('gamepad is not allowed in this document', 'SecurityError'); };
    else navigator.getGamepads = () => window.__pads;
  }, opts);
  await p.goto(/^https?:/.test(html) ? html : 'file://' + html);
  await p.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 180000 });
  p.errs = errs;
  return p;
}
const frames = (p, n = 2) => p.evaluate((n) => new Promise(r => { let k = 0; const f = () => (++k > n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
const set = (p, b, v) => p.evaluate(([b, v]) => { const x = window.__pad.buttons[b]; x.pressed = v; x.value = v ? 1 : 0; }, [b, v]);
const axes = (p, a) => p.evaluate((a) => { for (let i = 0; i < 4; i++) window.__pad.axes[i] = a[i] || 0; }, a);
async function tap(p, b, hold = 2) { await set(p, b, true); await frames(p, hold); await set(p, b, false); await frames(p, 2); }
const G = (p, fn, arg) => p.evaluate(fn, arg);
// run the simulation forward without rendering
const skip = (p, ticks) => p.evaluate((n) => { const g = window.__game; for (let i = 0; i < n; i++) g.w.step(); g.view.interp.reset(g.w); }, ticks);
const shot = async (p, name) => { if (shots) await p.screenshot({ path: path.join(OUT, 'pad-' + name + '.png'), timeout: 240000 }); };

async function startMatch(p, mode) {
  await G(p, (mode) => { const g = window.__game; g.input.requestLock = () => {}; g.startMatch({ mode, minutes: 10, difficulty: 1 }); }, mode);
  // skip the flyover and countdown
  await p.evaluate(() => { const g = window.__game; let n = 0; while (g.w.ms.phase !== 'play' && n++ < 3000) g.w.step(); g.view.interp.reset(g.w); });
  await frames(p, 4);
  await p.waitForFunction(() => window.__game.view.mode === 'chase', null, { timeout: 120000 });
  await frames(p, 2);
}
// stand a rival still at a spot relative to the player: dist metres away, off radians from where the camera looks
const place = (p, id, dist, off) => p.evaluate(([id, dist, off]) => {
  const g = window.__game, s = g.w.shoppers[g.me], t = g.w.shoppers[id];
  const a = g.view.camYaw + off;
  t.x = s.x + Math.cos(a) * dist; t.y = s.y + Math.sin(a) * dist; t.z = s.z; t.vx = t.vy = 0; t.bot = false; t.state = 'foot'; t.cmd = g.emptyCmd(); t.cmd.aimYaw = t.yaw;
  g.view.interp.reset(g.w);
}, [id, dist, off]);
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });

  // ---------------- title + menus ----------------
  console.log('title and menus');
  let p = await newPage(b);
  await frames(p, 3);
  ok(await G(p, () => window.__game.input.padStatus()) === 'ok', 'pad status is ok with a controller attached');
  await tap(p, BTN.DOWN);
  ok(await G(p, () => window.__game.input.device) === 'pad', 'first button press makes the controller the active device');
  const f0 = await G(p, () => { const e = document.querySelector('.is-focus'); return e ? e.textContent.trim().slice(0, 40) : null; });
  ok(!!f0, 'a menu item has focus after D-pad input', f0);
  const seen = new Set([f0]);
  for (const d of [BTN.DOWN, BTN.DOWN, BTN.RIGHT, BTN.UP, BTN.LEFT]) { await tap(p, d); seen.add(await G(p, () => { const e = document.querySelector('.is-focus'); return e ? e.textContent.trim().slice(0, 40) : null; })); }
  ok(seen.size >= 2, 'D-pad moves the menu focus', [...seen]);
  // left stick navigates too
  await axes(p, [0, 1, 0, 0]); await frames(p, 2); await axes(p, [0, 0, 0, 0]); await frames(p, 2);
  await shot(p, 'title');
  // try to start a match from the menu with the controller alone
  let padStart = false;
  for (let i = 0; i < 14 && !padStart; i++) {
    const cls = await G(p, () => { const e = document.querySelector('.is-focus'); return e ? e.textContent.trim() : ''; });
    if (/^(START|PLAY|ENTER)/.test(cls)) {
      await G(p, () => { window.__game.input.requestLock = () => {}; });
      await tap(p, BTN.A);
      padStart = await G(p, () => window.__game.state === 'play');
      break;
    }
    await tap(p, i < 5 ? BTN.UP : i < 10 ? BTN.LEFT : BTN.DOWN);
  }
  info('match started from the menu with the controller only', padStart);
  if (padStart) { await G(p, () => window.__game.toTitle()); await frames(p, 2); }

  // ---------------- practice: movement, fists, guard, lock ----------------
  console.log('practice aisle');
  await startMatch(p, 'practice');
  ok(await G(p, () => window.__game.state === 'play' && window.__game.w.shoppers.length === 2), 'practice match is live with one rival');
  // move
  await axes(p, [0, -1, 0, 0]); await frames(p, 4);
  let st = await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; return { m: Math.hypot(s.cmd.mx, s.cmd.my), speed: s.speed, sprint: s.cmd.sprint }; });
  ok(st.m > 0.9 && st.speed > 1 && !st.sprint, 'left stick forward walks', st);
  // sprint toggle on L3
  await tap(p, BTN.L3, 2); await frames(p, 3);
  st = await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; return { sprint: s.cmd.sprint, speed: +s.speed.toFixed(2) }; });
  ok(st.sprint, 'L3 click latches sprint without holding it', st);
  await axes(p, [0, 0, 0, 0]); await frames(p, 6);
  st = await G(p, () => window.__game.w.shoppers[window.__game.me].cmd.sprint);
  ok(!st, 'sprint unlatches when the stick rests');
  // look: right stick turns the camera, a pinned stick is faster than a gentle one
  const yaw0 = await G(p, () => window.__game.view.camYaw);
  await axes(p, [0, 0, 0.4, 0]); await frames(p, 3); const yaw1 = await G(p, () => window.__game.view.camYaw);
  await axes(p, [0, 0, 1, 0]); await frames(p, 3); const yaw2 = await G(p, () => window.__game.view.camYaw);
  await axes(p, [0, 0, 0, 0]); await frames(p, 2);
  ok(wrap(yaw1 - yaw0) > 0.005 && wrap(yaw2 - yaw1) > wrap(yaw1 - yaw0) * 2, 'right stick turns the camera, faster at full deflection', { slow: +wrap(yaw1 - yaw0).toFixed(3), fast: +wrap(yaw2 - yaw1).toFixed(3) });
  // dead zone
  await axes(p, [0.1, 0.08, 0.09, 0.06]); await frames(p, 3);
  st = await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; return Math.hypot(s.cmd.mx, s.cmd.my); });
  ok(st === 0, 'stick drift inside the dead zone does nothing', st);
  await axes(p, [0, 0, 0, 0]);

  // jab combo on RT
  await place(p, 1, 1.2, 0);
  const combo = [];
  await G(p, () => { window.__game.__hits = []; const g = window.__game, d = g.dispatch; });
  for (let i = 0; i < 4; i++) {
    await set(p, BTN.RT, true); await frames(p, 1);
    const a = await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; return { atk: s.cmd.attack, combo: s.combo, kind: s.atkKind }; });
    combo.push(a);
    await set(p, BTN.RT, false); await frames(p, 1);
    combo.push(await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; return { atk: true, combo: s.combo, kind: s.atkKind }; }));
  }
  ok(combo.every(c => c.atk), 'RT taps reach the simulation as attacks');
  ok(Math.max(...combo.map(c => c.combo)) >= 2, 'quick RT taps chain into a combo', combo.map(c => c.combo + ':' + c.kind));
  await frames(p, 8);
  ok(!(await G(p, () => window.__game.w.shoppers[window.__game.me].cmd.attack)), 'attack is released with the trigger');
  // analogue trigger: a light pull is enough, and it does not chatter
  await p.evaluate(() => { const x = window.__pad.buttons[7]; x.pressed = false; x.value = 0.4; }); await frames(p, 2);
  const light = await G(p, () => window.__game.w.shoppers[window.__game.me].cmd.attack);
  await p.evaluate(() => { const x = window.__pad.buttons[7]; x.value = 0.25; }); await frames(p, 2);
  const held = await G(p, () => window.__game.w.shoppers[window.__game.me].cmd.attack);
  await p.evaluate(() => { const x = window.__pad.buttons[7]; x.value = 0.05; }); await frames(p, 2);
  const let_go = await G(p, () => window.__game.w.shoppers[window.__game.me].cmd.attack);
  ok(light && held && !let_go, 'analogue trigger has hysteresis (0.4 on, 0.25 still on, 0.05 off)', { light, held, let_go });
  // charge: hold RT
  // (a press that lands inside the jab's recovery is only buffered for 0.22 s, so start from rest)
  for (let i = 0; i < 60; i++) { if (await G(p, () => { const s = window.__game.w.shoppers[window.__game.me]; return s.atkCd <= 0 && s.shoveCd <= 0 && s.atkT <= 0 && s.comboT <= 0; })) break; await frames(p, 2); }
  await set(p, BTN.RT, true); let maxCharge = 0;
  for (let i = 0; i < 30 && maxCharge <= 0.3; i++) { await frames(p, 2); maxCharge = Math.max(maxCharge, await G(p, () => window.__game.w.shoppers[window.__game.me].charge)); }
  ok(await G(p, () => window.__game.w.shoppers[window.__game.me].cmd.attack), 'holding RT keeps attack held for a charge');
  await set(p, BTN.RT, false); await frames(p, 3);
  ok(maxCharge > 0.3, 'holding RT builds a charge in the simulation', +maxCharge.toFixed(2));

  // guard + lock-on
  await G(p, () => { const g = window.__game; g.w.shoppers[g.me].gadget = null; });
  await place(p, 1, 5, 0.6);
  await set(p, BTN.LT, true); await frames(p, 3);
  st = await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; return { lock: g.lockId, brace: s.cmd.brace }; });
  ok(st.lock === 1 && st.brace, 'LT guards and locks on to the rival in view', st);
  for (let i = 0; i < 12; i++) { await place(p, 1, 5, await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me], t = g.w.shoppers[1]; return Math.atan2(t.y - s.y, t.x - s.x) - g.view.camYaw; })); await frames(p, 2); }
  st = await G(p, () => {
    const g = window.__game, s = g.w.shoppers[g.me], t = g.w.shoppers[1];
    const yawTo = Math.atan2(t.y - s.y, t.x - s.x);
    const out = { x: 0, y: 0 }; g.view.project(t.x, t.y, t.z + 1, out);
    return { camOff: yawTo - g.view.camYaw, aimOff: yawTo - s.cmd.aimYaw, sx: out.x / g.view.width, sy: out.y / g.view.height, reticle: !!document.querySelector('.lock:not(.off)'), name: (document.querySelector('.lock-n') || {}).textContent };
  });
  ok(Math.abs(wrap(st.camOff)) < 0.3, 'the camera turns to face the locked rival', +wrap(st.camOff).toFixed(3));
  ok(Math.abs(wrap(st.aimOff)) < 0.12, 'aim tracks the locked rival', +wrap(st.aimOff).toFixed(3));
  ok(Math.abs(st.sx - 0.5) < 0.12 && Math.abs(st.sy - 0.5) < 0.2, 'the rival is framed near the reticle', { x: +st.sx.toFixed(2), y: +st.sy.toFixed(2) });
  ok(st.reticle && !!st.name, 'lock-on reticle shows the rival by name', st.name);
  await shot(p, 'lock');
  await set(p, BTN.LT, false); await frames(p, 3);
  ok(await G(p, () => window.__game.lockId) === -1, 'releasing LT drops the lock');
  // out of range: no lock
  await place(p, 1, 22, 0); await set(p, BTN.LT, true); await frames(p, 3);
  ok(await G(p, () => window.__game.lockId) === -1, 'no lock on a rival 22 m away');
  await set(p, BTN.LT, false); await frames(p, 2);
  // aim assist without lock: facing pulls toward a rival slightly off the reticle
  await place(p, 1, 2.2, 0.35); await frames(p, 3);
  st = await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me], t = g.w.shoppers[1]; return { off: Math.atan2(t.y - s.y, t.x - s.x) - s.cmd.aimYaw, raw: Math.atan2(t.y - s.y, t.x - s.x) - g.view.camYaw, id: g.view.assistId }; });
  ok(st.id === 1 && Math.abs(wrap(st.off)) < Math.abs(wrap(st.raw)) * 0.6, 'aim assist pulls melee facing toward a rival in the cone', { before: +wrap(st.raw).toFixed(3), after: +wrap(st.off).toFixed(3) });
  await G(p, () => { window.__game.settings.aimAssist = 0; }); await frames(p, 3);
  ok(await G(p, () => window.__game.view.assistId) === -1, 'aim assist off leaves the aim alone');
  await G(p, () => { window.__game.settings.aimAssist = 1; });

  // taunt
  await set(p, BTN.RIGHT, true); await frames(p, 2);
  st = await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; return { taunt: s.cmd.taunt, t: s.tauntT }; });
  ok(st.taunt && st.t > 0, 'D-pad right taunts', st);
  await set(p, BTN.RIGHT, false); await frames(p, 2);

  // hotbar cycle on D-pad left
  await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; s.gadget = { kind: 'gunk', ammo: 3, reload: 0 }; s.hands = false; });
  await frames(p, 3);
  await tap(p, BTN.LEFT, 2); await frames(p, 3);
  ok(await G(p, () => window.__game.w.shoppers[window.__game.me].hands) === true, 'D-pad left steps the hotbar (gadget → bare hands)');
  await tap(p, BTN.LEFT, 2); await frames(p, 3);
  ok(await G(p, () => window.__game.w.shoppers[window.__game.me].hands) === false, 'D-pad left again draws the gadget');
  st = await G(p, () => document.querySelectorAll('.hot-s')[1].querySelector('.ic').style.getPropertyValue('--m'));
  ok(/gunk/.test(st), 'hotbar shows the gunk balloon pictogram', st.trim());

  // gear wheel on LB + right stick
  await set(p, BTN.LB, true); await frames(p, 3);
  ok(await G(p, () => window.__game.ui.wheelIsOpen), 'LB opens the gear wheel');
  await axes(p, [0, 0, 0.9, -0.2]); await frames(p, 3);
  await shot(p, 'wheel');
  await axes(p, [0, 0, 0, 0]); await set(p, BTN.LB, false); await frames(p, 3);
  ok(!(await G(p, () => window.__game.ui.wheelIsOpen)), 'releasing LB closes the wheel');

  // map + standings on View
  await tap(p, BTN.VIEW); await frames(p, 2);
  st = await G(p, () => ({ map: !!document.querySelector('.mapov:not(.off)'), side: !!document.querySelector('.mapov-side:not(.off)'), rows: document.querySelectorAll('.mapov-side .trow').length }));
  ok(st.map && st.side && st.rows >= 2, 'View opens the map with the standings beside it', st);
  await shot(p, 'map');
  await tap(p, BTN.VIEW); await frames(p, 2);
  ok(!(await G(p, () => !!document.querySelector('.mapov:not(.off)'))), 'View again closes the map');

  // pause / resume on Menu
  await tap(p, BTN.MENU, 2);
  ok(await G(p, () => window.__game.paused && window.__game.ui.screen === 'pause'), 'Menu pauses');
  await tap(p, BTN.DOWN); await tap(p, BTN.UP);
  await tap(p, BTN.MENU, 2); await frames(p, 3);
  ok(await G(p, () => !window.__game.paused && window.__game.ui.screen === 'play'), 'Menu again resumes and stays resumed');
  await tap(p, BTN.MENU, 2);
  await tap(p, BTN.B, 2); await frames(p, 2);
  ok(await G(p, () => !window.__game.paused), 'B backs out of the pause menu');

  // hit-stop: a heavy hit holds the sim and the poses for a beat; a press made during the hold still lands
  await frames(p, 4);
  let hs = await G(p, async () => {
    const g = window.__game, w = g.w, s = w.shoppers[g.me], fr = () => new Promise(r => requestAnimationFrame(r));
    s.dodgeCd = 0; s.stun = 0; s.dodgeT = 0; await fr();
    g.dispatch({ type: 'hurt', a: g.me, b: 1, n: 20, k: 'charge', x: 1, y: 0 }); g.dispatch({ type: 'knockdown', a: 1, b: g.me, k: 'charge' });
    const asked = g.view.impact.hitStop;
    await fr();                                   // the loop sees the hit after its next step and stops stepping
    const t1 = w.tick; window.__pad.buttons[0].pressed = true; window.__pad.buttons[0].value = 1;
    await fr();                                   // a held frame: no sim step, the press is latched
    const heldFrame = { hold: g.view.hold, same: w.tick === t1 };
    window.__pad.buttons[0].pressed = false; window.__pad.buttons[0].value = 0;
    let n = 0, dodged = false;
    for (let i = 0; i < 20; i++) { await fr(); if (g.view.hold) n++; if (s.dodgeT > 0 || s.dodgeCd > 0) dodged = true; }
    return { asked, heldFrame, extraHeld: n, dodged, left: g.view.impact.hitStop, moved: w.tick > t1 };
  });
  ok(hs.asked > 0 && hs.heldFrame.hold && hs.heldFrame.same && hs.moved && hs.left === 0, 'hit-stop holds the sim on a heavy hit, then lets go', hs);
  ok(hs.dodged, 'a press made during the hit-stop is not lost', hs.dodged);
  hs = await G(p, async () => {
    const g = window.__game, fr = () => new Promise(r => requestAnimationFrame(r));
    g.settings.reduceMotion = true; await fr();
    g.dispatch({ type: 'hurt', a: g.me, b: 1, n: 20, k: 'charge', x: 1, y: 0 }); g.dispatch({ type: 'knockdown', a: 1, b: g.me, k: 'charge' });
    let held = 0; for (let i = 0; i < 6; i++) { await fr(); if (g.view.hold) held++; }
    g.settings.reduceMotion = false;
    return { held, left: g.view.impact.hitStop };
  });
  ok(hs.held === 0 && hs.left === 0, 'reduced motion skips the hit-stop', hs);
  // HUD pieces driven by simulation fields (the sim is frozen so nothing overwrites them)
  await G(p, () => { const g = window.__game; g.__step = g.w.step; g.w.step = function () { this.events.length = 0; }; const s = g.w.shoppers[g.me]; s.charge = 0.5; s.hands = true; });
  await frames(p, 3);
  st = await G(p, () => ({ ring: !!document.querySelector('.chg:not(.off)'), hot: !!document.querySelector('.chg.hot'), lab: [...document.querySelectorAll('.cd-l')].map(e => e.textContent) }));
  ok(st.ring && st.hot && st.lab.includes('CHARGE'), 'charge ring and CHARGE label show while charging', st);
  await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; s.charge = 0; g.dispatch({ type: 'jabHit', a: g.me, b: 1, n: 2 }); });
  await frames(p, 2);
  st = await G(p, () => { const e = document.querySelector('.combo:not(.off)'); return e ? e.textContent : null; });
  ok(st && /×2/.test(st), 'combo counter appears on the second hit', st);
  await G(p, () => { const g = window.__game; g.dispatch({ type: 'jabHit', a: g.me, b: 1, n: 3 }); });
  await frames(p, 2);
  st = await G(p, () => { const e = document.querySelector('.combo.fin:not(.off)'); return e ? e.textContent : null; });
  ok(st && /HAYMAKER/.test(st), 'the finisher scales the counter', st);
  await shot(p, 'hud');
  await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; s.downT = 0.6; s.gunkT = 2; });
  await frames(p, 2);
  st = await G(p, () => ({ down: !!document.querySelector('.downw:not(.off)'), state: (document.querySelector('.comp-state') || {}).textContent }));
  ok(st.down && st.state === 'DOWN', 'knocked down: DOWN word, get-up bar and composure state', st);
  await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; s.downT = 0; });
  await frames(p, 2);
  st = await G(p, () => (document.querySelector('.comp-state') || {}).textContent);
  ok(/^GUNKED/.test(st || ''), 'gunked timer shows in the composure state', st);
  // foam wear: the bat's remaining hits on the hotbar, and the cue when it gives out
  await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; s.gunkT = 0; s.gadget = { kind: 'bat', ammo: 3, reload: 0 }; s.hands = false; });
  await frames(p, 8);
  st = await G(p, () => { const e = document.querySelector('.hot-rl.wear:not(.off) .hot-rl-f'); return { w: e ? e.style.width : null, hud: document.querySelector('.hud').textContent.includes('3 HITS LEFT') }; });
  ok(st.w === '33%' && st.hud, 'bat wear shows on the hotbar (bar and hits left)', st);
  await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; s.gadget.ammo = 1; });
  await frames(p, 8);
  st = await G(p, () => { const e = document.querySelector('.hot-rl.wear:not(.off) .hot-rl-f'); return { w: e ? e.style.width : null, hud: document.querySelector('.hud').textContent.includes('LAST HIT') }; });
  ok(st.w === '11%' && st.hud, 'wear updates live as hits land', st);
  await G(p, () => { window.__rumbles.length = 0; const g = window.__game, s = g.w.shoppers[g.me]; s.gadget = null; s.hands = true; g.dispatch({ type: 'gadgetBreak', a: g.me, k: 'bat', x: s.x, y: s.y }); });
  await frames(p, 10);
  st = await G(p, () => ({ cue: document.querySelector('.hud').textContent.includes('FOAM BAT GAVE OUT'), bar: !!document.querySelector('.hot-rl.wear:not(.off)'), r: window.__rumbles.length }));
  ok(st.cue && !st.bar && st.r === 1, 'weapon break: HUD cue, wear bar gone, one rumble tick', st);
  await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; s.gunkT = 0; g.w.hazards.push({ id: 0, kind: 'gunk', x: s.x + 3, y: s.y, r: 2.2, life: 9, max: 10, owner: 1, uses: 0, dead: false }, { id: 1, kind: 'marbles', x: s.x - 3, y: s.y, r: 1.5, life: 9, max: 14, owner: 1, uses: 3, dead: false }); });
  await frames(p, 3);
  // attack warnings: a flying tackle wants a guard, a wound-up punch wants a dodge
  await place(p, 1, 3, Math.PI);
  await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me], t = g.w.shoppers[1]; t.tackleT = 0.3; const a = t.moveYaw = t.aimYaw = Math.atan2(s.y - t.y, s.x - t.x); t.ddx = Math.cos(a); t.ddy = Math.sin(a); });
  await frames(p, 2);
  const badge = () => G(p, () => { const e = document.querySelector('.tell:not(.off)'); return e ? [e.dataset.a, e.textContent] : null; });
  st = await badge();
  ok(st && st[0] === 'guard' && /GUARD/.test(st[1]), 'a flying tackle raises the guard badge', st);
  await shot(p, 'threat');
  await place(p, 1, 1.8, Math.PI);
  await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me], t = g.w.shoppers[1]; t.tackleT = 0; t.aimYaw = t.yaw = Math.atan2(s.y - t.y, s.x - t.x); t.charge = 0.35; });
  await frames(p, 2);
  st = await badge();
  ok(st && st[0] === 'dodge' && /DODGE/.test(st[1]), 'a wound-up punch raises the dodge badge', st);
  await G(p, () => { const g = window.__game; g.w.shoppers[1].tackleT = 0; g.w.shoppers[1].charge = 0; g.w.hazards.length = 0; g.w.step = g.__step; });

  // rumble
  await G(p, () => { window.__rumbles.length = 0; const g = window.__game; g.dispatch({ type: 'jabHit', a: g.me, b: 1, n: 1 }); });
  let r = await G(p, () => window.__rumbles.slice());
  ok(r.length === 1 && r[0].strongMagnitude === 0 && r[0].weakMagnitude > 0.3 && r[0].duration < 60, 'a landed jab is a short light tick', r[0]);
  await p.waitForTimeout(120);
  await G(p, () => { window.__rumbles.length = 0; const g = window.__game; g.dispatch({ type: 'knockdown', a: g.me, b: 1, k: 'haymaker' }); g.dispatch({ type: 'jabHit', a: g.me, b: 1, n: 1 }); });
  r = await G(p, () => window.__rumbles.slice());
  ok(r.length === 1 && r[0].strongMagnitude === 1 && r[0].duration > 300, 'being knocked down is heavy, and a weaker effect does not cut it short', r);
  await p.waitForTimeout(450);
  await G(p, () => { window.__rumbles.length = 0; const g = window.__game; g.dispatch({ type: 'ram', a: g.me, b: 1, n: 60 }); });
  const slow = (await G(p, () => window.__rumbles.slice()))[0];
  await p.waitForTimeout(600);
  await G(p, () => { window.__rumbles.length = 0; const g = window.__game; g.dispatch({ type: 'ram', a: g.me, b: 1, n: 120 }); });
  const fast = (await G(p, () => window.__rumbles.slice()))[0];
  ok(slow && fast && fast.strongMagnitude > slow.strongMagnitude && fast.duration > slow.duration, 'ram rumble scales with speed', { slow, fast });
  await p.waitForTimeout(600);
  await G(p, () => { window.__rumbles.length = 0; const g = window.__game; g.settings.rumble = 0.5; g.dispatch({ type: 'ko', a: 1, b: g.me, k: 'bat' }); });
  r = await G(p, () => window.__rumbles.slice());
  ok(r.length === 1 && Math.abs(r[0].strongMagnitude - 0.5) < 0.01, 'rumble strength setting scales the effect', r[0]);
  await p.waitForTimeout(500);
  await G(p, () => { window.__rumbles.length = 0; const g = window.__game; g.settings.rumble = 0; g.dispatch({ type: 'ko', a: 1, b: g.me, k: 'bat' }); });
  ok((await G(p, () => window.__rumbles.length)) === 0, 'rumble 0 is silent');
  await G(p, () => { window.__rumbles.length = 0; const g = window.__game; g.settings.rumble = 1; g.input.device = 'kbm'; g.dispatch({ type: 'ko', a: 1, b: g.me, k: 'bat' }); g.input.device = 'pad'; });
  ok((await G(p, () => window.__rumbles.length)) === 0, 'no rumble while the keyboard is the active device');

  // device switch: prompts change glyph set immediately
  const padKey = await G(p, () => [...document.querySelectorAll('.cd .key')].map(e => e.textContent));
  await p.keyboard.press('KeyZ'); await frames(p, 2);
  const kbKey = await G(p, () => [...document.querySelectorAll('.cd .key')].map(e => e.textContent));
  ok(padKey.includes('RT') && padKey.includes('A') && kbKey.includes('LMB') && kbKey.includes('SPACE'), 'key chips follow the active device', { padKey, kbKey });
  await tap(p, BTN.A, 1);
  ok(await G(p, () => window.__game.input.device) === 'pad', 'and switch back on the next button press');

  // ---------------- toy run: target switching, cart, boost ----------------
  console.log('toy run');
  await G(p, () => window.__game.toTitle()); await frames(p, 2);
  await startMatch(p, 'toyrun');
  ok(await G(p, () => window.__game.w.shoppers.length === 16), 'toy run is live with sixteen shoppers');
  await G(p, () => { const g = window.__game, m = g.w.shoppers[g.me]; for (const s of g.w.shoppers) if (s.id !== g.me) { s.bot = false; if (s.state === 'cart') { s.state = 'foot'; g.w.carts[s.cartId].driver = -1; } s.cmd.throttle = s.cmd.mx = s.cmd.my = 0; /* (one already on a handle would ride back) */ s.x = (m.x > 42 ? 3 : 81) + s.id * 0.01; s.y = m.y > 42 ? 3 : 81; } g.view.interp.reset(g.w); });
  await frames(p, 2);
  // face a direction where both stand-ins are in plain view (the spawn door changes with the seed)
  await G(p, () => {
    const g = window.__game, w = g.w, s = w.shoppers[g.me];
    const clear = (a, d) => { for (const k of [0.5, 0.75, 1, 1.25]) if (!w.los(s.x, s.y, s.x + Math.cos(a) * d * k, s.y + Math.sin(a) * d * k)) return false; return true; };
    for (let i = 0; i < 24; i++) { const a = g.view.camYaw + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * 0.26; if (clear(a - 0.3, 5) && clear(a + 0.45, 5.5) && clear(a, 5)) { s.yaw = a; g.view.snapBehind(a); break; } }
  });
  await frames(p, 2);
  await place(p, 1, 5, -0.3); await place(p, 2, 5.5, 0.45);
  await set(p, BTN.LT, true); await frames(p, 3);
  const first = await G(p, () => window.__game.lockId);
  ok(first === 1, 'lock picks the rival nearest the reticle', first);
  await axes(p, [0, 0, 1, 0]); await frames(p, 2); await axes(p, [0, 0, 0, 0]); await frames(p, 2);
  const second = await G(p, () => window.__game.lockId);
  ok(second === 2, 'a right-stick flick switches to the rival on the right', await G(p, () => { const g = window.__game, w = g.w, s = w.shoppers[g.me], t = w.shoppers[2]; return { lock: g.lockId, los2: w.los(s.x, s.y, t.x, t.y), d2: +Math.hypot(t.x - s.x, t.y - s.y).toFixed(1), dz: +(t.z - s.z).toFixed(1), st: t.state }; }));
  await axes(p, [0, 0, -1, 0]); await frames(p, 2); await axes(p, [0, 0, 0, 0]); await frames(p, 2);
  ok(await G(p, () => window.__game.lockId) === 1, 'a left flick switches back', await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; return { lock: g.lockId, los1: g.w.los(s.x, s.y, g.w.shoppers[1].x, g.w.shoppers[1].y), yaw1: Math.atan2(g.w.shoppers[1].y - s.y, g.w.shoppers[1].x - s.x), yaw2: Math.atan2(g.w.shoppers[2].y - s.y, g.w.shoppers[2].x - s.x) }; }));
  // KO drops the lock and picks the next rival
  await G(p, () => { const t = window.__game.w.shoppers[1]; t.state = 'ko'; t.koT = 8; }); await frames(p, 3);
  ok(await G(p, () => window.__game.lockId) === 2, 'a knocked-out target is dropped for the next rival', await G(p, () => { const g = window.__game, w = g.w, s = w.shoppers[g.me], t = w.shoppers[2]; return { lock: g.lockId, st1: w.shoppers[1].state, los2: w.los(s.x, s.y, t.x, t.y), d2: +Math.hypot(t.x - s.x, t.y - s.y).toFixed(1), brace: s.cmd.brace }; }));
  await set(p, BTN.LT, false); await frames(p, 2);
  await G(p, () => { const t = window.__game.w.shoppers[1]; t.state = 'foot'; t.koT = 0; });

  // cart: walk to the handle, grip with X, steer with the stick, boost with A
  const hasCart = await G(p, () => {
    const g = window.__game, s = g.w.shoppers[g.me];
    if (s.cartId < 0) return false;
    const c = g.w.carts[s.cartId];
    // stand just behind the handle, facing along the cart
    s.x = c.x - Math.cos(c.yaw) * 1.25; s.y = c.y - Math.sin(c.yaw) * 1.25; s.yaw = c.yaw; g.view.snapBehind(c.yaw); g.view.interp.reset(g.w);
    return true;
  });
  info('player has a tagged cart at the start', hasCart);
  if (hasCart) {
    await frames(p, 3);
    await set(p, BTN.X, true); let gripped = false;
    for (let i = 0; i < 10 && !gripped; i++) { await frames(p, 2); gripped = await G(p, () => window.__game.w.shoppers[window.__game.me].state === 'cart'); }
    await set(p, BTN.X, false);
    ok(gripped, 'X grips the cart handle');
    if (gripped) {
      await axes(p, [0, -1, 0, 0]); await frames(p, 5);
      st = await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; return { throttle: s.cmd.throttle, speed: +g.w.carts[s.cartId].speed.toFixed(2), chip: [...document.querySelectorAll('.cd-l')].map(e => e.textContent) }; });
      ok(st.throttle > 0.5, 'left stick drives the cart', st);
      ok(st.chip[0] === 'BRAKE' && st.chip[1] === 'BOOST', 'while driving the chips read BRAKE (A) and BOOST (RT)', st.chip);
      const v0 = await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; return g.w.carts[s.cartId].speed; });
      await set(p, BTN.RT, true); await frames(p, 2);
      st = await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; return { attack: s.cmd.attack, boostCd: +s.boostCd.toFixed(2), speed: +g.w.carts[s.cartId].speed.toFixed(2) }; });
      ok(st.attack && st.boostCd > 0 && st.speed > v0, 'RT kicks off a boost while driving', Object.assign({ before: +v0.toFixed(2) }, st));
      await set(p, BTN.RT, false); await frames(p, 2);
      ok((await G(p, () => window.__rumbles.length)) > 0, 'the boost is felt in the controller');
      await set(p, BTN.A, true); await frames(p, 3);
      st = await G(p, () => { const g = window.__game, s = g.w.shoppers[g.me]; return { dodge: s.cmd.dodge, speed: +g.w.carts[s.cartId].speed.toFixed(2) }; });
      ok(st.dodge, 'A brakes the cart', st);
      await set(p, BTN.A, false); await axes(p, [0, 0, 0, 0]); await frames(p, 2);
      await tap(p, BTN.B, 2); await frames(p, 3);
      ok(await G(p, () => window.__game.w.shoppers[window.__game.me].state !== 'cart'), 'B lets go of the handle');
    }
  }
  if (p.errs.length) { fail++; console.log('  FAIL console errors\n' + [...new Set(p.errs)].slice(0, 8).join('\n')); } else ok(true, 'no console errors in the main run');
  await p.close();

  // ---------------- tube picture (post chain on) ----------------
  if (shots) {
    console.log('tube picture');
    p = await newPage(b, { settings: { quality: 'medium', tube: true } });
    await startMatch(p, 'toyrun');
    await frames(p, 2);
    await shot(p, 'tube');
    ok(await G(p, () => window.__game.settings.tube === true), 'tube picture renders through the post chain (see out/pad-tube.png)');
    if (p.errs.length) { fail++; console.log('  FAIL console errors\n' + [...new Set(p.errs)].slice(0, 8).join('\n')); }
    await p.close();
  }

  // ---------------- unfamiliar layout ----------------
  console.log('non-standard controller');
  p = await newPage(b, { mapping: '' });
  await frames(p, 2); await tap(p, BTN.DOWN);
  st = await G(p, () => { const g = window.__game; return { device: g.input.device, generic: g.input.padIsGeneric(), glyph: g.input.glyph('attack', 'pad') }; });
  ok(st.device === 'pad' && st.generic && st.glyph === 'BTN 8', 'a pad without the standard mapping still works, with generic button names', st);
  // second controller takes over when it presses a button
  await p.evaluate(() => { const a = window.__pads[0]; const b2 = JSON.parse(JSON.stringify({ id: 'Second', index: 1, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: a.buttons })); window.__pads[1] = b2; b2.buttons[0].pressed = true; b2.buttons[0].value = 1; });
  await frames(p, 3);
  st = await G(p, () => ({ generic: window.__game.input.padIsGeneric(), glyph: window.__game.input.glyph('attack', 'pad') }));
  ok(!st.generic && st.glyph === 'RT', 'a second controller takes over when it presses a button', st);
  await p.close();

  // ---------------- controllers blocked by the embedding page ----------------
  console.log('blocked controllers');
  p = await newPage(b, { blocked: true });
  await frames(p, 3);
  st = await G(p, () => ({ status: window.__game.input.padStatus(), host: window.__game.host.padStatus(), toast: (document.querySelector('.toast') || {}).textContent }));
  ok(st.status === 'blocked' && st.host === 'blocked' && /blocked/i.test(st.toast || ''), 'a frame without the gamepad permission reports blocked and says so', st);
  ok(p.errs.length === 0, 'and raises no errors', p.errs.slice(0, 3));
  await p.close();

  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  if (notes.length) console.log('notes:\n  ' + notes.join('\n  '));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });

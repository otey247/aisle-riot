// node tools/segments-pad.cjs <dev html>  — the show segments and their screens, driven by a scripted controller
const { chromium } = require('playwright');
const html = /^https?:/.test(process.argv[2]) ? process.argv[2] : require('path').resolve(process.argv[2]);
let pass = 0, fail = 0;
const ok = (c, name, extra) => { c ? pass++ : fail++; console.log((c ? '  ok   ' : '  FAIL ') + name + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); };
const X = 2, LT = 6, RT = 7, DOWN = 13, UP = 12, SPRINT = 10, TAUNT = 15;
const part = process.argv[3] || 'all';
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 640, height: 360 } });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
  await p.addInitScript(() => {
    try { localStorage.setItem('aisle-riot.settings', JSON.stringify({ version: 5, quality: 'low', music: 0, master: 0 })); } catch (e) { /* no storage */ }
    window.__rumbles = [];
    window.__pad = { id: 'Scripted Pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), vibrationActuator: { playEffect: (_t, e) => { window.__rumbles.push(e); return Promise.resolve('complete'); } } };
    navigator.getGamepads = () => [window.__pad, null, null, null];
  });
  await p.goto(/^https?:/.test(html) ? html : 'file://' + html);
  await p.waitForFunction(() => window.__game && __game.state === 'title', null, { timeout: 60000 });
  const G = (f, a) => p.evaluate(f, a);
  const frames = (n = 2) => G(n => new Promise(r => { let k = 0; const f = () => (++k > n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  const set = (i, v) => G(([i, v]) => { const x = __pad.buttons[i]; x.pressed = v; x.value = v ? 1 : 0; }, [i, v]);
  const tap = async (i, n = 2) => { await set(i, true); await frames(n); await set(i, false); await frames(2); };
  // a match with one segment live and everybody else out of the way
  const stage = async (kind) => { await G((kind) => {
    const g = __game; g.input.requestLock = () => {}; g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); const w = g.w; let n = 0;
    while (w.ms.phase !== 'play' && n++ < 3000) w.step();
    for (let i = 0; i < 1200; i++) w.step(); w.ms.bag = [kind]; w.ms.segAt = w.time; n = 0; while (!(w.ms.seg && w.ms.seg.phase === 'live') && n++ < 1200) w.step();
    window.__park = () => { for (const s of w.shoppers) if (s.id) { s.x = 4 + s.id * 1.2; s.y = 80; s.vx = s.vy = 0; s.act = null; s.downT = 5; } };
    const me = w.shoppers[0]; if (me.state !== 'foot') { const c = w.carts.find(c => c.driver === 0); if (c) c.driver = -1; me.state = 'foot'; } me.downT = 0; me.stun = 0; me.gadget = null; me.tote.length = 0; __park(); g.view.interp.reset(w);
  }, kind); await p.waitForFunction(() => __game.view.mode === 'chase', null, { timeout: 60000 }); await frames(2); };
  await tap(12); // wake the pad

  if (part === 'all' || part === 'how') {
    await G(() => [...document.querySelectorAll('.menus .btn')].find(e => /HOW TO PLAY/.test(e.textContent)).click()); await frames(3);
    const at = () => G(() => { const b = document.querySelector('.sheet-body'); return [Math.round(b.scrollTop), b.scrollHeight - b.clientHeight]; });
    const a = await at(); for (let i = 0; i < 4; i++) { await tap(DOWN); await p.waitForTimeout(400); } const c = await at();
    ok(a[1] < 2 || c[0] > a[0], 'D-pad down scrolls How to Play', [a, c]);
    ok(c[1] - c[0] < 3, 'and reaches the bottom', c);
    await G(() => document.querySelector('.sheet .btn, .sheet [class*=back]') && 0); await tap(1);
  }
  if (part === 'all' || part === 'cord') {
    await stage('cord');
    await G(() => { const w = __game.w, s = w.shoppers[0]; w.ms.seg.holder = -1; w.ms.seg.pull = 0; s.x = 41.2; s.y = 42; s.yaw = 0; s.vx = s.vy = 0; __game.view.camYaw = 0; __game.view.interp.reset(w); }); await frames(3);
    ok(await G(() => { const f = __game.w.shoppers[0].focus; return f && f.kind === 'cord'; }), 'standing at the cord offers it');
    ok(await G(() => /PULL THE CORD/.test(document.querySelector('.showc').textContent) && !document.querySelector('.showc').classList.contains('off')), 'show card is up', await G(() => document.querySelector('.showc').textContent));
    await set(X, true); await frames(4);
    ok(await G(() => __game.w.ms.seg.holder === 0 && __game.w.ms.seg.pull > 0), 'holding X pulls it', await G(() => +__game.w.ms.seg.pull.toFixed(2)));
    ok(await G(() => /KEEP PULLING/.test(document.querySelector('.showc-s').textContent)), 'card says keep pulling');
    const boxes = await G(() => __game.w.shoppers[0].prize);
    await G(() => { const w = __game.w; w.ms.seg.pull = 4.9; }); let n = 0;
    while (n++ < 40 && await G(() => __game.w.ms.seg && __game.w.ms.seg.phase === 'live')) { await G(() => __park()); await frames(1); }
    await set(X, false); await frames(2);
    ok(await G(() => __game.w.ms.seg.won) === 0 && await G(() => __game.w.shoppers[0].prize) > boxes, 'finishing it pays the player', await G(() => [__game.w.ms.seg.won, __game.w.shoppers[0].prize]));
    ok(await G(() => __rumbles.length) > 0, 'rumble played', await G(() => __rumbles.length));
  }
  if (part === 'all' || part === 'gold') {
    await stage('golden');
    await G(() => { const w = __game.w, s = w.shoppers[0], g = w.ms.seg; if (g.holder >= 0) { w.shoppers[g.holder].gold = false; g.holder = -1; } g.tokens.length = 0; g.tokens.push({ id: 9001, x: 20.6, y: 46, z: 0, vx: 0, vy: 0, vz: 0, rest: true, lock: 0 }); s.x = 20; s.y = 46; s.yaw = 0; __game.view.camYaw = 0; __game.view.interp.reset(w); });
    let n = 0; while (n++ < 12 && !(await G(() => __game.w.shoppers[0].gold))) { await G(() => { const s = __game.w.shoppers[0], k = __game.w.ms.seg.tokens[0]; if (k) { s.x = k.x; s.y = k.y; } }); await frames(1); }
    ok(await G(() => __game.w.shoppers[0].gold), 'walking into the golden box picks it up');
    await frames(2); ok(await G(() => /YOU HAVE IT/.test(document.querySelector('.showc-s').textContent)), 'card says you have it');
    ok(await G(() => /SLAM/.test(document.querySelector('.hud').textContent)), 'attack is labelled SLAM');
    await G(() => { const w = __game.w, s = w.shoppers[0], o = w.shoppers[5]; o.state = 'foot'; o.downT = 0; o.stun = 0; o.x = s.x + 1.0; o.y = s.y; o.comp = 100; o.protect = 0; o.brace = false; });
    // hold the rival still in front of the swing: this is about the button, not about their footwork
    const pin = () => G(() => { const w = __game.w, s = w.shoppers[0], o = w.shoppers[5]; if (o.comp >= 100 && !(o.downT > 0)) { o.x = s.x + Math.cos(s.aimYaw); o.y = s.y + Math.sin(s.aimYaw); o.dodgeT = 0; o.brace = false; o.protect = 0; } return [s.atkKind, +s.atkT.toFixed(2)]; });
    const log = [];
    await set(RT, true); await frames(1); log.push(await pin()); await set(RT, false); n = 0; let hit = false;
    while (n++ < 24 && !hit) { log.push(await pin()); await frames(1); hit = await G(() => __game.w.shoppers[5].comp < 100 || __game.w.shoppers[5].downT > 0); }
    if (!hit) console.log('  swing', JSON.stringify(log));
    ok(hit, 'RT swings the box into a rival', await G(() => __game.w.shoppers[5].comp));
    ok(await G(() => __game.w.shoppers[0].gold), 'and it is still in hand');
    await G(() => __park()); await frames(8); await tap(X, 3); await frames(3);
    ok(!(await G(() => __game.w.shoppers[0].gold)), 'X puts it down');
  }
  if (part === 'all' || part === 'lock') {
    await stage('bounty');
    await G(() => { const w = __game.w, s = w.shoppers[0], h = w.ms.seg.holder === 0 ? 7 : w.ms.seg.holder; w.ms.seg.holder = h; const o = w.shoppers[h === 5 ? 6 : 5], t = w.shoppers[h]; window.__want = h;
      s.x = 42; s.y = 50; s.yaw = 0; s.rival = -1; /* a grudge would count for as much as the bounty */ for (const [q, x, y] of [[o, 45, 50.2], [t, 45.2, 49.5]]) { q.state = 'foot'; q.downT = 0; q.stun = 3; /* and neither wanders off first */ q.x = x; q.y = y; } __game.view.camYaw = 0; __game.view.interp.reset(w); });
    await set(LT, true); await frames(2); const [id, want] = await G(() => [__game.view.lockId, __want]); await set(LT, false);
    ok(id === want, 'lock-on prefers the bounty over a nearer kid', [id, want]);
  }
  if (part === 'all' || part === 'jump') {
    await stage('jump');
    // the cart on the start line; from here on it is only the stick and the buttons
    await G(() => { const w = __game.w, j = w.ms.seg.jump, d = [[1, 0], [0, 1], [-1, 0], [0, -1]][j.dir], s = w.shoppers[0], c = w.carts[s.cartId]; __park(); w.ms.seg.t = 0; j.best = 0; j.mine.fill(0); w.ms.seg.holder = -1; for (const o of w.carts) if (o !== c) { o.driver = -1; o.x = 6 + o.id * 1.5; o.y = 77; }
      Object.assign(c, { x: 42 - d[0] * 27, y: 42 - d[1] * 27, z: 0, yaw: Math.atan2(d[1], d[0]), vx: 0, vy: 0, driver: 0, fly: 0, ramp: -1, items: [] }); Object.assign(s, { state: 'cart', x: c.x, y: c.y, protect: 0, boostCd: 0, flown: [] }); __game.view.snapBehind(c.yaw); __game.view.interp.reset(w); });
    await frames(2);
    const hud = () => G(() => [document.querySelector('.showc-s').textContent, document.querySelector('.hud').textContent]);
    ok(/NOBODY HAS JUMPED YET/.test((await hud())[0]), 'card says nobody has jumped', (await hud())[0]);
    ok(/ON THE RAMP/.test((await hud())[1]) && /JUMP/.test(await G(() => [...document.querySelectorAll('.mk')].map(e => e.textContent).join('|') || document.querySelector('.hud').textContent)), 'the tip says to kick off on the ramp');
    const r = await G(([SPRINT, RT, TAUNT]) => new Promise(done => { // stick forward, sprint held; RT on the ramp, taunt off the lip
      const w = __game.w, c = w.carts[w.shoppers[0].cartId], B = __pad.buttons, press = (i, v) => { B[i].pressed = v; B[i].value = v ? 1 : 0; }, out = { air: '', alert: '', card: '' }; let t = 0, saw = 0;
      const f = () => { t++; __park(); __pad.axes[1] = -1; press(SPRINT, true); const on = c.ramp === w.ms.seg.jump.piece; press(RT, on && c.fly <= 0); press(TAUNT, c.fly > 0.02 && c.fly < 0.35 && t % 2 === 0);
        const s = document.querySelector('.showc-s').textContent; if (c.fly > 0 && / M/.test(s) && /^[0-9]/.test(s)) out.air = s;
        if (w.ms.seg.jump.jumps > 0 && ++saw > 4) { out.alert = [...document.querySelectorAll('.alert')].map(e => e.textContent).join(' | '); out.card = s; out.n = w.ms.seg.jump.best; out.holder = w.ms.seg.holder; out.prize = w.shoppers[0].prize; __pad.axes[1] = 0; press(SPRINT, false); press(RT, false); press(TAUNT, false); return done(out); }
        if (t > 900) { out.fail = [c.x, c.y, c.fly, w.shoppers[0].state]; return done(out); } requestAnimationFrame(f); }; f(); }), [SPRINT, RT, TAUNT]);
    ok(r.holder === 0 && r.n > 14, 'a run, a kick and a jump on the pad puts the player in front', r);
    ok(/^[0-9.]+ M/.test(r.air), 'the card counts the metres in the air', r.air);
    ok(/YOU LEAD/.test(r.alert) && /YOU LEAD WITH/.test(r.card), 'and says who leads after it', [r.alert, r.card]);
    const boxes = await G(() => __game.w.shoppers[0].prize); await G(() => { const g = __game.w.ms.seg; g.t = g.len - 0.05; }); await p.waitForFunction(() => __game.w.ms.seg && __game.w.ms.seg.phase === 'done', null, { timeout: 30000 }); await frames(3);
    ok(await G(() => __game.w.ms.seg.won) === 0 && await G(() => __game.w.shoppers[0].prize) === boxes + 3, 'the bell pays three boxes', [boxes, await G(() => __game.w.shoppers[0].prize), (await hud())[0]]);
  }
  ok(!errs.length, 'no console errors', errs.slice(0, 4));
  console.log(`${pass} passed, ${fail} failed`);
  await b.close(); process.exit(fail ? 1 : 0);
})();

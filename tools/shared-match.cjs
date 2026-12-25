// What this screen may not do to a match that other people are in: a stand-in for one, on the dev build. (There is no
// server yet: it is a match of this page's own that keeps time like one, see LocalSession in src/client/session.ts.)
//   node tools/shared-match.cjs <url>
// The same things are done in a match of the player's own, where the pause, the hold on a blow, the slow motion and the
// fast-forward do stop it, slow it or run it ahead.
const lib = require('./ending-lib.cjs');
const url = process.argv[2]; let bad = 0; const errors = [];
const ok = (c, label, detail = '') => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${label}${detail !== '' ? ' · ' + detail : ''}`); };
(async () => {
  const b = await lib.launch(), p = await lib.open(b, url, { w: 960, h: 540, errors });
  const start = async (mode, alone) => {
    await p.evaluate(async ([mode, alone]) => {
      const g = __game; __free(); window.__draw = true; g.settings.quality = 'low'; g.settings.reduceMotion = false; g.host.applySettings();
      const rnd = Math.random; Math.random = () => 0.31; const req = { mode, minutes: 10, difficulty: 1 }; g.startMatch(req, g.localMatch(req, alone)); Math.random = rnd;
      for (let i = 0; i < 4 || g.view.busy; i++) await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
      __own(); window.__draw = false;
    }, [mode, alone]);
    for (let i = 0; i < 400 && !await p.evaluate(() => { __pump(0.5, () => __game.w.ms.phase === 'play'); return __game.w.ms.phase === 'play'; }); i++) await p.waitForTimeout(50);
  };
  for (const alone of [true, false]) {
    const who = alone ? 'alone' : 'with others';
    await start('toyrun', alone);
    // a frame of the clock is two steps of the match
    const r = await p.evaluate(() => {
      const g = __game, w = g.w, s = w.shoppers[0], key = (t, c) => window.dispatchEvent(new KeyboardEvent(t, { code: c, key: c, bubbles: true })), took = f => { const t = w.tick; f(); return w.tick - t; };
      const o = {};
      key('keydown', 'KeyW'); __pump(1); o.walking = Math.hypot(s.cmd.mx, s.cmd.my);
      g.pause(); o.menu = g.ui.screen; o.paused = took(() => __pump(2)); o.still = Math.hypot(s.cmd.mx, s.cmd.my); g.resume(); key('keyup', 'KeyW'); __pump(0.2);
      // the player lands the punch that knocks a rival out: the picture holds on it, and a knockout slows it down
      const v = g.view, seen = { hold: 0, slow: 0 }, any = () => w.shoppers.find(t => t.id && t.state === 'foot' && t.downT <= 0); let r = any(), t0 = w.tick;
      g.hold = c => { c.attack = w.tick % 12 < 4; c.aimYaw = Math.atan2(r.y - s.y, r.x - s.x); };
      for (let i = 0; i < 90 && r.state !== 'ko'; i++) { if (r.state !== 'foot') r = any(); r.comp = 1; { r.x = s.x + Math.cos(s.yaw) * 0.9; r.y = s.y + Math.sin(s.yaw) * 0.9; r.z = s.z; } t0 = w.tick; __pump(1 / 30); }
      o.ko = r.state; o.me = `${s.state}, down ${s.downT.toFixed(1)}, cart ${s.cart ?? '-'}`; t0 = w.tick;
      for (let i = 0; i < 60; i++) { if (v.hold) seen.hold++; if (v.timeScale < 1) seen.slow++; __pump(1 / 30); }
      g.hold = null;
      o.hit = w.tick - t0; o.seen = seen; return o;
    });
    ok(r.walking > 0.9 && r.menu === 'pause' && (alone ? r.paused === 0 : Math.abs(r.paused - 120) <= 1), `${who}: the pause menu ${alone ? 'stops the match' : 'opens over a match that goes on'}`, `${r.paused} steps in 2 s`);
    if (!alone) ok(r.still === 0, 'with others: the contestant stands still behind the menu');
    ok(r.ko === 'ko' && r.seen.slow > 0 && (alone ? r.hit < 110 : Math.abs(r.hit - 120) <= 1 && r.seen.hold === 0), `${who}: a knockout ${alone ? 'slows the match down' : 'costs the match no time'}`, `${r.hit} steps in 2 s, ${r.seen.hold} frames held, ${r.seen.slow} of a slowed picture (the rival: ${r.ko}, the player: ${r.me})`);
    if (!alone) {
      const e = await p.evaluate(() => { const g = __game, w = g.w; __pump(8); g.pause(); const menu = g.ui.screen; w.ms.duration = w.time + 0.5; __pump(3, () => g.state !== 'play'); __pump(0.5); return { menu, state: g.state, paused: g.paused, screen: g.ui.screen }; });
      ok(e.menu === 'pause' && e.state === 'ending' && !e.paused && e.screen === 'play', 'with others: the buzzer goes with the menu open, and the menu makes way for the ending', JSON.stringify(e));
    }
    await start('lss', alone);
    const f = await p.evaluate(() => {
      const g = __game, w = g.w, key = (t, c) => window.dispatchEvent(new KeyboardEvent(t, { code: c, key: c, bubbles: true }));
      g.knockout(0); __pump(4); const offer = /SKIP TO THE BUZZER/.test(document.body.innerText), t = w.tick; key('keydown', 'KeyE'); __pump(2); key('keyup', 'KeyE'); return { out: w.shoppers[0].state, offer, ran: w.tick - t };
    });
    ok(f.out === 'out' && (alone ? f.offer && f.ran > 600 : !f.offer && Math.abs(f.ran - 120) <= 1), `${who}: out early, ${alone ? 'the rest can be run ahead' : 'there is no running ahead'}`, `${f.ran} steps in 2 s`);
  }
  ok(!errors.length, 'no errors on the page', errors.join(' / '));
  await b.close(); process.exit(bad ? 1 : 0);
})();

// node tools/hud-shots.cjs <html> <outPrefix> [w] [h] [only,comma,list]
// Drives the dev build into the HUD states worth looking at and screenshots each one.
const { chromium } = require('playwright');

const HELP = `
window.H = (() => {
  const g = __game;
  g.input.requestLock = () => {};
  if (window.__q) g.view.setQuality(window.__q);
  const me = () => g.w.shoppers[0];
  const ff = (sec) => { for (let i = 0; i < sec * 60; i++) g.w.step(); };
  const face = (yaw) => {
    for (let k = 0; k < 6; k++) {
      let d = yaw - g.view.camYaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      if (Math.abs(d) < 0.01) break;
      const before = g.view.camYaw; g.view.look(d, 0);
      let got = g.view.camYaw - before; got = Math.atan2(Math.sin(got), Math.cos(got));
      if (got * d < 0) g.view.look(-2 * d, 0);
    }
  };
  const start = (mode, minutes) => { g.startMatch({ mode, minutes: minutes || 10, difficulty: 1 }); };
  const give = (kind, n, loc, ref) => {
    const w = g.w; let k = 0;
    for (const it of w.items) { if (k >= n) break; if (it.kind === kind && it.loc === 0) { w.moveItem(it, loc, ref); k++; } }
    return k;
  };
  const anyBox = (n, loc, ref) => {
    const w = g.w; let k = 0;
    for (const it of w.items) { if (k >= n) break; if (it.loc === 0 && !['blaster','bat','balls','bricks','track','tent','dollhouse','playhouse'].includes(it.kind)) { w.moveItem(it, loc, ref); k++; } }
    return k;
  };
  const toBay = (pred) => {
    const w = g.w, s = me();
    let best = null, bd = 1e9;
    for (const b of w.map.bays) { if (!b.items.length || (b.nx === 0 && b.ny === 0)) continue; if (pred && !pred(b)) continue; const d = Math.hypot(b.x - s.x, b.y - s.y); if (d < bd) { bd = d; best = b; } }
    if (!best) return null;
    s.x = best.x + best.nx * 1.05; s.y = best.y + best.ny * 1.05; s.vx = s.vy = 0;
    face(Math.atan2(-best.ny, -best.nx));
    return best.kind;
  };
  return { g, me, ff, face, start, give, anyBox, toBay };
})(); 1`;

const SCEN = {
  title: [{ wait: 600 }, { shot: 1 }],
  foot: [
    { js: `H.start('toyrun', 10); H.ff(40); const s = H.me(); H.anyBox(3, 2, 0); H.anyBox(7, 3, s.cartId); s.sTote = 3; 1` },
    { wait: 900 }, { down: 'KeyW' }, { wait: 1800 }, { up: 'KeyW' }, { down: 'KeyA' }, { wait: 500 }, { up: 'KeyA' }, { wait: 500 }, { shot: 1 },
  ],
  sweep: [
    { js: `H.start('toyrun', 10); H.ff(12); H.toBay()` }, { wait: 900 }, { shot: 'focus' },
    { down: 'KeyE' }, { wait: 650 }, { shot: 'hold' }, { up: 'KeyE' },
  ],
  gadget: [
    { js: `H.start('toyrun', 10); H.ff(30); const s = H.me(); s.gadget = { kind: 'blaster', ammo: 4, reload: 0 }; s.hands = false; H.give('bricks', 2, 2, 0); H.give('tent', 1, 2, 0); H.anyBox(1, 2, 0); 1` },
    { wait: 900 }, { shot: 'drawn' },
    { down: 'Digit1' }, { wait: 80 }, { up: 'Digit1' }, { wait: 500 }, { shot: 'hands' },
    { down: 'Digit3' }, { wait: 80 }, { up: 'Digit3' }, { wait: 700 }, { shot: 'build' },
    { down: 'Digit3' }, { wait: 80 }, { up: 'Digit3' }, { wait: 300 },
    { down: 'KeyQ' }, { wait: 500 }, { shot: 'wheel' }, { up: 'KeyQ' },
    { js: `const s = H.me(); s.gadget = { kind: 'balls', ammo: 0, reload: 0.9 }; s.hands = false; 1` }, { wait: 300 }, { shot: 'reload' },
  ],
  low: [
    { js: `H.start('toyrun', 10); H.ff(200); const s = H.me(); s.comp = 17; s.lastHurt = H.g.w.time; s.dodgeCd = 0.6; s.shoveCd = 0.5; 1` },
    { wait: 500 }, { shot: 1 },
  ],
  drive: [
    { js: `H.start('toyrun', 10); H.ff(20); const s = H.me(), c = H.g.w.carts[s.cartId]; H.anyBox(9, 3, s.cartId); s.x = c.x - Math.cos(c.yaw) * 0.9; s.y = c.y - Math.sin(c.yaw) * 0.9; H.face(c.yaw); 1` },
    { wait: 700 }, { shot: 'handle' }, { down: 'KeyE' }, { wait: 120 }, { up: 'KeyE' }, { wait: 300 }, { down: 'KeyW' }, { wait: 1600 }, { shot: 'go' }, { up: 'KeyW' },
  ],
  retag: [
    { js: `H.start('toyrun', 10); H.ff(90); const w = H.g.w, s = H.me(); let c = null, bd = 1e9; for (const k of w.carts) { if (k.owner <= 0 || k.driver >= 0) continue; const o = w.shoppers[k.owner]; const d = Math.hypot(o.x - k.x, o.y - k.y); if (d > 6 && d < bd + 1e8) { c = k; bd = -d; } } if (!c) c = w.carts[1]; H.anyBox(5, 3, c.id); s.x = c.x - Math.cos(c.yaw) * 1.0; s.y = c.y - Math.sin(c.yaw) * 1.0; H.face(c.yaw); c.id` },
    { wait: 700 }, { shot: 'focus' }, { down: 'KeyE' }, { wait: 1300 }, { shot: 'hold' }, { up: 'KeyE' },
  ],
  lss: [
    { js: `H.start('lss', 10); H.ff(30); 1` }, { wait: 700 }, { shot: 'start' },
    { js: `const w = H.g.w; let n = 0; while (!w.warn.some(v => v > 0) && n++ < 60 * 400) w.step(); JSON.stringify([w.warn, w.closed, w.time])` }, { wait: 800 }, { shot: 'warn' },
    { js: `const w = H.g.w; let n = 0; while (w.closed.filter(Boolean).length < 3 && n++ < 60 * 600) w.step(); const s = H.me(); s.state !== 'out' ? 1 : 0` }, { wait: 800 }, { shot: 'closed' },
    { js: `const w = H.g.w; let n = 0; while (!w.ms.carpetOn && n++ < 60 * 900 && w.ms.phase !== 'ended') w.step(); JSON.stringify([w.ms.phase, w.ms.carpetOn, H.me().state])` }, { wait: 800 }, { shot: 'final' },
  ],
  practice: [
    { js: `H.start('practice', 10); H.ff(2); 1` }, { wait: 1200 }, { shot: 1 },
  ],
  pause: [
    { js: `H.start('toyrun', 10); H.ff(30); 1` }, { wait: 500 }, { js: `H.g.pause(); 1` }, { wait: 500 }, { shot: 1 },
  ],
  results: [
    { js: `H.start('toyrun', 10); H.ff(60); const s = H.me(); s.score = 31; s.sCart = 22; s.sBin = 9; H.g.finish(); 1` }, { wait: 9000 }, { shot: 1 },
  ],
  scores: [
    { js: `H.start('toyrun', 10); H.ff(120); 1` }, { wait: 500 }, { down: 'Tab' }, { wait: 400 }, { shot: 'tab' }, { up: 'Tab' }, { down: 'KeyM' }, { wait: 400 }, { shot: 'map' }, { up: 'KeyM' },
  ],
};

(async () => {
  const [html, prefix, w = '1672', h = '941', only = ''] = process.argv.slice(2);
  const pick = only ? only.split(',') : Object.keys(SCEN);
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  for (const name of pick) {
    const p = await b.newPage({ viewport: { width: +w, height: +h } });
    const errs = [];
    p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    p.on('pageerror', e => errs.push('PAGEERROR: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')));
    await p.goto('file://' + html);
    await p.waitForTimeout(2500);
    await p.evaluate(q => { window.__q = q; }, process.env.QUALITY === 'high' ? '' : (process.env.QUALITY || 'medium'));
    await p.evaluate(HELP);
    for (const s of SCEN[name]) {
      try {
        if (s.wait) { const fr = p.evaluate(() => new Promise(r => { let k = 0; const f = () => { if (++k >= 6) r(1); else requestAnimationFrame(f); }; requestAnimationFrame(f); })); await p.waitForTimeout(s.wait); await fr; }
        else if (s.js) { const r = await p.evaluate(s.js); if (r !== undefined && r !== null && r !== 1) console.log(name, 'js →', typeof r === 'string' ? r : JSON.stringify(r)); }
        else if (s.down) await p.keyboard.down(s.down);
        else if (s.up) await p.keyboard.up(s.up);
        else if (s.shot) await p.screenshot({ path: `${prefix}-${name}${s.shot === 1 ? '' : '-' + s.shot}.png` });
      } catch (e) { console.log(name, 'step failed', JSON.stringify(s).slice(0, 80), e.message.split('\n')[0]); }
    }
    if (errs.length) console.log(name, '--- console ---\n' + [...new Set(errs)].slice(0, 8).join('\n'));
    await p.close();
  }
  await b.close();
})();

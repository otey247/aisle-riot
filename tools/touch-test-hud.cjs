// node tools/touch-test-hud.cjs <html> <outPrefix>  — the HUD on an emulated phone: layout, hotbar taps
const { chromium } = require('playwright');
(async () => {
  const [html, prefix] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(/^https?:/.test(html) ? html : 'file://' + html);
  await p.waitForTimeout(2500);
  const frames = (n) => p.evaluate((n) => new Promise(r => { let k = 0; const f = () => { if (++k >= n) r(1); else requestAnimationFrame(f); }; requestAnimationFrame(f); }), n);
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id })) });
  await p.touchscreen.tap(400, 200);
  await p.evaluate(() => { __game.view.setQuality('low'); __game.startMatch({ mode: 'toyrun', minutes: 3, difficulty: 1 }); });
  await p.waitForTimeout(600);
  await p.evaluate(() => {
    const w = __game.w; let n = 0; while (w.ms.phase !== 'play' && n++ < 2000) w.step();
    for (let i = 0; i < 60 * 20; i++) w.step();
    const s = w.shoppers[0]; s.gadget = { kind: 'blaster', ammo: 4, reload: 0 }; s.hands = false;
    let k = 0; for (const it of w.items) { if (k >= 2) break; if (it.kind === 'bricks' && it.loc === 0) { w.moveItem(it, 2, 0); k++; } }
  });
  await p.waitForTimeout(800); await frames(8);
  await p.screenshot({ path: prefix + '-play.png' });
  const slot = async (i) => p.evaluate((i) => { const r = document.querySelector(`.hot-s[data-slot="${i}"] .hot-t`).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width]; }, i);
  // tap slot 1 (bare hands): the blaster should stow
  let c = await slot(0);
  await touch('touchStart', [[c[0], c[1], 5]]); await touch('touchEnd', []);
  await p.waitForTimeout(500); await frames(8);
  console.log('tile px', Math.round(c[2]), 'hands after slot 1:', await p.evaluate(() => __game.w.shoppers[0].hands));
  // tap slot 3 (brick kit): should start placing
  c = await slot(2);
  await touch('touchStart', [[c[0], c[1], 6]]); await touch('touchEnd', []);
  await p.waitForTimeout(500); await frames(8);
  console.log('preview after slot 3:', await p.evaluate(() => !!__game.w.shoppers[0].preview));
  await p.screenshot({ path: prefix + '-build.png' });
  if (errs.length) console.log([...new Set(errs)].join('\n'));
  await b.close();
})();

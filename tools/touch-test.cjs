// node tools/touch-test.cjs <html> <outPrefix>  — drives the touch layer on an emulated phone
const { chromium } = require('playwright');
(async () => {
  const [html, prefix] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('file://' + html);
  await p.waitForTimeout(2500);
  await p.screenshot({ path: prefix + '-title.png' });
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id })) });
  await p.touchscreen.tap(400, 200);
  await p.evaluate(() => { __game.startMatch({ mode: 'toyrun', minutes: 3, difficulty: 1 }); });
  await p.waitForTimeout(600);
  await p.evaluate(() => { const w = __game.w; let n = 0; while (w.ms.phase !== 'play' && n++ < 2000) w.step(); });
  await p.waitForTimeout(1500);
  // stick: push up-right; look: drag on the right
  await touch('touchStart', [[120, 280, 1]]);
  await touch('touchMove', [[150, 220, 1]]);
  await p.waitForTimeout(2500);
  await touch('touchMove', [[150, 220, 1], [520, 150, 2]]);
  await touch('touchMove', [[150, 220, 1], [470, 150, 2]]);
  await p.waitForTimeout(800);
  await p.screenshot({ path: prefix + '-play.png' });
  const r = await p.evaluate(() => { const s = __game.w.shoppers[0]; return { touch: __game.input.touch, speed: +s.speed.toFixed(2), glyph: __game.input.glyph('interact') }; });
  console.log(JSON.stringify(r));
  await touch('touchEnd', []);
  // HIT button
  const box = await p.evaluate(() => { const el = [...document.querySelectorAll('.tch-b')].find(e => e.textContent === 'HIT'); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await touch('touchStart', [[box[0], box[1], 3]]);
  await p.waitForTimeout(500);
  const a = await p.evaluate(() => ({ anim: __game.w.shoppers[0].shoveCd }));
  console.log(JSON.stringify(a));
  await touch('touchEnd', []);
  if (errs.length) console.log([...new Set(errs)].join('\n'));
  await b.close();
})();

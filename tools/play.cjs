// node tools/play.cjs <html> <outPrefix> '<json steps>' [w] [h]
// steps: {"wait":ms} | {"js":"..."} | {"down":"KeyW"} | {"up":"KeyW"} | {"shot":"name"} | {"mouse":[dx,dy]} | {"click":[x,y]}
const { chromium } = require('playwright');
(async () => {
  const [html, prefix, stepsJson, w = '1280', h = '720'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: +w, height: +h } });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error' || (m.type() === 'warning' && !/GPU stall|ReadPixels/.test(m.text()))) errs.push(m.type() + ': ' + m.text()); });
  p.on('pageerror', e => errs.push('PAGEERROR: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 5).join('\n')));
  await p.goto(/^https?:/.test(html) ? html : 'file://' + html);
  for (const s of JSON.parse(stepsJson)) {
    try {
      if (s.wait) await p.waitForTimeout(s.wait);
      else if (s.js) { const r = await p.evaluate(s.js); if (r !== undefined && r !== null) console.log('js →', typeof r === 'string' ? r : JSON.stringify(r)); }
      else if (s.down) await p.keyboard.down(s.down);
      else if (s.up) await p.keyboard.up(s.up);
      else if (s.mouse) await p.mouse.move(640 + s.mouse[0], 360 + s.mouse[1]);
      else if (s.click) await p.mouse.click(s.click[0], s.click[1]);
      else if (s.shot) await p.screenshot({ path: `${prefix}-${s.shot}.png`, timeout: 180000 });
    } catch (e) { console.log('step failed', JSON.stringify(s), e.message.split('\n')[0]); }
  }
  if (errs.length) console.log('--- console ---\n' + [...new Set(errs)].slice(0, 15).join('\n'));
  await b.close();
})();

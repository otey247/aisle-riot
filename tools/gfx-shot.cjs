// node tools/gfx-shot.cjs <html> <outPrefix> '<json list of {name, js}>' [w] [h]
const { chromium } = require('playwright');
(async () => {
  const [html, prefix, shotsJson, w = '1600', h = '900'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: +w, height: +h } });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
  p.on('pageerror', e => errs.push('PAGEERROR: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')));
  await p.goto('file://' + html);
  try { await p.waitForFunction('window.ready === true', null, { timeout: 120000 }); } catch (e) { console.log('not ready', errs.join('\n')); await b.close(); process.exit(1); }
  for (const s of JSON.parse(shotsJson)) {
    const t0 = Date.now();
    try { const r = await p.evaluate(s.js); if (r !== undefined) console.log(s.name, '→', JSON.stringify(r)); } catch (e) { console.log('ERR in', s.name, e.message); }
    await p.screenshot({ path: `${prefix}-${s.name}.png`, timeout: 180000 });
    console.log(s.name, Date.now() - t0, 'ms');
  }
  if (errs.length) console.log([...new Set(errs)].slice(0, 12).join('\n'));
  await b.close();
})();

// node tools/show-audio.cjs  → prints the meters and the host's line rate (needs out/show-audio.html)
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage();
  const logs = [];
  p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text()); });
  p.on('pageerror', e => logs.push('pageerror: ' + e.message));
  await p.goto('file://' + path.resolve(__dirname, '../out/show-audio.html'));
  await p.waitForFunction('window.__result', null, { timeout: 280000 });
  const r = await p.evaluate('window.__result');
  const hot = Object.entries(r.seg || {}).filter(([, v]) => v.peak > 0.98).map(([k, v]) => k + ' ' + v.peak);
  const silent = Object.entries(r.seg || {}).filter(([k, v]) => v.peak < 0.004 && !/off|stopped|hazardEnd|tauntDone/.test(k)).map(([k]) => k);
  console.log(JSON.stringify(r, null, 1));
  console.log('clipping segments:', hot.length ? hot : 'none'); console.log('silent segments:', silent.length ? silent : 'none'); console.log('console:', logs);
  await b.close();
})();

const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage();
  const logs = [];
  p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text()); });
  p.on('pageerror', e => logs.push('pageerror: ' + e.message));
  await p.goto('file://' + path.resolve(__dirname, '../out/audio-harness.html'));
  await p.waitForFunction('window.__result', null, { timeout: 120000 });
  const r = await p.evaluate('window.__result');
  console.log(JSON.stringify(r, null, 1)); console.log('console:', logs);
  await b.close();
})();

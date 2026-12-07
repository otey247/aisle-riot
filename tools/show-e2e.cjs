// node tools/show-e2e.cjs  → runs the real dev build (out/dev-show.html) with the autopilot and reports console errors,
// the caption lines that reached the strip, and two pictures: the contestant intro and mid-match.
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', e => errs.push('PAGEERROR ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 3).join('\n')));
  await p.goto('file://' + path.resolve(__dirname, '../out/dev-show.html'));
  await p.waitForFunction('window.__game', null, { timeout: 120000 });
  await p.waitForTimeout(3000);
  await p.screenshot({ path: path.resolve(__dirname, '../out/show-e2e-title.png'), timeout: 120000 });
  const caps = await p.evaluate(() => {
    const g = window.__game; g.view.setQuality('low'); g.input.requestLock = () => {};
    window.__caps = [];
    const el = document.querySelector('.cap-text');
    new MutationObserver(() => { const k = document.querySelector('.cap').dataset.kind; const t = el.textContent; if (t && window.__caps[window.__caps.length - 1] !== k + ': ' + t) window.__caps.push(k + ': ' + t); }).observe(el, { childList: true, characterData: true, subtree: true });
    g.startMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 });
    if (g.autopilot) g.autopilot();
    return true;
  });
  await p.waitForTimeout(9000);
  await p.screenshot({ path: path.resolve(__dirname, '../out/show-e2e-intro.png'), timeout: 120000 });
  await p.waitForTimeout(75000);
  await p.screenshot({ path: path.resolve(__dirname, '../out/show-e2e-play.png'), timeout: 120000 });
  const out = await p.evaluate(() => ({ caps: window.__caps, t: window.__game.w ? window.__game.w.time : -1, phase: window.__game.w ? window.__game.w.ms.phase : '' }));
  console.log(JSON.stringify(out, null, 1)); console.log(errs.length ? 'ERRORS:\n' + [...new Set(errs)].slice(0, 10).join('\n') : 'no console errors');
  await b.close();
})();

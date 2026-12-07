// node tools/show-shots.cjs [WxH] [name ...]  → out/show-ui-<name>[-W].png  (needs out/show-ui.html: tools/ui-harness.ts)
const { chromium } = require('playwright');
const path = require('path');
const click = (sel, n = 0) => `(() => { const e = document.querySelectorAll(${JSON.stringify(sel)})[${n}]; if (!e) throw new Error('no ' + ${JSON.stringify(sel)}); e.click(); })()`;
const SHOTS = {
  title: [`__ui('title-vet')`],
  lineup: [`__ui('title-vet')`, click('.start')],
  'lineup-lss': [`__ui('title-vet')`, click('.mode', 1), click('.start')],
  pause: [`__ui('pause')`],
  'settings-gameplay': [`__ui('settings', 1)`],
  'settings-video': [`__ui('settings', 2)`],
  how: [`__ui('how')`],
  'results-win': [`__ui('results-win')`],
  'results-toyrun': [`__ui('results-toyrun')`],
  'results-lss': [`__ui('results-lss')`],
  caption: [`__ui('play30')`, `(() => { const c = document.querySelector('.cap'); c.classList.remove('off'); c.dataset.kind = 'color'; c.querySelector('.cap-text').textContent = 'Down goes Jules. In my day we called that a Tuesday.'; })()`],
};
(async () => {
  let size = [1600, 900], names = [], touch = false;
  for (const a of process.argv.slice(2)) { const m = /^(\d+)x(\d+)$/.exec(a); if (m) size = [+m[1], +m[2]]; else if (a === '--touch') touch = true; else names.push(a); }
  if (!names.length) names = Object.keys(SHOTS);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: size[0], height: size[1] }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 });
  const errors = [];
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('pageerror', e => errors.push(String(e)));
  await p.goto('file://' + path.resolve(__dirname, '../out/show-ui.html'));
  await p.evaluate(() => { const b = document.getElementById('boot'); if (b) b.remove(); return document.fonts.ready; });
  await p.waitForTimeout(200);
  const suffix = size[0] === 1600 ? '' : '-' + size[0];
  for (const n of names) {
    const steps = SHOTS[n];
    if (!steps) { console.log('unknown ' + n); continue; }
    for (const s of steps) { try { await p.evaluate(s); } catch (e) { errors.push(n + ': ' + e.message); } }
    await p.waitForTimeout(n.startsWith('results') ? 3400 : 700);
    await p.screenshot({ path: path.resolve(__dirname, `../out/show-ui-${n}${suffix}.png`) });
    if (n === 'lineup') { // controller path: focus starts on ROLL TAPE and accept starts the match
      const f = await p.evaluate(() => { const e = document.querySelector('.is-focus'); const cls = e ? e.className : ''; window.__nav('accept'); return { focus: cls, log: window.__log.slice(-2) }; });
      console.log('lineup focus/accept →', JSON.stringify(f));
    }
  }
  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no console errors');
  await b.close();
})();

// node tools/ui-shots.cjs [name ...]  → out/ui-<name>.png
const { chromium } = require('playwright');
const path = require('path');
const SHOTS = {
  title: [['title']], 'title-vet': [['title-vet']],
  'settings-controls': [['settings', 0]], 'settings-pad': [['settings-pad']], 'settings-gameplay': [['settings', 1]], 'settings-video': [['settings', 2]], 'settings-audio': [['settings', 3]], 'settings-access': [['settings', 4]],
  locker: [['locker']], how: [['how']], countdown: [['countdown']],
  play30: [['play30']], mid: [['mid']], prompt: [['prompt']], 'prompt-blocked': [['prompt', 'blocked']], 'prompt-build': [['prompt', 'build']],
  wheel: [['wheel']], 'wheel-few': [['wheel', 'few']], map: [['map']], scores: [['scores']], lss: [['lss']], 'lss-out': [['lss-out']], ko: [['ko']],
  pause: [['pause']], 'pause-quit': [['pause', 'quit']], 'results-toyrun': [['results-toyrun']], 'results-win': [['results-win']], 'results-lss': [['results-lss']], practice: [['practice']], cinematic: [['cinematic']],
};
(async () => {
  const args = process.argv.slice(2);
  let size = [1600, 900], names = [];
  for (const a of args) { const m = /^(\d+)x(\d+)$/.exec(a); if (m) size = [+m[1], +m[2]]; else names.push(a); }
  if (!names.length) names = Object.keys(SHOTS);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: size[0], height: size[1] } });
  const errors = [];
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('pageerror', e => errors.push(String(e)));
  await p.goto('file://' + path.resolve(__dirname, '../out/ui-harness.html'));
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(200);
  const suffix = size[0] === 1600 ? '' : '-' + size[0];
  for (const n of names) {
    const steps = SHOTS[n];
    if (!steps) { console.log('unknown ' + n); continue; }
    for (const s of steps) await p.evaluate(([st, arg]) => window.__ui(st, arg), s);
    await p.waitForTimeout(n.startsWith('results') ? 3400 : n === 'countdown' ? 250 : 1200);
    await p.screenshot({ path: path.resolve(__dirname, `../out/ui-${n}${suffix}.png`) });
  }
  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no console errors');
  await b.close();
})();

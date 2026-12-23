// node tools/full-match.cjs <dev html> <toyrun|lss> [render every n ticks=90]  — a whole match on autopilot through the real client
// (HUD, audio, effects, commentary all fed every event), rendered every so often, reporting any error and what the player was told.
const { chromium } = require('playwright');
const [html, mode, every = '90'] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 480, height: 270 } });
  const errs = new Set();
  p.on('pageerror', e => errs.add('PAGEERROR ' + e.message + ' ' + (e.stack || '').split('\n')[1])); p.on('console', m => { if (m.type() === 'error') errs.add(m.text().slice(0, 400)); });
  await p.goto(/^https?:/.test(html) ? html : 'file://' + require('path').resolve(html)); await p.waitForFunction(() => window.__game && __game.state === 'title', null, { timeout: 60000 });
  const r = await p.evaluate(async ([mode, every]) => {
    const g = __game; g.view.setQuality('low'); g.input.requestLock = () => {}; g.startMatch({ mode, difficulty: 'normal', minutes: 10 }); g.autopilot(true); const w = g.w;
    const cards = new Set(), alerts = new Set(), segs = {}, caps = {}; let n = 0;
    while (w.ms.phase !== 'ended' && n < 60 * 900) {
      for (let i = 0; i < every && w.ms.phase !== 'ended'; i++, n++) { g.view.interp.pre(w); w.step(); for (const e of w.events) { g.dispatch(e); if (e.type === 'segWarn') segs[e.k] = (segs[e.k] || 0) + 1; if (e.type === 'pa') caps[e.k] = (caps[e.k] || 0) + 1; } }
      await new Promise(r => requestAnimationFrame(r));
      const c = document.querySelector('.showc'); if (c && !c.classList.contains('off')) cards.add(c.querySelector('.showc-t').textContent + ' | ' + c.querySelector('.showc-s').textContent.replace(/\b(NELL|KOJI|ODETTE|DEX|TAVI|JULES|FAYE|GUS|BRAM|WREN|MIKA|LUX|REN|SUNNY|PILAR)\b/g, 'NAME').replace(/IN [A-Z &]+? · /, 'IN ROOM · '));
      document.querySelectorAll('.alert').forEach(a => { if (/PRIZE|GRUDGE|OWE|PAYBACK|GOLD|GLOW|LOOK UP|EVEN/.test(a.textContent)) alerts.add(a.textContent); });
    }
    return { t: Math.round(w.time), phase: w.ms.phase, segs, caps, cards: [...cards].sort(), alerts: [...alerts].slice(0, 14) };
  }, [mode, +every]);
  console.log(mode, JSON.stringify(r, null, 1)); console.log(errs.size ? [...errs].slice(0, 8).join('\n') : 'no errors');
  await b.close();
})();

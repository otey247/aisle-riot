// Never more than two notices up at once (src/client/ui/notices.ts), but for the tenth of a second in which one makes way
// for another. In the real page: every episode of a season and a plain Last Shopper Standing, played by a bot from end to
// end with the screen kept up to date and nothing drawn.
//   npm run dev && node tools/notices-page.cjs [out/dev.html] [episode,...]   (several at once: give each a few of them)
const { chromium } = require('playwright'), path = require('path');
const html = path.resolve(process.argv[2] || 'out/dev.html'), only = process.argv[3]?.split(',');
(async () => {
  let bad = 0; const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage(), errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.addInitScript(() => { localStorage.setItem('aisle-riot.settings', JSON.stringify({ version: 5, quality: 'low', music: 0, master: 0, minutes: 5 })); });
  await p.goto('file://' + html);
  await p.waitForFunction(() => window.__game?.state === 'title' && window.__game.ui.screen === 'title', null, { timeout: 180000 });
  const all = await p.evaluate(() => Object.keys(window.__game.EPISODES));
  for (const id of only ?? [...all, 'lss']) {
    const r = await p.evaluate(async id => {
      const g = window.__game, e = g.EPISODES[id] ?? { mode: 'lss' }; g.input.requestLock = () => {};
      g.play({ mode: e.mode, seed: 11, duration: e.mode === 'toyrun' ? 300 : 600, shoppers: 16, humans: [0], skill: 0.6, skipIntro: true, rules: e.rules?.(4, 9) });
      const w = g.w, f = { w, view: g.view, glyph: a => a, me: 0, watch: 0, dt: 1 / 30, device: 'pad', touch: false, lock: -1, assist: -1, cinematic: false, paused: false, fps: 60 }, up = [0, 0, 0, 0, 0], kinds = {}; g.autopilot();
      const on = q => [...document.querySelectorAll(q)].filter(x => !x.classList.contains('off'));
      let worst = null, three = 0, most = 0; // (for how many frames there have been three: turns are worked out ten times a second, so a tenth of a second is a change of the guard, and more is a crowd)
      for (let i = 0; w.ms.phase !== 'ended' && i < 60000; i++) {
        w.step(); for (const ev of w.events) g.dispatch(ev); if (i % 2) continue;
        f.lock = -1; g.ui.frame(f); g.commentary.frame(w, 0, 1 / 30);
        if (i % 2 === 0) { const a = on('.alert'), what = [...a.map(x => x.innerText.split('\n')[0]), ...on('.showc').map(() => 'the segment card'), ...on('.coach').map(() => 'a coaching card'), ...(on('.cap').length || on('.toast').length ? ['the host'] : [])];
          up[Math.min(4, what.length)]++; for (const k of what) kinds[k.startsWith('the') || k.startsWith('a coach') ? k : 'alerts'] = (kinds[k.startsWith('the') || k.startsWith('a coach') ? k : 'alerts'] ?? 0) + 1; three = what.length > 2 ? three + 1 : 0; if (three > most) { most = three; if (three > 4) worst = { at: w.time.toFixed(1), what }; } }
        if (i % 3000 === 0) await new Promise(r => setTimeout(r, 0));
      }
      const n = up.reduce((x, y) => x + y, 0); return { shares: up.map(x => Math.round(x / n * 1000) / 10), kinds: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, Math.round(v / n * 100)])), worst, most, time: Math.round(w.time) };
    }, id);
    const ok = !r.worst && r.shares[1] + r.shares[2] > 5; if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${id.padEnd(9)} ${r.time} s; nothing up ${r.shares[0]}% of the time, one ${r.shares[1]}%, two ${r.shares[2]}%, more ${(r.shares[3] + r.shares[4]).toFixed(1)}%, for ${r.most} frame${r.most === 1 ? '' : 's'} at a time; up: ${JSON.stringify(r.kinds)}${r.worst ? ' ' + JSON.stringify(r.worst) : ''}`);
  }
  if (errs.length) { bad++; console.log('FAIL errors on the page:', errs.slice(0, 3)); }
  await b.close(); process.exit(bad ? 1 : 0);
})();

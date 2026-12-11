// Voice-over interface check: audio.voice() ducks, stop() and busy(), on a dev build (synth or samples, no ears).
//   NODE_PATH=./node_modules node tools/audio-voice-check.cjs [out/dev.html]
// Plays silent clips through voice().play() so only the duck automation is measured:
//   - stop() with nothing playing must not touch the music/crowd ducks;
//   - a host line ducks music to 0.63 and crowd to 0.71 (VO_DEPTH in src/client/mixer.ts), a PA line to 0.45 / 0.63;
//   - stop() mid-line cuts the clip and releases the duck after the fade (busy() drops to the fade length);
//   - a line that plays out releases on its own and busy() returns to 0.
// Exits 1 if any check fails.
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const html = path.resolve(process.argv[2] || path.join(__dirname, '../out/dev.html'));
  const b = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage();
  const logs = [];
  p.on('console', m => { if (m.type() === 'error') logs.push('error: ' + m.text()); });
  p.on('pageerror', e => logs.push('pageerror: ' + e.message));
  await p.goto('file:///' + html.replace(/\\/g, '/'));
  await p.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 120000 });
  await p.evaluate(() => window.__game.audio.unlock());
  await p.waitForFunction(() => { const t = window.__game.audio.__tap && window.__game.audio.__tap(); return !!t && t.ctx.state === 'running'; }, null, { timeout: 20000 });
  const r = await p.evaluate(async () => {
    const a = window.__game.audio, vo = a.voice(), ctx = vo.ctx;
    const wait = (ms) => new Promise(res => setTimeout(res, ms));
    const d = () => { const s = a.stats().ducks; return { mus: +s.voMusic.toFixed(3), crowd: +s.voCrowd.toFixed(3) }; };
    const silent = (sec) => ctx.createBuffer(1, Math.round(ctx.sampleRate * sec), ctx.sampleRate);
    await wait(1500);
    const out = { before: d() };
    vo.stop();
    out.busyAfterIdleStop = +vo.busy().toFixed(2);
    let min = 1;
    for (let i = 0; i < 40; i++) { await wait(15); const x = d(); min = Math.min(min, x.mus, x.crowd); }
    out.idleStopMin = +min.toFixed(3);
    vo.play(silent(4), 'host');
    await wait(1000);
    out.underHost = d(); out.busyUnderHost = +vo.busy().toFixed(2);
    vo.stop(0.15);
    out.busyAfterStop = +vo.busy().toFixed(2);
    await wait(1200);
    out.after1200ms = d(); out.busyAfter1200ms = +vo.busy().toFixed(2);
    vo.play(silent(1.5), 'pa');
    await wait(700); out.underPa = d();
    await wait(2200); out.afterPa = d(); out.busyAfterPa = +vo.busy().toFixed(2);
    return out;
  });
  const near = (x, v) => Math.abs(x - v) <= 0.02;
  const checks = [
    ['stop() with nothing playing leaves the ducks alone', r.busyAfterIdleStop === 0 && r.idleStopMin >= 0.99],
    ['host line ducks music 0.63 / crowd 0.71', near(r.underHost.mus, 0.63) && near(r.underHost.crowd, 0.71)],
    ['stop() mid-line: busy() drops to the fade', r.busyAfterStop <= 0.2],
    ['stop() mid-line: ducks back within 1.2 s', r.after1200ms.mus >= 0.97 && r.after1200ms.crowd >= 0.97 && r.busyAfter1200ms === 0],
    ['PA line ducks music 0.45 / crowd 0.63', near(r.underPa.mus, 0.45) && near(r.underPa.crowd, 0.63)],
    ['a finished line releases, busy() 0', r.afterPa.mus >= 0.99 && r.afterPa.crowd >= 0.99 && r.busyAfterPa === 0],
    ['no console errors', logs.length === 0],
  ];
  console.log(JSON.stringify(r));
  for (const [name, ok] of checks) console.log((ok ? 'PASS ' : 'FAIL ') + name);
  if (logs.length) console.log(logs.join('\n'));
  await b.close();
  process.exit(checks.every(c => c[1]) ? 0 : 1);
})();

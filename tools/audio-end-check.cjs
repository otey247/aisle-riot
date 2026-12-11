// End-of-match music check on a dev build (samples, or the synth fallback when the build has no assets), no ears.
//   NODE_PATH=./node_modules node tools/audio-end-check.cjs [out/dev.html] [--port 8813]
// Serves the build's folder with tools/serve.mjs and drives the --dev hook window.__game:
//   1. practice (the tutorial) sounds the buzzer mid-lesson, with play going on: no stinger, and the music plays on;
//   2. a Toy Run is ended in place (phase 'ended', then the buzzer and end events of one tick, as endMatch() emits
//      them): with produced stingers a winner/loser stinger plays, and there is music 2.5-5 s after the buzzer (the
//      stinger and the results cue, or with no assets the band's results tune after the synth sting).
// Levels are the mean power of the music bus over each window. Exits 1 if any check fails.
const { chromium } = require('playwright');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const html = path.resolve(args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))) || path.join(__dirname, '../out/dev.html'));
const port = +flag('port', 8813);

// runs in the page: the mean power (dB) of a bus over a window, polled every 20 ms
const PAGE_HELPERS = `window.__endck = (() => {
  const t = window.__game.audio.__tap(), ctx = t.ctx, an = ctx.createAnalyser(); an.fftSize = 1024; t.buses.mus.connect(an);
  const buf = new Float32Array(1024), wait = (ms) => new Promise(r => setTimeout(r, ms));
  const level = async (ms) => { let s = 0, n = 0; const end = performance.now() + ms; while (performance.now() < end) { an.getFloatTimeDomainData(buf); for (const v of buf) { s += v * v; n++; } await wait(20); } return +(10 * Math.log10(s / n + 1e-12)).toFixed(1); };
  return { ctx, level, wait };
})();`;

async function page(browser, url, mode) {
  const p = await browser.newPage();
  const logs = [];
  p.on('console', m => { if (m.type() === 'error') logs.push('error: ' + m.text()); });
  p.on('pageerror', e => logs.push('pageerror: ' + e.message));
  await p.goto(url);
  await p.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 120000 });
  await p.evaluate(() => window.__game.audio.unlock());
  await p.waitForFunction(() => { const t = window.__game.audio.__tap && window.__game.audio.__tap(); return !!t && t.ctx.state === 'running'; }, null, { timeout: 30000 });
  await p.evaluate((m) => { const g = window.__game; g.input.requestLock = () => {}; g.startMatch({ mode: m, minutes: 1.5, difficulty: 1 }); g.autopilot(true); }, mode);
  await p.waitForFunction(() => window.__game.w.ms.phase === 'play' && window.__game.w.time > 6, null, { timeout: 90000, polling: 250 });
  await p.evaluate(PAGE_HELPERS);
  return { p, logs };
}

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, 'serve.mjs'), path.dirname(html), String(port)], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}/${path.basename(html)}`;
  for (let i = 0; i < 50; i++) { const ok = await new Promise(r => http.get(url, res => { res.resume(); r(res.statusCode === 200); }).on('error', () => r(false))); if (ok) break; await sleep(100); }
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const checks = [], out = {};
  const check = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  try {
    // 1. the tutorial's mid-lesson buzzer
    const a = await page(browser, url, 'practice');
    out.practice = await a.p.evaluate(async () => {
      const g = window.__game, { level, wait } = window.__endck;
      const st = () => { const s = g.audio.stats(); return { produced: s.produced, sting: s.sting }; };
      const r = { before: st(), musBefore: await level(2000) };
      g.audio.event({ type: 'buzzer' }, g.w, g.me);
      await wait(1000); r.at1s = st();
      await wait(4000); r.at5s = st(); r.mus5to7s = await level(2000); r.phase = g.w.ms.phase;
      return r;
    });
    const pr = out.practice;
    check('practice: no stinger on the mid-lesson buzzer', pr.at1s.sting === null && pr.at5s.sting === null, `stinger ${pr.at1s.sting}`);
    check('practice: the music plays on', pr.at5s.produced === pr.before.produced && pr.mus5to7s > -50 && pr.mus5to7s > pr.musBefore - 10,
      `produced ${pr.before.produced} -> ${pr.at5s.produced}, music ${pr.musBefore} -> ${pr.mus5to7s} dB`);
    out.practiceConsole = a.logs; await a.p.close();

    // 2. a Toy Run ended in place
    const b = await page(browser, url, 'toyrun');
    out.toyrun = await b.p.evaluate(async () => {
      const g = window.__game, { level, wait } = window.__endck;
      const s0 = g.audio.stats(), r = { stingers: s0.stingers, stings: [] }; // stingers: how many are decoded (none without assets)
      g.w.ms.phase = 'ended'; g.w.ms.t = 0;
      g.audio.event({ type: 'buzzer' }, g.w, g.me);
      g.audio.event({ type: 'end' }, g.w, g.me);
      for (let i = 0; i < 5; i++) { await wait(100); const s = g.audio.stats().sting; if (s && !r.stings.includes(s)) r.stings.push(s); }
      await wait(2000); r.mus2500to5000ms = await level(2500);
      return r;
    });
    const tr = out.toyrun, produced = tr.stingers > 0;
    if (produced) check('toyrun: a winner/loser stinger plays', tr.stings.some(s => s === 'winner' || s === 'loser'), `stingers seen ${JSON.stringify(tr.stings)}`);
    check(`toyrun: music 2.5-5 s after the buzzer (${produced ? 'stinger, results cue' : "no assets: the band's results tune"})`, tr.mus2500to5000ms > -45, `music ${tr.mus2500to5000ms} dB`);
    out.toyrunConsole = b.logs; await b.p.close();
    check('no console errors', !out.practiceConsole.length && !out.toyrunConsole.length, JSON.stringify([...out.practiceConsole, ...out.toyrunConsole]).slice(0, 300));
  } finally { await browser.close(); srv.kill(); }
  console.log(JSON.stringify(out));
  for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}  (${c.detail})`);
  const failed = checks.filter(c => !c.ok).length;
  console.log(failed ? `${failed} of ${checks.length} checks failed` : `all ${checks.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

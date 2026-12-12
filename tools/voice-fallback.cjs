// The voices without their banks: a --dev build made without the voice assets (or with no assets at all) must play
// every host line as a caption only, and speak the store PA through the browser's speech synthesis only while the
// announcer setting (VOICES) is on. speechSynthesis is replaced by a recorder, so nothing is said aloud.
//   node tools/build.mjs src/client/main.ts J:/aisle-riot-work/voice/qa/noassets/dev.html --dev --assets <empty dir>
//   node tools/voice-fallback.cjs J:/aisle-riot-work/voice/qa/noassets/dev.html [--port 8842]
//   node tools/voice-fallback.cjs out/dev.html --block-voice      (a full build whose voice files fail to download: 404)
// Checks, in a Toy Run on autopilot:
//   - the director reports the index (and so every bank) missing; it schedules nothing and never plays a clip;
//   - host lines: the caption strip shows commentary (captions only), the voice bus stays silent (no clip), and
//     speech synthesis never speaks a host line;
//   - announcer on: the horn and a store PA line go to speech synthesis (once each) and get their caption;
//   - announcer off: a store PA line gets its caption and is not spoken; back on, it is spoken again.
// Exits 1 if any check fails.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !(argv[i - 1] ?? '').startsWith('--'));
const html = path.resolve(pos[0] ?? 'J:/aisle-riot-work/voice/qa/noassets/dev.html');
const port = +flag('port', 8842);
const blockVoice = argv.includes('--block-voice');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, 'serve.mjs'), path.dirname(html), String(port)], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}/${path.basename(html)}`;
  for (let i = 0; i < 50; i++) { const ok = await new Promise(r => http.get(url, res => { res.resume(); r(res.statusCode === 200); }).on('error', () => r(false))); if (ok) break; await sleep(100); }
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  let code = 1;
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    if (blockVoice) await page.route('**/assets/voice/**', r => r.fulfill({ status: 404, body: 'not found' }));
    await page.addInitScript(() => {
      try { localStorage.setItem('aisle-riot.settings', JSON.stringify({ version: 5, announcer: true, captions: true })); } catch { /* */ }
      // speech synthesis, recorded instead of spoken: each utterance "speaks" for 60 ms a character
      const said = []; window.__said = said;
      const synth = window.speechSynthesis;
      if (synth) {
        synth.speak = (u) => { said.push({ t: performance.now(), text: u.text }); setTimeout(() => { try { u.onstart && u.onstart(); } catch { /* */ } }, 20); setTimeout(() => { try { u.onend && u.onend(); } catch { /* */ } }, 20 + 60 * u.text.length); };
        synth.cancel = () => {};
      }
    });
    await page.goto(url);
    await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 120000 });
    await page.evaluate(() => window.__game.audio.unlock());
    await page.waitForFunction(() => { const t = window.__game.audio.__tap && window.__game.audio.__tap(); return !!t && t.ctx.state === 'running'; }, null, { timeout: 20000 });
    await sleep(1500);
    const st0 = await page.evaluate(() => window.__vo.stats());
    // the voice bus and the caption strip, watched every animation frame
    await page.evaluate(() => {
      const g = window.__game, a = g.audio, tap = a.__tap(), ctx = tap.ctx;
      const an = ctx.createAnalyser(); an.fftSize = 2048; tap.buses.vox.connect(an);
      const buf = new Float32Array(an.fftSize);
      window.__voxPeak = 0; window.__capsSeen = [];
      const look = () => {
        an.getFloatTimeDomainData(buf); let pk = 0; for (const x of buf) pk = Math.max(pk, Math.abs(x));
        window.__voxPeak = Math.max(window.__voxPeak, pk);
        const box = document.querySelector('.caps .cap'), txt = box && box.querySelector('.cap-text');
        if (box && txt && !box.classList.contains('off')) { const t = txt.textContent; const l = window.__capsSeen; if (!l.length || l[l.length - 1].text !== t) l.push({ t: performance.now(), text: t, who: (box.querySelector('.cap-who') || {}).textContent || '' }); }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
      g.input.requestLock = () => {};
      g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); g.autopilot(true);
    });
    // the cold open and the horn, then 25 s of play (the bus also carries the chimes and the synth bells: the peak is
    // only read in a stretch with no PA)
    await page.waitForFunction(() => window.__game.w && window.__game.w.ms.phase === 'play', null, { timeout: 30000 });
    await sleep(3000);
    await page.evaluate(() => { window.__voxPeak = 0; window.__peakFrom = performance.now(); });
    const quiet = await page.evaluate(async () => {
      const g = window.__game, r = Math.random, me = g.me, o = (me + 3) % 16, v = (me + 5) % 16;
      Math.random = () => 0.01;
      try { for (const e of [{ type: 'ko', a: o, b: v, k: 'haymaker' }]) g.dispatch(e); } finally { Math.random = r; }
      await new Promise(res => setTimeout(res, 7000));
      Math.random = () => 0.01;
      try { g.dispatch({ type: 'ko', a: o, b: me, k: 'haymaker' }); } finally { Math.random = r; }
      await new Promise(res => setTimeout(res, 7000));
      return { peak: window.__voxPeak, said: window.__said.length };
    });
    const saidAfterHost = await page.evaluate(() => window.__said.slice());
    // a store PA with the announcer on, then off, then on again
    const paRound = (text) => page.evaluate(async (text) => {
      const g = window.__game, n0 = window.__said.length, c0 = window.__capsSeen.length;
      g.dispatch({ type: 'pa', s: text, k: 'pa' });
      await new Promise(res => setTimeout(res, 3500));
      return { spoken: window.__said.slice(n0).map(x => x.text), captions: window.__capsSeen.slice(c0).map(x => x.text) };
    }, text);
    const setAnn = (on) => page.evaluate((on) => { const g = window.__game; g.settings.announcer = on; g.host.applySettings(); }, on);
    const onA = await paRound('Seven shoppers remain!');
    await setAnn(false); await sleep(400);
    const off = await paRound('Five shoppers remain!');
    await setAnn(true); await sleep(400);
    const onB = await paRound('Four shoppers remain!');
    const st1 = await page.evaluate(() => window.__vo.stats());
    const log = await page.evaluate(() => window.__vo.log.slice());
    const caps = await page.evaluate(() => window.__capsSeen.slice());
    const hostCaps = caps.filter(c => c.who === 'HOST');
    const sched = log.filter(e => e.ev === 'scheduled').length;
    const horn = saidAfterHost.filter(x => caps.some(c => c.who.startsWith('PA') && c.text === x.text));
    const checks = [
      [`the director knows the voices are missing (index ${st0.index}, PA ${st0.pa})`, st0.index === 'missing' && st0.pa === 'missing'],
      [`nothing is scheduled or decoded (scheduled ${sched}, decodes ${st1.decodes})`, sched === 0 && st1.decodes === 0],
      [`host commentary shows as captions (${hostCaps.length} lines: ${hostCaps.slice(0, 3).map(c => JSON.stringify(c.text)).join(', ')})`, hostCaps.length >= 1],
      [`no clip plays on the voice bus during host lines (peak ${quiet.peak.toFixed(4)})`, quiet.peak < 0.02],
      [`the horn PA is spoken by speech synthesis with the announcer on (${horn.map(x => JSON.stringify(x.text)).join(', ')})`, horn.length >= 1],
      [`speech synthesis never speaks a host line (${saidAfterHost.length} utterances, all PA)`, saidAfterHost.every(x => !hostCaps.some(c => c.text === x.text))],
      [`announcer on: a PA line is spoken once and captioned (${JSON.stringify(onA)})`, onA.spoken.length === 1 && onA.captions.some(c => /seven shoppers/i.test(c))],
      [`announcer off: a PA line is captioned, not spoken (${JSON.stringify(off)})`, off.spoken.length === 0 && off.captions.some(c => /five shoppers/i.test(c))],
      [`announcer back on: spoken again (${JSON.stringify(onB)})`, onB.spoken.length === 1],
      [`no console errors${blockVoice ? ' (but the browser\'s own 404 lines)' : ''}`, errors.filter(e => !(blockVoice && /404|Failed to load resource/.test(e))).length === 0],
    ];
    console.log(JSON.stringify({ before: st0, after: st1, said: saidAfterHost, quiet, log: log.slice(0, 12) }));
    for (const [name, ok] of checks) console.log((ok ? 'PASS ' : 'FAIL ') + name);
    if (errors.length) console.log(errors.join('\n'));
    code = checks.every(c => c[1]) ? 0 : 1;
  } finally { await browser.close(); srv.kill(); }
  process.exit(code);
})().catch(e => { console.error(e); process.exit(1); });

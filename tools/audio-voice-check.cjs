// Voice-over interface check: audio.voice() ducks, stop() and busy(), on a dev build (synth or samples, no ears).
//   NODE_PATH=./node_modules node tools/audio-voice-check.cjs [out/dev.html] [--port 8813]
// Serves the build's folder with tools/serve.mjs (the recorder below needs an AudioWorklet, so http, not file://).
// Plays silent clips through voice().play() so only the duck automation is measured:
//   - stop() with nothing playing must not touch the music/crowd ducks;
//   - a host line ducks music to 0.63 and crowd to 0.71 (VO_DEPTH in src/client/mixer.ts), a PA line to 0.45 / 0.63;
//   - stop() mid-line cuts the clip and releases the duck after the fade (busy() drops to the fade length);
//   - a line that plays out releases on its own and busy() returns to 0.
// Then a 440 Hz tone (0.25 peak) as a host line, stopped 1 s in by stop(0.15) and by stopAll(), recorded off the voice
// bus: a cut line must fade, not click. The largest sample-to-sample step from the stop call on must stay within
// 1.5x the steady tone's own largest step (a hard cut of a 0.25 sine steps up to 0.25; the tone's own step is ~0.015).
// Exits 1 if any check fails.
const { chromium } = require('playwright');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const html = path.resolve(args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))) || path.join(__dirname, '../out/dev.html'));
const port = +flag('port', 8813);
const WORKLET = `class Rec extends AudioWorkletProcessor { constructor() { super(); this.on = true; this.port.onmessage = () => { this.on = false; }; }
  process(inputs) { const x = inputs[0] && inputs[0][0]; if (x) this.port.postMessage(x.slice(0)); return this.on; } }
registerProcessor('vc-rec', Rec);`;

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, 'serve.mjs'), path.dirname(html), String(port)], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}/${path.basename(html)}`;
  for (let i = 0; i < 50; i++) { const ok = await new Promise(r => http.get(url, res => { res.resume(); r(res.statusCode === 200); }).on('error', () => r(false))); if (ok) break; await sleep(100); }
  const b = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  let code = 1;
  try {
    const p = await b.newPage();
    const logs = [];
    p.on('console', m => { if (m.type() === 'error') logs.push('error: ' + m.text()); });
    p.on('pageerror', e => logs.push('pageerror: ' + e.message));
    await p.addInitScript(() => { try { localStorage.setItem('aisle-riot.settings', JSON.stringify({ version: 5, announcer: false })); } catch { /* */ } });
    await p.goto(url);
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
    const clicks = [];
    for (const how of ['stop', 'stopAll']) {
      clicks.push(await p.evaluate(async ([code, how]) => {
        const a = window.__game.audio, tap = a.__tap(), ctx = tap.ctx;
        if (!window.__vcW) { await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))); window.__vcW = 1; }
        const node = new AudioWorkletNode(ctx, 'vc-rec', { channelCount: 1, channelCountMode: 'explicit' });
        const sink = ctx.createGain(); sink.gain.value = 0; node.connect(sink); sink.connect(ctx.destination);
        tap.buses.vox.connect(node);
        const chunks = []; node.port.onmessage = (e) => chunks.push(e.data);
        const sr = ctx.sampleRate, n = sr * 3, buf = ctx.createBuffer(1, n, sr), dd = buf.getChannelData(0);
        for (let i = 0; i < n; i++) dd[i] = 0.25 * Math.sin(2 * Math.PI * 440 * i / sr) * Math.min(1, i / (sr * 0.02));
        const vo = a.voice(), t0 = ctx.currentTime;
        vo.play(buf, 'host');
        await new Promise(res => setTimeout(res, 1000));
        const tStop = ctx.currentTime;
        if (how === 'stop') vo.stop(0.15); else a.stopAll();
        await new Promise(res => setTimeout(res, 800));
        node.port.postMessage('x'); tap.buses.vox.disconnect(node);
        const all = new Float32Array(chunks.reduce((s, c) => s + c.length, 0)); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
        let steady = 0, after = 0, last = 0;
        for (let i = 1; i < all.length; i++) {
          const st = Math.abs(all[i] - all[i - 1]), t = i / sr;
          if (t > 0.3 && t < 0.8) steady = Math.max(steady, st);
          if (t > tStop - t0 - 0.05) after = Math.max(after, st);
          if (Math.abs(all[i]) > 1e-4) last = t;
        }
        return { how, stopAt: +(tStop - t0).toFixed(3), silentFrom: +last.toFixed(3), fadeS: +(last - (tStop - t0)).toFixed(3), maxStepSteady: +steady.toFixed(4), maxStepFromStop: +after.toFixed(4) };
      }, [WORKLET, how]));
      await sleep(1500);
    }
    const near = (x, v) => Math.abs(x - v) <= 0.02;
    const clickFree = (c) => c.maxStepSteady > 0.005 && c.maxStepFromStop <= 1.5 * c.maxStepSteady && c.fadeS > 0.03;
    const checks = [
      ['stop() with nothing playing leaves the ducks alone', r.busyAfterIdleStop === 0 && r.idleStopMin >= 0.99],
      ['host line ducks music 0.63 / crowd 0.71', near(r.underHost.mus, 0.63) && near(r.underHost.crowd, 0.71)],
      ['stop() mid-line: busy() drops to the fade', r.busyAfterStop <= 0.2],
      ['stop() mid-line: ducks back within 1.2 s', r.after1200ms.mus >= 0.97 && r.after1200ms.crowd >= 0.97 && r.busyAfter1200ms === 0],
      ['PA line ducks music 0.45 / crowd 0.63', near(r.underPa.mus, 0.45) && near(r.underPa.crowd, 0.63)],
      ['a finished line releases, busy() 0', r.afterPa.mus >= 0.99 && r.afterPa.crowd >= 0.99 && r.busyAfterPa === 0],
      ...clicks.map(c => [`${c.how}() fades a line out (no click): largest step ${c.maxStepFromStop} vs ${c.maxStepSteady} steady, silent ${c.fadeS} s after the call`, clickFree(c)]),
      ['no console errors', logs.length === 0],
    ];
    console.log(JSON.stringify({ ...r, clicks }));
    for (const [name, ok] of checks) console.log((ok ? 'PASS ' : 'FAIL ') + name);
    if (logs.length) console.log(logs.join('\n'));
    code = checks.every(c => c[1]) ? 0 : 1;
  } finally { await b.close(); srv.kill(); }
  process.exit(code);
})().catch(e => { console.error(e); process.exit(1); });

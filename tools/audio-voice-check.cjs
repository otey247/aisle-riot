// Voice-over interface check: audio.voice() ducks, stop() and busy(), on a dev build (synth or samples, no ears).
//   NODE_PATH=./node_modules node tools/audio-voice-check.cjs [out/dev.html] [--port 8813]
// Serves the build's folder with tools/serve.mjs (the recorder below needs an AudioWorklet, so http, not file://).
// Plays silent clips through voice().play() so only the duck automation is measured:
//   - stop() with nothing playing must not touch the music/crowd ducks;
//   - a host line ducks music to 0.63 and crowd to 0.71 (VO_DEPTH in src/client/mixer.ts), a PA line to 0.45 / 0.63
//     and leaves the gameplay effects and ambience, as a host line does (they dip under the PA's words only, below);
//   - stop() mid-line cuts the clip and releases the duck after the fade (busy() drops to the fade length);
//   - a line that plays out releases on its own and busy() returns to 0.
// The duck's kinds and how they meet (duck(kind, start, end, hold), sampled on the duck gains):
//   - a host line that starts inside a PA line's hold has the host's depth from its first word (music 0.63, stingers
//     0.63, crowd 0.71, effects 1), not the PA's (0.45 / 0.45 / 0.63 / 1);
//   - under a PA line's words ('words', one duck per phrase, vo/director.ts) the effects and ambience dip to 0.79 with
//     their presence band carved -5 dB (the voCarve peak filter), and come back between the phrases and after them;
//     under a host line's words ('hwords') their level stays and the band is carved -4 dB;
//   - a PA line that comes in during a host line has the PA's depth while it talks, then the host's again;
//   - the chime ahead of a PA line dips only the music bed (0.8): stingers, crowd and effects stay at 1;
//   - 'under' (a match-end call reading on under the results) puts the stingers back at 1 within 0.25 s, the bed at
//     the host's depth;
//   - release() lets every duck go, holds included: busy() 0;
//   - the audio clock stepping between the mixer's reads of it (it steps inside a task in Chromium; a getter on the
//     context adds 3 ms per read for the call): a line cut while it speaks still lets its duck go, a duck that starts
//     now still comes in, stop() with a fade still lets go.
// Then a 440 Hz tone (0.25 peak) as a host line, stopped 1 s in by stop(0.15) and by stopAll(), recorded off the voice
// bus: a cut line must fade, not click. The largest sample-to-sample step from the stop call on must stay within
// 1.5x the steady tone's own largest step (a hard cut of a 0.25 sine steps up to 0.25; the tone's own step is ~0.015).
// The recorded voices (vo/director.ts, vo/bank.ts), with the real banks:
//   - the decoder delay measured on the calibration slice agrees with the index's (within 1 ms);
//   - clips decoded from their byte ranges, with the delay skipped, start speaking where the index's first word
//     starts (the caption reveal is timed from those word times): 32 clips from every bank, median within 15 ms and
//     none off by more than 100 ms (the word times are Whisper's, good to a few tens of ms, and an onset detector
//     finds a word that starts on a soft fricative, "fourteen", "fifty", late);
//   - a spliced line played through play(..., { offset, dur, duck: false }) part by part lands every part on its
//     planned time on the voice bus (onsets within 12 ms of plan), and one duck() covers it (duck: false adds none);
//   - release() ends that duck early; a clip's own stop() fades (no click), like stop().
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
// (a new node's first process() sees a stale clock in Chromium: the recording is timed from its second call)
const WORKLET = `class Rec extends AudioWorkletProcessor { constructor() { super(); this.on = true; this.calls = 0; this.port.onmessage = () => { this.on = false; }; }
  process(inputs) { if (++this.calls === 2) this.port.postMessage({ start: currentTime - 128 / sampleRate }); const x = inputs[0] && inputs[0][0]; if (x) this.port.postMessage(x.slice(0)); return this.on; } }
registerProcessor('vc-rec', Rec);`;

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, 'serve.mjs'), path.dirname(html), String(port)], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}/${path.basename(html)}`;
  for (let i = 0; i < 50; i++) { const ok = await new Promise(r => http.get(url, res => { res.resume(); r(res.statusCode === 200); }).on('error', () => r(false))); if (ok) break; await sleep(100); }
  // the GPU on Windows: in software GL the title scene holds the page's event loop for ~0.5 s a frame, too slow to read
  // the ducks' phrases
  const gpu = process.platform === 'win32' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : [];
  const b = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', ...gpu] });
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
      const d = () => { const s = a.stats().ducks; return { mus: +s.voMusic.toFixed(3), crowd: +s.voCrowd.toFixed(3), fx: s.voFx === undefined ? null : +s.voFx.toFixed(3) }; };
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
    // the duck's kinds: scripted ducks, the gains read on every turn of the page's event loop with the audio clock
    // (a busy title scene can hold the loop for half a second: each check uses the reads that fall in its window)
    const k = await p.evaluate(async () => {
      const a = window.__game.audio, vo = a.voice(), ctx = vo.ctx;
      const wait = (ms) => new Promise(res => setTimeout(res, ms));
      const run = async (setup, dur, mid) => {
        const t = ctx.currentTime + 0.15, rows = [];
        setup(t);
        while (ctx.currentTime < t + dur) {
          const now = ctx.currentTime, s = a.stats().ducks;
          rows.push([+(now - t).toFixed(3), +s.voMusic.toFixed(3), +s.voSting.toFixed(3), +s.voCrowd.toFixed(3), +s.voFx.toFixed(3), +vo.busy().toFixed(2), +(s.voCarve ?? 0).toFixed(2)]);
          if (mid && now >= t + mid.at && !mid.done) { mid.done = true; mid.fn(); mid.t = +(ctx.currentTime - t).toFixed(3); rows.release = mid.t; }
          await wait(5);
        }
        vo.release(ctx.currentTime); await wait(1000);
        return mid ? { rows, at: mid.t } : rows;
      };
      return {
        // a PA line, then a host line 0.15 s after it (inside the PA's 0.45 s hold)
        paThenHost: await run(t => { vo.duck('pa', t, t + 2.0, 0.45); vo.duck('host', t + 2.15, t + 4.5, 0.45); }, 6.5),
        // a PA line during a host line
        paInHost: await run(t => { vo.duck('host', t, t + 5.0, 0.45); vo.duck('pa', t + 1.5, t + 3.5, 0.45); }, 5.2),
        // the chime, then the PA voice
        chime: await run(t => { vo.duck('chime', t, t + 2.0); vo.duck('pa', t + 2.0, t + 4.0, 0.45); }, 4.2),
        // a PA line with two phrases: the words' dips inside its duck (phrases and gaps long enough for a slow loop)
        words: await run(t => { vo.duck('pa', t, t + 6.0, 0.45); vo.duck('words', t + 0.3, t + 2.3, 0); vo.duck('words', t + 3.5, t + 4.7, 0); }, 6.8),
        // a host line with two phrases
        hwords: await run(t => { vo.duck('host', t, t + 6.0, 0.45); vo.duck('hwords', t + 0.3, t + 2.3, 0); vo.duck('hwords', t + 3.5, t + 4.7, 0); }, 6.8),
        // a PA line that goes under the results 1.5 s in
        under: await run(t => { vo.duck('pa', t, t + 4.0, 0.45); vo.duck('under', t + 1.5, t + 4.0, 0.45); }, 4.2),
        // release() 1 s into a host line: everything lets go, its hold included
        release: await run(t => { vo.duck('host', t, t + 3.0, 0.45); }, 3.4, { at: 1.0, fn: () => vo.release(ctx.currentTime) }),
      };
    });
    // the clock stepping between reads: every read of ctx.currentTime inside the call is 3 ms on from the last
    const tick = await p.evaluate(async () => {
      const a = window.__game.audio, vo = a.voice(), ctx = vo.ctx;
      const wait = (ms) => new Promise(res => setTimeout(res, ms));
      const get = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime').get;
      let off = 0, armed = false;
      Object.defineProperty(ctx, 'currentTime', { configurable: true, get() { if (armed) off += 0.003; return get.call(ctx) + off; } });
      const d = () => { const s = a.stats().ducks; return [+s.voMusic.toFixed(3), +s.voSting.toFixed(3), +s.voCrowd.toFixed(3)]; };
      const stepping = (fn) => { armed = true; try { fn(); } finally { armed = false; } };
      const out = {};
      try {
        await wait(300);
        let t = ctx.currentTime; vo.duck('host', t + 0.05, t + 4, 0.45); await wait(700);
        out.cut = { under: d() }; stepping(() => vo.release(ctx.currentTime)); await wait(1300); out.cut.after = d();
        out.now = { before: d() }; stepping(() => vo.duck('host', ctx.currentTime, ctx.currentTime + 2.5, 0)); await wait(800); out.now.under = d();
        vo.release(ctx.currentTime); await wait(1300); out.now.after = d();
        t = ctx.currentTime; vo.duck('pa', t + 0.05, t + 4, 0.45); await wait(700);
        out.stop = { under: d() }; stepping(() => vo.stop(0.15)); await wait(1500); out.stop.after = d();
      } finally { delete ctx.currentTime; vo.release(ctx.currentTime); }
      await wait(600);
      return out;
    });
    const clicks = [];
    for (const how of ['stop', 'stopAll', 'clip']) {
      clicks.push(await p.evaluate(async ([code, how]) => {
        const a = window.__game.audio, tap = a.__tap(), ctx = tap.ctx;
        if (!window.__vcW) { await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))); window.__vcW = 1; }
        const node = new AudioWorkletNode(ctx, 'vc-rec', { channelCount: 1, channelCountMode: 'explicit' });
        const sink = ctx.createGain(); sink.gain.value = 0; node.connect(sink); sink.connect(ctx.destination);
        tap.buses.vox.connect(node);
        const chunks = []; node.port.onmessage = (e) => { if (e.data && e.data.start === undefined) chunks.push(e.data); };
        const sr = ctx.sampleRate, n = sr * 3, buf = ctx.createBuffer(1, n, sr), dd = buf.getChannelData(0);
        for (let i = 0; i < n; i++) dd[i] = 0.25 * Math.sin(2 * Math.PI * 440 * i / sr) * Math.min(1, i / (sr * 0.02));
        const vo = a.voice(), t0 = ctx.currentTime;
        const h = vo.play(buf, 'host');
        await new Promise(res => setTimeout(res, 1000));
        const tStop = ctx.currentTime;
        if (how === 'stop') vo.stop(0.15); else if (how === 'clip') h.stop(0.12); else a.stopAll();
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
    // ---------- the recorded voices ----------
    await p.waitForFunction(() => { const s = window.__vo && window.__vo.stats(); return s && window.__vo.bank && window.__vo.bank.bankNames().every(n => s.banks[n] === 'ready'); }, null, { timeout: 60000 });
    await sleep(800);
    const rv = await p.evaluate(async (code) => {
      const a = window.__game.audio, tap = a.__tap(), ctx = tap.ctx, v = window.__vo, b = v.bank, vo = a.voice();
      const st = v.stats(), out = { prime: st.prime, primeIndex: b.idx.prime, primeMeasured: st.primeMeasured, lean: a.stats().lean, budgetMB: b.budget / 1048576 };
      // clips from every bank: speech onset after the delay vs the index's first word
      const ids = Object.keys(b.idx.clips), pick = [];
      for (const bank of Object.keys(b.idx.banks)) { const of = ids.filter(i => b.idx.clips[i].bank === bank); for (let k = 0; k < 8 && of.length; k++) pick.push(of[(k * 7919) % of.length]); }
      const onset = (buf, from) => { const d = buf.getChannelData(0), sr = buf.sampleRate, h = Math.round(sr * 0.005); let pk = 0; for (const x of d) pk = Math.max(pk, Math.abs(x)); const thr = pk * Math.pow(10, -40 / 20); for (let i = Math.round(from * sr); i + h <= d.length; i += h) { let m = 0; for (let j = i; j < i + h; j++) m = Math.max(m, Math.abs(d[j])); if (m > thr) return i / sr; } return null; };
      out.firstWord = [];
      for (const id of pick) {
        const c = b.idx.clips[id], buf = await b.decode(ctx, { id, k: 0, bank: c.bank, off: c.off, len: c.len });
        const on = onset(buf, b.prime);
        out.firstWord.push({ id, diff: on === null || !c.words.length ? null : +((on - b.prime) - c.words[0][1]).toFixed(4) });
      }
      // a spliced line, part by part, recorded off the voice bus
      const lid = Object.keys(b.idx.lines).find(k => b.idx.lines[k].voice === 'host' && b.idx.lines[k].parts.length >= 3 && b.idx.lines[k].parts.some(x => x.slot === 'n'));
      const plan = b.compose(lid, { a: 'Lux', b: 'Gus', n: 12 });
      const bufs = await Promise.all(plan.parts.map(x => b.decode(ctx, x)));
      if (!window.__vcW) { await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))); window.__vcW = 1; }
      const node = new AudioWorkletNode(ctx, 'vc-rec', { channelCount: 1, channelCountMode: 'explicit' });
      const sink = ctx.createGain(); sink.gain.value = 0; node.connect(sink); sink.connect(ctx.destination);
      tap.buses.vox.connect(node);
      let r0 = null; const chunks = []; node.port.onmessage = (e) => { if (e.data && e.data.start !== undefined) r0 = e.data.start; else chunks.push(e.data); };
      await new Promise(res => setTimeout(res, 300));
      const t0 = ctx.currentTime + 0.25, ducks = [];
      plan.parts.forEach((x, i) => vo.play(bufs[i], 'host', t0 + x.at, 1, { offset: b.prime, dur: x.dur, duck: false }));
      await new Promise(res => setTimeout(res, 150));
      ducks.push(a.stats().ducks.voMusic); // before duck(): duck: false added none
      vo.duck('host', t0, t0 + plan.dur);
      await new Promise(res => setTimeout(res, 700));
      ducks.push(a.stats().ducks.voMusic);
      await new Promise(res => setTimeout(res, (plan.dur + 0.6) * 1000 - 700));
      node.port.postMessage('x'); tap.buses.vox.disconnect(node);
      const all = new Float32Array(chunks.reduce((s, c) => s + c.length, 0)); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
      const rb = ctx.createBuffer(1, all.length, ctx.sampleRate); rb.copyToChannel(all, 0);
      out.line = { id: lid, parts: plan.parts.length, dur: +plan.dur.toFixed(3), duckBeforeCall: +ducks[0].toFixed(3), duckDuring: +ducks[1].toFixed(3) };
      out.line.partOnsets = plan.parts.map((x, i) => {
        const exp = onset(bufs[i], b.prime) - b.prime; // the part's own speech onset
        const on = onset(rb, Math.max(0, t0 + x.at - r0 - 0.03)); // the next onset on the bus from just before the part
        return on === null ? null : +((on - (t0 + x.at - r0)) - exp).toFixed(4);
      });
      // release() ends a duck early
      const t1 = ctx.currentTime + 0.05;
      vo.duck('pa', t1, t1 + 3);
      await new Promise(res => setTimeout(res, 500));
      const under = a.stats().ducks.voMusic;
      vo.release(ctx.currentTime);
      await new Promise(res => setTimeout(res, 900));
      out.release = { under: +under.toFixed(3), after: +a.stats().ducks.voMusic.toFixed(3), busy: +vo.busy().toFixed(2) };
      return out;
    }, WORKLET);
    const fw = rv.firstWord.map(x => x.diff).filter(x => x !== null), fwMax = Math.max(...fw.map(Math.abs));
    const fwMed = fw.map(Math.abs).sort((a, b) => a - b)[Math.floor(fw.length / 2)];
    const near = (x, v) => Math.abs(x - v) <= 0.02;
    // VO_DEPTH in src/client/mixer.ts
    const D = { host: [0.63, 0.63, 0.71, 1], pa: [0.45, 0.45, 0.63, 1], words: [0.45, 0.45, 0.63, 0.79], hwords: [0.63, 0.63, 0.71, 1], chime: [0.8, 1, 1, 1], under: [0.63, 1, 0.71, 1], none: [1, 1, 1, 1] };
    const is = (r, d) => d.every((v, i) => Math.abs(r[1 + i] - v) <= 0.025); // r: [t, music, stingers, crowd, effects, busy]
    const clickFree = (c) => c.maxStepSteady > 0.005 && c.maxStepFromStop <= 1.5 * c.maxStepSteady && c.fadeS > 0.03;
    const checks = [
      ['stop() with nothing playing leaves the ducks alone', r.busyAfterIdleStop === 0 && r.idleStopMin >= 0.99],
      ['host line ducks music 0.63 / crowd 0.71, not the effects', near(r.underHost.mus, 0.63) && near(r.underHost.crowd, 0.71) && near(r.underHost.fx, 1)],
      ['stop() mid-line: busy() drops to the fade', r.busyAfterStop <= 0.2],
      ['stop() mid-line: ducks back within 1.2 s', r.after1200ms.mus >= 0.97 && r.after1200ms.crowd >= 0.97 && r.busyAfter1200ms === 0],
      ['PA line ducks music 0.45 / crowd 0.63, not the effects', near(r.underPa.mus, 0.45) && near(r.underPa.crowd, 0.63) && near(r.underPa.fx, 1)],
      ['a finished line releases, busy() 0', r.afterPa.mus >= 0.99 && r.afterPa.crowd >= 0.99 && r.afterPa.fx >= 0.99 && r.busyAfterPa === 0],
      ...[
        ['a host line inside a PA line\'s hold has the host\'s depth from its first word', k.paThenHost, [[0.5, 2.0, D.pa], [2.65, 4.9, D.host], [5.5, 6.5, D.none]]],
        ['a PA line during a host line: the PA\'s depth, then the host\'s again', k.paInHost, [[0.5, 1.5, D.host], [2.0, 3.5, D.pa], [4.0, 5.0, D.host]]],
        ['the chime dips only the music bed (0.8); the PA voice ducks it all', k.chime, [[0.5, 2.0, D.chime], [2.3, 4.0, D.pa]]],
        ['under the PA\'s words the effects dip to 0.79, between and after the phrases they are back', k.words, [[0.6, 2.3, D.words], [2.8, 3.5, D.pa], [3.8, 4.7, D.words], [5.2, 6.4, D.pa]]],
        ['under the host\'s words the host\'s depth, the effects\' level left alone', k.hwords, [[0.6, 2.3, D.hwords], [2.8, 3.5, D.host], [3.8, 4.7, D.hwords], [5.2, 6.4, D.host]]],
        ['under the results: stingers back at 1 within 0.25 s, the bed at the host\'s depth', k.under, [[0.5, 1.5, D.pa], [1.75, 4.0, D.under]]],
        ['release() lets every duck go, its hold included', k.release.rows, [[0.5, k.release.at, D.host], [k.release.at + 0.6, 3.4, D.none]]],
      ].map(([name, rows, wins]) => {
        const got = wins.map(([a, b, d]) => { const w = rows.filter(r => r[0] >= a && r[0] <= b); return { a, b, n: w.length, ok: w.length > 0 && w.every(r => is(r, d)), worst: w.find(r => !is(r, d)) || null }; });
        return [`${name} (${got.map(g => `${g.a}-${g.b} s: ${g.n} reads${g.ok ? '' : ' FAIL ' + JSON.stringify(g.worst)}`).join('; ')})`, got.every(g => g.ok)];
      }),
      ...[['PA', k.words, -5], ['host', k.hwords, -4]].map(([who, rows, db]) => {
        const w = (x, y) => rows.filter(r => r[0] >= x && r[0] <= y).map(r => r[6]); const inW = [...w(0.6, 2.3), ...w(3.8, 4.7)], gap = w(2.8, 3.5), after = w(5.2, 6.4);
        return [`the ${who}'s words carve the effects' presence band ${db} dB, and let it go between and after (${Math.min(...inW)} .. ${Math.max(...inW)} dB under words; ${Math.min(...gap)} between; ${Math.min(...after)} after)`,
          inW.length > 0 && inW.every(v => v <= db + 0.5 && v >= db - 0.5) && gap.length > 0 && gap.every(v => v >= -1) && after.length > 0 && after.every(v => v >= -0.3)]; }),
      [`release() at ${k.release.at} s: busy() 0 from then on (${k.release.rows.filter(r => r[0] > k.release.at).map(r => r[5]).join(', ')})`, k.release.rows.some(r => r[0] > k.release.at) && k.release.rows.filter(r => r[0] > k.release.at).every(r => r[5] === 0)],
      [`the clock stepping between the mixer's reads: a cut line lets go (${tick.cut.under} -> ${tick.cut.after}), a duck starting now comes in (${tick.now.before} -> ${tick.now.under} -> ${tick.now.after}), stop() lets go (${tick.stop.under} -> ${tick.stop.after})`,
        is([0, tick.cut.under[0], tick.cut.under[1], tick.cut.under[2], 1], D.host) && tick.cut.after.every(v => v >= 0.97) && tick.now.before.every(v => v >= 0.97) && is([0, tick.now.under[0], tick.now.under[1], tick.now.under[2], 1], D.host) && tick.now.after.every(v => v >= 0.97)
        && is([0, tick.stop.under[0], tick.stop.under[1], tick.stop.under[2], 1], D.pa) && tick.stop.after.every(v => v >= 0.97)],
      ...clicks.map(c => [`${c.how}() fades a line out (no click): largest step ${c.maxStepFromStop} vs ${c.maxStepSteady} steady, silent ${c.fadeS} s after the call`, clickFree(c)]),
      [`decoded-clip budget ${rv.budgetMB} MiB with the low-memory policy ${rv.lean ? 'on' : 'off'}`, rv.budgetMB === (rv.lean ? 8 : 24)],
      [`decoder delay: measured ${rv.prime.toFixed(5)} s vs index ${rv.primeIndex} s`, rv.primeMeasured && Math.abs(rv.prime - rv.primeIndex) < 0.001],
      [`byte-range clips start on their first word (${fw.length} clips, median |diff| ${fwMed.toFixed(3)} s, largest ${fwMax.toFixed(3)} s)`, fw.length >= 24 && fwMed <= 0.015 && fwMax <= 0.1],
      [`spliced line ${rv.line.id}: every part on time (${rv.line.partOnsets.join(', ')} s)`, rv.line.partOnsets.every(x => x !== null && Math.abs(x) <= 0.012)],
      [`duck: false adds no duck (${rv.line.duckBeforeCall}), one duck() covers the line (${rv.line.duckDuring})`, rv.line.duckBeforeCall >= 0.99 && near(rv.line.duckDuring, 0.63)],
      [`release() ends a duck early (${rv.release.under} -> ${rv.release.after})`, near(rv.release.under, 0.45) && rv.release.after >= 0.97 && rv.release.busy === 0],
      ['no console errors', logs.length === 0],
    ];
    console.log(JSON.stringify({ ...r, kinds: k, tick, clicks, voices: rv }));
    for (const [name, ok] of checks) console.log((ok ? 'PASS ' : 'FAIL ') + name);
    if (logs.length) console.log(logs.join('\n'));
    code = checks.every(c => c[1]) ? 0 : 1;
  } finally { await b.close(); srv.kill(); }
  process.exit(code);
})().catch(e => { console.error(e); process.exit(1); });

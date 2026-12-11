// Music passes check: a Toy Run on autopilot (10 minutes by default) in headless Chromium, recording the match beds
// alone (Music.bedBus: every bed's output, before the ducks and without the stingers), logging the match bed's passes
// (bed A / bed B and their layer plans) and checking them against the decoded buffers the game plays:
//   clock     every pass, 20 s in: the recording against the pass's first layer where the pass's start says it should
//             be (normalised cross-correlation over +-125 ms): the lag must be 0 samples (sample-accurate passes)
//   exact     every seam, against a reconstruction of what music.ts schedules there (the outgoing bed's layers at the
//             gains they have when the switch is scheduled, fading out over 30 ms, and the incoming bed's layers
//             fading in on its own pre-roll, linear ramps, buffers read with linear interpolation at any rate): the
//             residual in dB under the signal, over the crossfade (80 ms before the downbeat) and over the 1.5 s after
//             it. A layer the intensity switches on the downbeat itself fades in or out there, which this does not model:
//   fit       so also, over the same windows, the recording fitted in 10 ms blocks by every layer of both beds read where
//             the schedule puts it, each with a gain that may move linearly within the block (layer fades and the
//             crossfade): what no such fit explains (dB under the signal) is a misplaced, missing or extra sample
//   click     >8 kHz energy in +-1.5 ms around the downbeat, recorded, over the same in the incoming bed's own
//             contiguous playback through that downbeat (no seam): ~1 = the seam adds nothing; also against the
//             loudest of the 16 beats either side
//   step      level over the 400 ms before the crossfade and the 400 ms after the downbeat (dB)
// plus the decoded-audio memory over the match (MB, peak, mid-match, final minute), and a picture: the beds'
// short-term level with the passes marked, and the waveform around each seam (recorded and reconstructed).
//
//   NODE_PATH=./node_modules node tools/music-passes.cjs [html=out/dev.html] [outDir=out/music-passes] [--minutes 10]
//                                                        [--port 8862] [--label run] [--settings '{"quality":"low"}']
// Needs a --dev build (window.__game). Serves the build's folder itself with tools/serve.mjs.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');

const argv = process.argv.slice(2);
const flag = (name, def) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : def; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !(argv[i - 1] ?? '').startsWith('--'));
const html = path.resolve(pos[0] ?? 'out/dev.html');
const outDir = path.resolve(pos[1] ?? 'out/music-passes');
const minutes = +flag('minutes', 10), port = +flag('port', 8862), label = flag('label', 'run');
const settings = { version: 5, announcer: false, ...JSON.parse(flag('settings', '{}')) };
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const XF = 0.03; // music.ts: the pass crossfade

// one recorder per input; every chunk carries the audio-clock frame of its first sample
const WORKLET = `
class PassRec extends AudioWorkletProcessor {
  constructor() { super(); this.n = 0; this.f0 = 0; this.on = true; this.a = new Float32Array(16384);
    this.port.onmessage = (e) => { if (e.data === 'stop') { this.flush(); this.on = false; } }; }
  flush() { if (this.n) { const d = this.a.slice(0, this.n * 2); this.port.postMessage({ f0: this.f0, d }, [d.buffer]); this.n = 0; } }
  process(inputs) {
    if (!this.on) return false;
    if (this.n === 0) this.f0 = currentFrame;
    const inp = inputs[0], L = inp && inp[0], R = inp && (inp[1] || inp[0]);
    for (let i = 0; i < 128; i++) { this.a[2 * this.n] = L ? L[i] : 0; this.a[2 * this.n + 1] = R ? R[i] : 0; this.n++; if (this.n === 8192) this.flush(); }
    return true;
  }
}
registerProcessor('pass-rec', PassRec);`;

function writeWav(file, f32, sr, ch = 2) {
  const data = Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(ch, 22); h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 4 * ch, 28); h.writeUInt16LE(4 * ch, 32); h.writeUInt16LE(32, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}
// 4th-order Butterworth high-pass (two biquads), zero-phase by running it forwards and backwards
function highpass(x, sr, fc) {
  const run = (src) => {
    let y = src;
    for (const q of [0.5411961, 1.3065630]) {
      const w = 2 * Math.PI * fc / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
      const b0 = (1 + c) / 2 / a0, b1 = -(1 + c) / a0, b2 = b0, a1 = -2 * c / a0, a2 = (1 - al) / a0;
      const out = new Float64Array(y.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < y.length; i++) { const v = b0 * y[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; out[i] = v; }
      y = out;
    }
    return y;
  };
  const f = run(x); f.reverse(); const b = run(f); b.reverse(); return b;
}
const db = (x) => 10 * Math.log10(Math.max(x, 1e-30));
const f32 = (b64) => { const u = Buffer.from(b64, 'base64'); return new Float32Array(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength)); };
// a window of buffer audio ({ rate, a: its first buffer frame, ch: [L, R] }) read at buffer time `bt` (s), linearly
// interpolated: what an AudioBufferSourceNode plays there at any context rate
const readAt = (w, c, bt) => { const x = bt * w.rate - w.a, k = Math.floor(x), f = x - k, d = w.ch[c]; return (d[k] ?? 0) * (1 - f) + (d[k + 1] ?? 0) * f; };

(async () => {
  const htmlRel = path.relative(path.dirname(html), html).replace(/\\/g, '/');
  const srv = spawn(process.execPath, [path.join(__dirname, 'serve.mjs'), path.dirname(html), String(port)], { stdio: 'ignore' });
  const killSrv = () => { try { srv.kill(); } catch { /* gone */ } };
  process.on('exit', killSrv);
  for (let i = 0; i < 50; i++) { const ok = await new Promise(r => http.get(`http://127.0.0.1:${port}/${htmlRel}`, res => { res.resume(); r(res.statusCode === 200); }).on('error', () => r(false))); if (ok) break; await sleep(100); }

  const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const consoleLog = [];
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') consoleLog.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', e => consoleLog.push('pageerror: ' + e.message));
  const chunks = { bed: [], master: [] };
  await page.exposeFunction('__mpPush', (id, seq, f0, b64) => { chunks[id].push({ seq, f0, buf: Buffer.from(b64, 'base64') }); });
  await page.addInitScript((s) => { try { localStorage.setItem('aisle-riot.settings', s); } catch { /* storage off */ } }, JSON.stringify(settings));
  await page.goto(`http://127.0.0.1:${port}/${htmlRel}`);
  await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 120000 });
  await page.evaluate(() => window.__game.audio.unlock());
  await page.waitForFunction(() => { const t = window.__game.audio.__tap && window.__game.audio.__tap(); return !!t && t.ctx.state === 'running'; }, null, { timeout: 20000 });
  const sr = await page.evaluate(async (code) => {
    const tap = window.__game.audio.__tap(), ctx = tap.ctx, mus = tap.mus;
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    const sink = ctx.createGain(); sink.gain.value = 0; sink.connect(ctx.destination);
    const rec = (id, src) => {
      const node = new AudioWorkletNode(ctx, 'pass-rec', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit' });
      node.connect(sink); src.connect(node);
      let seq = 0;
      node.port.onmessage = (e) => {
        const u8 = new Uint8Array(e.data.d.buffer); let s = '';
        for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
        window.__mpPush(id, seq++, e.data.f0, btoa(s));
      };
      return node;
    };
    // every switch: what was playing and what takes over (states, gains and the very buffers they play)
    const sw = [], mid = {};
    const orig = mus.switchTo.bind(mus);
    mus.switchTo = (p, bed, T) => {
      const before = p.voices.map(v => ({ thr: v.thr, on: v.on, gain: v.g.gain.value, buf: v.src.buffer }));
      orig(p, bed, T);
      const n = mus.nxt; if (!n || n.passT0 !== T) return;
      sw.push({ T, at: ctx.currentTime, bed, pass: n.pass, lvl: n.lvl, oldLvl: p.lvl, oldBed: p.bed, loopStart: n.def.loopStart, oldLoopEnd: p.def.loopEnd, plan: n.plan, before, after: n.voices.map(v => ({ thr: v.thr, on: v.on, gain: v.g.gain.value, buf: v.src.buffer })) });
    };
    // the incoming pass's layer states when it becomes the playing one (the downbeat, to the engine's 25 ms tick)
    const promote = mus.promote.bind(mus);
    mus.promote = () => { const n = mus.nxt, s = sw[sw.length - 1]; if (n && s && s.T === n.passT0) s.atDownbeat = n.voices.map(v => v.on); promote(); };
    // each bed's first layer, 19.5-22.5 s into its loop (the clock check), kept while the bed is decoded
    const grab = (p) => {
      if (!p || p.cue !== 'match' || mid[p.bed]) return;
      const b = p.voices[0].src.buffer, a = Math.floor((p.def.loopStart + 19.5) * b.sampleRate);
      mid[p.bed] = { rate: b.sampleRate, a, loopStart: p.def.loopStart, ch: [0, 1].map(c => b.getChannelData(Math.min(c, b.numberOfChannels - 1)).slice(a, a + Math.ceil(3 * b.sampleRate))) };
    };
    window.__mp = { sw, mid, grab, nodes: [rec('bed', mus.bedBus), rec('master', tap.out)], mus, ctx };
    return ctx.sampleRate;
  }, WORKLET);
  console.log(`recording the beds and the master at ${sr} Hz from ${htmlRel}, Toy Run ${minutes} min, settings ${JSON.stringify(settings)}`);

  // the match: Toy Run, the local shopper on autopilot
  await page.evaluate((m) => { const g = window.__game; g.input.requestLock = () => {}; g.startMatch({ mode: 'toyrun', minutes: m, difficulty: 1 }); g.autopilot(true); }, minutes);
  const t0 = Date.now(), limit = (minutes * 60 + 90) * 1000, polls = [];
  let lastPass = '';
  while (Date.now() - t0 < limit) {
    await sleep(1000);
    const s = await page.evaluate(() => {
      const g = window.__game, st = g.audio.stats(), m = window.__mp.mus;
      window.__mp.grab(m.cur); if (m.nxt) window.__mp.grab(m.nxt);
      return { t: +window.__mp.ctx.currentTime.toFixed(2), state: g.state, phase: g.w.ms.phase, left: +(g.w.ms.duration - g.w.time).toFixed(1), pass: st.pass, music: st.music, layers: st.layers, intensity: st.intensity, cues: st.cues, sfxMB: st.sfxMB, musicMB: st.musicMB, lean: st.lean, stinger: m.stingFile ? m.stingFile() : null, pt: m.cur && m.cur.cue === 'match' ? [m.cur.pass, m.cur.bed, m.cur.passT0] : null };
    });
    polls.push(s);
    if (s.pass && s.pass !== lastPass) { lastPass = s.pass; console.log(`  ${s.t.toFixed(1)} s (${s.left} s left): pass ${s.pass}, layers ${s.layers}, cues ${s.cues}, decoded ${(s.sfxMB + s.musicMB).toFixed(1)} MB`); }
    if (s.state === 'results') { await sleep(3000); break; }
  }
  const info = await page.evaluate(async () => {
    const { sw, mid, nodes, mus } = window.__mp;
    nodes.forEach(n => n.port.postMessage('stop'));
    await new Promise(r => setTimeout(r, 500));
    const enc = (f) => { const u8 = new Uint8Array(f.buffer, f.byteOffset, f.byteLength); let t = ''; for (let i = 0; i < u8.length; i += 8192) t += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(t); };
    // every layer from buffer time t0 for dur seconds, at the buffers' own rate (a mono buffer plays on both sides)
    const win = (voices, t0, dur) => {
      if (!voices.length) return null;
      const rate = voices[0].buf.sampleRate, a = Math.floor(t0 * rate), n = Math.ceil(dur * rate) + 2;
      return { rate, a, layers: voices.map(v => ({ thr: v.thr, on: v.on, gain: v.gain, ch: [0, 1].map(c => enc(v.buf.getChannelData(Math.min(c, v.buf.numberOfChannels - 1)).slice(a, a + n))) })) };
    };
    const strip = (vs) => vs.map(v => ({ thr: v.thr, on: v.on, gain: +v.gain.toFixed(4) }));
    const seams = sw.map(s => ({ T: s.T, at: s.at, bed: s.bed, oldBed: s.oldBed, pass: s.pass, lvl: s.lvl, oldLvl: s.oldLvl, loopStart: s.loopStart, oldLoopEnd: s.oldLoopEnd, plan: s.plan, before: strip(s.before), after: strip(s.after), atDownbeat: s.atDownbeat ?? null,
      inWin: win(s.after, s.loopStart - 0.1, 1.75), outWin: win(s.before, s.oldLoopEnd - 0.1, 0.15) }));
    const mids = {}; for (const [bed, m] of Object.entries(mid)) mids[bed] = { rate: m.rate, a: m.a, loopStart: m.loopStart, ch: m.ch.map(enc) };
    return { seams, mids, passLog: mus.passLog };
  });
  await page.close();
  await browser.close();
  killSrv();

  // ---------- assemble: chunks in arrival order, placed by their audio-clock frames ----------
  const wavs = {}, clock = {};
  for (const id of ['bed', 'master']) {
    const cs = chunks[id].sort((a, b) => a.seq - b.seq);
    let acc = 0; const implied = cs.map(c => { const s = c.f0 - acc; acc += c.buf.length / 8; return s; });
    const sorted = [...implied].sort((a, b) => a - b), start = sorted[sorted.length >> 1];
    const raw = Buffer.concat(cs.map(c => c.buf));
    wavs[id] = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    clock[id] = { startFrame: start, chunks: cs.length, chunksOffClock: implied.filter(v => v !== start).length, firstChunkStampOff: implied.length ? implied[0] - start : null };
    writeWav(path.join(outDir, `${label}-${id}.wav`), wavs[id], sr);
  }
  const bed = wavs.bed, recT0 = clock.bed.startFrame / sr, N = bed.length / 2;
  const energy = (a, b) => { let s = 0; for (let i = Math.max(0, a); i < Math.min(N, b); i++) s += bed[2 * i] ** 2 + bed[2 * i + 1] ** 2; return s / Math.max(1, b - a); };
  const beat = 60 / 128;
  const finalT = (polls.find(p => p.music === 'final') ?? { t: Infinity }).t;

  // clock: every pass 20 s in, recording vs the pass's first layer where its start puts it
  const mids = Object.fromEntries(Object.entries(info.mids).map(([k, m]) => [k, { ...m, ch: m.ch.map(f32) }]));
  // each pass's exact start (the pass log rounds to the millisecond): from the polls and the switches
  const t0s = new Map(); for (const p of polls) if (p.pt) t0s.set(p.pt[0], p.pt[2]); for (const s of info.seams) t0s.set(s.pass, s.T);
  const passes = info.passLog.map((p, i, all) => ({ ...p, t: +(p.at - recT0).toFixed(3), end: i + 1 < all.length ? all[i + 1].at : finalT, exact: t0s.get(p.pass) ?? p.at }));
  const clockChecks = passes.map(p => {
    const m = mids[p.bed], P = p.exact;
    if (!m || P + 21 > Math.min(p.end, finalT - 1)) return { pass: p.pass, bed: p.bed, checked: false };
    const n = Math.round(0.5 * sr), lagMax = Math.round(0.125 * sr), i0 = Math.round((P + 20 - recT0) * sr);
    if (i0 - lagMax < 0 || i0 + n + lagMax >= N) return { pass: p.pass, bed: p.bed, checked: false };
    const R = new Float64Array(n + 2 * lagMax);
    for (let j = 0; j < R.length; j++) R[j] = readAt(m, 0, m.loopStart + (recT0 + (i0 - lagMax + j) / sr - P));
    const X = new Float64Array(n); let ex = 0; for (let j = 0; j < n; j++) { X[j] = bed[2 * (i0 + j)]; ex += X[j] ** 2; }
    let best = -2, bestLag = 0, zero = 0;
    for (let L = -lagMax; L <= lagMax; L++) {
      let s = 0, e = 0; for (let j = 0; j < n; j++) { const r = R[j + lagMax + L]; s += X[j] * r; e += r * r; }
      const v = s / Math.sqrt(e * ex + 1e-30); if (v > best) { best = v; bestLag = L; } if (L === 0) zero = v;
    }
    return { pass: p.pass, bed: p.bed, checked: true, lagSamples: bestLag, corr: +best.toFixed(4), corrAtZero: +zero.toFixed(4) };
  });

  // seams: the recording against the reconstruction of the scheduled crossfade
  const seams = info.seams.map(s => {
    const iT = (s.T - recT0) * sr; // fractional recording index of the downbeat
    const r = { pass: s.pass, bed: s.bed, from: s.oldBed, t: +(s.T - recT0).toFixed(3), plan: s.plan, layersBefore: s.before.map(v => (v.on ? 1 : 0)).join(''), layersAfter: s.after.map(v => (v.on ? 1 : 0)).join(''),
      layersAtDownbeat: s.atDownbeat ? s.atDownbeat.map(v => (v ? 1 : 0)).join('') : null };
    const lw = (w) => w && w.layers.map(L => ({ rate: w.rate, a: w.a, thr: L.thr, on: L.on, gain: L.gain, ch: L.ch.map(f32) }));
    const inL = lw(s.inWin) || [], outL = lw(s.outWin) || [];
    // the incoming layers start at gain 1 (on) or 0; the outgoing ones keep the gain they had when the switch was scheduled
    const mixAt = (ls, gains, c, bt) => { let y = 0; for (let i = 0; i < ls.length; i++) if (gains[i]) y += gains[i] * readAt(ls[i], c, bt); return y; };
    const gIn = inL.map(L => (L.on ? 1 : 0)), gOut = outL.map(L => L.gain);
    r.layerGainsBefore = gOut.map(g => +g.toFixed(3)).join('/');
    const inW = inL.length ? { read: (c, bt) => mixAt(inL, gIn, c, bt) } : null, outW = outL.length ? { read: (c, bt) => mixAt(outL, gOut, c, bt) } : null;
    // what music.ts schedules at u seconds from the downbeat: the outgoing bed (its loop end) fading out and the incoming
    // one (from its pre-roll) fading in, linear gain ramps over [-XF, 0]; round: the incoming start rounded to a frame
    const st = (s.T - XF) * sr, shift = (st - Math.round(st)) / sr;
    const ideal = (c, u, round) => {
      const gNew = u < -XF ? 0 : u < 0 ? s.lvl * (u + XF) / XF : s.lvl, gOld = u < -XF ? s.oldLvl : u < 0 ? s.oldLvl * (-u) / XF : 0;
      return (gNew && inW ? gNew * inW.read(c, s.loopStart + u + (round ? shift : 0)) : 0) + (gOld && outW ? gOld * outW.read(c, s.oldLoopEnd + u) : 0);
    };
    const noSeam = (c, u) => (inW ? s.lvl * inW.read(c, s.loopStart + u) : 0); // the incoming bed alone, contiguous through its downbeat
    const resid = (m0, m1, round) => {
      let e = 0, sig = 0;
      for (let m = Math.max(0, Math.ceil(m0)); m < Math.min(N, m1); m++) {
        const u = (m - iT) / sr;
        for (let c = 0; c < 2; c++) { const y = ideal(c, u, round); e += (bed[2 * m + c] - y) ** 2; sig += y * y; }
      }
      return +(db(e) - db(sig)).toFixed(1);
    };
    r.exactCrossfadeDb = resid(iT - 0.08 * sr, iT, false);
    r.exactAfterDb = resid(iT + 0.002 * sr, iT + 1.5 * sr, false);
    r.exactAfterRoundedStartDb = resid(iT + 0.002 * sr, iT + 1.5 * sr, true);
    // the fit: 10 ms blocks; per layer two columns, the layer and the layer times the time from the block's centre
    const fit = (m0, m1) => {
      const regs = [...outL.map(L => (c, u) => (u < 0 ? readAt(L, c, s.oldLoopEnd + u) : 0)), ...inL.map(L => (c, u) => (u >= -XF ? readAt(L, c, s.loopStart + u) : 0))];
      const B = Math.round(0.01 * sr), K = 2 * regs.length; let e = 0, sig = 0;
      for (let b0 = Math.ceil(m0); b0 < Math.min(N, m1); b0 += B) {
        const b1 = Math.min(b0 + B, Math.floor(m1), N), mid = (b0 + b1 - 1) / 2, rows = [];
        for (let m = b0; m < b1; m++) for (let c = 0; c < 2; c++) {
          const u = (m - iT) / sr, row = new Float64Array(K);
          regs.forEach((f, j) => { const x = f(c, u); row[2 * j] = x; row[2 * j + 1] = x * (m - mid) / B; });
          rows.push([row, bed[2 * m + c]]);
        }
        const A = Array.from({ length: K }, () => new Float64Array(K + 1));
        for (const [row, y] of rows) for (let i = 0; i < K; i++) { if (!row[i]) continue; for (let j = 0; j < K; j++) A[i][j] += row[i] * row[j]; A[i][K] += row[i] * y; }
        let tr = 0; for (let i = 0; i < K; i++) tr += A[i][i];
        for (let i = 0; i < K; i++) A[i][i] += 1e-12 * tr / K + 1e-30;
        for (let i = 0; i < K; i++) { // Gauss-Jordan with partial pivoting
          let pv = i; for (let k = i + 1; k < K; k++) if (Math.abs(A[k][i]) > Math.abs(A[pv][i])) pv = k;
          [A[i], A[pv]] = [A[pv], A[i]];
          for (let k = 0; k < K; k++) { if (k === i || !A[k][i]) continue; const f = A[k][i] / A[i][i]; for (let j = i; j <= K; j++) A[k][j] -= f * A[i][j]; }
        }
        const x = A.map((rw, i) => rw[K] / rw[i]);
        for (const [row, y] of rows) { let p = 0; for (let i = 0; i < K; i++) p += row[i] * x[i]; e += (y - p) ** 2; sig += y * y; }
      }
      return +(db(e) - db(sig)).toFixed(1);
    };
    r.fitCrossfadeDb = fit(iT - 0.08 * sr, iT);
    r.fitAfterDb = fit(iT + 0.002 * sr, iT + 1.5 * sr);
    // click: >8 kHz energy in +-1.5 ms at the downbeat; recorded and scheduled, over the no-seam playback
    const h = Math.round(0.02 * sr), w = Math.round(0.0015 * sr), c0 = Math.round(iT);
    if (c0 - h >= 0 && c0 + h < N) {
      const seg = (f) => { const o = new Float64Array(2 * h + 1); for (let k = -h; k <= h; k++) o[k + h] = f(c0 + k); return o; };
      const hfE = (x) => { const y = highpass(x, sr, 8000); let e = 0; for (let k = h - w; k <= h + w; k++) e += y[k] ** 2; return e; };
      const eRec = hfE(seg(m => 0.5 * (bed[2 * m] + bed[2 * m + 1])));
      const eIdeal = hfE(seg(m => 0.5 * (ideal(0, (m - iT) / sr) + ideal(1, (m - iT) / sr))));
      const eNo = hfE(seg(m => 0.5 * (noSeam(0, (m - iT) / sr) + noSeam(1, (m - iT) / sr))));
      r.clickVsNoSeam = +(eRec / Math.max(eNo, 1e-20)).toFixed(2); r.clickScheduledVsNoSeam = +(eIdeal / Math.max(eNo, 1e-20)).toFixed(2);
    }
    const a = Math.floor(iT - 20 * beat * sr), b = Math.ceil(iT + 20 * beat * sr);
    if (a > 0 && b < N) {
      const mono = new Float64Array(b - a); for (let i = a; i < b; i++) mono[i - a] = 0.5 * (bed[2 * i] + bed[2 * i + 1]);
      const hp = highpass(mono, sr, 8000);
      const at = (t) => { const c = Math.round(t - a); let s2 = 0; for (let k = c - w; k <= c + w; k++) s2 += hp[k] ** 2; return s2; };
      let mx = 0; for (let k = 1; k <= 16; k++) mx = Math.max(mx, at(iT - k * beat * sr), at(iT + k * beat * sr));
      r.clickVsLoudestBeat = +(at(iT) / Math.max(mx, 1e-20)).toFixed(2);
    }
    r.stepDb = +(db(energy(Math.round(iT), Math.round(iT + 0.4 * sr))) - db(energy(Math.round(iT - 0.43 * sr), Math.round(iT - 0.03 * sr)))).toFixed(1);
    // the picture's zoom: recorded and scheduled, +-40 ms, left channel
    const zh = Math.round(0.04 * sr), rec = [], sch = [];
    for (let m = c0 - zh; m < c0 + zh; m += 2) { rec.push(m >= 0 && m < N ? bed[2 * m] : 0); sch.push(ideal(0, (m - iT) / sr)); }
    return { r, zoom: { label: `${s.bed === 'matchb' ? 'B' : 'A'}${s.pass + 1} at ${r.t.toFixed(2)} s`, rec, sch } };
  });

  const play = polls.filter(p => p.state === 'play' || p.phase === 'play');
  const mem = (f) => +polls.filter(f).reduce((m, s) => Math.max(m, (s.sfxMB || 0) + (s.musicMB || 0)), 0).toFixed(1);
  // the final minute: asked for (150 s left), decoded, playing; and whether both beds and the final were ever decoded at once
  const rt = (p) => (p ? +(p.t - recT0).toFixed(1) : null);
  const finalTimeline = { askedBy: rt(polls.find(p => p.phase === 'play' && p.left < 150)), decodedBy: rt(polls.find(p => (p.cues || []).includes('final'))), playingFrom: Number.isFinite(finalT) ? +(finalT - recT0).toFixed(1) : null,
    pollsWithBothBedsAndFinal: polls.filter(p => ['match', 'matchb', 'final'].every(c => (p.cues || []).includes(c))).length };
  const report = {
    html: htmlRel, settings, sampleRate: sr, minutes, recordSeconds: +(N / sr).toFixed(1), lean: polls.length ? polls[polls.length - 1].lean : null, clock,
    passes: passes.map(({ end, exact, ...p }) => p), passNames: [...new Set(play.map(p => p.pass).filter(Boolean))], clockChecks, seams: seams.map(x => x.r),
    finalTimeline, memory: { peakMB: mem(() => true), matchPeakMB: mem(p => p.state === 'play'), beforeFinalAskMB: mem(p => p.state === 'play' && p.left > 150), finalMinuteMB: mem(p => p.state === 'play' && p.left <= 60) },
    polls: polls.map(({ pt, ...p }) => p), console: consoleLog,
  };
  fs.writeFileSync(path.join(outDir, label + '.json'), JSON.stringify(report, null, 1) + '\n');

  // ---------- picture: the beds' short-term level with the passes, and the waveform at each seam ----------
  const browser2 = await chromium.launch({ headless: true });
  const pg = await browser2.newPage({ viewport: { width: 1800, height: 900 } });
  const hop = Math.round(sr / 10), lev = [];
  for (let i = 0; i + 3 * sr < N; i += hop) lev.push([(i + 1.5 * sr) / sr, db(energy(i, i + 3 * sr))]);
  const zooms = seams.slice(0, 8).map(x => x.zoom);
  await pg.setContent('<html><body style="margin:0;background:#111"><canvas id="c" width="1800" height="900"></canvas></body></html>');
  await pg.evaluate(({ lev, passes, zooms, total, title, finalAt }) => {
    const g = document.getElementById('c').getContext('2d');
    g.fillStyle = '#111'; g.fillRect(0, 0, 1800, 900);
    const L = 60, R = 1780, T = 40, B = 440, lo = -50, hi = -10, X = (t) => L + (R - L) * t / total, Y = (v) => B - (B - T) * (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo);
    for (let i = 0; i < passes.length; i++) {
      const a = passes[i].t, b = Math.min(i + 1 < passes.length ? passes[i + 1].t : total, finalAt);
      g.fillStyle = passes[i].bed === 'matchb' ? '#2d3b5a' : '#3a2d2d'; g.fillRect(X(a), T, X(b) - X(a), B - T);
      g.fillStyle = '#ddd'; g.font = '15px sans-serif'; g.fillText((passes[i].bed === 'matchb' ? 'B' : 'A') + (passes[i].pass + 1), X(a) + 4, T + 18);
    }
    if (finalAt < total) { g.fillStyle = '#2d4a33'; g.fillRect(X(finalAt), T, X(total) - X(finalAt), B - T); g.fillStyle = '#ddd'; g.fillText('final minute, ending, results', X(finalAt) + 4, T + 18); }
    g.strokeStyle = '#444'; g.fillStyle = '#999'; g.font = '12px sans-serif';
    for (let v = lo; v <= hi; v += 10) { g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(R, Y(v)); g.stroke(); g.fillText(v + ' dB', 10, Y(v) + 4); }
    for (let t = 0; t <= total; t += 30) g.fillText(t + 's', X(t) - 8, B + 16);
    g.strokeStyle = '#ffd54f'; g.lineWidth = 1.5; g.beginPath(); lev.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); g.stroke();
    g.fillStyle = '#eee'; g.font = '15px sans-serif'; g.fillText(title, L, 24);
    const zw = 430, zh = 190;
    zooms.forEach((z, k) => {
      const x0 = 20 + (k % 4) * (zw + 14), y0 = 480 + Math.floor(k / 4) * (zh + 18);
      g.fillStyle = '#1b1b1b'; g.fillRect(x0, y0, zw, zh);
      g.strokeStyle = '#555'; g.beginPath(); g.moveTo(x0 + zw / 2, y0); g.lineTo(x0 + zw / 2, y0 + zh); g.moveTo(x0 + zw / 2 - zw * 0.03 / 0.08, y0); g.lineTo(x0 + zw / 2 - zw * 0.03 / 0.08, y0 + zh); g.stroke();
      const mx = Math.max(1e-6, ...z.rec.map(Math.abs), ...z.sch.map(Math.abs));
      const line = (pts, col, wd) => { g.strokeStyle = col; g.lineWidth = wd; g.beginPath(); pts.forEach((v, i) => { const x = x0 + zw * i / pts.length, y = y0 + zh / 2 - (zh / 2 - 4) * v / mx; if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); };
      line(z.sch, '#ff8a65', 3); line(z.rec, '#7fd1ff', 1.2);
      g.fillStyle = '#ccc'; g.font = '13px sans-serif'; g.fillText(z.label + ' (+-40 ms, L; blue recorded, orange scheduled)', x0 + 6, y0 + 15);
    });
  }, { lev, passes, zooms, total: N / sr, finalAt: finalT - recT0, title: `${label}: match beds only (bedBus), 3 s level, passes A/B; seams below (downbeat at the centre line, crossfade from the left line)` });
  await pg.screenshot({ path: path.join(outDir, `${label}-passes.png`) });
  await browser2.close();

  console.log(`clock: recording starts at frame ${clock.bed.startFrame} (${clock.bed.chunksOffClock} of ${clock.bed.chunks} chunks off the clock, first chunk stamp ${clock.bed.firstChunkStampOff} frames off)`);
  console.log(`passes (${passes.length}): ` + passes.map(p => `${p.bed === 'matchb' ? 'B' : 'A'}${p.pass + 1}@${p.t.toFixed(1)}`).join(' '));
  console.log('  clock check 20 s into each pass (lag in samples, correlation): ' + clockChecks.map(c => `${c.bed === 'matchb' ? 'B' : 'A'}${c.pass + 1} ${c.checked ? `${c.lagSamples} (${c.corr})` : 'n/a'}`).join(', '));
  for (const x of seams) { const s = x.r; console.log(`  seam ${s.from === 'matchb' ? 'B' : 'A'}->${s.bed === 'matchb' ? 'B' : 'A'}${s.pass + 1} at ${s.t.toFixed(2)} s: layers ${s.layersBefore} (gains ${s.layerGainsBefore}) -> ${s.layersAfter} (at the downbeat ${s.layersAtDownbeat}), exact residual crossfade ${s.exactCrossfadeDb} dB, after ${s.exactAfterDb} dB (start rounded ${s.exactAfterRoundedStartDb}), fit residual crossfade ${s.fitCrossfadeDb} dB, after ${s.fitAfterDb} dB, click vs no seam ${s.clickVsNoSeam} (scheduled ${s.clickScheduledVsNoSeam}, vs loudest beat ${s.clickVsLoudestBeat}), step ${s.stepDb} dB, plan ${JSON.stringify(s.plan)}`); }
  console.log('  final minute (recording s)', JSON.stringify(finalTimeline));
  console.log('  memory (decoded MB)', JSON.stringify(report.memory), 'lean', report.lean);
  console.log('  console', consoleLog.length ? consoleLog.slice(0, 20) : 'clean');
  console.log('  wrote', path.join(outDir, label + '.json'), path.join(outDir, `${label}-passes.png`));
})().catch(e => { console.error(e); process.exit(1); });

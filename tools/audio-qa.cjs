// Audio QA without ears: plays a dev build in headless Chromium, records the game's own master output (an
// AudioWorklet tap on the node just before the destination) through the title screen, a scripted Toy Run on
// autopilot and the results screen, then measures the recording with ffmpeg.
//
//   node tools/audio-qa.cjs [html=out/dev.html] [outDir=out/audio-qa] [--minutes 1.5] [--title 10] [--results 9]
//                           [--port 8803] [--label run] [--png notes/review/wave3-audio] [--settings '{"announcer":false}']
//                           [--voice-wav a-recorded-line.wav]
//
// --settings is merged into the saved settings before the page loads. The default turns the spoken PA off: browser
// speech plays outside Web Audio, so a recording with it on has the music ducked under lines it cannot hear.
//
// Prints and writes <outDir>/<label>.json:
//   loudness   ebur128 integrated loudness, loudness range and true peak, for the whole run and per segment
//              (title, intro, countdown, play, final minute, ending + results)
//   buses      integrated loudness (BS.1770, measured in the page) of each mixer bus per segment: effects (all),
//              music (beds + stingers), gameplay sfx, crowd, store ambience, voice. Post-fader, before the master
//              dynamics, so they show the balance; the master column is the same meter on the output.
//   samples    sample peak, clipped samples (|x| >= 1), NaN / Inf / denormal counts, DC offset, silence gaps
//   engine     decoded audio memory (MB), voices, which music cue and stems were up, gain reduction of the glue
//              compressor and the limiter, duck levels, main-thread cost of audio.frame + audio.event per frame
//   memory     decoded audio (MB, float32 buffers: banks + music) on the title, in play and on the results, and the
//              peak, for the quality setting the run used and whether the engine's low-memory policy was on (lean:
//              --settings '{"quality":"low"}', a touch device, or 4 GB or less); plus the sprite banks' calibration
//              shifts and the synth lifts for failed banks
//   voice      a speech-like test line normalised to the host-line delivery spec (-18 LUFS-I mono) played through
//              audio.voice() on the title and 20 s into play: the duck levels, and every bus before and under it
//              (--voice-wav: a real recorded line instead, played as delivered, e.g. from the voice banks' sources)
//   sliders    the settings sliders still move the buses, and come back
//   console    every error and warning the page logged
//   dynamics   the make-up gains of the master compressors, measured again (mixer.ts trims divide them out)
// and PNGs (<label>-spectrogram.png, <label>-loudness.png, <label>-final-minute.png, <label>-waveform.png) to look at.
// The recording is <outDir>/<label>.wav (32-bit float). Needs ffmpeg and ffprobe on PATH and a --dev build
// (window.__game). Serves the build's folder itself with tools/serve.mjs.
const { chromium } = require('playwright');
const { spawn, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');

const argv = process.argv.slice(2);
const flag = (name, def) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : def; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !(argv[i - 1] ?? '').startsWith('--'));
const html = path.resolve(pos[0] ?? 'out/dev.html');
const outDir = path.resolve(pos[1] ?? 'out/audio-qa');
const minutes = +flag('minutes', 1.5), titleSec = +flag('title', 10), resultsSec = +flag('results', 9);
const port = +flag('port', 8803), label = flag('label', 'run');
const settings = { version: 5, announcer: false, ...JSON.parse(flag('settings', '{}')) };
const BUSES = ['master', 'fx', 'mus', 'sfx', 'crowd', 'amb', 'vox'];
const pngDir = flag('png', null) ? path.resolve(flag('png')) : outDir;
fs.mkdirSync(outDir, { recursive: true }); fs.mkdirSync(pngDir, { recursive: true });
const root = path.resolve(__dirname, '..');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------- the recorder (runs in the AudioWorklet scope) ----------
const WORKLET = `
class QaRec extends AudioWorkletProcessor {
  constructor(o) {
    super(); this.n = 0; this.on = true; this.a = new Float32Array(8192); this.nIn = o.numberOfInputs;
    this.port.onmessage = (e) => { if (e.data === 'stop') { this.flush(); this.on = false; } };
    // ITU-R BS.1770 K-weighting for this sample rate (the libebur128 derivation)
    const fs = sampleRate; let f0 = 1681.974450955533, Q = 0.7071752369554196, K = Math.tan(Math.PI * f0 / fs);
    const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416), a0 = 1 + K / Q + K * K;
    this.pb = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0]; this.pa = [2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
    f0 = 38.13547087602444; Q = 0.5003270373238773; K = Math.tan(Math.PI * f0 / fs); const d = 1 + K / Q + K * K;
    this.ra = [2 * (K * K - 1) / d, (1 - K / Q + K * K) / d];
    this.z = new Float64Array(this.nIn * 8); this.e = new Float64Array(this.nIn * 2); this.hopLen = 128 * Math.round(fs / 1280); this.hopN = 0; this.hop = 0;
  }
  flush() { if (this.n) { const out = this.a.slice(0, this.n * 2); this.port.postMessage(out, [out.buffer]); this.n = 0; } }
  process(inputs) {
    if (!this.on) return false;
    const inp = inputs[0], L = inp && inp[0], R = inp && (inp[1] || inp[0]);
    for (let i = 0; i < 128; i++) { this.a[2 * this.n] = L ? L[i] : 0; this.a[2 * this.n + 1] = R ? R[i] : 0; this.n++; if (this.n === 4096) this.flush(); }
    const pb = this.pb, pa = this.pa, ra = this.ra, z = this.z;
    for (let k = 0; k < this.nIn; k++) {
      const ins = inputs[k];
      for (let c = 0; c < 2; c++) {
        const ch = ins && (ins[c] || ins[0]), o = (k * 2 + c) * 4;
        let z1 = z[o], z2 = z[o + 1], w1 = z[o + 2], w2 = z[o + 3], acc = 0;
        for (let i = 0; i < 128; i++) {
          const x = ch ? ch[i] : 0;
          const y = pb[0] * x + z1; z1 = pb[1] * x - pa[0] * y + z2; z2 = pb[2] * x - pa[1] * y;
          const v = y + w1; w1 = -2 * y - ra[0] * v + w2; w2 = y - ra[1] * v;
          acc += v * v;
        }
        z[o] = z1; z[o + 1] = z2; z[o + 2] = w1; z[o + 3] = w2; this.e[k * 2 + c] += acc;
      }
    }
    this.hopN += 128;
    if (this.hopN >= this.hopLen) { this.port.postMessage({ hop: this.hop++, e: Array.from(this.e), len: this.hopN }); this.e.fill(0); this.hopN = 0; }
    return true;
  }
}
registerProcessor('qa-rec', QaRec);`;

// ---------- master dynamics: re-measure the make-up gains the mixer cancels ----------
function mixerConsts() {
  const src = fs.readFileSync(path.join(root, 'src/client/mixer.ts'), 'utf8');
  const obj = (name) => { const m = new RegExp(`const ${name} = \\{([^}]*)\\}`).exec(src); return m ? Object.fromEntries(m[1].split(',').map(kv => kv.split(':').map(s => s.trim())).filter(kv => kv.length === 2).map(([k, v]) => [k, +v])) : null; };
  const mk = /GLUE_MAKEUP = ([\d.]+), LIMIT_MAKEUP = ([\d.]+)/.exec(src);
  const dr = /const DRIVE = ([\d.]+)/.exec(src), ce = /const CEIL = ([\d.]+)/.exec(src);
  const eng = fs.readFileSync(path.join(root, 'src/client/audio.ts'), 'utf8');
  const hc = /const HOST_COMP = \{([^}]*)\}/.exec(eng), hm = /const HOST_MAKEUP = ([\d.]+)/.exec(eng);
  const HOST = hc ? Object.fromEntries(hc[1].split(',').map(kv => kv.split(':').map(s => s.trim())).filter(kv => kv.length === 2).map(([k, v]) => [k, +v])) : null;
  return { GLUE: obj('GLUE'), LIMIT: obj('LIMIT'), GLUE_MAKEUP: mk ? +mk[1] : NaN, LIMIT_MAKEUP: mk ? +mk[2] : NaN, DRIVE: dr ? +dr[1] : 1, CEIL: ce ? +ce[1] : 1, HOST, HOST_MAKEUP: hm ? +hm[1] : NaN };
}
async function measureDynamics(page, consts) {
  return page.evaluate(async (k) => {
    async function gainOf(cfg, level) {
      const sr = 48000, n = sr;
      const ctx = new OfflineAudioContext(1, n, sr);
      const o = ctx.createOscillator(); o.frequency.value = 1000;
      const g = ctx.createGain(); g.gain.value = level;
      const c = ctx.createDynamicsCompressor();
      for (const p of ['threshold', 'knee', 'ratio', 'attack', 'release']) c[p].value = cfg[p];
      o.connect(g); g.connect(c); c.connect(ctx.destination); o.start();
      const d = (await ctx.startRendering()).getChannelData(0);
      let pk = 0; for (let i = n / 2; i < n; i++) pk = Math.max(pk, Math.abs(d[i]));
      return pk / level;
    }
    const glue = await gainOf(k.GLUE, 0.003), limit = await gainOf(k.LIMIT, 0.003), host = k.HOST ? await gainOf(k.HOST, 0.003) : NaN;
    // the master chain's static curve after both trims, peak in → peak out (dBFS)
    const curve = [];
    for (const db of [-24, -12, -6, -3, 0, 3, 6, 12]) {
      const lv = Math.pow(10, db / 20), sr = 48000, n = sr;
      const ctx = new OfflineAudioContext(1, n, sr);
      const o = ctx.createOscillator(); o.frequency.value = 1000;
      const g = ctx.createGain(); g.gain.value = lv;
      const mk = (cfg) => { const c = ctx.createDynamicsCompressor(); for (const p of ['threshold', 'knee', 'ratio', 'attack', 'release']) c[p].value = cfg[p]; return c; };
      const a = mk(k.GLUE), t1 = ctx.createGain(), b = mk(k.LIMIT), t2 = ctx.createGain();
      t1.gain.value = k.DRIVE / k.GLUE_MAKEUP; t2.gain.value = k.CEIL / k.LIMIT_MAKEUP;
      o.connect(g); g.connect(a); a.connect(t1); t1.connect(b); b.connect(t2); t2.connect(ctx.destination); o.start();
      const d = (await ctx.startRendering()).getChannelData(0);
      let pk = 0; for (let i = n / 2; i < n; i++) pk = Math.max(pk, Math.abs(d[i]));
      curve.push([db, +(20 * Math.log10(pk)).toFixed(2)]);
    }
    return { glueMakeup: +glue.toFixed(4), limiterMakeup: +limit.toFixed(4), hostMakeup: +host.toFixed(4), coded: { glue: k.GLUE_MAKEUP, limiter: k.LIMIT_MAKEUP, host: k.HOST_MAKEUP, drive: k.DRIVE, ceil: k.CEIL }, masterCurve: curve };
  }, consts);
}

// ---------- analysis ----------
function ff(args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.error) throw r.error;
  return (r.stderr || '') + (r.stdout || '');
}
function ebur(wav, start, dur) {
  const seek = start !== undefined ? ['-ss', start.toFixed(3), '-t', dur.toFixed(3)] : [];
  const txt = ff([...seek, '-i', wav, '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-']);
  const sum = txt.slice(txt.lastIndexOf('Summary:'));
  const num = (re) => { const m = re.exec(sum); return m ? (m[1] === '-inf' ? -Infinity : +m[1]) : null; };
  return { I: num(/I:\s+(-?[\d.]+|-inf) LUFS/), LRA: num(/LRA:\s+([\d.]+) LU/), TP: num(/Peak:\s+(-?[\d.]+|-inf) dBFS/) };
}
function eburFrames(wav) {
  const txt = ff(['-i', wav, '-af', 'ebur128=peak=true:framelog=info', '-f', 'null', '-']);
  const out = [];
  for (const line of txt.split(/\r?\n/)) {
    const t = /t:\s*([\d.]+)/.exec(line), M = /M:\s*(-?[\d.]+|-inf)/.exec(line), S = /S:\s*(-?[\d.]+|-inf)/.exec(line), P = /FTPK:\s*(-?[\d.]+|-inf)\s+(-?[\d.]+|-inf)/.exec(line);
    if (!t || !M || !S) continue;
    const v = (s) => (s === '-inf' ? -120 : +s);
    out.push({ t: +t[1], M: v(M[1]), S: v(S[1]), P: P ? Math.max(v(P[1]), v(P[2])) : null });
  }
  return out;
}
function silences(wav, start, dur) {
  const txt = ff(['-ss', start.toFixed(3), '-t', dur.toFixed(3), '-i', wav, '-af', 'silencedetect=noise=-60dB:d=0.4', '-f', 'null', '-']);
  const out = [];
  const re = /silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/g;
  let m; while ((m = re.exec(txt))) out.push({ at: +(start + +m[1] - +m[2]).toFixed(2), dur: +(+m[2]).toFixed(2) });
  const open = /silence_start:\s*([\d.]+)(?![\s\S]*silence_end)/.exec(txt);
  if (open) out.push({ at: +(start + +open[1]).toFixed(2), dur: 'to the end' });
  return out;
}
// integrated loudness of one bus over [t0, t1) from the page's K-weighted hop energies (BS.1770-4 gating)
function busLufs(hops, hopLen, sr, k, t0, t1) {
  const hs = hopLen / sr, a = Math.max(0, Math.ceil(t0 / hs)), b = Math.min(hops.length, Math.floor(t1 / hs));
  const z = [];
  for (let j = a; j + 4 <= b; j++) { let e = 0; for (let h = j; h < j + 4; h++) e += (hops[h]?.[k * 2] ?? 0) + (hops[h]?.[k * 2 + 1] ?? 0); z.push(e / (4 * hopLen)); }
  const L = (x) => -0.691 + 10 * Math.log10(x);
  const abs = z.filter(x => L(x) > -70); if (!abs.length) return -Infinity;
  const rel = L(abs.reduce((s, x) => s + x, 0) / abs.length) - 10;
  const g = abs.filter(x => L(x) > rel); if (!g.length) return -Infinity;
  return L(g.reduce((s, x) => s + x, 0) / g.length);
}
// A speech-like test line for the voice path: a voiced buzz plus breath noise, 120 Hz - 4 kHz, in syllables and
// phrases. Normalised to the host-line delivery spec (-18 LUFS-I, mono) with ffmpeg, so the bus meters show where a
// delivered line will sit in the mix.
function speechLine(sr, sec, seed = 7) {
  let st = seed >>> 0; const rnd = () => { st = (Math.imul(st, 1664525) + 1013904223) >>> 0; return st / 4294967296; };
  const n = Math.round(sr * sec), env = new Float32Array(n), x = new Float32Array(n);
  let t = 0.08;
  while (t < sec - 0.3) {
    const syl = 5 + Math.floor(rnd() * 4);
    for (let k = 0; k < syl && t < sec - 0.3; k++) {
      const d = 0.12 + rnd() * 0.14, a = Math.round(t * sr), b = Math.min(n, Math.round((t + d) * sr)), lvl = 0.6 + 0.4 * rnd();
      for (let i = a; i < b; i++) env[i] = lvl * Math.pow(Math.sin(Math.PI * (i - a) / (b - a)), 0.6);
      t += d + 0.03 + rnd() * 0.05;
    }
    t += 0.22 + rnd() * 0.2;
  }
  let b0 = 0, b1 = 0, b2 = 0, ph = 0, hp = 0, hpx = 0, lp1 = 0, lp2 = 0;
  const ah = Math.exp(-2 * Math.PI * 120 / sr), al = Math.exp(-2 * Math.PI * 4000 / sr);
  for (let i = 0; i < n; i++) {
    const w = rnd() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
    const pink = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    ph += 2 * Math.PI * 135 * (1 + 0.1 * Math.sin(2 * Math.PI * 0.8 * i / sr)) / sr;
    let v = 0; for (let k = 1; k <= 14; k++) v += Math.sin(k * ph) / k;
    const sig = (0.25 * v + 0.5 * pink) * env[i];
    hp = ah * (hp + sig - hpx); hpx = sig;
    lp1 = (1 - al) * hp + al * lp1; lp2 = (1 - al) * lp1 + al * lp2;
    x[i] = lp2;
  }
  return x;
}
function normalisedLine(dir, sr, lufs) {
  const x = speechLine(sr, 3.2), tmp = path.join(dir, '_voice-line.wav');
  writeWav(tmp, x, sr, 1);
  const r = ebur(tmp, 0, 4);
  const k = Math.pow(10, (lufs - r.I) / 20);
  for (let i = 0; i < x.length; i++) x[i] *= k;
  writeWav(tmp, x, sr, 1);
  const chk = ebur(tmp, 0, 4);
  fs.rmSync(tmp, { force: true });
  return { samples: x, I: chk.I, TP: chk.TP };
}
// a recorded line as delivered (no normalising): mono float at the context's rate, with its measured loudness
function recordedLine(file, sr) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', String(sr), '-'], { maxBuffer: 256 << 20 });
  const b = r.stdout, samples = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const m = ebur(file);
  return { samples, I: m.I, TP: m.TP };
}
function writeWav(file, f32, sr, ch = 2) {
  const data = Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(ch, 22); h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 4 * ch, 28); h.writeUInt16LE(4 * ch, 32); h.writeUInt16LE(32, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}
function sampleStats(f32, sr, from, to) {
  const a = Math.max(0, Math.floor(from * sr)) * 2, b = Math.min(f32.length, Math.floor(to * sr) * 2);
  let pk = 0, clip = 0, nan = 0, inf = 0, den = 0, dcL = 0, dcR = 0, sq = 0, zeroRun = 0, maxZero = 0;
  for (let i = a; i < b; i += 2) {
    for (let c = 0; c < 2; c++) {
      const x = f32[i + c];
      if (Number.isNaN(x)) { nan++; continue; }
      if (!Number.isFinite(x)) { inf++; continue; }
      const ax = Math.abs(x);
      if (ax !== 0 && ax < 1.17549435e-38) den++;
      if (ax >= 1) clip++;
      if (ax > pk) pk = ax;
      sq += x * x;
    }
    dcL += f32[i]; dcR += f32[i + 1];
    if (Math.abs(f32[i]) < 1e-5 && Math.abs(f32[i + 1]) < 1e-5) { zeroRun++; if (zeroRun > maxZero) maxZero = zeroRun; } else zeroRun = 0;
  }
  const n = Math.max(1, (b - a) / 2);
  return { peakDb: +(20 * Math.log10(pk || 1e-12)).toFixed(2), clipped: clip, nan, inf, denormals: den, dc: [+(dcL / n).toExponential(2), +(dcR / n).toExponential(2)], rmsDb: +(10 * Math.log10(sq / (2 * n) || 1e-24)).toFixed(2), longestDigitalSilenceSec: +(maxZero / sr).toFixed(3) };
}

// ---------- the loudness timeline picture ----------
async function plot(browser, file, frames, marks, total, summary) {
  const page = await browser.newPage({ viewport: { width: 1800, height: 640 } });
  await page.setContent('<html><body style="margin:0;background:#111"><canvas id="c" width="1800" height="640"></canvas></body></html>');
  await page.evaluate(({ frames, marks, total, summary }) => {
    const c = document.getElementById('c'), g = c.getContext('2d');
    const L = 70, R = 1780, T = 40, B = 600, lo = -60, hi = 0;
    const X = (t) => L + (R - L) * t / total, Y = (v) => B - (B - T) * (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo);
    g.fillStyle = '#111'; g.fillRect(0, 0, 1800, 640);
    const cols = { title: '#24324a', intro: '#3b2d4d', countdown: '#4d3b2d', play: '#1f3a2a', final: '#4a2a24', ending: '#2d3b4d', results: '#33334a' };
    for (let i = 0; i < marks.length; i++) {
      const a = marks[i].t, b = i + 1 < marks.length ? marks[i + 1].t : total;
      g.fillStyle = cols[marks[i].name] || '#222'; g.fillRect(X(a), T, X(b) - X(a), B - T);
      g.fillStyle = '#bbb'; g.font = '14px sans-serif'; g.fillText(marks[i].name, X(a) + 4, T + 16);
    }
    g.strokeStyle = '#444'; g.lineWidth = 1; g.font = '12px sans-serif'; g.fillStyle = '#999';
    for (let v = lo; v <= hi; v += 6) { g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(R, Y(v)); g.stroke(); g.fillText(v + '', 30, Y(v) + 4); }
    for (let t = 0; t <= total; t += 10) { g.fillText(t + 's', X(t) - 8, B + 18); }
    const line = (vals, color, w) => { g.strokeStyle = color; g.lineWidth = w; g.beginPath(); vals.forEach((p, i) => { const x = X(p[0]), y = Y(p[1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); };
    g.setLineDash([8, 6]); line([[0, -17], [total, -17]], '#4fc3f7', 1.5); line([[0, -1], [total, -1]], '#ff5252', 1.5); g.setLineDash([]);
    line(frames.map(f => [f.t, f.M]), 'rgba(255,255,255,0.35)', 1);
    line(frames.filter(f => f.t >= 3).map(f => [f.t, f.S]), '#ffd54f', 2.2); // short-term needs 3 s of signal
    g.fillStyle = '#ff8a80'; for (const f of frames) if (f.P !== null && f.P > -20) g.fillRect(X(f.t) - 1, Y(f.P) - 1, 2, 2);
    g.fillStyle = '#eee'; g.font = '15px sans-serif';
    g.fillText(summary, L, 24);
    g.fillStyle = '#ffd54f'; g.fillText('short-term (3 s)', R - 430, 24); g.fillStyle = '#aaa'; g.fillText('momentary', R - 300, 24); g.fillStyle = '#ff8a80'; g.fillText('true peak / 100 ms', R - 210, 24); g.fillStyle = '#4fc3f7'; g.fillText('-17', R - 50, 24);
  }, { frames, marks, total, summary });
  await page.screenshot({ path: file });
  await page.close();
}

(async () => {
  const consts = mixerConsts();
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
  const chunks = [], hops = []; let hopLen = 0;
  await page.exposeFunction('__qaPush', (seq, b64) => { chunks.push([seq, Buffer.from(b64, 'base64')]); });
  await page.exposeFunction('__qaHop', (i, e, len) => { hops[i] = e; hopLen = len; });
  await page.addInitScript((s) => { try { localStorage.setItem('aisle-riot.settings', s); } catch { /* storage off */ } }, JSON.stringify(settings));

  const dynamics = await measureDynamics(page, consts);
  await page.goto(`http://127.0.0.1:${port}/${htmlRel}`);
  await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 120000 });
  // unlock (as a first click would) and tap the master output
  await page.evaluate(() => window.__game.audio.unlock());
  await page.waitForFunction(() => { const t = window.__game.audio.__tap && window.__game.audio.__tap(); return !!t && t.ctx.state === 'running'; }, null, { timeout: 20000 });
  const sr = await page.evaluate(async (code) => {
    const g = window.__game, tap = g.audio.__tap(), ctx = tap.ctx;
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url);
    const taps = [tap.out, tap.buses.fx, tap.buses.mus, tap.buses.sfx, tap.buses.crowd, tap.buses.amb, tap.buses.vox];
    const node = new AudioWorkletNode(ctx, 'qa-rec', { numberOfInputs: taps.length, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit' });
    const sink = ctx.createGain(); sink.gain.value = 0; node.connect(sink); sink.connect(ctx.destination);
    taps.forEach((n, i) => n.connect(node, 0, i));
    let seq = 0;
    window.__qa = { frames: 0, node, stop: () => node.port.postMessage('stop'), cost: [], frameCost: 0, t0: ctx.currentTime };
    node.port.onmessage = (e) => {
      if (e.data && e.data.hop !== undefined) { window.__qaHop(e.data.hop, e.data.e, e.data.len); return; }
      const f = e.data; window.__qa.frames += f.length / 2;
      const u8 = new Uint8Array(f.buffer); let s = '';
      for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
      window.__qaPush(seq++, btoa(s));
    };
    // main-thread cost of the audio engine: audio.frame + audio.event, per rendered frame
    const a = g.audio, fr = a.frame.bind(a), ev = a.event.bind(a);
    a.frame = (...x) => { const t = performance.now(); fr(...x); window.__qa.frameCost += performance.now() - t; window.__qa.cost.push(window.__qa.frameCost); window.__qa.frameCost = 0; };
    a.event = (...x) => { const t = performance.now(); ev(...x); window.__qa.frameCost += performance.now() - t; };
    return ctx.sampleRate;
  }, WORKLET);
  console.log(`recording at ${sr} Hz from ${htmlRel}`);

  const marks = [], stats = [];
  const now = () => page.evaluate(() => window.__qa.frames / window.__game.audio.__tap().ctx.sampleRate);
  const mark = async (name) => { const t = await now(); if (!marks.length || marks[marks.length - 1].name !== name) marks.push({ name, t: +t.toFixed(2) }); };
  const poll = async () => {
    const s = await page.evaluate(() => { const g = window.__game, st = g.audio.stats(); return { st, state: g.state, phase: g.w.ms.phase, left: g.w.ms.duration - g.w.time, t: window.__qa.frames / st.sampleRate }; });
    stats.push({ ...s.st, ctx: s.st.state, t: +s.t.toFixed(1), state: s.state, phase: s.phase });
    return s;
  };

  // title: the menu theme and a few menu sounds
  await mark('title');
  const voiceTest = {};
  const sr0 = await page.evaluate(() => window.__game.audio.__tap().ctx.sampleRate);
  const vw = flag('voice-wav', null);
  const line = vw ? recordedLine(path.resolve(vw), sr0) : normalisedLine(outDir, sr0, -18);
  if (vw) console.log(`voice test line: ${vw} (${line.I} LUFS-I, ${line.TP} dBTP)`);
  const lineB64 = Buffer.from(line.samples.buffer).toString('base64');
  await page.evaluate((b64) => {
    const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const x = new Float32Array(u8.buffer), ctx = window.__game.audio.__tap().ctx, buf = ctx.createBuffer(1, x.length, ctx.sampleRate);
    buf.copyToChannel(x, 0); window.__qaLine = buf;
  }, lineB64);
  const playLine = (kind) => page.evaluate(async (kind) => {
    const a = window.__game.audio, vo = a.voice(); if (!vo) return { error: 'voice() is null' };
    const span = vo.play(window.__qaLine, kind);
    await new Promise(r => setTimeout(r, 800));
    const during = a.stats().ducks;
    await new Promise(r => setTimeout(r, (window.__qaLine.duration + 0.8) * 1000 - 800));
    return { kind, span: span && { start: +(window.__qa.t0 !== undefined ? span.start - window.__qa.t0 : span.start).toFixed(2), end: +(window.__qa.t0 !== undefined ? span.end - window.__qa.t0 : span.end).toFixed(2) }, during, after: a.stats().ducks };
  }, kind);
  let matchLine = null;
  for (let i = 0; i < titleSec * 4; i++) {
    await sleep(250);
    if (i === 8) await page.evaluate(() => { const a = window.__game.audio; a.ui('hover'); setTimeout(() => a.ui('hover'), 180); setTimeout(() => a.ui('click'), 600); setTimeout(() => a.ui('toggle'), 1400); });
    if (i === 20) Object.assign(voiceTest, await playLine('host'));
    if (i % 8 === 0) await poll();
  }

  // the match: Toy Run, the local shopper on autopilot
  await page.evaluate((m) => { const g = window.__game; g.input.requestLock = () => {}; g.startMatch({ mode: 'toyrun', minutes: m, difficulty: 1 }); g.autopilot(true); }, minutes);
  const t0 = Date.now(), limit = (minutes * 60 + 60) * 1000;
  let lastPhase = '', finalMarked = false;
  while (Date.now() - t0 < limit) {
    await sleep(200);
    const s = await page.evaluate(() => { const g = window.__game; return { state: g.state, phase: g.w.ms.phase, left: g.w.ms.duration - g.w.time }; });
    if (s.state === 'play' && s.phase !== lastPhase) { lastPhase = s.phase; await mark(s.phase === 'ended' ? 'ending' : s.phase); }
    if (s.state === 'play' && s.phase === 'play' && !finalMarked && s.left <= 60) { finalMarked = true; await mark('final'); }
    if ((s.state === 'ending' || s.state === 'results') && lastPhase !== 'ended') { lastPhase = 'ended'; await mark('ending'); }
    if (s.state === 'results') { await mark('results'); break; }
    // a host line in the thick of play: where a delivered line sits against the game
    if (!matchLine && s.state === 'play' && s.phase === 'play' && (await now()) > (marks.find(m => m.name === 'play')?.t ?? 1e9) + 20) matchLine = await playLine('host');
    if (stats.length === 0 || (Date.now() - t0) % 2000 < 200) await poll();
  }
  for (let i = 0; i < resultsSec * 2; i++) { await sleep(500); if (i % 4 === 0) await poll(); }
  const cost = await page.evaluate(() => { const c = window.__qa.cost.slice().sort((a, b) => a - b); const sum = c.reduce((s, x) => s + x, 0); return { frames: c.length, meanMs: +(sum / Math.max(1, c.length)).toFixed(3), p99Ms: +(c[Math.floor(c.length * 0.99)] || 0).toFixed(3), maxMs: +(c[c.length - 1] || 0).toFixed(3) }; });
  await page.evaluate(() => window.__qa.stop());
  await sleep(400);
  // the settings sliders still reach the mixer (MASTER, EFFECTS, MUSIC, HOST & STORE PA), and come back
  const sliders = await page.evaluate(async () => {
    const g = window.__game, a = g.audio, b = a.__tap().buses, s = g.settings;
    const read = () => ({ master: +b.master.gain.value.toFixed(3), fx: +b.fx.gain.value.toFixed(3), mus: +b.mus.gain.value.toFixed(3), vox: +b.vox.gain.value.toFixed(3) });
    const base = read();
    a.apply({ ...s, master: 0.45, sfx: 0, music: 1, voice: 0.3 });
    await new Promise(r => setTimeout(r, 500));
    const moved = read();
    a.apply(s);
    await new Promise(r => setTimeout(r, 500));
    return { base, moved, restored: read() };
  });
  await page.close();

  // ---------- assemble and measure ----------
  chunks.sort((a, b) => a[0] - b[0]);
  const raw = Buffer.concat(chunks.map(c => c[1]));
  const f32 = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const total = f32.length / 2 / sr;
  const wav = path.join(outDir, label + '.wav');
  writeWav(wav, f32, sr);
  const at = (name) => marks.find(m => m.name === name)?.t;
  const seg = (a, b) => (a !== undefined && b !== undefined && b > a + 3 ? { start: a, dur: b - a } : null);
  const segs = {
    title: seg(at('title'), at('intro')),
    intro: seg(at('intro'), at('countdown')),
    countdown: seg(at('countdown'), at('play')),
    play: seg(at('play'), at('ending')),
    playBeforeFinal: seg(at('play'), at('final')),
    finalMinute: seg(at('final'), at('ending')),
    endingAndResults: seg(at('ending'), total),
  };
  const loud = { whole: ebur(wav) };
  for (const [k, s] of Object.entries(segs)) if (s) loud[k] = ebur(wav, s.start, s.dur);
  const frames = eburFrames(wav);
  const lineAt = (v) => {
    if (!v || !v.span) return null;
    const a = v.span.start, b = v.span.end, at = (t0, t1) => Object.fromEntries(['vox', 'mus', 'crowd', 'sfx', 'master'].map(n => [n, +busLufs(hops, hopLen, sr, BUSES.indexOf(n), t0, t1).toFixed(1)]));
    return { ...v, line: { I: line.I, TP: line.TP }, before: at(a - 3.4, a - 0.2), under: at(a + 0.1, b) };
  };
  const voiceLines = { title: lineAt(voiceTest), match: lineAt(matchLine) };
  const buses = {};
  for (const [k, s] of Object.entries({ whole: { start: 0, dur: total }, ...segs })) if (s) buses[k] = Object.fromEntries(BUSES.map((b, i) => [b, +busLufs(hops, hopLen, sr, i, s.start, s.start + s.dur).toFixed(1)]));
  const samples = { whole: sampleStats(f32, sr, 0, total) };
  if (segs.play) samples.play = sampleStats(f32, sr, segs.play.start, segs.play.start + segs.play.dur);
  const gaps = segs.play ? silences(wav, segs.play.start, segs.play.dur) : [];
  const gapsTitle = segs.title ? silences(wav, segs.title.start + 3, segs.title.dur - 3) : [];

  // pictures
  const P = (n) => path.join(pngDir, `${label}-${n}.png`);
  ff(['-y', '-i', wav, '-lavfi', 'showspectrumpic=s=1600x560:legend=1:scale=log:fscale=log:color=intensity:drange=100', '-frames:v', '1', P('spectrogram')]);
  if (segs.finalMinute) { const a = Math.max(0, segs.finalMinute.start - 8); ff(['-y', '-ss', a.toFixed(2), '-t', '30', '-i', wav, '-lavfi', 'showspectrumpic=s=1600x560:legend=1:scale=log:fscale=log:color=intensity:drange=100', '-frames:v', '1', P('final-minute')]); }
  ff(['-y', '-i', wav, '-filter_complex', '[0:a]showwavespic=s=1800x360:split_channels=1:scale=sqrt:colors=#7fd1ff|#ffd27f[w];color=c=#111111:s=1800x360[bg];[bg][w]overlay=format=auto', '-frames:v', '1', P('waveform')]);
  const fmt = (x) => (x === null || x === undefined ? 'n/a' : x === -Infinity ? '-inf' : x.toFixed(1));
  const summary = `${label}: whole ${fmt(loud.whole.I)} LUFS, LRA ${fmt(loud.whole.LRA)} LU, TP ${fmt(loud.whole.TP)} dBTP` + (loud.play ? ` | play ${fmt(loud.play.I)} LUFS, LRA ${fmt(loud.play.LRA)}, TP ${fmt(loud.play.TP)}` : '') + (loud.title ? ` | title ${fmt(loud.title.I)} LUFS` : '');
  await plot(browser, P('loudness'), frames, marks, total, summary);
  await browser.close();
  killSrv();

  const peakMem = stats.reduce((m, s) => Math.max(m, (s.sfxMB || 0) + (s.musicMB || 0)), 0);
  const memBy = (f) => +stats.filter(f).reduce((m, s) => Math.max(m, (s.sfxMB || 0) + (s.musicMB || 0)), 0).toFixed(1);
  const lastSt = stats[stats.length - 1] || {};
  const memory = {
    quality: settings.quality ?? 'auto', lean: !!lastSt.lean, sampleRate: sr,
    titleMB: memBy(s => s.state === 'title'), playMB: memBy(s => s.state === 'play'), resultsMB: memBy(s => s.state === 'ending' || s.state === 'results'), peakMB: +peakMem.toFixed(1),
    lastSfxMB: lastSt.sfxMB, lastMusicMB: lastSt.musicMB, shifts: lastSt.shifts, lift: lastSt.lift,
  };
  const report = {
    html: htmlRel, settings, sampleRate: sr, seconds: +total.toFixed(1), marks, loudness: loud, buses, samples, silenceGapsInPlay: gaps, silenceGapsOnTitle: gapsTitle,
    engine: { peakDecodedMB: +peakMem.toFixed(1), last: stats[stats.length - 1], maxVoices: Math.max(...stats.map(s => s.voices || 0)), maxChains: Math.max(...stats.map(s => s.chains || 0)), audioMainThread: cost, timeline: stats.map(s => ({ t: s.t, state: s.state, phase: s.phase, music: s.music, produced: s.produced, layers: s.layers, sting: s.sting, intensity: s.intensity, voices: s.voices, chains: s.chains, mb: +((s.sfxMB || 0) + (s.musicMB || 0)).toFixed(1), glue: +(s.reduction?.glue ?? 0).toFixed(1), limiter: +(s.reduction?.limiter ?? 0).toFixed(1), ducks: s.ducks })) },
    memory, voiceLines, sliders, dynamics, console: consoleLog,
    images: ['spectrogram', 'loudness', 'final-minute', 'waveform'].map(P).filter(f => fs.existsSync(f)).map(f => path.relative(root, f).replace(/\\/g, '/')),
  };
  fs.writeFileSync(path.join(outDir, label + '.json'), JSON.stringify(report, null, 1) + '\n');
  console.log(summary);
  for (const [k, v] of Object.entries(loud)) console.log(`  ${k.padEnd(17)} I ${fmt(v.I).padStart(6)} LUFS  LRA ${fmt(v.LRA).padStart(5)} LU  TP ${fmt(v.TP).padStart(6)} dBTP`);
  console.log('  bus loudness (LUFS, post-fader)   ' + BUSES.map(b => b.padStart(7)).join(''));
  for (const [k, v] of Object.entries(buses)) console.log('    ' + k.padEnd(31) + BUSES.map(b => String(v[b] === -Infinity ? '-inf' : v[b]).padStart(7)).join(''));
  console.log('  samples (whole)  ', JSON.stringify(samples.whole));
  console.log('  silence gaps in play (> 0.4 s under -60 dB):', gaps.length ? JSON.stringify(gaps) : 'none', '| on title after 3 s:', gapsTitle.length ? JSON.stringify(gapsTitle) : 'none');
  console.log('  marks', marks.map(m => `${m.name}@${m.t}`).join(' '));
  console.log('  decoded audio peak', report.engine.peakDecodedMB, 'MB; last', JSON.stringify({ sfxMB: report.engine.last?.sfxMB, musicMB: report.engine.last?.musicMB, banks: report.engine.last?.banks, cues: report.engine.last?.cues, stingers: report.engine.last?.stingers }));
  console.log(`  memory (decoded audio, MB) quality ${memory.quality}, lean ${memory.lean}, ${memory.sampleRate} Hz: title ${memory.titleMB}, play ${memory.playMB}, ending+results ${memory.resultsMB}, peak ${memory.peakMB} | blip shifts ${JSON.stringify(memory.shifts)} | lifts ${JSON.stringify(memory.lift)}`);
  console.log('  voices max', report.engine.maxVoices, 'chains max', report.engine.maxChains, '| audio main thread per frame', JSON.stringify(cost), '| anticipation', JSON.stringify(report.engine.last?.anticipation));
  for (const [k, v] of Object.entries(voiceLines)) if (v) console.log(`  voice line (${v.kind}, ${v.line.I} LUFS mono, TP ${v.line.TP}) on the ${k} at ${v.span.start}s: ducks during ${JSON.stringify(v.during)} after ${JSON.stringify(v.after)}\n    buses before ${JSON.stringify(v.before)}\n    buses under  ${JSON.stringify(v.under)}`);
  console.log('  sliders (master 0.45, effects 0, music 1, voice 0.3, then back)', JSON.stringify(sliders));
  console.log('  dynamics', JSON.stringify(dynamics));
  console.log('  console', consoleLog.length ? consoleLog.slice(0, 30) : 'clean');
  console.log('  wrote', path.relative(root, path.join(outDir, label + '.json')), report.images.join(' '));
})().catch(e => { console.error(e); process.exit(1); });

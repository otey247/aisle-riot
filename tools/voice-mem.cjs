// Voice memory and match-start cost, live in the browser.
//  decode : the same set of takes (every take of 8 contestant names in all inflections, the numbers 0-29, the
//           fragments into a number) decoded by the game's VoBank at the banks' 24 kHz and, on the same page, at the
//           output context's rate (the decoder forced to the output context, as before wave 5), interleaved
//           A/B/A/B: decoded bytes, bytes per second of audio, wall time per decode.
//  start  : a Toy Run with 16 shoppers from the title: animation-frame intervals over the first 8 s of the match
//           (long frames, the worst frame), the director's own frame cost (avg / max), decodes and pinned takes over
//           time, the decoded memory at 8 s. Run it on two builds, interleaved, for a before / after.
//   node tools/voice-mem.cjs decode <dir with dev.html> <out json> [--port 8883] [--reps 3]
//   node tools/voice-mem.cjs start <dirA> <dirB> <out json> [--port 8883] [--reps 3]
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !(argv[i - 1] ?? '').startsWith('--'));
const mode = pos[0];
const port = +flag('port', 8883);
const reps = +flag('reps', 3);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function serve(dir) {
  const srv = spawn(process.execPath, [path.join(__dirname, 'serve.mjs'), dir, String(port)], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}/dev.html`;
  for (let i = 0; i < 80; i++) { const ok = await new Promise(r => http.get(url, res => { res.resume(); r(res.statusCode === 200); }).on('error', () => r(false))); if (ok) break; await sleep(100); }
  return { srv, url };
}
async function open(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => { try { localStorage.setItem('aisle-riot.settings', JSON.stringify({ version: 5, announcer: true, captions: true })); } catch { /* */ } });
  await page.goto(url);
  await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 120000 });
  await page.evaluate(() => window.__game.audio.unlock());
  await page.waitForFunction(() => { const t = window.__game.audio.__tap && window.__game.audio.__tap(); return !!t && t.ctx.state === 'running'; }, null, { timeout: 20000 });
  await page.waitForFunction(() => window.__vo && window.__vo.bank && window.__vo.bank.bankNames().every(b => window.__vo.stats().banks[b] === 'ready'), null, { timeout: 180000 });
  return { page, errors };
}

async function decode() {
  const [dir, out] = pos.slice(1);
  const { srv, url } = await serve(path.resolve(dir));
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const { page, errors } = await open(browser, url);
    const runs = [];
    for (let r = 0; r < reps; r++) for (const at24 of [true, false]) {
      runs.push(await page.evaluate(async (at24) => {
        const vo = window.__vo, bank = vo.bank, idx = bank.idx, ctx = window.__game.audio.__tap().ctx;
        const names = ['gus', 'lux', 'dex', 'ren', 'mika', 'faye', 'koji', 'tavi'];
        const ids = Object.keys(idx.clips).filter(id => names.some(n => id.startsWith(`name.host.${n}.`) || id.startsWith(`name.pa.${n}.`)))
          .concat(Array.from({ length: 30 }, (_, n) => `num.host.${n}`))
          .concat(Object.keys(idx.lines).flatMap(l => { const P = idx.lines[l].parts; return P.flatMap((p, i) => (p.clip && P[i + 1] && (P[i + 1].slot === 'n' || P[i + 1].slot === 'p') ? [p.clip] : [])); }))
          .filter((x, i, a) => idx.clips[x] && a.indexOf(x) === i);
        bank.flush(); bank.pinQueue = [];
        bank.dctx = at24 ? undefined : null; // undefined: made anew at the banks' rate; null: the output context
        let bytes = 0, secs = 0, n = 0, ms = 0, rate = 0;
        for (const id of ids) {
          const c = idx.clips[id];
          const T = [c, ...(c.alt || [])];
          for (let k = 0; k < T.length; k++) {
            const t0 = performance.now();
            const b = await bank.decode(ctx, { id, k: 1000 + k, bank: c.bank, off: T[k].off, len: T[k].len }); // k offset: never a cache hit
            ms += performance.now() - t0;
            if (b) { bytes += b.length * b.numberOfChannels * 4; secs += b.duration; n++; rate = b.sampleRate; }
          }
        }
        bank.flush(); bank.dctx = undefined;
        return { at24, rate, clips: ids.length, takes: n, decodedMB: +(bytes / 1048576).toFixed(3), audioS: +secs.toFixed(2), bytesPerS: Math.round(bytes / secs), msPerDecode: +(ms / n).toFixed(3) };
      }, at24));
      console.log(JSON.stringify(runs[runs.length - 1]));
    }
    fs.writeFileSync(out, JSON.stringify({ runs, errors }, null, 1));
  } finally { await browser.close(); srv.kill(); }
}

async function start() {
  const [dirA, dirB, out] = pos.slice(1);
  const res = [];
  for (let r = 0; r < reps; r++) for (const [tag, dir] of [['A', dirA], ['B', dirB]]) {
    const { srv, url } = await serve(path.resolve(dir));
    const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
    try {
      const { page, errors } = await open(browser, url);
      await sleep(1500);
      const x = await page.evaluate(async () => {
        const g = window.__game, vo = window.__vo, frames = [], samples = [];
        let last = performance.now(), run = true;
        const t0 = performance.now();
        const tick = () => { const t = performance.now(); frames.push([+(t - t0).toFixed(1), +(t - last).toFixed(2)]); last = t; if (run) requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
        g.startMatch({ mode: 'toyrun', minutes: 3, difficulty: 2 });
        const st0 = vo.stats();
        for (let i = 0; i < 80; i++) {
          await new Promise(r => setTimeout(r, 100));
          const s = vo.stats();
          samples.push([+(performance.now() - t0).toFixed(0), s.decodes, s.pinsWaiting ?? null, s.decodedMB, s.cached]);
        }
        run = false;
        const s = vo.stats();
        return { frames, samples, decodes0: st0.decodes, stats: s, phase: g.w.ms.phase };
      });
      const iv = x.frames.map(f => f[1]).slice(1);
      const sorted = [...iv].sort((a, b) => a - b);
      const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
      const row = { tag, rep: r, frames: iv.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: sorted[sorted.length - 1], over33: iv.filter(v => v > 33.4).length, over50: iv.filter(v => v > 50).length,
        decodesIn8s: x.stats.decodes - x.decodes0, decodedMB: x.stats.decodedMB, cached: x.stats.cached, dirFrameMsAvg: x.stats.frameMsAvg, dirFrameMsMax: x.stats.frameMsMax ?? null,
        dirFramesOver2ms: x.stats.frameSlow ?? null, pinMsTotal: x.stats.pinMs ?? null, pinMsMax: x.stats.pinMsMax ?? null,
        decodeMsAvg: x.stats.decodeMsAvg, decodeRate: x.stats.decodeRate ?? null, pinsDoneAt: (x.samples.find(s => s[2] === 0) || [null])[0], samples: x.samples, errors,
        // where the long frames fall: the first 2.5 s (the scene build and the pinning) or after; every one with its time
        over33early: x.frames.slice(1).filter(f => f[1] > 33.4 && f[0] < 2500).length, over33late: x.frames.slice(1).filter(f => f[1] > 33.4 && f[0] >= 2500).length,
        long: x.frames.slice(1).filter(f => f[1] > 33.4) };
      res.push(row);
      console.log(JSON.stringify({ ...row, samples: undefined }));
    } finally { await browser.close(); srv.kill(); await sleep(500); }
  }
  fs.writeFileSync(out, JSON.stringify(res, null, 1));
}

(mode === 'decode' ? decode() : start()).catch(e => { console.error(e); process.exitCode = 1; });

// How long a music bed takes to become playable, and what it costs the main thread, for two layouts of
// assets/audio/music side by side (say the last release's folder against the working tree's): music.ts's prepare()
// sequence copied by hand (decode the files of each threshold group one at a time, mix the later ones of a group into
// the first in SLICE_MS slices; lean: decode at 32 kHz and fold every stem into one mono buffer). The MP3 bytes are in
// memory first (the full tier keeps them; lean's come from the HTTP cache), so this is decode + mix, not download.
// Reports per cue and tier: wall time to ready, the decodes' and the mixes' share, the longest gap between animation
// frames while it ran, long tasks (>50 ms) on the main thread, and the largest decoded memory alive at once. Runs on
// the desktop, with a 4x CPU throttle, and on the desktop again, the two layouts interleaved (the machine is shared).
//   node tools/music-decode-bench.cjs <old music dir> <new music dir> [port] [out.json] [reps]
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const dirs = { old: path.resolve(process.argv[2]), new: path.resolve(process.argv[3]) };
const port = +(process.argv[4] || 8871), outFile = process.argv[5], REPS = +(process.argv[6] || 3);
const srv = http.createServer((q, r) => {
  if (q.url === '/') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<!doctype html><title>decode</title><body>decode bench</body>'); }
  const m = /^\/(old|new)\/([\w.-]+)$/.exec(q.url.split('?')[0]);
  const f = m && path.join(dirs[m[1]], m[2]);
  if (!f || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': f.endsWith('.json') ? 'application/json' : 'audio/mpeg' }); fs.createReadStream(f).pipe(r);
}).listen(port, '127.0.0.1');
(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  // load both layouts' bytes once
  await page.evaluate(async () => {
    const W = window; W.__bytes = {}; W.__man = {};
    for (const L of ['old', 'new']) {
      const man = await (await fetch(`/${L}/music_manifest.json`)).json(); W.__man[L] = man;
      for (const t of man.tracks) for (const f of (t.stems.length ? t.stems.map(s => s.file) : [t.file])) W.__bytes[`${L}/${f}`] = await (await fetch(`/${L}/${f}`)).arrayBuffer();
    }
    W.__ctx = new AudioContext();
  });
  const run = async label => page.evaluate(async ([label, REPS]) => {
    const W = window, MONO_FOLD = 0.527, SLICE_MS = 2, BLOCK = 4096, LEAN_RATE = 32000;
    let chan = null; const waiting = [];
    const nextTask = () => new Promise(res => { if (!chan) { chan = new MessageChannel(); chan.port1.onmessage = () => { const f = waiting.shift(); if (f) f(); }; } waiting.push(res); chan.port2.postMessage(0); });
    async function mixInto(acc, b, fold) { // music.ts's mixInto
      const n = Math.min(acc.length, b.length), now = () => performance.now();
      const a0 = acc.getChannelData(0), a1 = !fold && acc.numberOfChannels > 1 ? acc.getChannelData(1) : null;
      const l = b.getChannelData(0), r = b.getChannelData(Math.min(1, b.numberOfChannels - 1));
      let i = 0;
      while (i < n) {
        const t0 = now();
        do {
          const e = Math.min(n, i + BLOCK);
          if (fold) for (let k = i; k < e; k++) a0[k] += MONO_FOLD * (l[k] + r[k]);
          else { for (let k = i; k < e; k++) a0[k] += l[k]; if (a1) for (let k = i; k < e; k++) a1[k] += r[k]; }
          i = e;
        } while (i < n && now() - t0 < SLICE_MS);
        if (i < n) await nextTask();
      }
    }
    const bytesOf = b => b.length * b.numberOfChannels * 4;
    async function prepare(L, cue, lean) { // music.ts's prepare(), timed
      const def = W.__man[L].tracks.find(t => t.track === (cue === 'matchb' ? 'music_matchb' : 'music_' + cue));
      const isBed = cue === 'match' || cue === 'matchb', one = cue === 'final' || lean, mono = lean && isBed && def.stems.length > 1;
      const groups = new Map();
      if (def.stems.length) for (const s of def.stems) { const thr = one ? 0 : s.enableAboveIntensity; if (!groups.has(thr)) groups.set(thr, []); groups.get(thr).push(s.file); }
      else groups.set(0, [def.file]);
      const dctx = lean ? new OfflineAudioContext(2, 1, LEAN_RATE) : W.__ctx;
      let tDec = 0, tMix = 0, live = 0, peak = 0, nDec = 0, nMix = 0; const kept = [];
      for (const [, files] of [...groups].sort((a, b) => a[0] - b[0])) {
        let acc = null;
        for (const f of files) {
          let t = performance.now();
          const b = await dctx.decodeAudioData(W.__bytes[`${L}/${f}`].slice(0)); tDec += performance.now() - t; nDec++;
          live += bytesOf(b); peak = Math.max(peak, live);
          t = performance.now();
          if (mono) { if (!acc) { acc = W.__ctx.createBuffer(1, b.length, b.sampleRate); live += bytesOf(acc); peak = Math.max(peak, live); } await mixInto(acc, b, true); live -= bytesOf(b); nMix++; }
          else if (!acc) acc = b; else { await mixInto(acc, b, false); live -= bytesOf(b); nMix++; }
          tMix += performance.now() - t;
        }
        if (acc) kept.push(acc);
      }
      return { decodeMs: tDec, mixMs: tMix, decodes: nDec, mixes: nMix, peakMB: peak / 2 ** 20, keptMB: kept.reduce((s, b) => s + bytesOf(b), 0) / 2 ** 20 };
    }
    async function timed(fn) {
      const gaps = []; let last = performance.now(), on = true, longest = 0, longN = 0;
      const po = new PerformanceObserver(l => { for (const e of l.getEntries()) { longN++; longest = Math.max(longest, e.duration); } });
      try { po.observe({ type: 'longtask', buffered: false }); } catch { /* no longtask API */ }
      const loop = t => { gaps.push(t - last); last = t; if (on) requestAnimationFrame(loop); };
      await new Promise(r => requestAnimationFrame(t => { last = t; r(); }));
      requestAnimationFrame(loop);
      const t0 = performance.now(); const res = await fn(); const wall = performance.now() - t0;
      await new Promise(r => setTimeout(r, 80)); on = false; po.disconnect();
      return { wallMs: wall, maxFrameGapMs: Math.max(...gaps), longTasks: longN, longestTaskMs: longest, ...res };
    }
    const out = { label, contextRate: W.__ctx.sampleRate, rows: [] };
    for (let rep = 0; rep < REPS; rep++) for (const lean of [false, true]) for (const cue of ['match', 'matchb', 'final']) {
      for (const L of (rep % 2 ? ['new', 'old'] : ['old', 'new'])) {
        const r = await timed(() => prepare(L, cue, lean));
        out.rows.push({ rep, tier: lean ? 'lean' : 'full', cue, layout: L, ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(1) : v])) });
      }
    }
    return out;
  }, [label, REPS]);
  const summary = o => {
    console.log(`== ${o.label} (context ${o.contextRate} Hz)`);
    const key = r => `${r.tier} ${r.cue} ${r.layout}`, g = {};
    for (const r of o.rows) (g[key(r)] = g[key(r)] || []).push(r);
    const rng = (a, f) => { const v = a.map(f); return `${Math.min(...v).toFixed(0)}-${Math.max(...v).toFixed(0)}`; };
    for (const [k, a] of Object.entries(g)) console.log(`  ${k.padEnd(18)} wall ${rng(a, r => r.wallMs).padStart(9)} ms  decode ${rng(a, r => r.decodeMs).padStart(9)}  mix ${rng(a, r => r.mixMs).padStart(7)}  (${a[0].decodes} dec, ${a[0].mixes} mix)  max frame gap ${rng(a, r => r.maxFrameGapMs).padStart(7)} ms  long tasks ${rng(a, r => r.longTasks)} (longest ${rng(a, r => r.longestTaskMs)} ms)  peak ${a[0].peakMB.toFixed(1)} MB, kept ${a[0].keptMB.toFixed(1)} MB`);
  };
  const all = {};
  all.desktop = await run('desktop'); summary(all.desktop);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  all.throttle4 = await run('cpu x4 throttle'); summary(all.throttle4);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  all.desktop2 = await run('desktop again'); summary(all.desktop2);
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(all, null, 1));
  await browser.close(); srv.close(); process.exit(0);
})().catch(e => { console.error(e); srv.close(); process.exit(1); });

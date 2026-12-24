// Voice joins: every spliced line (fragments with name / number / place / count slots) composed by the game's own
// VoBank and rendered offline exactly as the director plays it (each part from its byte range, after the decoder
// prime, for its planned length, at its planned time, with the director's end fade), so the joins can be measured
// on what a player hears. The slot values are drawn from a seeded generator and Math.random is seeded too, so a run
// is repeatable; --from reuses another run's lines and slot values (before / after comparisons on the same lines).
// Writes <out>/joins-<tag>.json (per line: the parts with their clip, take, time, length and slot) and one WAV per
// line (<out>/<tag>/<line>-<rep>.wav, 48 kHz mono float). The measuring is tools/voice-joins.py.
//   node tools/voice-joins.cjs [out/dev.html] --out <dir> --tag before [--port 8880] [--voice host|pa|all]
//        [--reps 2] [--seed 271828] [--from <dir>/joins-before.json] [--lines id,id] [--no-level]
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !((argv[i - 1] ?? '').startsWith('--') && argv[i - 1] !== '--no-level'));
const html = path.resolve(pos[0] ?? 'out/dev.html');
const port = +flag('port', 8880);
const outDir = path.resolve(flag('out', 'J:/aisle-riot-work/voice-v5/joins'));
const tag = flag('tag', 'run');
const voiceSel = flag('voice', 'all');
const reps = +flag('reps', 2);
const seed = +flag('seed', 271828);
const from = flag('from', '') ? JSON.parse(fs.readFileSync(flag('from'), 'utf8')).lines.map(l => ({ id: l.id, rep: l.rep, slots: l.slots })) : null;
const onlyLines = flag('lines', '') ? flag('lines').split(',') : null;
const noLevel = argv.includes('--no-level'); // render without the join levelling (the takes as they are)
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(path.join(outDir, tag), { recursive: true });

function writeWav(file, data, sr) {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + buf.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(32, 34);
  h.write('data', 36); h.writeUInt32LE(buf.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, buf]));
}

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, 'serve.mjs'), path.dirname(html), String(port)], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}/${path.basename(html)}`;
  for (let i = 0; i < 50; i++) { const ok = await new Promise(r => http.get(url, res => { res.resume(); r(res.statusCode === 200); }).on('error', () => r(false))); if (ok) break; await sleep(100); }
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  let code = 0;
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.setItem('aisle-riot.settings', JSON.stringify({ version: 5, announcer: true, captions: true })); } catch { /* */ } });
    await page.goto(url);
    await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 120000 });
    await page.evaluate(() => window.__game.audio.unlock());
    await page.waitForFunction(() => { const t = window.__game.audio.__tap && window.__game.audio.__tap(); return !!t && t.ctx.state === 'running'; }, null, { timeout: 20000 });
    await page.waitForFunction(() => window.__vo && window.__vo.bank && window.__vo.bank.bankNames().every(b => window.__vo.stats().banks[b] === 'ready'), null, { timeout: 120000 });
    await page.waitForFunction(() => window.__vo.bank.primeMeasured, null, { timeout: 20000 }).catch(() => null);
    const res = await page.evaluate(async ({ voiceSel, reps, seed, from, onlyLines, noLevel }) => {
      let s = seed;
      const rnd = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const realRandom = Math.random;
      let s2 = seed ^ 0x5bd1e995;
      Math.random = () => { s2 |= 0; s2 = (s2 + 0x6d2b79f5) | 0; let t = Math.imul(s2 ^ (s2 >>> 15), 1 | s2); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const enc = (x) => { const u8 = new Uint8Array(x.buffer, x.byteOffset, x.byteLength); let o = ''; for (let i = 0; i < u8.length; i += 8192) o += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(o); };
      const vo = window.__vo, bank = vo.bank, idx = bank.idx, ctx = window.__game.audio.__tap().ctx, prime = bank.prime;
      const fade = vo.partFade ?? 0;
      const NAMES = ['Gus', 'Lux', 'Dex', 'Ren', 'Mika', 'Faye', 'Koji', 'Tavi', 'Nell', 'Bram', 'Sunny', 'Odette', 'Pilar', 'Wren', 'Jules'];
      const ORD = ['second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth'];
      const pick = (a) => a[(rnd() * a.length) | 0];
      const spliced = Object.keys(idx.lines).filter(id => {
        const l = idx.lines[id];
        return l.parts.length > 1 && l.parts.some(p => p.slot) && (voiceSel === 'all' || l.voice === voiceSel) && (!onlyLines || onlyLines.includes(id));
      }).sort();
      const todo = from ? from.filter(f => idx.lines[f.id]) : spliced.flatMap(id => Array.from({ length: reps }, (_, r) => ({ id, rep: r, slots: null })));
      const out = [];
      for (const t of todo) {
        const l = idx.lines[t.id];
        const slots = t.slots ? { ...t.slots } : {};
        if (!t.slots) for (const p of l.parts) if (p.slot && slots[p.slot] === undefined) {
          if (p.slot === 'n' || p.slot === 'score') slots[p.slot] = (rnd() * 100) | 0;
          else if (p.slot === 'm') slots[p.slot] = (12 + rnd() * 14).toFixed(1);
          else if (p.slot === 'p') slots[p.slot] = pick(ORD);
          else if (p.slot === 'count') slots[p.slot] = 2 + ((rnd() * (l.voice === 'host' ? 8 : 15)) | 0);
          else if (p.slot === 'names') slots[p.slot] = pick(NAMES) + ' and ' + pick(NAMES);
          else slots[p.slot] = pick(NAMES);
        }
        // the lines a slot pair can't share (the same name twice) are drawn again
        if (!t.slots && slots.a && slots.b && slots.a === slots.b) slots.b = NAMES[(NAMES.indexOf(slots.a) + 1 + ((rnd() * 13) | 0)) % NAMES.length];
        const plan = bank.compose(t.id, slots);
        if (!plan) { out.push({ id: t.id, rep: t.rep, slots, err: 'compose' }); continue; }
        const bufs = [];
        for (const p of plan.parts) bufs.push(await bank.decode(ctx, p));
        if (bufs.some(b => !b)) { out.push({ id: t.id, rep: t.rep, slots, err: 'decode' }); continue; }
        const osr = 48000, pad = 0.1;
        const oc = new OfflineAudioContext(1, Math.ceil((plan.dur + 2 * pad) * osr), osr);
        plan.parts.forEach((p, i) => {
          const src = oc.createBufferSource(); src.buffer = bufs[i];
          const g = oc.createGain(); src.connect(g); g.connect(oc.destination);
          const t0 = pad + p.at, t1 = t0 + p.dur;
          // the part's level envelope at its joins (VoBank levelJoins), as audio.ts play() schedules it
          const env = noLevel ? null : p.env, lvl = (x) => {
            if (!env) return 1;
            let i = 1;
            while (i < env.length && env[i][0] < x) i++;
            if (i >= env.length) return env[env.length - 1][1];
            const [a0, g0] = env[i - 1], [a1, g1] = env[i];
            return x <= a0 || a1 <= a0 ? g0 : g0 + (g1 - g0) * (x - a0) / (a1 - a0);
          };
          if (env) {
            g.gain.setValueAtTime(lvl(0), t0);
            for (const [x] of env) if (x > 0 && x < p.dur - fade) g.gain.linearRampToValueAtTime(lvl(x), t0 + x);
            if (fade <= 0) g.gain.linearRampToValueAtTime(lvl(p.dur), t1);
          }
          if (fade > 0) { if (env) g.gain.linearRampToValueAtTime(lvl(p.dur - fade), t1 - fade); else g.gain.setValueAtTime(1, Math.max(t0, t1 - fade)); g.gain.linearRampToValueAtTime(0, t1); }
          src.start(t0, prime, p.dur);
        });
        const y = (await oc.startRendering()).getChannelData(0);
        out.push({ id: t.id, rep: t.rep, voice: plan.voice, slots, caption: plan.caption, pad, dur: plan.dur,
          parts: plan.parts.map((p, i) => ({ id: p.id, k: p.k, at: p.at, dur: p.dur, slot: l.parts[i].slot || null, infl: l.parts[i].infl || null, env: (!noLevel && p.env) || undefined })), wav: enc(y) });
      }
      Math.random = realRandom;
      return { prime, fade, decodeSr: bank.decodeRate ?? null, version: idx.pack ?? null, lines: out };
    }, { voiceSel, reps, seed, from, onlyLines, noLevel });
    let n = 0;
    for (const r of res.lines) {
      if (!r.wav) continue;
      const a = Buffer.from(r.wav, 'base64');
      r.file = `${tag}/${r.id}-${r.rep}.wav`;
      writeWav(path.join(outDir, r.file), new Float32Array(a.buffer, a.byteOffset, a.length / 4), 48000);
      delete r.wav; n++;
    }
    res.errors = errors;
    fs.writeFileSync(path.join(outDir, `joins-${tag}.json`), JSON.stringify(res, null, 1));
    const bad = res.lines.filter(r => r.err);
    console.log(`${tag}: ${n} lines rendered, ${bad.length} not composed${bad.length ? ' (' + bad.slice(0, 8).map(b => b.id + ':' + b.err).join(', ') + ')' : ''}; prime ${res.prime}; end fade ${res.fade}; console errors ${errors.length}`);
    if (errors.length) { console.log(errors.slice(0, 5).join('\n')); code = 1; }
  } catch (e) { console.error(e); code = 2; }
  finally { await browser.close(); srv.kill(); }
  process.exit(code);
})();

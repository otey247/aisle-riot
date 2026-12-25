// Voice timeline: the recorded host and store PA in a real match, measured. Plays a --dev build in headless Chromium
// with the voices on, drives a Toy Run through window.__game and records
//   - the voice director's log (window.__vo.log): offered / scheduled (every clip and word on the audio clock) /
//     caption / ended / dropped / cut / paused / resumed / scene
//   - the caption strip as the player sees it, sampled every animation frame (text, words revealed, label)
//   - the game's audio output through an AudioWorklet tap: master (stereo), the voice bus and the music bus
// Scenes: the cold open (open line, a contestant card, the horn PA); every commentary category (synthetic sim events
// through __game.dispatch, with chance() forced so each fires); a KO call; pause and resume mid set piece and mid
// play-by-play, and a PA line in its chime (it chimes again after the pause); the announcer setting off and on
// mid-line; the store PA (closures, cleanups, counts, a "You" line, the PA cutting in on the host, a set piece queued
// behind a PA line); the final-minute call; the winner call into the results; match ends in new matches: a Toy Run
// tie that includes the player (the sim's end string with "You and Koji", substituted at the buzzer), an LSS won by
// one shopper (the rest put out on one tick), an LSS shared by three (all out on one tick); a restart mid-line and a
// quit to the title mid-line.
// Writes <out>/timeline.json (everything), <out>/<scene>.wav (master, 32-bit float) and <out>/<scene>-vox.wav (voice
// bus) per scene, and prints the checks: sync (caption up with the voice, each word revealed as it is spoken), no
// overlaps (one line at a time), no orphans (nothing plays or shows after a restart / quit), the results waiting for
// the winner call (every match-end call over within 5 s of the match end, the results up by 6 s: nothing reads on under
// them, and nothing new starts there), a host line that starts inside a PA line's duck hold at the host's depth (music 0.63, effects 1), join gaps and level steps inside spliced lines, loudness and ducking per scene.
//   node tools/voice-timeline.cjs [out/dev.html] [--port 8840] [--out J:/aisle-riot-work/voice/qa/timeline]
//        [--only coldopen,ko,...] [--settings '{"announcer":true}']
const { chromium } = require('playwright');
const { spawn, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !(argv[i - 1] ?? '').startsWith('--'));
const html = path.resolve(pos[0] ?? 'out/dev.html');
const port = +flag('port', 8840);
const outDir = path.resolve(flag('out', 'J:/aisle-riot-work/voice/qa/timeline'));
const only = flag('only', '') ? new Set(flag('only', '').split(',')) : null;
const settings = { version: 5, announcer: true, captions: true, ...JSON.parse(flag('settings', '{}')) };
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const WORKLET = `
class VoRec extends AudioWorkletProcessor {
  constructor() { super(); this.on = true; this.n = 0; this.a = new Float32Array(4096 * 4);
    this.port.onmessage = (e) => { if (e.data === 'stop') { this.flush(); this.on = false; } }; }
  flush() { if (this.n) { const out = this.a.slice(0, this.n * 4); this.port.postMessage(out, [out.buffer]); this.n = 0; } }
  process(inputs) {
    if (!this.on) return false;
    // Chromium gives a new node's first process() a stale clock (0): time the recording from the second call
    this.calls = (this.calls || 0) + 1;
    if (this.calls === 2) this.port.postMessage({ start: currentTime - 128 / sampleRate });
    const m = inputs[0], v = inputs[1], u = inputs[2];
    const L = m && m[0], R = m && (m[1] || m[0]);
    for (let i = 0; i < 128; i++) {
      const o = this.n * 4;
      this.a[o] = L ? L[i] : 0; this.a[o + 1] = R ? R[i] : 0;
      this.a[o + 2] = v && v[0] ? (v[1] ? 0.5 * (v[0][i] + v[1][i]) : v[0][i]) : 0;
      this.a[o + 3] = u && u[0] ? (u[1] ? 0.5 * (u[0][i] + u[1][i]) : u[0][i]) : 0;
      if (++this.n === 4096) this.flush();
    }
    return true;
  }
}
registerProcessor('vo-rec', VoRec);`;

// every commentary category: the event that asks for it (me = the player, 3 and 5 two bots)
function categories(me) {
  const o = 3, v = 5;
  return [
    ['haymaker', [{ type: 'jabHit', a: o, b: v, n: 3 }]], ['me_haymaker', [{ type: 'jabHit', a: me, b: v, n: 3 }]], ['you_haymaker', [{ type: 'jabHit', a: o, b: me, n: 3 }]],
    ['breakBat', [{ type: 'gadgetBreak', a: o, k: 'bat' }]], ['breakNoodle', [{ type: 'gadgetBreak', a: o, k: 'noodle' }]], ['me_break', [{ type: 'gadgetBreak', a: me, k: 'noodle' }]],
    ['shake', [{ type: 'dropItem', a: v, x: 1 }, { type: 'knockdown', a: v, b: o, k: '' }]], ['me_shake', [{ type: 'dropItem', a: v, x: 1 }, { type: 'knockdown', a: v, b: me, k: '' }]], ['you_shake', [{ type: 'dropItem', a: me, x: 1 }, { type: 'knockdown', a: me, b: o, k: '' }]],
    ['knockdown', [{ type: 'knockdown', a: v, b: o, k: '' }]], ['me_knockdown', [{ type: 'knockdown', a: v, b: me, k: '' }]], ['you_knockdown', [{ type: 'knockdown', a: me, b: o, k: '' }]],
    ['guardBreak', [{ type: 'guardBreak', a: o, b: v }]], ['me_guardBreak', [{ type: 'guardBreak', a: me, b: v }]], ['you_guardBreak', [{ type: 'guardBreak', a: o, b: me }]],
    ['tackleHit', [{ type: 'tackleHit', a: o, b: v }]], ['me_tackleHit', [{ type: 'tackleHit', a: me, b: v }]], ['you_tackle', [{ type: 'tackleHit', a: o, b: me }]],
    ['tackleMiss', [{ type: 'tackleMiss', a: o }]], ['me_tackleMiss', [{ type: 'tackleMiss', a: me }]],
    ['ram', [{ type: 'ram', a: o, b: v, n: 40 }]], ['me_ram', [{ type: 'ram', a: me, b: v, n: 40 }]], ['you_ram', [{ type: 'ram', a: o, b: me, n: 40 }]],
    ['ramBig', [{ type: 'ram', a: o, b: v, n: 140 }]], ['me_ramBig', [{ type: 'ram', a: me, b: v, n: 140 }]], ['you_ramBig', [{ type: 'ram', a: o, b: me, n: 140 }]],
    ['slipGunk', [{ type: 'slip', a: v, b: o, k: 'gunk' }]], ['slipMarbles', [{ type: 'slip', a: v, b: o, k: 'marbles' }]], ['you_slipGunk', [{ type: 'slip', a: me, b: o, k: 'gunk' }]],
    ['you_slipMarbles', [{ type: 'slip', a: me, b: o, k: 'marbles' }]], ['me_trap', [{ type: 'slip', a: v, b: me, k: 'gunk' }]],
    ['gunked', [{ type: 'gunked', a: v, b: o }]], ['you_gunked', [{ type: 'gunked', a: me, b: o }]], ['me_gunkHit', [{ type: 'gunked', a: v, b: me }]],
    ['taunt', [{ type: 'taunt', a: o }]], ['me_taunt', [{ type: 'taunt', a: me }]],
    ['tauntPunished', [{ type: 'hurt', a: o, b: v }], v], ['me_tauntPunish', [{ type: 'hurt', a: me, b: v }], v], ['you_tauntPunished', [{ type: 'hurt', a: o, b: me }], me],
    ['noodle', [{ type: 'noodleHit', a: o, b: v }]],
    ['ko', [{ type: 'ko', a: o, b: v, k: 'haymaker' }]], ['koCart', [{ type: 'ko', a: o, b: v, k: 'ram' }]], ['koSelf', [{ type: 'ko', a: v, b: v, k: 'fall' }]],
    ['me_ko', [{ type: 'ko', a: me, b: v, k: 'haymaker' }]], ['you_ko', [{ type: 'ko', a: o, b: me, k: 'haymaker' }]], ['you_koSelf', [{ type: 'ko', a: me, b: me, k: 'fall' }]],
    ['you_back', [{ type: 'respawn', a: me }]],
    ['cartSteal', [{ type: 'retagDone', a: o, k: v, n: 5 }]], ['me_cartSteal', [{ type: 'retagDone', a: me, k: v, n: 5 }]], ['you_cartStolen', [{ type: 'retagDone', a: o, k: me, n: 5 }]],
    ['snatch', [{ type: 'snatch', a: o, k: v, n: 0 }]], ['me_snatch', [{ type: 'snatch', a: me, k: v, n: 0 }]], ['you_snatched', [{ type: 'snatch', a: o, k: me, n: 0 }]], // n: the item
    ['raid', [{ type: 'binTake', a: o, k: v }]], ['you_raided', [{ type: 'binTake', a: o, k: me }]],
    ['spill', [{ type: 'spill', n: 4 }]], ['broadside', [{ type: 'broadside' }]],
    ['haul', [{ type: 'score', a: o, b: 5 }]], ['me_haul', [{ type: 'score', a: me, b: 5 }]],
    ['build', [{ type: 'buildDone', a: o, k: 'wall' }]], ['smash', [{ type: 'pieceBreak', s: 'hit' }]], ['ride', [{ type: 'rideEnter', a: o }]], ['jump', [{ type: 'cartJump' }]],
    ['restockAfter', [{ type: 'restock' }]], ['closeAfter', [{ type: 'close', a: 0, b: 1 }]], ['tenSeconds', [{ type: 'count', k: 'end', n: 10 }]],
    ['eliminated', [{ type: 'eliminated', b: v, n: 7 }]], ['you_eliminated', [{ type: 'eliminated', b: me, n: 9 }]],
  ];
}
const PRI3 = new Set(['me_ko', 'you_ko', 'you_koSelf', 'me_cartSteal', 'you_cartStolen', 'tenSeconds', 'you_eliminated']);

function ff(args) { const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...args], { encoding: 'utf8', maxBuffer: 64 << 20 }); return (r.stderr || '') + (r.stdout || ''); }
function ebur(wav) {
  const txt = ff(['-i', wav, '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-']);
  const sum = txt.slice(txt.lastIndexOf('Summary:'));
  const num = (re) => { const m = re.exec(sum); return m ? (m[1] === '-inf' ? -Infinity : +m[1]) : null; };
  return { I: num(/I:\s+(-?[\d.]+|-inf) LUFS/), LRA: num(/LRA:\s+([\d.]+) LU/), TP: num(/Peak:\s+(-?[\d.]+|-inf) dBFS/) };
}
function writeWav(file, data, ch, sr) {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + buf.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(ch, 22); h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 4 * ch, 28); h.writeUInt16LE(4 * ch, 32); h.writeUInt16LE(32, 34);
  h.write('data', 36); h.writeUInt32LE(buf.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, buf]));
}
const q = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))].toFixed(3); };

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, 'serve.mjs'), path.dirname(html), String(port)], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}/${path.basename(html)}`;
  for (let i = 0; i < 50; i++) { const ok = await new Promise(r => http.get(url, res => { res.resume(); r(res.statusCode === 200); }).on('error', () => r(false))); if (ok) break; await sleep(100); }
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const out = { scenes: [], cats: [], errors: [], states: [], dispatchErrors: [] };
  let code = 0;
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('console', m => { if (m.type() === 'error') out.errors.push('error: ' + m.text()); });
    page.on('pageerror', e => out.errors.push('pageerror: ' + e.message));
    const chunks = []; let recStart = null;
    await page.exposeFunction('__voPush', (seq, b64) => { chunks.push([seq, Buffer.from(b64, 'base64')]); });
    await page.exposeFunction('__voStart', (t) => { recStart = t; });
    await page.addInitScript((s) => { try { localStorage.setItem('aisle-riot.settings', s); } catch { /* */ } }, JSON.stringify(settings));
    await page.goto(url);
    await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 120000 });
    await page.evaluate(() => window.__game.audio.unlock());
    await page.waitForFunction(() => { const t = window.__game.audio.__tap && window.__game.audio.__tap(); return !!t && t.ctx.state === 'running'; }, null, { timeout: 20000 });
    await page.waitForFunction(() => window.__vo && window.__vo.bank && window.__vo.bank.bankNames().every(b => window.__vo.stats().banks[b] === 'ready'), null, { timeout: 60000 });
    const sr = await page.evaluate(async (code) => {
      const g = window.__game, tap = g.audio.__tap(), ctx = tap.ctx;
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      const node = new AudioWorkletNode(ctx, 'vo-rec', { numberOfInputs: 3, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit' });
      const sink = ctx.createGain(); sink.gain.value = 0; node.connect(sink); sink.connect(ctx.destination);
      tap.out.connect(node, 0, 0); tap.buses.vox.connect(node, 0, 1); tap.buses.mus.connect(node, 0, 2);
      let seq = 0;
      node.port.onmessage = (e) => {
        if (e.data && e.data.start !== undefined) { window.__voStart(e.data.start); return; }
        const u8 = new Uint8Array(e.data.buffer); let s = '';
        for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
        window.__voPush(seq++, btoa(s));
      };
      // the caption strip as shown, every animation frame
      const caps = []; window.__caps = caps;
      const ducks = []; window.__ducks = ducks; // the mixer's voice ducks (music, crowd, effects, stingers), as they move
      let last = '', lastD = '';
      const look = () => {
        const box = document.querySelector('.caps .cap'), txt = box && box.querySelector('.cap-text');
        if (box && txt) {
          const ws = txt.querySelectorAll('.cw');
          const shown = ws.length ? [...ws].filter(w => !w.classList.contains('cw-off')).length : -1;
          const r = { vis: !box.classList.contains('off'), text: txt.textContent, shown, n: ws.length, who: (box.querySelector('.cap-who') || {}).textContent || '' };
          const k = JSON.stringify(r);
          if (k !== last) { last = k; caps.push({ t: +ctx.currentTime.toFixed(4), ...r }); }
        }
        const d = g.audio.stats().ducks, row = [+d.voMusic.toFixed(3), +d.voCrowd.toFixed(3), +(d.voFx ?? 1).toFixed(3), +(d.voSting ?? d.voMusic).toFixed(3)], kd = row.join(' ');
        if (kd !== lastD) { lastD = kd; ducks.push([+ctx.currentTime.toFixed(4), ...row]); }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
      window.__voStop = () => node.port.postMessage('stop');
      // the end scenes swap the sim's match-end PA string for a test one (a tie with the player)
      const ev0 = g.audio.event.bind(g.audio);
      window.__tlSub = null;
      g.audio.event = (ev, ...rest) => ev0(ev && ev.type === 'pa' && window.__tlSub && /^That is the buzzer!/.test(ev.s || '') ? { ...ev, s: window.__tlSub } : ev, ...rest);
      g.input.requestLock = () => {};
      return ctx.sampleRate;
    }, WORKLET);
    const T = () => page.evaluate(() => window.__game.audio.__tap().ctx.currentTime);
    const log = () => page.evaluate(() => window.__vo.log.slice());
    const vo = () => page.evaluate(() => window.__vo.stats());
    // wait until the director has nothing to say, then a beat
    const idle = async (max = 20, beat = 0.6) => { const t0 = Date.now(); while (Date.now() - t0 < max * 1000) { if (!(await page.evaluate(() => window.__vo.busy()))) break; await sleep(100); } await sleep(beat * 1000); };
    const waitLog = async (pred, max = 10) => { const t0 = Date.now(); while (Date.now() - t0 < max * 1000) { const l = await log(); const hit = l.find(pred); if (hit) return hit; await sleep(80); } return null; };
    // a slow run must not reach the match's final minute or its buzzer before the scenes that call them (the
    // categories alone take 8-10 minutes): until then the clock keeps at least 150 s left (those scenes set it)
    const keepClock = () => page.evaluate(() => { const w = window.__game.w; if (w && w.ms.phase !== 'ended' && w.ms.duration - w.time < 150) w.ms.duration = w.time + 240; });
    const scene = async (name, fn) => {
      if (only && !only.has(name)) return;
      if (!['coldopen', 'finalminute', 'winner', 'restart'].includes(name)) await keepClock();
      const t0 = await T(); const n0 = (await log()).length;
      process.stdout.write(`scene ${name} ... `);
      const note = await fn(t0);
      const t1 = await T();
      out.scenes.push({ name, t0: +t0.toFixed(3), t1: +t1.toFixed(3), note: note ?? null });
      console.log(`${(t1 - t0).toFixed(1)} s`);
      return n0;
    };
    const dispatch = (evs, taunt) => page.evaluate(({ evs, taunt }) => {
      const g = window.__game, r = Math.random;
      if (taunt !== undefined && taunt !== null) g.w.shoppers[taunt].tauntT = 1;
      Math.random = () => 0.01; // chance() always passes, bags in a fixed order
      const errs = [];
      try { for (const e of evs) { try { g.dispatch(e); } catch (x) { errs.push(e.type + ': ' + String(x && x.message || x)); } } } finally { Math.random = r; }
      return errs;
    }, { evs, taunt }).then(errs => { if (errs.length) { out.dispatchErrors.push(...errs); console.log('\n  dispatch error: ' + errs.join('; ')); } });

    // ---------- scenes ----------
    await scene('coldopen', async () => {
      await page.evaluate(() => { const g = window.__game; g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); g.autopilot(true); });
      const horn = await waitLog(e => e.ev === 'scheduled' && e.line && e.line.startsWith('pa.'), 25);
      if (horn) { while ((await T()) < horn.end + 1.0) await sleep(100); }
      return horn ? horn.line : 'no horn PA';
    });
    if (only && !only.has('coldopen')) {
      // the other scenes need a match in play: start one and let the cold open go by
      await page.evaluate(() => { const g = window.__game; g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); g.autopilot(true); });
      await page.waitForFunction(() => window.__game.w && window.__game.w.ms.phase === 'play', null, { timeout: 30000 });
      await sleep(3000);
    }
    const me = await page.evaluate(() => window.__game.me);
    // a host line playing from about now on: a set piece is offered so there is one (a filler that wins the slot
    // instead counts too; play-by-play could be held back by the commentary's own spacing)
    const hostLine = async (min = 1.5) => {
      const t = await T();
      await dispatch([{ type: 'ko', a: 3, b: me, k: 'haymaker' }]);
      return waitLog(e => e.ev === 'scheduled' && e.line && e.line.startsWith('host.') && e.end > e.start + min && e.end > t + 1 && e.start > t - 3, 5);
    };
    await scene('categories', async (t0) => {
      // the store's own restock warnings come at fixed times; the commentary holds small talk around them, so each
      // category gets up to three tries
      let lastOffer = -10;
      for (const [key, evs, taunt] of categories(me)) {
        let got = null, tries = 0;
        while (!got && tries < 3) {
          tries++;
          await keepClock();
          await idle(20, 0.5);
          const gap = PRI3.has(key) ? 1.3 : key.startsWith('me_') || key.startsWith('you_') || ['breakBat', 'breakNoodle', 'eliminated'].includes(key) ? 4.3 : 5.6;
          // the host keeps that gap after any line, the match's own included, and a reaction that cannot start within
          // 1.5 s is dropped: wait for the gap after the last host line of all
          const lastHost = async () => { const l = await log(); for (let i = l.length - 1; i >= 0; i--) if (l[i].ev === 'offered' && /^host\./.test(l[i].line || '')) return l[i].t; return -1e9; };
          while ((await T()) - Math.max(lastOffer, await lastHost()) < gap) await sleep(100);
          const n0 = (await log()).length, t = await T();
          await dispatch(evs, taunt);
          got = await waitLog((e, i) => i >= n0 - 5 && e.t >= t - 0.01 && (e.ev === 'offered' || e.ev === 'unvoiced') && e.line && (e.line.startsWith(`host.${key}.`)), 2.5);
          if (got) lastOffer = got.t;
        }
        // the match's own event can get there first, and the host never repeats a gag within 14 s: a line of this
        // category offered earlier in the scene counts too
        let early = false;
        if (!got) { got = (await log()).find(e => e.t >= t0 && e.ev === 'offered' && e.line && e.line.startsWith(`host.${key}.`)) || null; early = !!got; }
        const after = got ? await waitLog(e => e.t >= got.t && e.line === got.line && ['scheduled', 'caption-only', 'dropped-stale', 'dropped-busy', 'replaced'].includes(e.ev), 4) : null;
        out.cats.push({ key, tries, line: got ? got.line : null, early, result: after ? after.ev : got ? got.ev : 'not offered' });
      }
      // a quiet stretch: the sponsors, a disclaimer or an aside
      const t = await T();
      const fill = await waitLog(e => e.t > t && e.ev === 'offered' && /^host\.(sponsor|disclaimer|aside)\./.test(e.line || ''), 32);
      const fillAfter = fill ? await waitLog(e => e.t >= fill.t && e.line === fill.line && ['scheduled', 'caption-only', 'dropped-stale', 'dropped-busy', 'replaced'].includes(e.ev), 4) : null;
      out.cats.push({ key: 'filler', tries: 1, line: fill ? fill.line : null, result: fillAfter ? fillAfter.ev : fill ? 'offered' : 'not offered' });
    });
    await scene('ko', async () => {
      await idle(20, 1.5);
      const n0 = (await log()).length;
      await dispatch([{ type: 'ko', a: 3, b: me, k: 'haymaker' }]);
      const s = await waitLog((e, i) => i >= n0 && e.ev === 'scheduled' && /^host\.you_ko\./.test(e.line || ''), 6);
      if (s) while ((await T()) < s.end + 1.2) await sleep(100);
      return s ? s.line : 'no KO call';
    });
    await scene('pause', async () => {
      await idle(20, 1.0);
      // a set piece paused 1 s in: held, then resumed from the word it was on
      let n0 = (await log()).length;
      await dispatch([{ type: 'ko', a: me, b: 5, k: 'haymaker' }]);
      const s = await waitLog((e, i) => i >= n0 && e.ev === 'scheduled' && /^host\.me_ko\./.test(e.line || ''), 6);
      if (!s) return 'no set piece';
      while ((await T()) < s.start + 1.0) await sleep(30);
      await page.evaluate(() => window.__game.pause());
      await sleep(2500);
      await page.evaluate(() => window.__game.resume());
      const r = await waitLog((e, i) => i >= n0 && e.ev === 'scheduled' && e.line === s.line && e.t > s.t, 4);
      if (r) while ((await T()) < r.end + 1.0) await sleep(100);
      // play-by-play paused mid-line: dropped, not resumed
      await idle(20, 5.6);
      n0 = (await log()).length;
      await dispatch([{ type: 'tackleMiss', a: 3 }]);
      const p = await waitLog((e, i) => i >= n0 && e.ev === 'scheduled' && e.line && e.line.startsWith('host.'), 4);
      if (p) {
        while ((await T()) < p.start + 0.8) await sleep(30);
        await page.evaluate(() => window.__game.pause());
        await sleep(1500);
        await page.evaluate(() => window.__game.resume());
        await sleep(2000);
      }
      // a PA line paused while its chime rings: after the pause it chimes again, then speaks
      await idle(20, 1.0);
      n0 = (await log()).length;
      await dispatch([{ type: 'pa', s: 'Cleanup in Wheels. One display bin, slightly used. Gary, we are sorry.', k: 'host' }]);
      const ch = await waitLog((e, i) => i >= n0 && e.ev === 'chime' && e.line && e.line.startsWith('pa.'), 4);
      let paChime = null;
      if (ch) {
        while ((await T()) < ch.start + 0.35) await sleep(20);
        await page.evaluate(() => window.__game.pause());
        await sleep(2000);
        const tr = await T();
        await page.evaluate(() => window.__game.resume());
        const ch2 = await waitLog((e, i) => i >= n0 && e.ev === 'chime' && e.line === ch.line && e.t >= tr - 0.05, 4);
        const sp = await waitLog((e, i) => i >= n0 && e.ev === 'scheduled' && e.line === ch.line && e.t >= tr - 0.05, 6);
        if (sp) while ((await T()) < sp.end + 0.8) await sleep(100);
        paChime = { line: ch.line, paused: !!(await waitLog((e, i) => i >= n0 && e.ev === 'paused-chime', 1)), chimedAgain: !!ch2, voiceAfterChime: ch2 && sp ? +(sp.start - ch2.end).toFixed(3) : null };
        if (!ch2 || !sp || sp.start < ch2.end - 0.01) out.errors.push('pause scene: a PA line paused in its chime did not chime again before speaking: ' + JSON.stringify(paChime));
      }
      return { set: s.line, resumed: !!r, pbp: p ? p.line : null, paChime };
    });
    await scene('setting', async () => {
      await idle(20, 1.5);
      const p = await hostLine(1.4);
      if (!p) return 'no line';
      while ((await T()) < p.start + 0.8) await sleep(30);
      await page.evaluate(() => { const g = window.__game; g.settings.announcer = false; g.host.applySettings(); });
      await sleep(6500);
      await dispatch([{ type: 'guardBreak', a: 5, b: 7 }]); // with the voices off: a plain caption, no voice
      await sleep(4000);
      await page.evaluate(() => { const g = window.__game; g.settings.announcer = true; g.host.applySettings(); });
      await sleep(1000);
      return p.line;
    });
    await scene('pa', async () => {
      const lines = [
        ['Games and Plush close in thirty seconds. Follow the arrows. Walk, do not... no, run.', 'closure'],
        ['Cleanup in Wheels. One display bin, slightly used. Gary, we are sorry.', 'host'],
        ['8 shoppers remain. The gunk tank is filling up.', 'host'], // (the sim calls 12, 8, 5, 4, 3 and 2)
        ['One minute left! You lead with 31. Everyone else knows where that cart is.', 'host'],
      ];
      for (const [s, k] of lines) {
        await idle(20, 0.8);
        const n0 = (await log()).length;
        await dispatch([{ type: 'pa', s, k }]);
        const e = await waitLog((x, i) => i >= n0 && x.ev === 'scheduled' && x.line && x.line.startsWith('pa.'), 6);
        if (e) while ((await T()) < e.end + 0.8) await sleep(100);
      }
      // the PA cuts in on the host: a host line long enough to still be talking when the chime ends, and a PA
      // announcement 0.8 s into it (KO calls rotate, so a short one is followed by another try)
      let h = null;
      for (let i = 0; i < 4 && !h; i++) { await idle(20, 1.5); h = await hostLine(2.6); }
      if (h) {
        while ((await T()) < h.start + 0.8) await sleep(30);
        const tp = await T();
        await dispatch([{ type: 'pa', s: 'Restock in fifteen seconds, Demo Court feature display. Elbows are discouraged. Not banned.', k: 'host' }]);
        const e = await waitLog(x => x.t >= tp - 0.01 && x.ev === 'scheduled' && x.line && x.line.startsWith('pa.'), 6);
        if (e) while ((await T()) < e.end + 0.8) await sleep(100);
      }
      // a set piece queued behind a PA line starts inside the PA's duck hold: the host's depth from its first word
      await idle(20, 1.0);
      const n1 = (await log()).length;
      await dispatch([{ type: 'pa', s: 'Cleanup in Party. One dollhouse, slightly used. No refunds.', k: 'host' }]);
      const pe = await waitLog((x, i) => i >= n1 && x.ev === 'scheduled' && x.line && x.line.startsWith('pa.'), 6);
      let after = null;
      if (pe) {
        while ((await T()) < pe.end - 1.2) await sleep(30); // (a set piece waits 5 s at most)
        await dispatch([{ type: 'ko', a: me, b: 6, k: 'haymaker' }]);
        const he = await waitLog((x, i) => i >= n1 && x.ev === 'scheduled' && x.src === 'host' && x.start >= pe.end, 10);
        if (he) { while ((await T()) < he.end + 0.8) await sleep(100); after = he.line; }
      }
      return { cutIn: h ? h.line : null, afterPa: after };
    });
    await scene('finalminute', async () => {
      await idle(20, 1.0);
      // a long run can reach the match's own last minute first (the sim calls it once): report that call
      const left = await page.evaluate(() => { const w = window.__game.w; return w.ms.duration - w.time; });
      if (left < 60) {
        const prev = (await log()).find(x => x.ev === 'scheduled' && /^pa\.oneMinute\./.test(x.line || ''));
        return prev ? `called earlier by the match at ${prev.start}: ${prev.line}` : 'the match is past its one-minute mark, no call seen';
      }
      const n0 = (await log()).length;
      await page.evaluate(() => { const w = window.__game.w; w.ms.duration = w.time + 60.4; });
      const e = await waitLog((x, i) => i >= n0 && x.ev === 'scheduled' && /^pa\.oneMinute\./.test(x.line || ''), 8);
      if (e) while ((await T()) < e.end + 2.0) await sleep(100);
      return e ? e.line : 'no final-minute call';
    });
    await scene('winner', async () => {
      await idle(20, 1.0);
      if (await page.evaluate(() => window.__game.w.ms.phase === 'ended')) { out.errors.push('winner scene: the match had already ended'); return 'the match had already ended'; }
      const n0 = (await log()).length;
      await page.evaluate(() => { const w = window.__game.w; w.ms.duration = w.time + 0.6; });
      const e = await waitLog((x, i) => i >= n0 && x.ev === 'scheduled' && /^pa\.end\./.test(x.line || ''), 10);
      const t0 = Date.now();
      while (Date.now() - t0 < 15000 && (await page.evaluate(() => window.__game.state)) !== 'results') await sleep(50);
      const tr = await T();
      out.states.push({ state: 'results', t: +tr.toFixed(3) });
      await sleep(6000);
      return { line: e ? e.line : null, end: e ? e.end : null, results: +tr.toFixed(3) };
    });
    // a match-end call in a new match: `force` ends it (in the page); the call, the results and 6 s after them
    const endScene = (name, mode, force, sub = null) => scene(name, async () => {
      await page.evaluate((mode) => { const g = window.__game; g.startMatch({ mode, minutes: 10, difficulty: 1 }); g.autopilot(true); }, mode);
      await page.waitForFunction(() => window.__game.w && window.__game.w.ms.phase === 'play', null, { timeout: 30000 });
      await idle(25, 1.0);
      const n0 = (await log()).length;
      await page.evaluate((sub) => { window.__tlSub = sub; }, sub);
      await force();
      const e = await waitLog((x, i) => i >= n0 && x.ev === 'scheduled' && /^pa\.end\./.test(x.line || ''), 10);
      const t0 = Date.now();
      while (Date.now() - t0 < 15000 && (await page.evaluate(() => window.__game.state)) !== 'results') await sleep(50);
      const tr = await T();
      out.states.push({ state: 'results', t: +tr.toFixed(3), scene: name });
      await sleep(6000);
      await page.evaluate(() => { window.__tlSub = null; });
      return { line: e ? e.line : null, end: e ? e.end : null, results: +tr.toFixed(3), text: e ? e.text : null };
    });
    await endScene('tie', 'toyrun', () => page.evaluate(() => { const w = window.__game.w; w.ms.duration = w.time + 0.6; }),
      'That is the buzzer! You and Koji share first place with 23. Split the prize nicely.');
    // LSS: everyone but one CPU shopper out on the next tick (the sim's own finishing order and end call)
    const outNext = (keep) => page.evaluate((keep) => {
      const w = window.__game.w, alive = w.shoppers.filter(s => s.state !== 'out');
      const stay = alive.filter(s => s.id !== window.__game.me).slice(0, keep);
      for (const s of alive) if (!stay.includes(s)) { s.state = 'out'; s.outAt = w.tick + 1; }
      return stay.map(s => s.name);
    }, keep);
    await endScene('lss', 'lss', () => outNext(1));
    await endScene('lsstie', 'lss', async () => { await outNext(3); await sleep(1500); await outNext(0); });
    await scene('restart', async () => {
      // a new match, restarted 1.5 s into the open line, then quit to the title 1.5 s into the next open line
      let n0 = (await log()).length;
      await page.evaluate(() => { const g = window.__game; g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); });
      let s = await waitLog((e, i) => i >= n0 && e.ev === 'scheduled' && /^host\.open\./.test(e.line || ''), 8);
      if (s) while ((await T()) < s.start + 1.5) await sleep(30);
      const tRestart = await T();
      n0 = (await log()).length;
      await page.evaluate(() => { const g = window.__game; g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); });
      s = await waitLog((e, i) => i >= n0 && e.ev === 'scheduled' && /^host\.open\./.test(e.line || ''), 8);
      if (s) while ((await T()) < s.start + 1.5) await sleep(30);
      const tQuit = await T();
      await page.evaluate(() => window.__game.toTitle());
      await sleep(3000);
      out.states.push({ state: 'restart', t: +tRestart.toFixed(3) }, { state: 'quit', t: +tQuit.toFixed(3) });
      return { tRestart: +tRestart.toFixed(3), tQuit: +tQuit.toFixed(3) };
    });

    out.stats = await vo();
    out.caps = await page.evaluate(() => window.__caps.slice());
    out.ducks = await page.evaluate(() => window.__ducks.slice());
    out.log = await log();
    await page.evaluate(() => window.__voStop());
    await sleep(500);
    // ---------- the recording ----------
    chunks.sort((a, b) => a[0] - b[0]);
    const all = Buffer.concat(chunks.map(c => c[1]));
    const rec = new Float32Array(all.buffer, all.byteOffset, all.byteLength / 4);
    const frames = rec.length / 4;
    out.rec = { sr, start: recStart, seconds: +(frames / sr).toFixed(2) };
    const idx = (t) => Math.max(0, Math.min(frames, Math.round((t - recStart) * sr)));
    const slice = (t0, t1, chans) => { const a = idx(t0), b = idx(t1), o = new Float32Array((b - a) * chans.length); for (let i = a; i < b; i++) chans.forEach((c, k) => { o[(i - a) * chans.length + k] = rec[i * 4 + c]; }); return o; };
    const env = (t0, t1, c, win = 0.01) => { const a = idx(t0), b = idx(t1), h = Math.round(win * sr), e = []; for (let i = a; i + h <= b; i += h) { let s = 0; for (let j = i; j < i + h; j++) s += rec[j * 4 + c] ** 2; e.push(10 * Math.log10(s / h + 1e-12)); } return e; };
    const rms = (t0, t1, c) => { const a = idx(t0), b = idx(t1); let s = 0; for (let i = a; i < b; i++) s += rec[i * 4 + c] ** 2; return 10 * Math.log10(s / Math.max(1, b - a) + 1e-12); };

    // ---------- checks ----------
    const L = out.log, sched = [];
    for (let i = 0; i < L.length; i++) {
      const e = L[i];
      if (e.ev !== 'scheduled') continue;
      // its effective end: the first cut / pause / scene after it, else its planned end
      let end = e.end;
      for (let j = i + 1; j < L.length; j++) {
        const x = L[j];
        if (x.ev === 'scene' && x.t < end) { end = x.t + 0.1; break; }
        if (x.line === e.line && /^(cut|paused)/.test(x.ev) && x.end !== undefined && x.end < end) { end = x.end; break; }
        if (x.line === e.line && (x.ev === 'ended' || x.ev === 'scheduled')) break;
      }
      sched.push({ line: e.line, src: e.src, start: e.start, end, planned: e.end, words: e.words || [], parts: e.parts || [], text: e.text });
    }
    const overlaps = [];
    for (let i = 1; i < sched.length; i++) for (let j = 0; j < i; j++) if (sched[i].start < sched[j].end - 0.02 && sched[j].start < sched[i].end - 0.02) overlaps.push([sched[j].line, sched[i].line, +(sched[j].end - sched[i].start).toFixed(3)]);
    // caption sync: the line's text on the strip, then its words revealed one by one
    const caps = out.caps, capLag = [], wordLag = [], noCap = [], unspoken = [], shownUnspoken = [];
    for (const s of sched) {
      const words = s.words.map(w => w[0]).join(' ');
      // stopped before its first word (the PA or the buzzer call took over): it must never reach the strip
      if (s.end <= s.start) {
        unspoken.push(s.line);
        if (caps.some(c => c.vis && c.text === words && c.t >= s.end - 1.5 && c.t <= s.start + 1)) shownUnspoken.push(s.line);
        continue;
      }
      const c0 = caps.find(c => c.t >= s.start - 0.25 && c.t <= s.end + 0.5 && c.vis && c.text === words);
      if (!c0) { noCap.push(s.line); continue; }
      capLag.push(c0.t - s.start);
      s.words.forEach((w, k) => {
        if (w[1] >= s.end - 0.01) return; // never spoken (cut)
        const c = caps.find(x => x.t >= c0.t && x.text === words && x.shown >= k + 1);
        if (c) wordLag.push(c.t - Math.max(w[1], s.start));
      });
    }
    // orphans: after a restart / quit / the results, nothing on the voice bus and no caption up
    const orph = [];
    for (const st of out.states) {
      if (st.state === 'results') continue;
      // from the engine's stopAll() (the director's 'scene' entry) plus its fade, to the next line or 2.5 s
      const sc = L.find(e => e.ev === 'scene' && e.t >= st.t - 0.05), t0 = (sc ? sc.t : st.t) + 0.35;
      const next = sched.find(s => s.start > st.t + 0.05);
      const t1 = Math.min(t0 + 2.25, next ? next.start - 0.05 : Infinity);
      const v = rms(t0, t1, 2);
      const capUp = caps.filter(c => c.t > st.t + 0.5 && c.t < t1 && c.vis && c.n > 0).length;
      orph.push({ at: st.state, voxDb: +v.toFixed(1), captionsAfter: capUp });
    }
    // a host line that starts inside a PA line's duck hold (0.45 s): the host's depth (music 0.63, effects 1) from its
    // first word, not the PA's (0.45 / 0.63)
    const hostAfterPa = [];
    for (const s of sched) {
      if (s.src !== 'host' || s.end - s.start < 1.0) continue;
      const pa = sched.filter(x => x.src === 'pa' && x.end <= s.start + 0.01 && s.start - x.end <= 0.45 && x.end > x.start).pop();
      if (!pa) continue;
      const d = out.ducks.filter(x => x[0] >= s.start + 0.5 && x[0] <= s.end);
      const before = out.ducks.filter(x => x[0] < s.start + 0.5).pop();
      const rows = before ? [before, ...d] : d;
      hostAfterPa.push({ line: s.line, after: pa.line, gap: +(s.start - pa.end).toFixed(3), musicMin: rows.length ? Math.min(...rows.map(x => x[1])) : null, fxMin: rows.length ? Math.min(...rows.map(x => x[3])) : null });
    }
    // the match-end calls and the results: each results screen against the end call before it
    const ends = out.states.filter(s => s.state === 'results').map(r => {
      const c = sched.filter(s => /^pa\.end\./.test(s.line) && s.start < r.t + 0.5).pop();
      if (!c) return { scene: r.scene ?? 'winner', line: null };
      const q = L.find(e => (e.ev === 'cue-buzzer' || e.ev === 'chime' || e.ev === 'chime-shared') && e.line === c.line && e.start <= c.start + 0.01 && e.start > c.start - 3);
      const nextSc = L.find(e => e.ev === 'scene' && e.t > r.t);
      return { scene: r.scene ?? 'winner', line: c.line, text: c.text, cue: q ? q.ev : null, voiceIn: q ? +(c.start - q.start).toFixed(2) : null, endAfterCue: q ? +(c.end - q.start).toFixed(2) : null,
        resultsAfterCue: q ? +(r.t - q.start).toFixed(2) : null, underResults: +Math.max(0, c.end - r.t).toFixed(2),
        startedAfterResults: sched.filter(s => s.start > r.t + 0.05 && (!nextSc || s.start < nextSc.t)).map(s => s.line) };
    });
    const win = sched.find(s => /^pa\.end\./.test(s.line));
    const res = out.states.find(s => s.state === 'results');
    // the buzzer: the end call's chime or buzzer cue (vo/director.ts), and what starts after the results are up
    const cue = win ? L.find(e => (e.ev === 'cue-buzzer' || e.ev === 'chime' || e.ev === 'chime-shared') && e.line === win.line) : null;
    const nextScene = res ? L.find(e => e.ev === 'scene' && e.t > res.t) : null;
    const afterResults = res ? sched.filter(s => s.start > res.t + 0.05 && (!nextScene || s.start < nextScene.t)).map(s => s.line) : [];
    // joins inside spliced lines, on the voice bus: the silence between the parts and the level step
    const joins = [];
    for (const s of sched) {
      if (s.parts.length < 2 || s.end < s.planned - 0.01) continue;
      for (let k = 0; k + 1 < s.parts.length; k++) {
        const a = s.parts[k], b = s.parts[k + 1], j0 = a[1] + a[2], j1 = b[1];
        const e = env(j0 - 0.6, j1 + 0.6, 2), top = Math.max(...env(s.start, s.end, 2));
        const thr = top - 35;
        let i0 = Math.round(0.6 / 0.01), i1 = i0 + Math.round((j1 - j0) / 0.01);
        while (i0 > 0 && e[i0] < thr) i0--; while (i1 < e.length - 1 && e[i1] < thr) i1++;
        const pre = rms(j0 - 0.6 + i0 * 0.01 - 0.15, j0 - 0.6 + i0 * 0.01, 2), post = rms(j0 - 0.6 + i1 * 0.01, j0 - 0.6 + i1 * 0.01 + 0.15, 2);
        joins.push({ line: s.line, from: a[0], to: b[0], gap: +((i1 - i0) * 0.01).toFixed(2), planned: +(j1 - j0).toFixed(3), levelStepDb: +(post - pre).toFixed(1) });
      }
    }
    // per scene: loudness of the master, ducking of the music under the voice
    for (const sc of out.scenes) {
      const m = slice(sc.t0, sc.t1, [0, 1]), v = slice(sc.t0, sc.t1, [2]);
      const f = path.join(outDir, `${sc.name}.wav`), fv = path.join(outDir, `${sc.name}-vox.wav`);
      writeWav(f, m, 2, sr); writeWav(fv, v, 1, sr);
      sc.loud = ebur(f);
      const lines = sched.filter(s => s.start >= sc.t0 && s.start < sc.t1);
      sc.lines = lines.map(s => s.line);
      sc.duck = lines.map(s => {
        const d = out.ducks.filter(x => x[0] >= s.start && x[0] <= s.end), lo = (k) => d.length ? Math.min(...d.map(x => x[k])) : null;
        const db = (g) => (g === null ? null : +(20 * Math.log10(Math.max(1e-6, g))).toFixed(1));
        return { line: s.line, musicDuckDb: db(lo(1)), crowdDuckDb: db(lo(2)), fxDuckDb: db(lo(3)), stingDuckDb: db(lo(4)), voxRmsDb: +rms(s.start, s.end, 2).toFixed(1), musicBusDb: +rms(s.start, s.end, 3).toFixed(1) };
      });
    }
    out.checks = {
      scheduled: sched.length, overlaps,
      captionAppearLag: { median: q(capLag, 0.5), p95: q(capLag, 0.95), max: q(capLag, 1), n: capLag.length }, linesWithoutCaption: noCap, unspoken, shownUnspoken,
      wordRevealLag: { median: q(wordLag, 0.5), p95: q(wordLag, 0.95), max: q(wordLag, 1), min: q(wordLag, 0), n: wordLag.length },
      hostAfterPa, orphans: orph, ends, winner: win ? { line: win.line, end: win.end, results: res ? res.t : null, gapToResults: res ? +(res.t - win.end).toFixed(2) : null,
        resultsAfterBuzzer: res && cue ? +(res.t - cue.start).toFixed(2) : null, underResults: res ? +Math.max(0, win.end - res.t).toFixed(2) : null, startedAfterResults: afterResults } : null,
      joins: { n: joins.length, gapMedian: q(joins.map(j => j.gap), 0.5), gapMax: q(joins.map(j => j.gap), 1), levelStepAbsMedianDb: q(joins.map(j => Math.abs(j.levelStepDb)), 0.5), levelStepAbsP90Db: q(joins.map(j => Math.abs(j.levelStepDb)), 0.9) },
      categories: { n: out.cats.length, voiced: out.cats.filter(c => c.result === 'scheduled').length, missing: out.cats.filter(c => c.result !== 'scheduled').map(c => `${c.key}:${c.result}`) },
      errors: out.errors,
    };
    out.joins = joins;
    fs.writeFileSync(path.join(outDir, 'timeline.json'), JSON.stringify(out, null, 1));
    console.log(JSON.stringify(out.checks, null, 1));
    console.log(JSON.stringify(out.scenes.map(s => ({ name: s.name, loud: s.loud, duck: s.duck })), null, 1));
    console.log(JSON.stringify(out.stats));
    const w = out.checks.winner;
    if (overlaps.length || noCap.length || shownUnspoken.length || out.errors.length || orph.some(o => o.voxDb > -60 || o.captionsAfter)) code = 1;
    if (hostAfterPa.some(h => h.musicMin !== null && (h.musicMin < 0.6 || h.fxMin < 0.97))) code = 1;
    if (w && ((w.resultsAfterBuzzer !== null && w.resultsAfterBuzzer > 6.5) || w.startedAfterResults.length)) code = 1;
    // every end call over within 5 s of its cue (the buzzer, or the chime: both are at the match end), nothing under the results
    if (ends.some(x => !x.line || (x.endAfterCue !== null && x.endAfterCue > 5.05) || x.underResults > 0 || x.startedAfterResults.length)) code = 1;
  } catch (e) { console.error(e); code = 1; } finally {
    await browser.close();
    srv.kill();
  }
  process.exit(code);
})();

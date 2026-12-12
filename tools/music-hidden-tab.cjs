// Music in a really hidden tab. tools/music-passes.cjs's hidden scenarios simulate visibility (Playwright keeps every
// page focused and visible: document.hidden stays false whatever comes to the front), so they do not see the browser's
// background policy. This drives a plain Chromium over the DevTools protocol instead: the game runs in one tab and a
// second tab is opened in front of it, which gives the game's tab the browser's own visibilitychange, no animation
// frames and Chromium's own timer policy for background tabs. (Adapted from the wave 5 review's hidden_raw.cjs.)
//
// A Toy Run on autopilot (5 minutes by default: the final minute is asked for 90 s ahead and held across the next
// bed switch):
//   --when hold    2 s after the final-minute hold engages, the tab goes to the background for --away seconds
//   --when final   right after the final has decoded (more than 30 s before the final minute), the same
// then the tab comes back, the match resumes and plays to its end. Polled every 500 ms over the protocol (it answers
// in a hidden tab): pass, decoded cues, the hold, the held due time, document.hidden, animation frames, Music.tick()
// calls (how the engine's 25 ms clock fares in the background), and the level on the master and the bed bus.
//
// It exits 1 when a check fails:
//   hidden     the tab really was hidden (document.hidden) and the match paused, for the time asked
//   held       the final minute's due time is held on every poll while hidden, and stays where it was (within 1 s)
//   alternate  every pass before the final minute is on the other bed (a bed loops on only into the final minute, at
//              most FINAL_LEAD before it)
//   final      the final is decoded before the final minute, which starts with the sim's (within 1.5 s); never both
//              beds and the final decoded at once
//   console    no errors
// --mute 1 runs the browser with --mute-audio. A hidden tab that makes no sound is throttled much harder (Chromium
// slows its timers to about one a second and then stops them for long stretches), so the pass engine stalls and
// switches due meanwhile are missed. Nothing is audible in that case, so `held` and `alternate` are reported and not
// failed there; the run still fails unless the match recovers (the final decodes and the final minute starts on time).
//
//   NODE_PATH=./node_modules node tools/music-hidden-tab.cjs [html=out/dev.html] [outDir=out/music-hidden-tab]
//       [--when hold|final] [--away 120] [--minutes 5] [--mute 0|1] [--port 8866] [--dbg 8867] [--label run]
//       [--settings '{"quality":"low"}'] [--profile <dir>]
// Needs a --dev build (window.__game) and Node 22 or later (WebSocket). The browser profile is a new folder under the
// output folder unless --profile names one; it is deleted at the end.
const { chromium } = require('playwright'); // only for the path of its Chromium
const { spawn } = require('child_process');
const { startServer } = require('./music-serve.cjs');
const path = require('path');
const fs = require('fs');
const http = require('http');

const argv = process.argv.slice(2);
const flag = (name, def) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : def; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !(argv[i - 1] ?? '').startsWith('--'));
const html = path.resolve(pos[0] ?? 'out/dev.html');
const outDir = path.resolve(pos[1] ?? 'out/music-hidden-tab');
const when = flag('when', 'hold'), away = +flag('away', 120), minutes = +flag('minutes', 5), mute = flag('mute', '0') === '1';
const port = +flag('port', 8866), dbg = +flag('dbg', 8867), label = flag('label', 'run');
const profile = path.resolve(flag('profile', path.join(outDir, `${label}-profile`)));
const settings = { version: 5, announcer: false, ...JSON.parse(flag('settings', '{}')) };
const FINAL_LEAD = 25; // music.ts: the most a bed loops on into the final minute
if (!['hold', 'final'].includes(when)) { console.error('bad --when'); process.exit(2); }
if (typeof WebSocket === 'undefined') { console.error('needs Node 22 or later (WebSocket)'); process.exit(2); }
// the hold engages only when the pass playing at the ask (150 s before the end) hands over at least FINAL_LEAD before
// the final minute (music.ts, holdFinal): passes are 90 s
if (when === 'hold') {
  const ask = minutes * 60 - 150, due = minutes * 60 - 60, passEnd = (Math.floor(Math.max(0, ask) / 90) + 1) * 90;
  if (ask < 0 || passEnd > due - FINAL_LEAD) { console.error(`--when hold cannot arm in a ${minutes}-minute Toy Run (no switch is due ${FINAL_LEAD} s before its final minute after the ask): use 3, 5, 6 or 8 minutes`); process.exit(2); }
}
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const get = (method, p) => new Promise((res, rej) => { const r = http.request({ host: '127.0.0.1', port: dbg, path: p, method }, (m) => { let b = ''; m.on('data', d => { b += d; }); m.on('end', () => res(b)); }); r.on('error', rej); r.end(); });

let srvGone = () => null; // set once the static server is up: why it is gone, if it is
(async () => {
  const rel = path.basename(html), url = `http://127.0.0.1:${port}/${rel}`;
  const srv = await startServer(path.dirname(html), port); srvGone = srv.gone;
  fs.rmSync(profile, { recursive: true, force: true });
  const chrome = spawn(chromium.executablePath(), [`--remote-debugging-port=${dbg}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--window-size=700,520', '--window-position=20,20',
    '--disable-features=CalculateNativeWinOcclusion', '--disable-extensions', '--disable-component-update', '--disable-sync', ...(mute ? ['--mute-audio'] : []), 'about:blank'], { stdio: 'ignore' });
  const stopAll = () => { try { chrome.kill(); } catch { /* gone */ } try { srv.kill(); } catch { /* gone */ } };
  process.on('exit', stopAll);
  if (!await new Promise(r => http.get(url, res => { res.resume(); r(res.statusCode === 200); }).on('error', () => r(false)))) throw new Error(`the static server on port ${port} does not serve ${rel}`);
  let list = null;
  for (let i = 0; i < 100 && !list; i++) { await sleep(200); try { list = JSON.parse(await get('GET', '/json/list')); } catch { /* not up yet */ } }
  if (!list) throw new Error('the browser did not open its DevTools port');
  const tgt = list.find(t => t.type === 'page');
  const ws = new WebSocket(tgt.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const waiting = new Map(), consoleLog = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') consoleLog.push('pageerror: ' + String((m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description) || m.params.exceptionDetails.text).slice(0, 200));
    else if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) consoleLog.push(m.params.type + ': ' + m.params.args.map(a => a.value || a.description || '').join(' ').slice(0, 200));
  };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => {
    const m = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (m.error || (m.result && m.result.exceptionDetails)) throw new Error(JSON.stringify(m.error || m.result.exceptionDetails).slice(0, 400));
    return m.result.result.value;
  };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('aisle-riot.settings', ${JSON.stringify(JSON.stringify(settings))}); } catch (e) {}` });
  await send('Page.navigate', { url });
  for (let i = 0; i < 600; i++) { await sleep(200); if (await ev(`!!(window.__game && window.__game.state === 'title')`).catch(() => false)) break; }
  await ev(`window.__game.audio.unlock(), 1`);
  for (let i = 0; i < 100; i++) { await sleep(200); if (await ev(`(() => { const t = window.__game.audio.__tap && window.__game.audio.__tap(); return !!t && !!t.mus && t.ctx.state === 'running'; })()`)) break; }
  // counters in the page: animation frames, Music.tick() calls and the gaps between them, visibility changes, levels
  await ev(`(() => { const tap = window.__game.audio.__tap(), mus = tap.mus, ctx = tap.ctx;
    const H = window.__ht = { frames: 0, ticks: 0, vis: [], an: ctx.createAnalyser(), bed: ctx.createAnalyser(), gaps: [], lastTick: 0, buf: new Float32Array(2048) };
    H.an.fftSize = 2048; tap.out.connect(H.an); H.bed.fftSize = 2048; mus.bedBus.connect(H.bed);
    const raf = () => { H.frames++; requestAnimationFrame(raf); }; requestAnimationFrame(raf);
    const tick = mus.tick.bind(mus);
    mus.tick = (n) => { H.ticks++; const t = performance.now(); if (H.lastTick && t - H.lastTick > 400) H.gaps.push([+ctx.currentTime.toFixed(2), Math.round(t - H.lastTick)]); H.lastTick = t; return tick(n); };
    document.addEventListener('visibilitychange', () => H.vis.push([+ctx.currentTime.toFixed(2), document.visibilityState]));
    H.level = (an) => { an.getFloatTimeDomainData(H.buf); let s = 0; for (const v of H.buf) s += v * v; return 10 * Math.log10(s / H.buf.length + 1e-12); };
    return 1; })()`);
  const snap = () => ev(`(() => { const g = window.__game, st = g.audio.stats(), tap = g.audio.__tap(), m = tap.mus, w = g.w, H = window.__ht, left = w.ms.duration - w.time;
    return { t: +tap.ctx.currentTime.toFixed(2), state: g.state, phase: w.ms.phase, toFinal: +(left - 60).toFixed(1), pass: st.pass, music: st.music, cues: st.cues, mb: +(st.sfxMB + st.musicMB).toFixed(1),
      hold: !!m.finalWait, dueHeld: !!m.dueHeld, dueIn: Number.isFinite(m.finalDue) ? +((m.dueHeld ? m.dueLeft : m.finalDue - tap.ctx.currentTime)).toFixed(1) : null,
      finalAsked: !!m.finalAsked, paused: !!g.paused, hidden: document.hidden, frames: H.frames, ticks: H.ticks, master: +H.level(H.an).toFixed(1), bed: +H.level(H.bed).toFixed(1), ctx: tap.ctx.state }; })()`);
  console.log(`a ${minutes}-minute Toy Run from ${rel}, hidden ${away} s ${when === 'hold' ? '2 s after the final-minute hold engages' : 'right after the final has decoded'}, ${mute ? 'browser muted (an inaudible tab)' : 'audible'}, settings ${JSON.stringify(settings)}`);
  await ev(`(() => { const g = window.__game; g.input.requestLock = () => {}; g.startMatch({ mode: 'toyrun', minutes: ${minutes}, difficulty: 1 }); g.autopilot(true); return 1; })()`);
  const polls = [], events = [];
  const mark = async (name) => { const s = await snap(); events.push({ name, ...s }); console.log(`  ${s.t.toFixed(1)} s ${name}: pass ${s.pass}, cues ${s.cues}, hold ${s.hold}, due held ${s.dueHeld} (${s.dueIn} s), hidden ${s.hidden}, paused ${s.paused}, ${s.toFinal} s to the final minute, ${s.mb} MB`); return s; };
  let stage = 'armed', lastPass = '', lastCues = '', other = null, hideT = 0, endT = 0;
  const t0 = Date.now(), limit = (minutes * 60 + away + 120) * 1000;
  while (Date.now() - t0 < limit) {
    await sleep(500);
    const s = await snap(); polls.push(s);
    const cues = (s.cues || []).join('+');
    if (s.pass !== lastPass || cues !== lastCues) { console.log(`  ${s.t.toFixed(1)} s pass ${s.pass} (${s.toFinal} s to the final minute), cues ${cues}, music ${s.music}, hold ${s.hold}, due held ${s.dueHeld} (${s.dueIn} s), hidden ${s.hidden}, ${s.mb} MB`); lastPass = s.pass; lastCues = cues; }
    if (stage === 'armed' && ((when === 'hold' && s.hold) || (when === 'final' && s.phase === 'play' && s.finalAsked && !s.hold && (s.cues || []).includes('final') && s.toFinal > 30))) {
      await mark(when === 'hold' ? 'the final-minute hold engaged' : 'the final decoded');
      if (when === 'hold') await sleep(2000);
      other = JSON.parse(await get('PUT', '/json/new?about:blank')); // a new tab in front: the game's tab is now a background tab
      await sleep(400);
      await mark('another tab to the front'); hideT = Date.now(); stage = 'hidden';
    } else if (stage === 'hidden' && Date.now() - hideT >= away * 1000) {
      await mark(`hidden ${away} s`);
      await get('GET', '/json/activate/' + tgt.id); await sleep(300); await get('GET', '/json/close/' + other.id);
      await sleep(700);
      await mark('tab back (still paused)');
      await sleep(3000);
      await ev(`(() => { window.__game.resume(); window.__game.autopilot(true); return 1; })()`);
      await sleep(300);
      await mark('resumed'); stage = 'run';
    }
    if (s.state === 'results' || s.phase === 'ended') { if (stage !== 'ended') { await mark('match ended'); stage = 'ended'; endT = Date.now(); } else if (Date.now() - endT > 6000) break; }
  }
  const extra = await ev(`({ vis: window.__ht.vis, gaps: window.__ht.gaps.slice(0, 400), passLog: (window.__game.audio.__tap().mus.passLog || []) })`);
  ws.close(); stopAll(); await sleep(1500);
  fs.rmSync(profile, { recursive: true, force: true });

  // ---------- what happened ----------
  const has = (p, c) => (p.cues || []).includes(c);
  const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
  const hid = polls.filter(p => p.hidden), span = hid.length ? hid[hid.length - 1].t - hid[0].t : 0;
  const fin = polls.find(p => p.music === 'final'), finalT = fin ? fin.t : Infinity;
  const name = (p) => (p.bed === 'matchb' ? 'B' : 'A') + (p.pass + 1);
  const L = extra.passLog, loopOns = [], intoFinal = [];
  for (let i = 1; i < L.length && L[i].at < finalT - 0.5; i++) {
    if (L[i].bed !== L[i - 1].bed) continue;
    if (finalT - L[i].at <= FINAL_LEAD + 2) intoFinal.push(name(L[i])); else loopOns.push(`${name(L[i])} at ${L[i].at.toFixed(1)} s`);
  }
  const hidden = hid.length ? {
    polls: hid.length, seconds: +span.toFixed(1), paused: hid.filter(p => p.paused).length, dueHeld: hid.filter(p => p.dueHeld).length,
    dueInRange: [Math.min(...hid.map(p => p.dueIn)), Math.max(...hid.map(p => p.dueIn))],
    frames: hid[hid.length - 1].frames - hid[0].frames, ticks: hid[hid.length - 1].ticks - hid[0].ticks, tickHz: +((hid[hid.length - 1].ticks - hid[0].ticks) / Math.max(1e-9, span)).toFixed(2),
    longestTickGapMs: Math.max(0, ...extra.gaps.map(g => g[1])), tickGapsOver400ms: extra.gaps.length,
    passes: [...new Set(hid.map(p => p.pass))], cues: [...new Set(hid.map(p => (p.cues || []).join('+')))],
    bedLevelMedianDb: med(hid.map(p => p.bed)), masterLevelMedianDb: med(hid.map(p => p.master)), peakMB: Math.max(...hid.map(p => p.mb)), context: [...new Set(hid.map(p => p.ctx))],
  } : null;
  const decodedBy = polls.find(p => has(p, 'final'));
  const final = { decodedAt: decodedBy ? decodedBy.t : null, playingFrom: fin ? fin.t : null, simToFinalThen: fin ? fin.toFinal : null, pollsWithBothBedsAndFinal: polls.filter(p => has(p, 'match') && has(p, 'matchb') && has(p, 'final')).length };

  const checks = [], check = (what, ok, detail, counts = true) => checks.push({ what, ok: !!ok, counts, detail: detail ?? null });
  check('hidden: the tab was hidden and the match paused for the time asked', !!hidden && hidden.seconds >= away - 5 && hidden.paused === hidden.polls, hidden && { seconds: hidden.seconds, polls: hidden.polls, paused: hidden.paused });
  check('held: the final minute\'s due time is held on every poll while hidden and stays put', !!hidden && hidden.dueHeld === hidden.polls && hidden.dueInRange[1] - hidden.dueInRange[0] <= 1, hidden && { polls: hidden.polls, held: hidden.dueHeld, dueIn: hidden.dueInRange }, !mute);
  check('alternate: no bed loops on before the final minute', L.length > 1 && !loopOns.length, { passes: L.map(name).join(' '), loopOns, tickHz: hidden && hidden.tickHz, longestTickGapMs: hidden && hidden.longestTickGapMs }, !mute);
  check('final: decoded before the final minute, which starts with the sim\'s', !!fin && !!decodedBy && decodedBy.t < fin.t && fin.toFinal >= -1.5, final);
  check('final: never both beds and the final decoded', final.pollsWithBothBedsAndFinal === 0, final.pollsWithBothBedsAndFinal);
  const errs = consoleLog.filter(l => /^(error|pageerror)/.test(l));
  check('console: no errors', !errs.length, errs.slice(0, 5));
  const report = { html: rel, settings, when, away, minutes, muted: mute, passes: L.map(name).join(' '), loopOnsIntoFinal: intoFinal, hidden, final, visibility: extra.vis, checks, events, console: consoleLog, polls };
  fs.writeFileSync(path.join(outDir, label + '.json'), JSON.stringify(report, null, 1) + '\n');
  console.log(`passes: ${report.passes}; loop-ons before the final minute ${loopOns.length ? loopOns.join(', ') : 'none'}${intoFinal.length ? ` (into it: ${intoFinal.join(' ')})` : ''}`);
  if (hidden) console.log(`hidden ${hidden.seconds} s (${hidden.polls} polls): paused on ${hidden.paused}, due time held on ${hidden.dueHeld} (${hidden.dueInRange[0]} to ${hidden.dueInRange[1]} s ahead), ${hidden.frames} animation frames, Music.tick at ${hidden.tickHz} Hz (longest gap ${hidden.longestTickGapMs} ms), passes ${hidden.passes.join(' ')}, bed level median ${hidden.bedLevelMedianDb} dB, peak ${hidden.peakMB} MB`);
  console.log('final minute', JSON.stringify(final));
  console.log('console', consoleLog.length ? consoleLog.slice(0, 20) : 'clean');
  for (const c of checks) console.log(`  ${c.ok ? 'ok  ' : c.counts ? 'FAIL' : 'note'} ${c.what}${c.ok ? '' : ' ' + JSON.stringify(c.detail)}${!c.ok && !c.counts ? ' (an inaudible hidden tab: reported, not failed)' : ''}`);
  const failed = checks.filter(c => !c.ok && c.counts).length;
  console.log(`  checks: ${checks.filter(c => c.ok).length} of ${checks.length} passed${failed ? `, ${failed} failed` : ''}`);
  console.log('  wrote', path.join(outDir, label + '.json'));
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); if (srvGone()) console.error(srvGone()); process.exit(1); });

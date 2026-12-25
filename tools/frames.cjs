// Do two dev builds show the same thing, frame for frame? For a change that should leave the game exactly as it was
// (tools/parity.mjs asks the same of the matches alone, without the client).
//   node tools/frames.cjs <url of one dev build> <url of the other> [part ...]
// Each part of a show is played in both on a clock that only moves when it is told to, with uneven frames, by a scripted
// player on a controller or a keyboard. Every frame notes the match, where everybody was drawn, the camera, the words on
// the screen and what was heard; a few times a part the picture itself is read back. Exits 1 at any difference.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), lib = require('./ending-lib.cjs');
const args = process.argv.slice(2), sh = args.indexOf('--shots'), dir = sh >= 0 ? path.resolve(args.splice(sh, 2)[1]) : null;
const [A, B, ...only] = args, W = 640, H = 360;
/** the two photographs side by side, and where they differ */
function save(file, a, b) {
  const x = Buffer.from(a, 'base64'), y = Buffer.from(b, 'base64'), out = Buffer.alloc((W * 9 + 1) * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) for (let k = 0; k < 3; k++) {
    const i = ((H - 1 - r) * W + c) * 4 + k, o = r * (W * 9 + 1) + 1 + c * 3 + k; out[o] = x[i]; out[o + W * 3] = y[i]; out[o + W * 6] = Math.min(255, Math.abs(x[i] - y[i]) * 8);
  }
  const crc = b => { let c = -1; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return (c ^ -1) >>> 0; };
  const part = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(d.length); c.writeUInt32BE(crc(b)); return Buffer.concat([n, b, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(W * 3, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(out)), part('IEND', Buffer.alloc(0))]));
}
if (!A || !B) { console.error('usage: node tools/frames.cjs <url> <other url> [title toyrun calm lss practice]'); process.exit(2); }
/** two pages paint the same frame to within a shade or two, and now and then a soft light over a percent of it is a few more out: this much of the picture may be */
const ROUGH = 3;
const NOTES = ['match', 'poses', 'camera', 'screen', 'heard', 'shell', 'picture'];

/** in the page, before anything of the game's */
function clock() {
  const raf = window.requestAnimationFrame.bind(window), st = window.setTimeout.bind(window), real = performance.now.bind(performance), date = Date.now.bind(Date);
  let own = false, now = 0, q = [], timers = [], inside = true, luck = 1;
  // (files land between frames, and three draws a number for every object it makes of them: those have their own run of luck)
  const s = [1, 1]; Math.random = () => { const k = inside ? 0 : 1; s[k] = (s[k] + 0x6d2b79f5) | 0; let t = Math.imul(s[k] ^ (s[k] >>> 15), 1 | s[k]); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  performance.now = () => (own ? now : real()); Date.now = () => (own ? 1.7e12 + now : date());
  window.requestAnimationFrame = f => { if (own) { q.push(f); return 1; } return raf(t => (own ? q.push(f) : f(t))); };
  window.setTimeout = (f, ms, ...a) => { if (!own || typeof f !== 'function') return st(f, ms, ...a); timers.push({ at: now + (ms || 0), f }); return -1; };
  Element.prototype.requestPointerLock = () => Promise.resolve(); // (granted when the browser likes, and the mouse jumps with it)
  // (the interface's little animations, and what it does when one is over, go by this clock too)
  Element.prototype.animate = (_, o) => { const a = { onfinish: null, oncancel: null, cancel() {}, finish() {}, pause() {}, play() {}, finished: new Promise(() => {}), playState: 'running' }, ms = typeof o === 'number' ? o : (+o?.duration || 0) + (+o?.delay || 0); window.setTimeout(() => { if (a.onfinish) a.onfinish(); }, ms); return a; };
  window.__pads = [null, null, null, null]; navigator.getGamepads = () => window.__pads;
  /** the clock is ours from here, and starts at the same moment with the same luck every time */
  window.__own = seed => { if (!own) { own = true; now = 1e6; } s[0] = luck = seed; inside = false; };
  window.__inside = f => { inside = true; try { return f(); } finally { inside = false; } };
  // (and each frame has its own, so that one number more or less on this page does not change every frame after it)
  window.__tick = dt => __inside(() => { s[0] = luck = Math.imul(luck ^ 0x5bd1e995, 0x2545f491) + 0x6d2b79f5 | 0; now += dt * 1000; for (const t of timers.filter(t => t.at <= now)) { timers.splice(timers.indexOf(t), 1); t.f(); } const run = q; q = []; for (const f of run) f(now); });
  window.__later = () => new Promise(r => st(r, 0));
}

/** in the page, once the title is up: what to note on every frame, and the scripted player */
function setup() {
  const g = window.__game, V = g.view, F = new Float64Array(1), U = new Uint32Array(F.buffer);
  Object.defineProperty(V, 'busy', { get: () => window.__busy === true }); // (the wait for the driver goes by the real clock)
  g.audio.unlock = () => {}; // (sound plays in real time, and the captions and the lights wait for it: what it is asked for is noted below)
  let h = 0; const num = v => { F[0] = v; h = Math.imul(h ^ U[0], 16777619); h = Math.imul(h ^ U[1], 16777619); h ^= h >>> 13; }, str = t => { for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619); };
  const hash = f => { h = 0x811c9dc5 | 0; f(); return h >>> 0; }, plain = v => { if (typeof v === 'number') num(v); else if (typeof v === 'string') str(v); else if (typeof v === 'boolean') num(v ? 1 : 0); };
  let heard = 0; const note = (name, o, m) => { const f = o[m]; o[m] = function (...a) { const e = a[0]; const keep = h; h = heard; str(name); if (typeof e === 'object' && e) for (const k in e) plain(e[k]); else plain(e); heard = h; h = keep; return f.apply(this, a); }; };
  note('view', V, 'event'); note('audio', g.audio, 'event'); note('ui', g.ui, 'event'); note('caption', g.ui, 'caption'); note('music', g.audio, 'music'); note('toast', g.ui, 'toast');
  window.__hush = () => { heard = 0; };
  const log = window.__log = []; let shell = 0, snap = 0;
  const af = g.audio.frame; g.audio.frame = function (w, me, dt, paused) { shell = hash(() => { num(me); num(dt); plain(paused); num(w.tick); }); return af.call(this, w, me, dt, paused); };
  let drew = null; const render = V.render, R = V.renderer, draw = R.render; let wet = false;
  R.render = function (...a) { if (wet) return draw.apply(R, a); }; const probe = V.captureProbe; V.captureProbe = function (...a) { if (wet) return probe.apply(V, a); };
  V.render = function (w, watch, me, dt, paused) {
    wet = !!window.__shoot; render.call(V, w, watch, me, dt, paused); snap = 0;
    if (wet) { const gl = R.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); snap = window.__shots.length + 1; let t = ''; for (let i = 0; i < px.length; i += 0x6000) t += btoa(String.fromCharCode(...px.subarray(i, i + 0x6000))); window.__shots.push(t); window.__shoot = false; wet = false; }
    drew = [hash(() => { num(w.tick); num(w.time); str(w.ms.phase); for (const s of w.shoppers) { num(s.x); num(s.y); num(s.z); num(s.yaw); num(s.comp); num(s.score); str(s.state); } for (const c of w.carts) { num(c.x); num(c.y); num(c.yaw); num(c.items.length); } }),
      hash(() => { for (const l of [V.interp.shoppers, V.interp.carts, V.interp.rides]) for (const p of l) { num(p.x); num(p.y); num(p.z); num(p.yaw); } }),
      hash(() => { V.camera.matrixWorld.elements.forEach(num); num(V.camera.fov); str(V.mode); plain(V.hold); num(V.timeScale); num(watch); num(me); num(dt); plain(paused); })];
  };
  const body = document.getElementById('app');
  /** what there is to read: not what is there and put away, which one build may have more of than the other */
  const words = e => { for (const n of e.childNodes) if (n.nodeType === 3) str(n.data); else if (n.nodeType === 1 && !n.classList.contains('off')) words(n); };
  window.__count = {};
  const count = k => { window.__count[k] = (window.__count[k] || 0) + 1; };
  let was = 0;
  /** one frame of the show, and what there was to see of it */
  window.__frame = dt => {
    drew = null; window.__tick(dt); const w = g.w;
    log.push([drew ? drew[0] : 0, drew ? drew[1] : 0, drew ? drew[2] : 0, hash(() => words(body)), heard, (shell ^ hash(() => { str(g.state); plain(g.paused); num(g.lockId); })) >>> 0, snap]);
    if (!drew) count('not drawn'); if (V.hold) count('held on a hit'); if (V.timeScale < 1) count('slow motion'); if (g.paused) count('paused'); if (w.tick - was > 6) count('run ahead'); else if (w.tick - was >= 5) count('catching up'); was = w.tick; count(g.state);
  };
  // the scripted player: goes for the nearest rival or cart, and presses things
  let d = 1; const luck = () => { d = Math.imul(d ^ (d >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((d ^ (d >>> 13)) >>> 0) / 4294967296; };
  const pad = { id: 'Xbox (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), timestamp: 1 };
  const btn = (i, on) => { const b = pad.buttons[i]; b.pressed = b.touched = on; b.value = on ? 1 : 0; };
  const down = new Set(), key = (c, on) => { if (on === down.has(c)) return; on ? down.add(c) : down.delete(c); window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code: c, key: c, bubbles: true })); };
  const up = new Map(); let turn = 0;
  window.__player = {
    seed(n) { d = n | 1; up.clear(); },
    pad(on) { if (on === !!window.__pads[0]) return; window.__pads[0] = on ? pad : null; pad.axes.fill(0); for (let i = 0; i < 17; i++) btn(i, false); const e = new Event(on ? 'gamepadconnected' : 'gamepaddisconnected'); e.gamepad = pad; window.dispatchEvent(e); },
    key, btn, rest() { pad.axes.fill(0); for (let i = 0; i < 17; i++) btn(i, false); for (const c of [...down]) key(c, false); up.clear(); },
    go(f, how) {
      const w = g.w, s = w.shoppers[g.me], put = how === 'pad' ? btn : key;
      for (const [k, at] of up) if (f >= at) { put(k, false); up.delete(k); }
      const press = (k, n) => { if (!up.has(k)) { put(k, true); up.set(k, f + n); } };
      let to = null, b = 1e9; for (const t of w.shoppers) if (t !== s && t.state !== 'out' && t.state !== 'ko') { const r = Math.hypot(t.x - s.x, t.y - s.y); if (r < b) { b = r; to = t; } }
      if (how === 'pad') {
        const yaw = to ? Math.atan2(to.y - s.y, to.x - s.x) - V.camYaw : 0;
        pad.axes[0] = Math.sin(yaw); pad.axes[1] = -Math.cos(yaw); pad.axes[2] = f % 400 < 60 ? 0.5 : 0; pad.timestamp++;
        if (b < 2.4 && luck() < 0.25) press(7, 2 + (luck() * 30 | 0));   // swing, or wind one up
        if (luck() < 0.012) press([0, 1, 3, 10, 15][luck() * 5 | 0], 3); if (luck() < 0.02) press(2, 40); if (luck() < 0.006) press(6, 50); if (luck() < 0.004) press(4, 25); if (luck() < 0.004) press(14, 2); if (luck() < 0.002) press(12, 30);
      } else {
        if (f % 50 === 0) turn = luck() * 6 | 0; key('KeyW', turn < 4); key('KeyA', turn === 1); key('KeyD', turn === 2 || turn === 5); key('ShiftLeft', turn === 0);
        if (luck() < 0.02) press('KeyE', 50); if (luck() < 0.02) press(['Space', 'KeyF', 'KeyR', 'KeyT', 'Digit1', 'Digit2', 'KeyG', 'KeyC'][luck() * 8 | 0], 3); if (luck() < 0.006) press('KeyQ', 20); if (luck() < 0.003) press('Tab', 30);
      }
    },
  };
}

/** in the page: play one part. Even frames, short ones, long ones, and hitches the match cannot catch up with. */
async function play([part, seed]) {
  const g = window.__game, P = window.__player, T = [1 / 60, 1 / 60, 1 / 60, 1 / 144, 1 / 120, 1 / 30, 1 / 60, 0.021, 1 / 60, 0.1, 1 / 60, 1 / 240];
  window.__log.length = 0; window.__shots = []; window.__own(seed); window.__hush(); P.seed(seed); P.rest(); P.pad(part === 'toyrun' || part === 'calm' || part === 'lss');
  g.settings.quality = 'low'; g.settings.captions = true; g.settings.reduceMotion = part === 'calm'; g.host.applySettings();
  let f = 0; const step = async (n, each, stop) => { for (let i = 0; i < n && !(stop && stop()); i++) { if (each) each(f, i); window.__frame(T[(f * 7 + (f >> 4)) % T.length]); if (++f % 200 === 0) await window.__later(); } };
  // (the modelled kids come off the disk in their own time, and the camera keeps clear of their heads)
  const kids = async () => { for (let i = 0; i < 4000 && g.view.actors.rigs.some(r => !r.kid); i++) await window.__later(); for (const r of g.view.actors.rigs) if (r.kid) r.kid.compiled = true; };
  const shoot = async () => { window.__shoot = true; await step(1); };
  // (what the view has been counting since the page opened, on frames that came when they liked)
  const fresh = async () => { await kids(); window.__own(seed); const V = g.view; V.time = 100; V.heldT = 0; V.idleLook = 0; V.impact.clock = 100; V.rig.sigT = 0; V.studio.uTime.value = 100; if (part === 'title') { V.orbit.a = 1; V.orbitSnap = true; } };
  // (a model used before goes on from whatever it was doing: everybody comes in new)
  const anew = f => { for (const r of g.view.actors.rigs) r.kid = null; window.__own(seed); __inside(f); return fresh(); };
  const start = req => anew(() => g.startMatch({ minutes: 1, difficulty: 1, ...req }));
  const how = part === 'practice' ? 'keys' : 'pad', w = () => g.w, ends = () => g.state !== 'play', drive = n => P.go(n, how);
  if (part === 'title') { await anew(() => g.toTitle()); window.__frame(0.1); /* (a hitch puts the clock on a whole step, whatever the last match left on it) */ await step(500); await shoot(); await step(300); await shoot(); }
  else if (part === 'toyrun' || part === 'calm') {
    await start({ mode: 'toyrun' }); await step(120); await shoot(); await step(2000, null, () => w().ms.phase === 'play');
    window.__busy = true; await step(20, drive); window.__busy = false;                  // the picture is being got ready
    await step(700, drive); await shoot(); P.rest(); g.pause(); await step(40); g.resume(); await step(600, drive); P.rest(); await step(4); P.btn(9, true); await step(2); P.btn(9, false); await step(30); P.btn(9, true); await step(2); P.btn(9, false);
    if (part === 'calm') { await step(500, drive); g.w.ms.duration = g.w.time + 1; }
    await step(9000, drive, ends); P.rest(); await step(60); await shoot(); await step(300); await shoot(); await step(4000, null, () => g.state === 'results'); await step(60);
  } else if (part === 'lss') {
    await start({ mode: 'lss' }); await step(3000, null, () => w().ms.phase === 'play'); await step(900, drive); P.rest(); await shoot(); g.knockout(g.me); await step(130);
    P.btn(15, true); await step(3); P.btn(15, false); await step(30);                    // watch somebody else
    P.btn(2, true); await step(62); P.btn(2, false); await step(40); await shoot(); P.btn(2, true); await step(2); P.btn(2, false); await step(60); // skip, and stop
    P.btn(2, true); await step(62); P.btn(2, false); await step(3000, null, ends); await step(200); await shoot(); await step(4000, null, () => g.state === 'results'); await step(60);
  } else {
    await start({ mode: 'practice' }); await step(2000, null, () => w().ms.phase === 'play'); await step(900, drive); await shoot(); P.rest(); await anew(() => g.host.restart()); await step(400, drive);
    g.w.ms.phase = 'play'; g.w.ms.duration = g.w.time; await step(1500, drive); P.rest(); await step(60);
  }
  return { shots: window.__shots, log: window.__log.slice(), count: window.__count, at: { state: g.state, tick: g.w.tick, phase: g.w.ms.phase } };
}

(async () => {
  const parts = ['toyrun', 'lss', 'practice', 'calm', 'title'].filter(p => !only.length || only.includes(p));
  const errors = [[], []];
  const pages = await Promise.all([A, B].map(async (url, k) => {
    const b = await lib.launch(), p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    p.on('pageerror', e => errors[k].push(String(e.stack || e).slice(0, 300)));
    await p.addInitScript(clock); await p.goto(url);
    await p.waitForFunction(() => window.__game && window.__game.state === 'title' && !window.__game.view.busy, null, { timeout: 90000 });
    await p.evaluate(() => Promise.all([__game.assets.when('title'), __game.assets.when('lazy')]).then(() => 0));
    await p.waitForFunction(() => window.__game.view.actors.rigs.every(r => r.kid), null, { timeout: 90000 });
    await p.waitForTimeout(1500); // (and what they are made into)
    await p.evaluate(setup); return p;
  }));
  // how each clip moves is measured on whichever kid's file came first, so two pages can be a hair apart: both use the first page's
  const clips = await pages[0].evaluate(() => __game.view.actors.rigs.map(r => Object.fromEntries([...r.kid.pack.clips.keys()].map(n => [n, r.kid.meta(n)]))));
  await pages[1].evaluate(all => __game.view.actors.rigs.forEach((r, i) => { for (const n in all[i]) if (r.kid.pack.clips.has(n)) Object.assign(r.kid.meta(n), all[i][n]); }), clips);
  const shows = await Promise.all(pages.map(async p => {
    const out = {};
    for (const part of parts) { await p.evaluate(() => { window.__count = {}; }); const t = Date.now(); out[part] = await p.evaluate(play, [part, 4711]); out[part].s = (Date.now() - t) / 1000 | 0; }
    await p.context().browser().close(); return out;
  }));
  let bad = 0;
  /** how far apart two photographs of the same frame are: the share of the picture more than a shade out, and the worst of it */
  const apart = (a, b) => { const x = Buffer.from(a, 'base64'), y = Buffer.from(b, 'base64'); let n = 0, worst = 0; for (let i = 0; i < x.length; i += 4) { const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])); if (d > 2) n++; if (d > worst) worst = d; } return [100 * n / (x.length / 4), worst]; };
  for (const part of parts) {
    const [a, b] = shows.map(s => s[part]), n = Math.max(a.log.length, b.log.length); let at = -1;
    const off = a.shots.map((x, i) => (b.shots[i] ? apart(x, b.shots[i]) : [100, 255])), wrong = off.some(o => o[0] > ROUGH);
    if (dir) { fs.mkdirSync(dir, { recursive: true }); a.shots.forEach((x, i) => { if (b.shots[i]) save(path.join(dir, `${part}-${i + 1}.png`), x, b.shots[i]); }); }
    for (let i = 0; i < n && at < 0; i++) if (!a.log[i] || !b.log[i] || a.log[i].some((v, k) => v !== b.log[i][k])) at = i;
    const shots = `${off.length} pictures (${off.map(o => o[0].toFixed(o[0] && o[0] < 1 ? 2 : 0) + '%').join(' ')} of them out)`, seen = Object.entries(a.count).map(([k, v]) => `${v} ${k}`).join(', ');
    if (at < 0 && wrong) { bad++; console.log(`DIFFERENT  ${part}: the same on every frame, but not the same to look at: ${shots}`); }
    else if (at < 0) console.log(`same       ${part}: ${n} frames, ${shots}, ${a.s} s (${seen}; ended ${a.at.state} at step ${a.at.tick})`);
    else { bad++; const x = a.log[at] || [], y = b.log[at] || []; console.log(`DIFFERENT  ${part}: frame ${at} of ${a.log.length} / ${b.log.length}: ${NOTES.filter((_, k) => x[k] !== y[k]).join(', ')} (first: ${NOTES.map((k, j) => `${k} ${a.log.findIndex((l, i) => b.log[i] && l[j] !== b.log[i][j])}`).join(', ')})\n           ${seen}\n           ${JSON.stringify(a.at)} ${JSON.stringify(b.at)}`); }
  }
  errors.forEach((e, k) => { if (e.length) { bad++; console.log(`errors on ${k ? B : A}: ${e.slice(0, 3).join(' / ')}`); } });
  console.log(bad ? 'not the same show' : `the same show, frame for frame: ${parts.length} parts`);
  process.exit(bad ? 1 : 0);
})();

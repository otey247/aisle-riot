// The real game, played through the network format over a bad line, all in one page (src/client/net/pretend.ts): the dev
// build, with a server of its own behind the screen.
//   npm run fields && node tools/net-match.cjs <url> <toyrun | lss | practice> [shot prefix]        (two at once is fine)
// What is on the screen is what the server's match was at that step; the controls reach it; the screen never reads
// anything a player is not told, or anything only somebody else is told (each of those is a trap here); and a whole match
// gets from the horn to the results.
const fs = require('node:fs'), path = require('node:path'), lib = require('./ending-lib.cjs');
const [url, part, shots] = process.argv.slice(2), { kept, own } = JSON.parse(fs.readFileSync(path.join(__dirname, '../out/net-fields/kept.json'), 'utf8'));
let bad = 0; const errors = [];
const ok = (c, label, detail = '') => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${label}${detail !== '' ? ' · ' + detail : ''}`); };
(async () => {
  const b = await lib.launch(), p = await lib.open(b, url, { w: 960, h: 540, errors });
  await p.evaluate(([kept, own]) => {
    window.__traps = new Map(); let quiet = 0;
    // (the ending and the replay put copies of things on a stage of their own: a copy takes everything, and reads nothing)
    const caught = (what) => { if (quiet) return; const all = new Error().stack || ''; if (/new Tape|Finale\.dress|cloneShopper/.test(all.split('\n').slice(3, 6).join())) return; const at = all.split('\n').slice(3, 6).map(l => l.trim().replace(/\(?https?:.*?([^/]*:\d+:\d+)\)?/, '$1')).join(' < '); const k = what + ' ' + at; __traps.set(k, (__traps.get(k) || 0) + 1); };
    const trap = (o, k, what, when) => { let v = o[k]; const d = Object.getOwnPropertyDescriptor(o, k); if (d && d.get) return; Object.defineProperty(o, k, { configurable: true, enumerable: true, get() { if (when()) caught(what); return v; }, set(x) { v = x; } }); };
    const always = () => true, own1 = [...new Set(own)].filter(k => k !== 'cmd');
    /** Every field that is not sent, on everything there is now. (The player's own are as they were left once they are out,
     *  and whoever they turn to is told about as soon as the server has heard.) */
    window.__set = () => {
      const s = window.__net, w = s.w, of = (list, type) => { for (const o of list) if (o) for (const k of kept[type]) if (k in o) trap(o, k, `${type}.${k}`, always); };
      of(w.shoppers, 'Shopper'); of(w.shoppers.map(x => x.stat), 'Shopper.stat'); of(w.carts, 'Cart'); of(w.rides, 'Ride'); of(w.pieces, 'Piece'); of(w.stands, 'Stand'); of([w.ms], 'ModeState');
      for (const x of w.shoppers) for (const k of own1) trap(x, k, `somebody else's Shopper.${k}`, () => s.mirror.own.who !== x.id && s.watching !== x.id && s.me !== x.id);
    };
    // (the mirror's own work on them is not the screen's)
    window.__quiet = f => { quiet++; try { return f(); } finally { quiet--; } };
    /** play a match over the line `how`, on the server's autopilot unless it is to be played by hand */
    window.__begin = async (req, how, auto) => {
      const g = __game; __free(); __draw = true; g.settings.quality = 'low'; g.settings.reduceMotion = false; g.host.applySettings();
      const rnd = Math.random; Math.random = () => 0.31; const s = window.__net = await g.netMatch(req, how); Math.random = rnd;
      const w = window.__there = s.server.game.w; __traps.clear(); window.__wrong = []; window.__steps = 0;
      const mirror = s.mirror, step = mirror.step.bind(mirror), was = window.__was = new Map(), there = w.step.bind(w);
      const facts = w => JSON.stringify([w.ms.phase, w.shoppers.map(s => [s.state, s.score, s.tote, s.act && s.act.kind, s.gadget && s.gadget.kind, Math.round(s.x * 50), Math.round(s.y * 50)]), w.carts.map(c => c.items), w.pieces.map(p => p.alive), w.projs.length, w.ms.seg && w.ms.seg.phase, w.events.length]);
      w.step = () => { there(); was.set(w.tick, facts(w)); };
      // (a place is right to 2 mm, so a rounding may fall either way)
      const near = (a, b) => a === b || (() => { const x = a.match(/-?\d+/g), y = b.match(/-?\d+/g); return x.length === y.length && a.replace(/-?\d+/g, '') === b.replace(/-?\d+/g, '') && x.every((n, i) => Math.abs(n - y[i]) <= 1); })();
      mirror.step = all => __quiet(() => { const r = step(all); if (r) { __set(); __steps++; const a = was.get(s.w.tick), b = facts(s.w); if (!near(a, b) && __wrong.length < 3) __wrong.push(`${s.w.tick}: ${a} not ${b}`.slice(0, 1500)); was.delete(s.w.tick); } return r; });
      // (so does whatever works out the player's next steps, which then goes by its copies)
      const a = s.ahead, again = a.again.bind(a); a.again = (...x) => __quiet(() => again(...x));
      // (the recorder copies everything there is about somebody. What it is played back with is looked at by net-fields.mjs)
      if (!g.tape.asWas) { const t = g.tape.asWas = g.tape.tick.bind(g.tape); g.tape.tick = w => __quiet(() => t(w)); }
      g.startMatch(req, s); if (auto) window.__auto();
      for (let i = 0; i < 4 || g.view.busy; i++) await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
      __own(); __draw = false;
    };
    window.__auto = () => { if (__game.paused) __game.resume(); const s = __there.shoppers[__net.me]; s.bot = true; s.brain ??= Object.assign(structuredClone(__there.shoppers.find(o => o.brain).brain), { id: s.id }); };
  }, [kept, own]);
  const till = async (secs, stop) => { for (let i = 0; i < secs * 2 && !await p.evaluate(s => { const f = s && new Function('return ' + s); __pump(0.5, f); return f ? f() : false; }, stop); i++) await p.waitForTimeout(5); };
  const verdict = async what => {
    const r = await p.evaluate(() => ({ wrong: __wrong, steps: __steps, traps: [...__traps].slice(0, 12), n: __traps.size, waits: __net.waits, down: __net.server.down.bytes, up: __net.server.up.bytes, lost: __net.server.down.lost, at: __there.tick }));
    ok(r.steps > 300 && !r.wrong.length, `${what}: every step on the screen is the server's`, r.wrong[0] ?? `${r.steps} steps, ${(r.down / r.at * 60 / 1000).toFixed(2)} KB/s down, ${(r.up / r.at * 60 / 1000).toFixed(2)} up, ${r.lost} messages sent twice, the picture stopped short ${r.waits} times`);
    ok(!r.n, `${what}: the screen reads nothing this player is not told`, r.traps.map(t => t.join(' ×')).join('\n     '));
  };
  const shot = async name => { if (!shots) return; await p.evaluate(() => { __draw = true; __pump(0.1); __draw = false; }); await p.screenshot({ path: `${shots}-${name}.png` }); };

  if (part === 'toyrun') {
  // ---- by hand ----
  await p.evaluate(() => __begin({ mode: 'toyrun', minutes: 5, difficulty: 1 }, { delay: 0.08, jitter: 0.03, loss: 0.005 }, false));
  await till(40, "__game.w.ms.phase === 'play'");
  const h = await p.evaluate(() => {
    const key = (t, c) => window.dispatchEvent(new KeyboardEvent(t, { code: c, key: c, bubbles: true })), s = __there.shoppers[0], m = __game.w.shoppers[0], o = {}, x = s.x, y = s.y, mx = m.x, my = m.y;
    const move = (a, x, y) => Math.hypot(a.x - x, a.y - y), t0 = __there.tick; key('keydown', 'KeyW');
    let there = 0, here = 0; for (let i = 0; i < 90; i++) { __pump(1 / 60, null, 1 / 60); there ||= move(s, x, y) > 0.05 ? __there.tick - t0 : 0; here ||= move(m, mx, my) > 0.05 ? __there.tick - t0 : 0; }
    key('keyup', 'KeyW'); o.there = there / 60 * 1000 | 0; o.here = here / 60 * 1000 | 0; o.far = move(s, x, y); __pump(1); o.still = Math.hypot(s.vx, s.vy); o.apart = move(s, m.x, m.y);
    __game.pause(); const t = __there.tick; __pump(2); o.paused = __there.tick - t; __game.resume(); o.cmd = Math.hypot(s.cmd.mx, s.cmd.my);
    // a punch: seen and heard now, and not again when the server says so
    const said = [], tell = __game.view.event.bind(__game.view); __game.view.event = (e, ...a) => { if (e.type === 'jab' && e.a === 0) said.push(__there.tick); return tell(e, ...a); };
    let thrown = 0; const step = __there.step.bind(__there); __there.step = () => { step(); if (__there.events.some(e => e.type === 'jab' && e.a === 0)) thrown = __there.tick; };
    const t1 = __there.tick; window.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true })); __pump(1 / 60, null, 1 / 60); window.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true })); __pump(1.5, null, 1 / 60); o.said = said.map(t => t - t1); o.thrown = thrown - t1; __there.step = step; __game.view.event = tell; return o;
  });
  ok(h.there > 80 && h.there < 400 && h.here < 90 && h.far > 2 && h.still < 0.05 && h.apart < 0.01, 'a key held down walks the contestant on the screen at once, and on the server when it hears', `${h.here} ms to be seen, ${h.there} ms to get there, ${h.far.toFixed(1)} m`);
  ok(h.said.length === 1 && h.said[0] <= 4 && h.thrown > h.said[0] + 3, 'a punch is thrown on the screen at once, and only once', `${h.said} steps to be seen, ${h.thrown} to get there`);
  ok(h.paused >= 119 && h.paused <= 121, 'the pause menu does not stop the server', `${h.paused} steps in 2 s`);
  // ---- the whole of a Toy Run ----
  await p.evaluate(() => { __auto(); });
  await till(60); await shot('toyrun'); await verdict('Toy Run');
  await p.evaluate(() => { __there.ms.duration = __there.time + 4; });
  await till(8, "__game.state !== 'play'"); await shot('ending'); await till(60, "__game.state === 'results'"); await till(3); await shot('results');
  const e = await p.evaluate(() => ({ state: __game.state, awards: document.querySelectorAll('.aw-r').length, me: __game.w.ms.winners.join(), them: __there.ms.winners.join() }));
  ok(e.state === 'results' && e.awards > 2 && e.me === e.them, 'the buzzer, the ending and the results, awards and all', JSON.stringify(e)); await verdict('to the results');
  } else if (part === 'lss') {
  // ---- Last Shopper Standing, out early, and looking on ----
  await p.evaluate(() => __begin({ mode: 'lss', minutes: 10, difficulty: 1, seat: 6 }, { delay: 0.08, jitter: 0.05, loss: 0.01 }, true));
  await till(40, "__game.w.ms.phase === 'play'"); await till(25); await verdict('Last Shopper Standing');
  await p.evaluate(() => { const s = __there.shoppers[6]; s.comp = 0.01; s.protect = 0; __there.closed[s.dept] = true; }); await till(20, "__game.w.shoppers[6].state === 'out'");
  await p.evaluate(() => { __there.closed.fill(false); }); await till(20);
  const f = await p.evaluate(() => ({ out: __there.shoppers[6].state, who: __net.mirror.own.who, on: __net.watching, verb: !!__game.w.shoppers.some(s => __quiet(() => s.verb)) }));
  ok(f.out === 'out' && f.who >= 0 && f.who !== 6 && f.who === f.on, 'out: whoever is being watched is whose side they are told', JSON.stringify(f)); await shot('watching'); await verdict('looking on');
  } else {
  // ---- the practice aisle ----
  await p.evaluate(() => __begin({ mode: 'practice', minutes: 0, difficulty: 1 }, { delay: 0.05, jitter: 0.02, loss: 0 }, true)); await till(40); await verdict('the practice aisle');
  }
  ok(!errors.length, 'no errors on the page', errors.slice(0, 4).join(' / '));
  await b.close(); process.exit(bad ? 1 : 0);
})();

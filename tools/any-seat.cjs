// The client has no favourite contestant: the same match played from any seat, on the dev build.
//   node tools/any-seat.cjs <url> [seat=5] [--shots <dir>]
// The controls move that contestant and no other, the show says "you" about them and names everybody else (Ace included),
// and a rival who leaves is gone from the standings, the ending and the results.
const lib = require('./ending-lib.cjs');
const path = require('path');
const args = process.argv.slice(2), at = args.indexOf('--shots'), dir = at >= 0 ? path.resolve(args.splice(at, 2)[1]) : null;
const url = args[0], seat = +(args[1] ?? 5), GONE = seat === 3 ? 4 : 3;
let bad = 0; const errors = [];
const ok = (c, label, detail = '') => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${label}${detail !== '' ? ' · ' + detail : ''}`); };
const shot = async (p, name) => { if (!dir) return; await p.evaluate(() => { window.__draw = true; __pump(0.1); }); await p.screenshot({ path: path.join(dir, `seat${seat}-${name}.png`), timeout: 120000 }); await p.evaluate(() => { window.__draw = false; }); };

(async () => {
  const b = await lib.launch(), p = await lib.open(b, url, { w: 1280, h: 720, errors });
  const start = await p.evaluate(async seat => {
    const g = __game; __free(); g.settings.quality = 'low'; g.host.applySettings();
    const rnd = Math.random; Math.random = () => 0.31; g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1, seat }); Math.random = rnd;
    for (let i = 0; i < 4 || g.view.busy; i++) await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
    __own(); window.__draw = false; window.__said = []; const ev = g.audio.event; g.audio.event = function (e, ...a) { if (e.type === 'pa') window.__said.push(e.s); return ev.call(g.audio, e, ...a); };
    return { me: g.me, humans: g.w.shoppers.filter(s => !s.bot).map(s => s.id), name: g.w.shoppers[seat].name };
  }, seat);
  // (the match waits while the picture is being got ready, which goes by the real clock)
  for (let i = 0; i < 400 && !await p.evaluate(() => { __pump(0.5, () => __game.w.ms.phase === 'play'); return __game.w.ms.phase === 'play'; }); i++) await p.waitForTimeout(50);
  ok(start.me === seat && start.humans.join() === String(seat), `the player is ${start.name}, and nobody else is a person`, start.humans.join());
  // the keyboard
  const walk = await p.evaluate(() => {
    const g = __game, s = g.w.shoppers[g.me], key = (t, c) => window.dispatchEvent(new KeyboardEvent(t, { code: c, key: c, bubbles: true })), x = s.x, y = s.y;
    key('keydown', 'KeyW'); __pump(1); const on = { ...s.cmd }; key('keyup', 'KeyW'); __pump(0.5);
    return { d: Math.hypot(s.x - x, s.y - y), on: Math.hypot(on.mx, on.my), off: Math.hypot(s.cmd.mx, s.cmd.my), target: s.cmd.target };
  });
  ok(walk.d > 1 && walk.on > 0.9 && walk.off === 0, 'W walks them, and letting go stops them', `${walk.d.toFixed(1)} m`);
  if (await lib.kids(p) > 0) ok(false, 'every contestant has their model'); else ok(true, 'every contestant has their model');
  await p.evaluate(() => { __game.autopilot(true); __pump(25); });
  // somebody leaves
  const left = await p.evaluate(id => { const g = __game, w = g.w; w.shoppers[id].bot = false; w.partings.push({ id, how: 'quit' }); __pump(0.5); return { gone: w.shoppers[id].gone, feed: document.body.innerText.includes('LEFT THE SHOW') }; }, GONE);
  ok(left.gone && left.feed, `contestant ${GONE + 1} leaves the show, and the screen says so`);
  await shot(p, 'hud');
  // the player wins it
  await p.evaluate(() => { const g = __game, w = g.w, me = w.shoppers[g.me]; window.__said.length = 0; me.prize += Math.max(...w.shoppers.map(s => s.score)) + 5 - me.score; w.ms.duration = w.time + 0.7; __pump(20, () => w.ms.phase === 'ended'); __pump(3); });
  const cast = await p.evaluate(() => { const g = __game, f = g.finale; __pump(40, () => f.called); return f.order.map(s => s.id); });
  // (the show does not say who won before the podium does)
  const said = (await p.evaluate(() => window.__said)).join(' | ');
  ok(/\bYou\b/.test(said) && !said.includes(start.name), 'the hosts tell the player they have won', said);
  ok(cast[0] === seat && cast.length === 15 && !cast.includes(GONE), 'the podium is the player\'s, and whoever left is not in the ending', cast.join(' '));
  await shot(p, 'podium');
  await p.evaluate(() => { __pump(60, () => __game.state === 'results'); __pump(1.5); });
  const rows = await p.evaluate(() => [...document.querySelectorAll('.frow')].slice(1).map(r => ({ me: r.classList.contains('is-me'), n: r.querySelector('b')?.textContent })));
  const names = rows.map(r => r.n);
  ok(rows.length === 15 && rows.filter(r => r.n === 'YOU').length === 1 && rows.find(r => r.me)?.n === 'YOU', 'fifteen on the results, one of them YOU', names.join(' '));
  ok(names.includes('ACE') === (seat !== 0) && !names.includes(start.name.toUpperCase()), seat ? 'contestant 01 is Ace to everybody else' : 'nobody calls the player Ace');
  await shot(p, 'results');
  ok(!errors.length, 'no errors on the page', errors.join(' / '));
  await b.close(); process.exit(bad ? 1 : 0);
})();

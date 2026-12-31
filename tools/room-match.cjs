// The real game, twice, in one room: two pages with the dev build in them, a server for Node, and nothing between them but
// WebSockets.
//   npm run dev && npm run fields && node tools/bundle.mjs src/server/node.ts out/rooms.cjs && node tools/room-match.cjs [shot prefix]
// One opens a room and starts a match, the other comes in by its code. What one does, the other sees; the second loses its
// connection and comes back; both get to the results, which are the same; and then there is a rematch.
const { serve } = require('../out/rooms.cjs'), lib = require('./ending-lib.cjs');
const [shots] = process.argv.slice(2), wait = ms => new Promise(r => setTimeout(r, ms));
let bad = 0; const errors = [];
const ok = (c, label, detail = '') => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${label}${detail !== '' ? ' · ' + detail : ''}`); };
(async () => {
  const server = await serve({ port: 0, files: 'out' }), b = await lib.launch(), url = `http://127.0.0.1:${server.port}/dev.html`;
  const [one, two] = await Promise.all([0, 1].map(() => lib.open(b, url, { w: 960, h: 540, errors }))), both = [one, two];
  const till = async (p, what, secs = 30) => { const t = Date.now(); for (;;) { if (await p.evaluate(s => !!new Function('return ' + s)(), what)) return true; if (Date.now() - t > secs * 1000) return false; await wait(100); } };
  const all = async (what, secs) => (await Promise.all(both.map(p => till(p, what, secs)))).every(Boolean);
  for (const p of both) await p.evaluate(() => {
    __draw = false; const g = __game; g.settings.quality = 'low'; g.host.applySettings();
    window.__go = async (code, seat, token) => {
      const net = await g.online(), r = window.__room = { ...window.__room, code: code ?? (await net.openRoom()).code, over: '' }; r.matches ??= 0; r.token = token ?? net.newToken();
      r.o = net.enterRoom(r.code, { token: r.token, seat, outfit: 'outfit-floor', decal: 'decal-plain', hat: -1, back: 0, parts: 0 }, {
        match: s => { r.matches++; r.s = s; const { mode, minutes, difficulty } = r.o.view.settings; g.startMatch({ mode, minutes, difficulty, seat: s.me }, s); },
        over: why => { r.over = why; },
      }); return r.code;
    };
  });
  const shot = async (p, name) => { if (!shots) return; await p.evaluate(async () => { __draw = true; for (let i = 0; i < 6; i++) await new Promise(r => requestAnimationFrame(r)); }); await p.screenshot({ path: `${shots}-${name}.png` }); await p.evaluate(() => { __draw = false; }); };

  const code = await one.evaluate(() => __go(null, 2)); await till(one, '__room.o.view'); const typed = `${code.slice(0, 2)} ${code.slice(2)}`.toLowerCase();
  await two.evaluate(c => __go(c, 9), typed);
  const there = await all('__room.o.view && __room.o.view.people.length === 2', 10); ok(there, 'one opens a room, and the other comes in by its code', `${code}, typed "${typed}"`); if (!there) process.exit(1);
  await one.evaluate(() => { __room.o.set({ mode: 'toyrun', minutes: 5, difficulty: 0 }); __room.o.start(); });
  const room = server.rooms.get(code).room; ok(await all("__game.state === 'play' && __game.w.ms.phase === 'play'", 60), 'the host starts, and the horn goes on both screens'); const w = room.game.w;

  // one walks, and the other sees it
  const from = { x: w.shoppers[2].x, y: w.shoppers[2].y }; await one.keyboard.down('KeyW'); await wait(1200); await one.keyboard.up('KeyW'); await wait(900);
  const s = w.shoppers[2], far = Math.hypot(s.x - from.x, s.y - from.y), seen = await two.evaluate(() => { const s = __game.w.shoppers[2]; return [s.x, s.y]; });
  ok(far > 1.5 && Math.hypot(seen[0] - s.x, seen[1] - s.y) < 0.01, 'what one does, the other sees', `${far.toFixed(1)} m`);
  await two.keyboard.down('KeyD'); await wait(700); await two.keyboard.up('KeyD'); await shot(one, 'one'); await shot(two, 'two');

  // the line goes
  await two.evaluate(() => { __room.o.socket.close(); }); await till(two, '__room.over'); await wait(1500); const away = w.shoppers[9].away;
  await two.evaluate(() => __go(__room.code, 9, __room.token)); ok(await till(two, "__room.matches === 2 && __room.s.w === __game.w && __game.state === 'play' && __game.w.ms.phase === 'play'", 60) && away > 0 && w.shoppers[9].away === 0 && !w.shoppers[9].bot, 'the line goes, and with it back so is the contestant', `${away.toFixed(1)} s of twenty left`);
  ok(await two.evaluate(() => __room.s.me === 9), 'the same one');

  // the buzzer, and the second page is put away while it goes: no frames, until somebody looks at it again
  // (not before there is something to give awards for)
  const due = () => ['downs', 'rams', 'strikes', 'air', 'stolen', 'taunts', 'slips'].filter(k => w.shoppers.some(s => s.stat[k] > 0)).length; for (let i = 0; i < 120 && due() < 3; i++) await wait(500);
  await two.evaluate(() => { __own(); }); w.ms.duration = w.time + 2; await wait(5000); const slept = await two.evaluate(() => { __free(); return __game.state; }); ok(slept === 'play' && w.ms.phase === 'ended', 'the buzzer goes while one page is put away', slept);
  const results = await all("__game.state === 'results'", 90); await wait(1500);
  const say = p => p.evaluate(() => ({ state: __game.state, winners: __game.w.ms.winners, scores: __game.w.shoppers.map(s => s.score), awards: document.querySelectorAll('.aw-r').length, last: __room.o.view.last })), [x, y] = [await say(one), await say(two)];
  ok(results && due() > 0 && x.awards === due() && y.awards === due(), 'the buzzer, the ending and the results, on both', `${x.state} ${y.state}, ${x.awards} and ${y.awards} awards of ${due()}`);
  ok(JSON.stringify([x.winners, x.scores]) === JSON.stringify([y.winners, y.scores]) && JSON.stringify([w.ms.winners, w.shoppers.map(s => s.score)]) === JSON.stringify([x.winners, x.scores]) && JSON.stringify(x.last) === JSON.stringify(y.last) && x.last.scores.join() === x.scores.join(), 'and they are the same', `won by ${x.winners.map(i => w.shoppers[i].name)} on ${Math.max(...x.scores)}`);
  await shot(one, 'results-one'); await shot(two, 'results-two');

  // once more
  await one.evaluate(() => { __room.o.start(true); });
  ok(await all("__game.state === 'play' && __game.w.ms.phase !== 'ended' && __game.w.tick > 60", 60) && room.game.w !== w && room.game.w.opts.seed === w.opts.seed, 'a rematch, on the same floor');
  await one.evaluate(() => { __room.o.leave(); }); ok(await till(two, '__room.o.host && __room.o.view.people.length === 1'), 'the host goes, and the other has the room');
  ok(!errors.length, 'no errors on either page', errors.slice(0, 4).join(' / '));
  await b.close(); server.stop(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

// An evening with friends, start to finish, as people would have it: real pages with the dev build in them, a server for
// Node, and everything done with keys, a controller's buttons and a finger.
//   npm run dev && node tools/bundle.mjs tools/party-server.ts out/party-server.cjs && node tools/party-match.cjs [shot prefix]
// One opens a room from the title, one types its code, one follows its link on a phone, and five more are scripts: eight
// people. They pick, get ready and play three matches in a row, with a rematch, a line that drops, somebody who arrives
// in the middle and looks on, a server that falls over and is back half a minute later, and a host who goes home. (The matches are cut short: tools/room-match.cjs and room-live.ts
// look at what is in them.)
const { mkdtempSync, rmSync } = require('node:fs'), { tmpdir } = require('node:os'), { join } = require('node:path');
const { serve, knockout } = require('../out/party-server.cjs'), lib = require('./ending-lib.cjs'), WebSocket = require('ws');
const [shots] = process.argv.slice(2), wait = ms => new Promise(r => setTimeout(r, ms));
let bad = 0, away = false; /* the server has been put out of reach, and the browser says so */ const errors = [], t0 = Date.now();
const ok = (c, label, detail = '') => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${label}${detail !== '' ? ' · ' + detail : ''}  (${((Date.now() - t0) / 1000).toFixed(0)} s)`); return c; };
const need = (...a) => { if (!ok(...a)) { console.log('nothing after this means anything', errors.slice(0, 3)); process.exit(1); } };
(async () => {
  const saves = mkdtempSync(join(tmpdir(), 'aisle-riot-')); process.on('exit', () => rmSync(saves, { recursive: true, force: true }));
  let server = await serve({ port: 0, files: 'out', saves }); const b = await lib.launch(), url = `http://127.0.0.1:${server.port}/dev.html`;
  const page = async (o = {}, hash = '') => {
    const c = await b.newContext({ viewport: { width: o.w ?? 960, height: o.h ?? 540 }, hasTouch: !!o.touch, isMobile: !!o.touch }), p = await c.newPage();
    p.on('pageerror', e => errors.push(String(e.stack || e).slice(0, 300))); p.on('console', m => { if (m.type() === 'error' && !(away && /ERR_CONNECTION_REFUSED/.test(m.text()))) errors.push(m.text().slice(0, 200)); });
    if (o.pad) await p.addInitScript(() => { const pad = window.__pad = { id: 'Scripted Pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) }; navigator.getGamepads = () => [pad, null, null, null]; });
    if (o.profile) await p.addInitScript(o => { if (!localStorage.getItem('aisle-riot.profile')) localStorage.setItem('aisle-riot.profile', JSON.stringify({ version: 2, ...o })); }, o.profile);
    // (nothing is drawn: this is about what happens, and software drawing would be most of the evening)
    await p.addInitScript(() => { localStorage.setItem('aisle-riot.settings', JSON.stringify({ version: 5, quality: 'low', music: 0, master: 0 })); let g; Object.defineProperty(window, '__game', { configurable: true, get: () => g, set: v => { g = v; const R = v.view.renderer, draw = R.render, pr = v.view.captureProbe; window.__draw = false; R.render = function (...a) { if (window.__draw) return draw.apply(R, a); }; v.view.captureProbe = function (...a) { if (window.__draw) return pr.apply(v.view, a); }; } }); });
    await p.goto(url + hash); await p.waitForFunction(() => window.__game && !document.getElementById('boot'), null, { timeout: 60000 }); return p;
  };
  const till = async (p, what, secs = 30) => { const t = Date.now(); for (;;) { if (await p.evaluate(s => !!new Function('return ' + s)(), what)) return true; if (Date.now() - t > secs * 1000) return false; await wait(80); } };
  const at = (p, what) => p.evaluate(s => new Function('return ' + s)(), what), words = (p, s) => p.evaluate(s => document.querySelector(s)?.textContent ?? '', s);
  const press = async (p, i) => { await p.evaluate(i => { __pad.buttons[i].pressed = true; __pad.buttons[i].value = 1; }, i); await wait(120); await p.evaluate(i => { __pad.buttons[i].pressed = false; __pad.buttons[i].value = 0; }, i); await wait(120); };
  const tap = async (p, sel) => { const r = await p.evaluate(s => { const b = document.querySelector(s).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }, sel); await p.touchscreen.tap(...r); };
  const shot = async (p, name) => { if (!shots) return; await p.evaluate(async () => { __draw = true; for (let i = 0; i < 2 || (__game.view.busy && i < 60); i++) await new Promise(r => requestAnimationFrame(r)); }); await p.screenshot({ path: `${shots}-${name}.png` }); await p.evaluate(() => { __draw = false; }); };
  const script = (code, seat) => new Promise(done => { const s = new WebSocket(`ws://127.0.0.1:${server.port}/rooms/${code}`); s.on('open', () => { s.send(JSON.stringify({ t: 'join', v: ver, token: `a-friend-called-${seat}-or-so`, seat, outfit: '', decal: '', hat: -1, back: 0, parts: 0 })); setTimeout(() => done(s), 60); }); s.on('message', m => { if (m[0] !== 123) return; const j = JSON.parse(m); if (j.t === 'ping') s.send(JSON.stringify({ t: 'pong', n: j.n })); }); });
  const ver = (await (await fetch(`http://127.0.0.1:${server.port}/rooms`)).json()).v;

  // what two of them have earned, and come in: everything there is for a cart and a cape; and a jet pack and the paper crown
  const FLASH = { xp: 50000, stamps: ['champion'], outfit: 'outfit-mint', back: 'cape', parts: ['streamers', 'duck', 'flaps', 'horn', 'lamps', 'bullbar', 'spoiler', 'sail'] }, CROWN = { xp: 50000, hat: 16, paper: true, back: 'jet', parts: ['duck'] };
  const on = (p, seat) => at(p, `JSON.stringify(__game.DRESS[${seat}])`), PLAIN = JSON.stringify({ hat: -1, back: 0, parts: 0 }), CAPE = JSON.stringify({ hat: -1, back: 6, parts: 255 }), JET = JSON.stringify({ hat: 16, back: 5, parts: 2 });
  /** everybody sees both of them as they are, and everybody else as they come */
  const dressed = async (ps, a, b) => { for (const p of ps) for (let i = 0; i < 16; i++) if (await on(p, i) !== (i === a ? CAPE : i === b ? JET : PLAIN)) return false; return true; };

  // ---------- getting in ----------
  const [one, two] = await Promise.all([page({ profile: FLASH }), page({ pad: true, profile: CROWN })]);
  need((await Promise.all([one, two].map(p => till(p, "document.querySelector('.btn-online')", 20)))).every(Boolean), 'the title offers to play online, where there are rooms');
  await one.keyboard.press('Escape'); await at(one, "document.querySelector('.btn-online').click()"); await one.keyboard.press('ArrowDown'); await one.keyboard.press('ArrowDown'); await one.keyboard.press('Enter');
  need(await till(one, "__game.state === 'lineup'", 20), 'one opens a room with the keyboard'); const code = await at(one, '__game.party.code'); let room = server.rooms.get(code).room;
  ok(await at(one, 'location.hash') === '#' + code && await words(one, '.rm-code') === code && await at(one, "!!document.querySelector('.rm-qr path')"), 'its code is on the screen, in the address and in the square', code);
  // the second: a wrong code first, typed; then the right one, letter by letter with the controller
  await at(two, "document.querySelector('.btn-online').click()"); const wrong = code === 'XXXXX' ? 'WWWWW' : 'XXXXX'; await two.keyboard.type(wrong.toLowerCase());
  ok(await till(two, "/no room/.test(document.querySelector('.rm-say').textContent)", 10) && await at(two, "__game.ui.room.page") === 'door', 'a code that is no room says so, and is still there to be put right', await words(two, '.rm-say'));
  for (let i = 0; i < 5; i++) await press(two, 1); ok(await at(two, "[...document.querySelectorAll('.rm-slot')].every(e => !e.textContent)"), 'B on the controller rubs it out');
  const LET = await at(two, "[...document.querySelectorAll('.rm-letter')].map(e => e.textContent).join('')"); for (let i = 0; i < 6 && !await at(two, "!!document.querySelector('.rm-letter.is-focus')"); i++) await press(two, 13); let cur = 0;
  ok(await at(two, "document.querySelector('.rm-letter.is-focus')?.textContent") !== undefined, 'down on the pad goes to the letters'); cur = LET.indexOf(await at(two, "document.querySelector('.rm-letter.is-focus').textContent"));
  for (const l of code) { const to = LET.indexOf(l); while (Math.floor(cur / 7) !== Math.floor(to / 7)) { const d = to > cur ? 1 : -1; await press(two, d > 0 ? 13 : 12); cur += d * 7; } while (cur !== to) { const d = to > cur ? 1 : -1; await press(two, d > 0 ? 15 : 14); cur += d; } await press(two, 0); }
  need(await till(two, "__game.state === 'lineup'", 20), 'two gets in by the code, spelled out with a controller');
  // the third: a link, on a phone held upright
  const three = await page({ w: 390, h: 844, touch: true }, '#' + code); need(await till(three, "__game.state === 'lineup'", 30), 'three follows the link on a phone, and is in the line');
  let more = []; for (const s of [5, 6, 7, 11, 14]) more.push(await script(code, s)); ok(await till(one, '__game.party.view.people.length === 8', 10), 'five more: eight people');
  ok(new Set(room.people.map(p => p.seat)).size === 8, 'nobody is standing on anybody', room.people.map(p => p.seat).join(' '));

  // ---------- picking, and being ready ----------
  const was = await at(two, '__game.party.seat'); await press(two, 5); ok(await till(two, `__game.party.seat > ${was}`, 5), 'the right bumper: the next contestant along', `${was} to ${await at(two, '__game.party.seat')}`);
  await tap(three, '.rm-arrow:not(.l)'); await tap(three, '.rm-arrow:not(.l)'); await tap(three, '.rm-arrow:not(.l)'); await wait(900); const third = await at(three, '__game.party.seat');
  ok(third === room.people[2].seat && ![5, 6, 7, 11, 14].includes(third) && new Set(room.people.map(p => p.seat)).size === 8, 'a finger on the arrow: along the line, past whoever is taken', `to ${third}`);
  await tap(three, '.rm-main'); await press(two, 9); for (const s of more) s.send(JSON.stringify({ t: 'ready', on: true }));
  ok(await till(one, '__game.party.view.people.filter(p => p.ready).length === 7', 6), 'everybody else says that they are ready: a tap, the menu button', await words(one, '.rm-note'));
  if (shots) { await shot(one, 'line'); await shot(three, 'phone'); }
  await at(one, "[...document.querySelectorAll('.rm-show .seg-o')].find(e => e.textContent === '5 MIN').click()"); ok(await till(two, '__game.party.view.settings.minutes === 5', 5) && /5 minutes/.test(await words(three, '.rm-show-s')), 'the host picks a shorter show, and everybody sees it', await words(three, '.rm-show-s'));

  { const [a, b] = [await at(one, '__game.party.seat'), await at(two, '__game.party.seat')]; await wait(300); ok(await dressed([one, two, three], a, b), 'and everybody sees what two of them have earned, on whoever they have picked', `${await on(three, a)} on ${a}, ${await on(three, b)} on ${b}`); }

  // ---------- three in a row ----------
  // (an ending is half a minute of show, and several on a machine with no graphics: everybody skips ahead, as anybody may)
  const receipt = async (p, what, secs = 60) => { for (const t = Date.now(); Date.now() - t < secs * 1000; await wait(400)) { if (await at(p, what)) return true; await at(p, "__game.state === 'ending' && __game.ui.nav('accept')"); } return false; };
  const pages = [one, two, three], receipts = async () => (await Promise.all(pages.map(p => receipt(p, "__game.state === 'results'")))).every(Boolean), all = async (what, secs) => (await Promise.all(pages.map(p => till(p, what, secs)))).every(Boolean), seats = await Promise.all(pages.map(p => at(p, '__game.party.seat')));
  await one.keyboard.press('Enter'); if (await at(one, "__game.state") === 'lineup' && !room.game) { await wait(400); if (!room.game) await at(one, '__game.ui.main()'); }
  need(await all("__game.state === 'play'", 20), 'the first: the host starts the show, and it is on every screen'); const first = room.game.w;
  ok((await Promise.all(pages.map(p => at(p, '__game.me')))).join() === seats.join(), 'everybody is who they picked', seats.join(' ')); ok(await dressed(pages, seats[0], seats[1]), 'in what they have on');
  ok(await till(three, "!document.querySelector('.turn').classList.contains('off')", 5), 'the phone held upright is asked to be turned'); await three.setViewportSize({ width: 844, height: 390 }); ok(await till(three, "document.querySelector('.turn').classList.contains('off')", 5), 'and no longer is once it has been');
  ok(await all("__game.w.ms.phase === 'play'", 40), 'the horn goes');
  // the menu does not stop a show that other people are in, and the way out says what it costs
  await one.keyboard.press('Escape'); await at(one, "__game.ui.screen === 'pause' || __game.host.pause?.()"); const tick = await at(one, '__game.w.tick'); await wait(500);
  ok(await at(one, '__game.w.tick') > tick, 'the show goes on behind the menu', await at(one, "[...document.querySelectorAll('.menus .btn-big')].map(e => e.textContent).join(', ')")); if (await at(one, "__game.ui.screen === 'pause'")) await at(one, '__game.host.resume()');
  first.ms.duration = first.time + 1.5; need(await receipts(), 'the buzzer, the ending, and a receipt for everybody');
  if (shots) await shot(one, 'receipt');
  await press(two, 0); await tap(three, '.res-foot .btn'); ok(await till(one, "/2 of 7 ready/.test(document.querySelector('.res-room').textContent)", 10), 'two of them would like another', await words(one, '.res-room'));
  await at(one, "document.querySelector('.res-foot .btn').click()"); need(await all(`__game.state === 'play' && __game.w.tick < 3000`, 30) && room.game.w !== first, 'the second: a rematch'); let second = room.game.w; ok(second.opts.seed === first.opts.seed, 'on the same floor');

  // somebody new walks in on it; and the second player's line goes, and comes back by itself
  await all("__game.w.ms.phase === 'play'", 40); const four = await page({}, '#' + code); ok(await till(four, "__game.state === 'watch' && __game.ui.screen === 'room'", 30), 'a ninth follows the link in the middle of it, and looks on', await words(four, '.rm-watch-s')); if (shots) await shot(four, 'watch');
  const who = await words(four, '.rm-watch-n'); await four.keyboard.press('ArrowRight'); await wait(400); ok(await words(four, '.rm-watch-n') !== who, 'at whoever they like', `${who}, ${await words(four, '.rm-watch-n')}`);
  await at(two, "(__game.w.__same = 1, __game.party.online.socket.close())"); ok(await till(two, "!document.querySelector('.net-down').classList.contains('off') || __game.party.line === 'in' && !__game.w.__same", 5), 'two loses the line, and is told');
  ok(await till(two, "__game.party.line === 'in' && !__game.w.__same && __game.state === 'play' && document.querySelector('.net-down').classList.contains('off')", 15) && await at(two, '__game.me') === seats[1], 'and is back in it as the same contestant, without having done anything', `${await at(two, '__game.me')}`);
  // the server falls over, with everybody in it, and is not back before anybody's place would have been given away
  await wait(5500); const { port } = server, lost = second.tick; away = true; server.crash(); pages.push(four); ok(await all("!document.querySelector('.net-down').classList.contains('off')", 8), 'the server falls over, and everybody is told that the line has gone', await words(one, '.net-down-c'));
  ok(await till(one, "/Still trying/.test(document.querySelector('.net-down-s').textContent)", 30), 'twenty seconds later they are told why it may be, and that it is still being tried', await words(one, '.net-down-s')); if (shots) await shot(one, 'away');
  await one.keyboard.press('Escape'); ok(await till(one, "__game.ui.screen === 'pause' && document.querySelector('.net-down').classList.contains('off')", 5), 'the menu can be got at, for whoever would rather leave', await words(one, '.net-tip')); if (shots) await shot(one, 'away-menu'); await at(one, '__game.host.resume()');
  server = await serve({ port, files: 'out', saves }); setTimeout(() => { away = false; }, 5000); ok(await all("__game.party.line === 'in' && __game.party.waiting > 0", 12), 'the server is back, and so is everybody with a page, who hear that the show waits for the rest', await words(one, '.net-tip'));
  const still = await at(one, '__game.w.tick'), stands = server.rooms.get(code).room.game.w.tick; if (shots) await one.screenshot({ path: `${shots}-held.png` }); // (nothing is drawn but the words: a frame takes longer than the wait)
  more = await Promise.all([5, 6, 7, 11, 14].map(s => script(code, s))); room = server.rooms.get(code).room; const again = room.game.w;
  ok(again !== second && stands === still && lost >= still && lost - still < 330 && await all("__game.party.waiting === 0", 5) && await till(one, `__game.w.tick > ${still} + 30`, 5), 'they are, and it goes on from where it was', `${((lost - still) / 60).toFixed(1)} s before it stopped`);
  ok((await Promise.all(pages.slice(0, 3).map(p => at(p, '__game.me')))).join() === seats.join() && await at(four, "__game.state") === 'watch' && again.shoppers.every(s => !s.gone && !(s.away > 0)), 'as who they were, with nobody missing'); second = again; pages.pop();
  second.ms.duration = second.time + 1.5; need(await receipts(), 'the second one ends for everybody'); ok(await receipt(four, "__game.state === 'lineup' && __game.party.seat >= 0"), 'whoever was looking on is in the line for the next', `as ${await at(four, '__game.party.seat')}`);

  // a different show, from the line-up
  await at(one, "document.querySelectorAll('.res-foot .btn')[1].click()"); need(await till(one, "__game.state === 'lineup'", 10), 'back to the line-up'); await till(one, '!__game.party.view.playing', 12);
  await at(one, "[...document.querySelectorAll('.rm-show .seg-o')].find(e => e.textContent === 'LAST SHOPPER').click()"); await wait(200); await at(one, '__game.ui.main()'); pages.push(four);
  need(await all("__game.state === 'play' && __game.w.mode === 'lss'", 30), 'the third: Last Shopper Standing, with nine, straight from the receipt for those who were still reading it'); const last = room.game.w; await all("__game.w.ms.phase === 'play'", 40);
  for (const s of last.shoppers) if (s.id !== seats[1]) { knockout(last, s, -1, 'test'); s.outAt = last.tick + 1; await wait(120); } // (between two steps: it counts in the next)
  need(await till(two, "__game.w.ms.phase === 'ended'", 10), 'and it ends too'); need(await receipts(), 'with a receipt for everybody'); ok(last.ms.winners.join() === String(seats[1]), 'for the last one standing', `${last.ms.winners.join()}`); ok(await words(two, '.res-title') === 'LAST SHOPPER STANDING', 'three matches in a row, and the winner has it in writing', await words(two, '.res-title'));

  // ---------- two builds that do not go together ----------
  // (the same build, on a page that says it is another one: then it is the room that is behind, or it is the page)
  { const five = await page(); await five.evaluate(() => { const send = WebSocket.prototype.send; WebSocket.prototype.send = function (m) { return send.call(this, typeof m === 'string' ? m.replace(/"v":"[^"]*"/, '"v":"another"') : m); }; });
    await at(five, `__game.host.room.enter('${code}')`); ok(await till(five, "/VERSION BEHIND/.test(document.querySelector('.rm-gone-t')?.textContent)", 10) && await at(five, "!/RELOAD/.test(document.querySelector('.room').textContent)"), 'a room that is older than the page: there is no use in reloading, and it does not say so', await words(five, '.rm-gone-t'));
    await five.route('**/rooms', r => (r.request().method() === 'GET' ? r.fulfill({ json: { rooms: true, v: 'another' } }) : r.continue())); await at(five, `__game.host.room.enter('${code}')`); ok(await till(five, "/RELOAD THE PAGE/.test(document.querySelector('.room').textContent)", 10), 'a page that is older than the room: it offers to reload', await words(five, '.rm-gone-t')); if (shots) await shot(five, 'old');
    await five.unroute('**/rooms'); await at(five, "[...document.querySelectorAll('.room .btn')].find(e => /RELOAD/.test(e.textContent)).click()"); await five.waitForFunction(() => window.__game && !document.getElementById('boot'), null, { timeout: 60000 }); ok(await till(five, "__game.party.line === 'in' && __game.state === 'lineup'", 30), 'and is in the room when it has'); await at(five, '__game.host.room.leave()'); await five.close(); }

  // ---------- going home ----------
  await at(one, "document.querySelectorAll('.res-foot .btn')[2].click()"); ok(await till(one, "__game.state === 'title' && __game.party.line === 'off'", 10) && await at(one, 'location.hash') === '', 'the host goes home, to the title');
  ok(await till(two, '__game.party.host && __game.party.view.people.length === 8', 10), 'and the next in line has the room', await words(two, '.res-room'));
  // the page is reloaded: the same person, not another one
  const mine = await at(two, '__game.party.view.you'); await two.reload(); await two.waitForFunction(() => window.__game); ok(await till(two, "__game.state === 'lineup'", 30) && await at(two, '__game.party.view.you') === mine && await at(two, '__game.party.seat') === seats[1], 'a page that is loaded again is the same person in the same place');
  room.close('closed', Date.now()); ok(await till(two, "__game.ui.room.page === 'gone'", 10) && await till(three, "__game.party.line === 'off'", 10) && await at(three, "__game.state") === 'results', 'a room that closes says so in the line, and takes nobody\u2019s receipt away', `${await words(two, '.rm-gone-t')}; ${await at(three, "[...document.querySelectorAll('.res-foot .btn')].map(e => e.textContent).join(', ')")}`);
  ok(!errors.length, 'no errors on any page', errors.slice(0, 4).join(' / '));
  await b.close(); server.stop(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e, errors.slice(0, 3)); process.exit(1); });

// Playing with whoever is there, as people would have it: real pages with the dev build in them, a server for Node, and
// everything done with keys, a controller's buttons and a finger.
//   npm run dev && node tools/bundle.mjs tools/party-server.ts out/party-server.cjs && node tools/public-match.cjs [shot prefix]
// One presses play with nobody else about, and has to be on the floor within half a minute. The next one is sent into the
// same line, a third comes in late on a phone and takes over from a bot. Somebody falls asleep, somebody walks out, and
// whoever is left is in the next show without having done anything. (The first match is cut short.)
const { mkdtempSync, rmSync } = require('node:fs'), { tmpdir } = require('node:os'), { join } = require('node:path');
const { serve } = require('../out/party-server.cjs'), lib = require('./ending-lib.cjs');
const [shots] = process.argv.slice(2), wait = ms => new Promise(r => setTimeout(r, ms));
let bad = 0, away = false; const errors = [], t0 = Date.now();
const ok = (c, label, detail = '') => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${label}${detail !== '' ? ' · ' + detail : ''}  (${((Date.now() - t0) / 1000).toFixed(0)} s)`); return c; };
const need = (...a) => { if (!ok(...a)) { console.log('nothing after this means anything', errors.slice(0, 3)); process.exit(1); } };
(async () => {
  const saves = mkdtempSync(join(tmpdir(), 'aisle-riot-')); process.on('exit', () => rmSync(saves, { recursive: true, force: true }));
  let server = await serve({ port: 0, files: 'out', saves }); const b = await lib.launch(), url = `http://127.0.0.1:${server.port}/dev.html`;
  const page = async (o = {}, hash = '') => {
    const c = await b.newContext({ viewport: { width: o.w ?? 960, height: o.h ?? 540 }, hasTouch: !!o.touch, isMobile: !!o.touch }), p = await c.newPage();
    p.on('pageerror', e => errors.push(String(e.stack || e).slice(0, 300))); p.on('console', m => { if (m.type() === 'error' && !(away && /ERR_CONNECTION_REFUSED/.test(m.text()))) errors.push(m.text().slice(0, 200)); });
    if (o.pad) await p.addInitScript(() => { const pad = window.__pad = { id: 'Scripted Pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) }; navigator.getGamepads = () => [pad, null, null, null]; });
    // (nothing is drawn: this is about what happens, and software drawing would be most of the evening)
    await p.addInitScript(() => { localStorage.setItem('aisle-riot.settings', JSON.stringify({ version: 5, quality: 'low', music: 0, master: 0 })); let g; Object.defineProperty(window, '__game', { configurable: true, get: () => g, set: v => { g = v; const R = v.view.renderer, draw = R.render, pr = v.view.captureProbe; window.__draw = false; R.render = function (...a) { if (window.__draw) return draw.apply(R, a); }; v.view.captureProbe = function (...a) { if (window.__draw) return pr.apply(v.view, a); }; } }); });
    await p.goto(url + hash); await p.waitForFunction(() => window.__game && !document.getElementById('boot'), null, { timeout: 60000 }); return p;
  };
  const till = async (p, what, secs = 30) => { const t = Date.now(); for (;;) { if (await p.evaluate(s => !!new Function('return ' + s)(), what)) return true; if (Date.now() - t > secs * 1000) return false; await wait(80); } };
  const at = (p, what) => p.evaluate(s => new Function('return ' + s)(), what), words = (p, s) => p.evaluate(s => document.querySelector(s)?.textContent ?? '', s);
  const press = async (p, i) => { await p.evaluate(i => { __pad.buttons[i].pressed = true; __pad.buttons[i].value = 1; }, i); await wait(120); await p.evaluate(i => { __pad.buttons[i].pressed = false; __pad.buttons[i].value = 0; }, i); await wait(120); };
  const tap = async (p, sel) => { const r = await p.evaluate(s => { const b = document.querySelector(s).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }, sel); await p.touchscreen.tap(...r); };
  // (the people start as simple stand-ins, and each is swapped for the modelled one once it has been drawn, a part a frame. With
  // no graphics card that takes a while, and a picture of the stand-ins is a picture of the wrong game)
  const dressed = async p => { const { width, height } = p.viewportSize(); await p.setViewportSize({ width: 240, height: 135 }); await p.evaluate(() => { __draw = true; }); await p.waitForFunction(() => __game.view.actors?.rigs.every(r => r.kid?.live), null, { timeout: 90000, polling: 300 }); await p.evaluate(() => { __draw = false; }); await p.setViewportSize({ width, height }); };
  const shot = async (p, name) => { if (!shots) return; await p.evaluate(async () => { __draw = true; for (let i = 0; i < 2 || (__game.view.busy && i < 60); i++) await new Promise(r => requestAnimationFrame(r)); }); await p.screenshot({ path: `${shots}-${name}.png` }); await p.evaluate(() => { __draw = false; }); };
  const room = () => [...server.rooms.values()].map(k => k.room).find(r => r.anybody), guest = async p => { const you = await at(p, '__game.party.view.you'); return room().people.find(o => o.id === you); };

  // ---------- nobody else about ----------
  const [one, two, three] = await Promise.all([page(), page({ pad: true }), page({ w: 844, h: 390, touch: true })]);
  need((await Promise.all([one, two].map(p => till(p, "document.querySelector('.btn-online')", 20)))).every(Boolean), 'the title offers to play online');
  if (shots) for (const p of [one, two, three]) await dressed(p);
  await one.keyboard.press('Escape'); await at(one, "document.querySelector('.btn-online').click()"); if (shots) await shot(one, 'door');
  const pressed = Date.now(), since = () => (Date.now() - pressed) / 1000; await one.keyboard.press('Enter');
  need(await till(one, "__game.state === 'lineup'", 10), 'enter is play: into a line-up', `${since().toFixed(1)} s`);
  ok(await at(one, "!document.querySelector('.rm-code') && !document.querySelector('.rm-qr') && +document.querySelector('.rm-count-n').textContent > 5"), 'with no code to give anybody, and the seconds until the doors open', await words(one, '.rm-count'));
  if (shots) await shot(one, 'line');
  await one.keyboard.press('ArrowRight'); await wait(500); const pick = await at(one, '__game.party.seat');
  await at(two, "document.querySelector('.btn-online').click()"); await press(two, 0); need(await till(two, "__game.state === 'lineup'", 10), 'somebody else presses A, and is in a line too'); ok(server.rooms.size === 1 && room().people.length === 2, 'the same one', await words(two, '.room .brand-kick'));
  need(await till(one, "__game.state === 'play'", 25), 'it goes in by itself', `${since().toFixed(1)} s`); need(await till(one, "__game.w.ms.phase === 'play'", 20), 'and there is the horn'); const horn = since();
  ok(horn <= 30, 'from play to the horn in half a minute', `${horn.toFixed(1)} s`); ok(await at(one, '__game.me') === pick && room().game.w.shoppers.filter(s => s.bot).length === 14, 'as who they picked, with fourteen bots', `contestant ${pick}`);
  const { w } = room().game;

  // ---------- nobody is told where everybody is ----------
  await wait(4000); const seen = await at(one, '__game.w.shoppers.map(s => [s.x, s.y, s.score, s.dept])'), told = seen.filter((s, i) => i !== pick && s[0] > -100).length;
  ok(told < 15 && seen.every((s, i) => s[0] === undefined || s[0] < -100 || Math.hypot(s[0] - w.shoppers[i].x, s[1] - w.shoppers[i].y) < 8), 'the page is only told about those who could be on its screen', `${told} of 15`);

  // ---------- somebody comes late ----------
  await till(three, "document.querySelector('.btn-online')", 20); await at(three, "document.querySelector('.btn-online').click()"); await wait(200); if (shots) await shot(three, 'phone-door'); await tap(three, '.rm-play');
  need(await till(three, "__game.state === 'play' && __game.w.ms.phase === 'play'", 15), 'a third taps play on a phone, and is in the show that is on'); const late = await at(three, '__game.me');
  ok(server.rooms.size === 1 && !w.shoppers[late].bot && w.shoppers[late].protect > 0 || (await wait(300), !w.shoppers[late].bot), 'in the place of a bot, as it stood', `contestant ${late}, with ${w.shoppers[late].score} on the board`); if (shots) await shot(three, 'phone-late');

  // ---------- somebody is asleep, and somebody goes ----------
  (await guest(two)).place.inbox.idle = 60 * 25.5; ok(await till(two, "/STILL THERE/.test(document.querySelector('.net-down:not(.off)')?.textContent)", 4), 'somebody who does not touch the controls is asked whether they are there', await words(two, '.net-down-c')); if (shots) await shot(two, 'asleep');
  await two.evaluate(() => { __pad.axes[1] = -1; }); ok(await till(two, "document.querySelector('.net-down').classList.contains('off')", 4), 'and is not, once they do'); await two.evaluate(() => { __pad.axes[1] = 0; }); await wait(700);
  const sleeper = await at(two, '__game.me'); (await guest(two)).place.inbox.idle = 60 * 46; ok(await till(two, "/A BOT HAS YOUR CART/.test(document.querySelector('.rm-gone-t')?.textContent)", 5), 'after that a bot has their cart', await words(two, '.room .brand-sub')); ok(await (async () => { for (let i = 0; i < 30 && !w.shoppers[sleeper].bot; i++) await wait(50); return w.shoppers[sleeper].bot && !w.shoppers[sleeper].gone; })(), 'and plays on with it'); if (shots) await shot(two, 'gone');
  await press(two, 0); need(await till(two, "__game.state === 'play' && __game.w.ms.phase === 'play'", 15) && await at(two, '__game.me') === sleeper, 'A plays again: back into the same show, as who they were'); 
  await at(three, '__game.host.room.leave()'); ok(await (async () => { for (let i = 0; i < 40 && !w.shoppers[late].bot; i++) await wait(50); return w.shoppers[late].bot && !w.shoppers[late].gone && w.shoppers[late].state !== 'out'; })() && await at(three, "__game.state === 'title'"), 'whoever walks out leaves a bot in their place, and not a gap');

  // ---------- and again ----------
  w.ms.duration = w.time + 1.5; const receipt = async (p, secs = 60) => { for (const t = Date.now(); Date.now() - t < secs * 1000; await wait(400)) { if (await at(p, "__game.state === 'results'")) return true; await at(p, "__game.state === 'ending' && __game.ui.nav('accept')"); } return false; };
  need((await Promise.all([one, two].map(p => receipt(p)))).every(Boolean), 'the buzzer, the ending and a receipt for both'); ok(await till(one, "/A new floor in \\d+/.test(document.querySelector('.res-room').textContent)", 10), 'the receipt says when the next one is', await words(one, '.res-room')); if (shots) await shot(one, 'receipt');
  await at(two, "document.querySelector('.res-foot .btn').click()"); ok(await till(two, "__game.state === 'lineup' && +document.querySelector('.rm-count-n').textContent > 0 && __game.party.mine.ready", 10), 'one goes back to the line, ready', await words(two, '.rm-count')); await at(one, "document.querySelector('.res-foot .btn').click()"); ok(await till(one, '__game.party.starts > 0 && __game.party.starts < 3000', 5), 'and when both have, there is nothing to wait for', `${await at(one, 'Math.round(__game.party.starts)')} ms`);
  need((await Promise.all([one, two].map(p => till(p, "__game.state === 'play' && __game.w.ms.phase !== 'ended'", 45)))).every(Boolean) && room().game.w !== w, 'and the next show starts for both of them, by itself'); ok(room().game.w.opts.seed !== w.opts.seed, 'on another floor');
  await Promise.all([one, two].map(p => at(p, '__game.host.room.leave()'))); ok(await till(one, "__game.state === 'title'", 5), 'home');

  // ---------- there is no match to be had ----------
  await two.route('**/play', r => r.fulfill({ status: 503 })); await at(two, '__game.host.room.play(null)'); ok(await till(two, "/THE STORES ARE FULL/.test(document.querySelector('.rm-gone-t')?.textContent)", 5), 'a server that has no more to give says so', await words(two, '.room .brand-sub'));
  ok(!errors.filter(e => !/503/.test(e)).length, 'no errors on any page', errors.slice(0, 4).join(' / '));
  await b.close(); server.stop(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e, errors.slice(0, 3)); process.exit(1); });

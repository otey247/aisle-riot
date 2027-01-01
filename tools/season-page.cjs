// A season with a controller, in the real page: from the title to the next episode, twice over. Once with every episode
// played through, and once with the page closed in the middle of each of them, which has to end the same.
//   npm run dev && node tools/season-page.cjs [out/dev.html] [episodes, 3] [shots, a folder]
// The contestant is played by a bot, and what is not looked at is run without a picture: software rendering is slow.
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs'), http = require('http');
const html = path.resolve(process.argv[2] || 'out/dev.html'), N = +(process.argv[3] || 3), SHOTS = process.argv[4] ? path.resolve(process.argv[4]) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
// over http, as it is played: opened from the disk, this browser does not always remember what the page before it kept
const TYPE = { '.html': 'text/html', '.json': 'application/json', '.gltf': 'model/gltf+json', '.webp': 'image/webp' };
const server = http.createServer((q, a) => { if (q.url === '/favicon.ico' || q.url === '/rooms') { a.writeHead(204); a.end(); return; } /* (no icon, and no rooms to play online in) */ const f = path.join(path.dirname(html), decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, b) => { a.writeHead(e ? 404 : 200, { 'content-type': TYPE[path.extname(f)] ?? 'application/octet-stream' }); a.end(e ? '' : b); }); });
const A = 0, B = 1, UP = 12, DOWN = 13, MENU = 9;
let bad = 0;
const ok = (is, what, more) => { if (!is) bad++; console.log(`${is ? 'ok  ' : 'FAIL'} ${what}${more !== undefined ? ': ' + (typeof more === 'string' ? more : JSON.stringify(more)) : ''}`); };

async function open(ctx) {
  const p = await ctx.newPage(); p.errs = [];
  p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) p.errs.push(m.text()); }); p.on('response', r => { if (r.status() >= 400) p.errs.push(`${r.status()} ${r.url()}`); });
  await p.addInitScript(() => {
    const pad = { id: 'Scripted Pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), vibrationActuator: { playEffect: () => Promise.resolve('complete') } };
    window.__pad = pad; navigator.getGamepads = () => [pad, null, null, null];
    if (!localStorage.getItem('aisle-riot.settings')) localStorage.setItem('aisle-riot.settings', JSON.stringify({ version: 5, quality: 'low', music: 0, master: 0, minutes: 5 }));
    if (!localStorage.getItem('aisle-riot.profile')) localStorage.setItem('aisle-riot.profile', JSON.stringify({ version: 1, practiceDone: true }));
    // the same season every time: how much chance has been used up by the time one starts depends on how fast this machine draws
    let n = 1; Math.random = () => { if (window.__pin) return 0.37; n = (n * 16807) % 2147483647; return n / 2147483647; };
  });
  await p.goto(`http://127.0.0.1:${server.address().port}/${path.basename(html)}`);
  await p.waitForFunction(() => window.__game && window.__game.state === 'title' && window.__game.ui.screen === 'title', null, { timeout: 180000 });
  await p.evaluate(() => { window.__game.input.requestLock = () => {}; window.__game.robot = true; });
  return p;
}
const frames = (p, n = 2) => p.evaluate(n => new Promise(r => { let k = 0; const f = () => (++k > n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
async function tap(p, b) { const set = v => p.evaluate(([b, v]) => { const x = window.__pad.buttons[b]; x.pressed = v; x.value = +v; }, [b, v]); await set(true); await frames(p, 2); await set(false); await frames(p, 2); }
const G = (p, f, a) => p.evaluate(f, a);
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 240000 }); };
const text = p => G(p, () => { const e = document.querySelector('.season'); return e.innerText.replace(/\s+/g, ' '); });
const focus = p => G(p, () => [...document.querySelectorAll('.is-focus')].filter(e => e.offsetParent).map(e => e.innerText.replace(/\s+/g, ' ')).pop() ?? '');
/** play on without a picture, a bot at the controls, to this second of the match or to its end */
const play = (p, to) => G(p, to => {
  const g = window.__game, w = g.w;
  while (w.ms.phase !== 'ended' && w.time < to) { w.step(); for (const e of w.events) g.ledger.note(e); }
  g.view.interp.reset(w); return { time: w.time, phase: w.ms.phase };
}, to);

async function season(halves) {
  const ctx = await (await browser()).newContext({ viewport: { width: 1280, height: 720 } }), what = halves ? 'left in the middle' : 'straight through';
  let p = await open(ctx); await frames(p, 4);
  ok((await focus(p)).includes('START A SEASON'), 'the title starts on the season', await focus(p)); await shot(p, 'title');
  await tap(p, A); await frames(p, 3); ok(await G(p, () => window.__game.ui.screen) === 'season', 'one press to the season'); await shot(p, 'start');
  await G(p, () => { window.__pin = true; }); await tap(p, A); await frames(p, 3); await G(p, () => { window.__pin = false; });
  ok((await text(p)).includes('EPISODE 1 OF 8'), 'and another starts it', await focus(p)); await shot(p, 'episode-1');
  for (let i = 0; i < N; i++) {
    await tap(p, A); await p.waitForFunction(() => window.__game.state === 'play', null, { timeout: 60000 }); await frames(p, 3);
    if (!halves && i === 1) { // the rival is found before the horn
      const foe = await G(p, () => window.__game.memory.rival);
      const plate = async (word, what, is) => { const on = await p.waitForFunction(w => { const e = document.querySelector('.fin-plate:not(.off)'); return !!e && e.innerText.toUpperCase().includes(w); }, word, { timeout: 120000 }).then(() => true, () => false); await frames(p, 6); ok(on && is, what, on ? await G(p, () => document.querySelector('.fin-plate').innerText.replace(/\s+/g, ' ')) : 'nothing'); };
      await plate('EPISODE 2', 'a card says what the episode is', true); await shot(p, 'card');
      await plate('YOUR RIVAL', 'the camera finds the rival before the horn', foe > 0); await shot(p, 'rival');
    }
    if (halves) {
      await play(p, 100 + i * 37); await p.goto('about:blank'); await p.close(); // (left as a person leaves it: that is when it is put away)
      p = await open(ctx); await frames(p, 4); await tap(p, A); await frames(p, 3); ok((await text(p)).includes('BACK TO THE TAPING'), `episode ${i + 1} is waiting where it was left`, await focus(p)); if (!i) await shot(p, 'taping');
      const was = await G(p, () => window.__game.seasonHost.taping.time);
      await tap(p, A); await p.waitForFunction(() => window.__game.state === 'play', null, { timeout: 60000 }); const now = await G(p, () => window.__game.w.time); ok(Math.abs(now - was) < 0.5, 'and goes on from there', `${was.toFixed(2)} s, ${now.toFixed(2)} s`);
    }
    await play(p, 1e9); await p.waitForFunction(() => window.__game.state !== 'play', null, { timeout: 120000 });
    await G(p, () => window.__game.finish()); await frames(p, 3); if (i === 1) await shot(p, 'receipt');
    ok((await focus(p)) === 'THE SEASON', 'the receipt leads to the table', await focus(p));
    await tap(p, A); await frames(p, 3); await shot(p, `table-${i + 1}-before`); await p.waitForTimeout(2200); await shot(p, `table-${i + 1}`);
    ok((await text(p)).includes(`EPISODE ${i + 2} OF 8`), `on to episode ${i + 2}`);
  }
  const s = await G(p, () => ({ past: window.__game.season.past, rival: window.__game.memory.rival, xp: window.__game.profile?.xp }));
  ok(p.errs.length === 0, `${what}: nothing went wrong on the page`, p.errs.slice(0, 3)); await ctx.close(); return s;
}
let b = null; const browser = async () => (b ??= await chromium.launch());
server.listen(0, '127.0.0.1', async () => {
  const one = await season(false), two = await season(true);
  ok(JSON.stringify(one.past) === JSON.stringify(two.past) && one.rival === two.rival, 'with the page closed in the middle of every episode, the same places', `${one.past.map(e => e.places[0]).join(', ')} and ${two.past.map(e => e.places[0]).join(', ')}`);
  await b.close(); server.close(); process.exit(bad ? 1 : 0);
});

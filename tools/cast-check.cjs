// Is anybody ever seen as the simple body that keeps their place while their model is on its way? Real pages, on a line
// that is slow about the models, that has none of them, and that never answers.
//   npm run dev && node tools/bundle.mjs tools/party-server.ts out/party-server.cjs && node tools/cast-check.cjs [title,match,line,none,never] [shot prefix]
const path = require('path'), { spawn } = require('child_process'), lib = require('./ending-lib.cjs');
const root = path.resolve(__dirname, '..'), only = (process.argv[2] || 'title,match,line,none,never').split(','), shots = process.argv[3] && path.resolve(process.argv[3]), port = +(process.env.PORT || 8797);
let bad = 0; const t0 = Date.now(), ok = (c, what, detail = '') => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${what}${detail === '' ? '' : ` · ${detail}`}  (${((Date.now() - t0) / 1000).toFixed(0)} s)`); };
(async () => {
  const server = spawn(process.execPath, [path.join(root, 'tools/serve.mjs'), path.join(root, 'out'), String(port)], { stdio: 'ignore' }); process.on('exit', () => server.kill());
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${port}/dev.html`, { method: 'HEAD' }); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  const b = await lib.launch();
  const page = async (models, at = port) => {
    const c = await b.newContext({ viewport: { width: 320, height: 180 } }), p = await c.newPage(); p.bad = []; p.on('pageerror', e => p.bad.push(String(e)));
    await p.route('**/characters/kids/**', models);
    await p.addInitScript(() => {
      localStorage.setItem('aisle-riot.settings', JSON.stringify({ version: 5, quality: 'low', music: 0, master: 0 }));
      // after every frame has been drawn: who is in the picture, and as what
      window.__seen = {}; const look = () => {
        requestAnimationFrame(() => setTimeout(look)); const g = window.__game, a = g?.view.actors; if (!a || g.view.busy || document.getElementById('boot')) return;
        const w = g.w, where = g.state === 'play' ? (w.ms.phase === 'intro' && g.view.mode === 'orbit' ? 'opening' : 'play') : g.state, o = window.__seen[where] ??= { frames: 0, simple: 0, nobody: 0, all: 0, clock: 0 };
        const simple = a.rigs.filter(r => !r.kid?.live && r.root.visible && r.body.visible).length, real = a.rigs.filter(r => r.kid?.live).length;
        o.frames++; if (simple) o.simple++; if (!simple && !real) o.nobody++; if (real === 16) o.all++; o.clock = w.ms.t;
      }; requestAnimationFrame(() => setTimeout(look));
    });
    await p.goto(`http://127.0.0.1:${at}/dev.html`); await p.waitForFunction(() => window.__game && !document.getElementById('boot'), null, { timeout: 60000 }); return p;
  };
  const seen = p => p.evaluate(() => window.__seen), all = p => p.waitForFunction(() => __game.view.actors.rigs.every(r => r.kid?.live), null, { timeout: 80000 }), say = o => JSON.stringify(o);
  const held = () => { let go; const until = new Promise(r => { go = r; }); return [async r => { await until; await r.continue().catch(() => {}); }, go]; };

  const title = async () => {
    const [slow, go] = held(), p = await page(slow); await p.waitForFunction(() => window.__seen.title?.frames > 5, null, { timeout: 30000 }); let s = await seen(p);
    ok(s.title.frames > 2 && s.title.simple === 0 && s.title.nobody === s.title.frames, 'the title is an empty store while the models are on their way', say(s.title)); if (shots) await p.screenshot({ path: `${shots}-empty.png` });
    go(); await all(p); await p.waitForTimeout(800); s = await seen(p); ok(s.title.simple === 0 && s.title.all > 0, 'and full of people when they are here', say(s.title)); if (shots) await p.screenshot({ path: `${shots}-title.png` });
    await p.evaluate(() => { window.__seen = {}; __game.startMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 }); }); await p.waitForFunction(() => window.__seen.opening?.clock > 0.5, null, { timeout: 30000 }).catch(() => {}); s = await seen(p); ok(s.opening.simple === 0 && s.opening.all === s.opening.frames && s.opening.clock > 0.5, 'a match after that starts at once, with everybody as they are', say(s)); ok(!p.bad.length, 'nothing went wrong on that page', p.bad.join()); await p.context().close();
  };
  const match = async () => {
    const [slow, go] = held(), p = await page(slow); await p.evaluate(() => __game.startMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 })); await p.waitForFunction(() => window.__seen.opening?.frames > 4, null, { timeout: 30000 }); let s = await seen(p);
    ok(s.opening.frames > 2 && s.opening.simple === 0 && s.opening.clock === 0, 'a match started before they are here waits at its opening shot', say(s.opening)); ok(await p.evaluate(() => /on their way: \d+%/.test(document.body.innerText)), 'and says why', await p.evaluate(() => /The contestants[^\n]*/.exec(document.body.innerText)?.[0])); if (shots) await p.screenshot({ path: `${shots}-opening.png` });
    go(); await p.waitForFunction(() => window.__seen.opening.clock > 0.1, null, { timeout: 80000 }); await p.evaluate(() => { const w = __game.w; for (let n = 0; w.ms.phase !== 'play' && n < 2000; n++) w.step(); });
    await p.waitForFunction(() => window.__seen.play?.frames > 5, null, { timeout: 30000 }); s = await seen(p); ok(s.opening.simple === 0 && s.play.simple === 0, 'and goes on with all of them', say(s)); ok(!p.bad.length, 'nothing went wrong on that page', p.bad.join()); await p.context().close();
  };
  const line = async () => {
    const { serve } = require('../out/party-server.cjs'), rooms = await serve({ port: 0, files: path.join(root, 'out') }), card = p => p.evaluate(() => document.querySelector('.rm-who-b')?.textContent ?? '');
    const [slow, go] = held(), p = await page(slow, rooms.port); await p.waitForSelector('.btn-online', { state: 'attached', timeout: 20000 }); await p.evaluate(() => document.querySelector('.btn-online').click()); await p.waitForSelector('.rm-open', { state: 'attached' }); await p.evaluate(() => document.querySelector('.rm-open').click());
    await p.waitForFunction(() => window.__seen.lineup?.frames > 4, null, { timeout: 30000 }); let s = await seen(p); ok(s.lineup.simple === 0 && s.lineup.nobody === s.lineup.frames, 'nobody is in the line-up before their model is here', say(s.lineup)); const why = await card(p); ok(/on their way to the store: \d+%/i.test(why), 'and the card of whoever is picked says why', why); if (shots) await p.screenshot({ path: `${shots}-line.png` });
    go(); await all(p); await p.waitForTimeout(500); s = await seen(p); ok(s.lineup.simple === 0 && s.lineup.all > 0 && s.lineup.frames - s.lineup.nobody - s.lineup.all > 0, 'then they come, one after another', say(s.lineup)); ok(/^\d+\. /.test(await card(p)), 'and the card is about them again', await card(p)); ok(!p.bad.length, 'nothing went wrong on that page', p.bad.join()); await p.context().close();
  };
  const none = async () => {
    const p = await page(r => r.abort()); await p.waitForFunction(() => window.__seen.title?.simple > 3, null, { timeout: 60000 }); ok(true, 'where there are no models to be had there are the simple bodies, as before', say((await seen(p)).title));
    await p.evaluate(() => __game.startMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 })); await p.waitForFunction(() => window.__seen.opening?.clock > 0.3, null, { timeout: 25000 }).catch(() => {}); const s = await seen(p); ok(s.opening.clock > 0.3 && s.opening.simple > 0 && !s.opening.nobody, 'and a match does not wait for them', say(s.opening)); await p.context().close();
  };
  const never = async () => {
    const p = await page(() => {}); await p.evaluate(() => __game.startMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 })); const at = Date.now(); await p.waitForFunction(() => __game.w.ms.t > 0.2, null, { timeout: 60000 }); const secs = (Date.now() - at) / 1000; await p.waitForTimeout(500); const s = await seen(p);
    ok(s.opening.nobody > 3 && secs < 45 && s.opening.simple > 0, 'and where nothing ever comes, it waits twenty seconds and no longer', `${secs.toFixed(0)} s`); await p.context().close();
  };
  // (two browsers' worth of drawing at a time is what a small machine can do)
  const part = { title, match, line, none, never }, run = async names => { for (const n of names) if (only.includes(n)) await part[n](); };
  await Promise.all([run(['title', 'none', 'line']), run(['match', 'never'])]);
  await b.close(); console.log(bad ? `${bad} failed` : 'nobody is seen before they are ready'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAIL', e.message); process.exit(1); });

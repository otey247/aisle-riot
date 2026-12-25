// A blow, in a match that other people are in: seen and heard to land at once, once; held on the picture by the two who are
// in it, while the match and everybody else go on; and then they catch up without a jump (src/client/gfx/held.ts,
// src/client/net/felt.ts). In the dev build, on a server of its own in the page, 150 ms away.
//   node tools/blow-check.cjs <url>
const lib = require('./ending-lib.cjs'), [url] = process.argv.slice(2);
let bad = 0; const errors = [];
const ok = (c, label, detail = '') => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${label}${detail !== '' ? ' · ' + detail : ''}`); };
(async () => {
  const b = await lib.launch(), p = await lib.open(b, url, { w: 960, h: 540, errors });
  await p.evaluate(async () => {
    const g = __game; __free(); g.settings.quality = 'low'; g.settings.reduceMotion = false; g.host.applySettings();
    const rnd = Math.random; Math.random = () => 0.31; const s = window.__net = await g.netMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 }, { delay: 0.075, jitter: 0, loss: 0 }); Math.random = rnd;
    window.__there = s.server.game.w; g.startMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 }, s);
    for (let i = 0; i < 4 || g.view.busy; i++) await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
    __own(); __draw = false;
  });
  for (let i = 0; i < 80 && !await p.evaluate(() => { __pump(0.5); return __game.w.ms.phase === 'play'; }); i++);
  await p.evaluate(() => {
    const w = __there;
    // everybody is put away but the two of them and somebody looking on, and nobody does anything of their own accord
    for (const s of w.shoppers) { s.bot = false; Object.assign(s, { x: 4 + s.id, y: 3, vx: 0, vy: 0 }); }
    // the rival is somebody else who is a long way off, and is heard from as late as they would be
    window.__rival = { behind: 8, coming: [], get seen() { return w.tick - this.behind; } }; w.far[1] = __rival;
    /** the two of them, face to face, and somebody walking by */
    window.__set = (d, comp = 100) => {
      const put = (id, x, y, yaw) => Object.assign(w.shoppers[id], { state: 'foot', x, y, z: 0, vx: 0, vy: 0, kx: 0, ky: 0, yaw, aimYaw: yaw, comp, downT: 0, downImm: 0, stun: 0, protect: 0, combo: 0, comboT: 0, atkCd: 0, shoveCd: 0, atkT: 0, holdT: 0, charge: 0, dodgeT: 0, dodgeCd: 0, rattle: 0, brace: false });
      put(0, 40, 42, 0); put(1, 40 + d, 42, Math.PI); put(2, 38, 44, 0); w.shoppers[2].cmd.mx = 0.5; w.shoppers[1].cmd.aimYaw = Math.PI; w.shoppers[1].cmd.mx = w.shoppers[1].cmd.my = 0;
      w.shoppers[0].comp = 100; __game.view.camYaw = 0; __pump(0.6, null, 1 / 60);
    };
    const V = __game.view, seen = window.__seen = []; let f = 0;
    const tell = V.event.bind(V); V.event = (e, ...a) => { if (window.__log && /^(contact|jab|hurt|jabHit|knockdown|ko|braceBlock|evade)$/.test(e.type)) seen.push({ f, type: e.type, a: e.a, b: e.b, k: e.k, felt: !!e.felt, there: __there.tick, here: __game.w.tick }); return tell(e, ...a); };
    // (a blow going home is heard when it is seen to land, or when the match says so if nothing was shown of it)
    const A = __game.audio, heard = window.__heard = [], hear = A.event.bind(A); A.event = (e, ...a) => { if (window.__log && !e.felt && /^(contact|jabHit|chargeHit|batHit|noodleHit|tackleHit)$/.test(e.type)) heard.push([f, e.type]); return hear(e, ...a); };
    const I = V.fx.impacts.bind(V.fx), hits = window.__hits = []; V.fx.impacts = (h, ...a) => { for (const x of h) if (x.tier && window.__log) hits.push([f, x.tier, x.touch, x.felt]); return I(h, ...a); };
    /** `secs` of it, a frame at a time: where the three of them are drawn, and how the match gets on */
    window.__watch = (secs, each) => {
      window.__log = true; seen.length = heard.length = hits.length = 0; f = 0; const out = [];
      for (let i = 0; i < secs * 60; i++) { each?.(i); __pump(1 / 60, null, 1 / 60); f++; const at = id => { const q = V.interp.shoppers[id]; return [q.x, q.y, q.z]; }; out.push({ there: __there.tick, here: __game.w.tick, p: [at(0), at(1), at(2)], pace: [0, 1, 2].map(i => V.interp.pace[i]), lag: [0, 1, 2].map(i => V.interp.lag[i]) }); }
      window.__log = false; return { frames: out, seen: seen.slice(), heard: heard.slice(), hits: hits.slice() };
    };
    window.__click = i => { if (i % 12 === 0) window.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true })); if (i % 12 === 4) window.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true })); };
  });
  const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), steps = r => r.frames.slice(1).map((x, i) => [0, 1, 2].map(k => far(x.p[k], r.frames[i].p[k])));
  const of = (r, t) => r.seen.filter(e => e.type === t), list = r => r.seen.map(e => `${e.f} ${e.type}${e.k ? ':' + e.k : ''}${e.felt ? ' felt' : ''}`).join(', ');
  /** what is asked of every one of them: the match goes on a step a frame, whoever is walking by goes on walking, and the two who
   *  are in it are where the match has them by the end, without having jumped there */
  const smooth = (r, what) => {
    const n = r.frames.length, last = r.frames[n - 1], on = last.there - r.frames[0].there, st = steps(r), by = st.map(s => s[2]), most = Math.max(...st.map(s => Math.max(s[0], s[1])));
    ok(Math.abs(on - (n - 1)) <= 1 && r.frames.every((x, i) => !i || x.here - r.frames[i - 1].here <= 2), `${what}: the match stops for nobody`, `${on} steps in ${n - 1} frames`);
    ok(r.frames.every(x => x.pace[2] === 1 && x.lag[2] === 0) && Math.max(...by) - Math.min(...by) < 0.01, `${what}: whoever is walking by goes on walking`, `${(Math.min(...by) * 60).toFixed(2)} to ${(Math.max(...by) * 60).toFixed(2)} m/s`);
    ok(last.lag.every(l => l === 0) && r.frames.every(x => x.lag.every(l => l <= 0.33)) && most < 0.5, `${what}: the two of them are held, and caught up without a jump`, `${(Math.max(...r.frames.map(x => Math.max(...x.lag))) * 1000).toFixed(0)} ms behind at most, ${most.toFixed(2)} m in a frame at most`);
  };

  // three punches: a jab, another, and the haymaker that puts them down
  let r = await p.evaluate(() => { __set(1.3); return __watch(2.6, i => { if (i < 60) __click(i); }); });
  const landed = of(r, 'contact'), thrown = of(r, 'jab').filter(e => e.a === 0), hay = landed.find(e => e.k === 'haymaker'), down = of(r, 'knockdown')[0];
  ok(landed.length === 3 && landed.every((e, i) => e.f - thrown[i]?.f < 20) && hay && down && down.f - hay.f > 6, 'three punches are seen to land when they get there, before the match has said so', list(r));
  ok(r.heard.length === 3 && r.heard.every(h => h[1] === 'contact'), 'each is heard once', JSON.stringify(r.heard));
  ok(r.hits.length === 3 && r.hits.every(h => h[2]), 'and flashes once', JSON.stringify(r.hits));
  ok(of(r, 'hurt').length === 3 && of(r, 'hurt').every(e => e.felt) && down?.felt, 'and what came of it is told as felt already');
  const held = k => r.frames.filter(x => x.pace[k] < 0.05).length;
  ok(held(0) >= 6 && held(1) >= 6, 'the two of them stop on it', `${held(0)} and ${held(1)} frames`);
  smooth(r, 'a haymaker');

  // a guard that was up in time on the other screen, and is only on its way here when the punch gets there
  r = await p.evaluate(() => {
    __set(1.3); const w = __there, v = w.shoppers[1]; let seen = false; window.__before = v.comp;
    const out = __watch(1.6, i => { if (i < 5) __click(i); if (!seen && __seen.some(e => e.type === 'contact')) { seen = true; __rival.coming = Array.from({ length: 30 }, () => ({ c: { ...v.cmd, actions: [], brace: true }, seen: w.tick - 8 })); } if (__rival.coming.length) { v.cmd.brace = true; __rival.coming.shift(); if (!__rival.coming.length) v.cmd.brace = false; } });
    __rival.coming = []; v.cmd.brace = false; return { ...out, lost: __before - v.comp };
  });
  ok(of(r, 'contact').length === 1 && of(r, 'braceBlock').length === 1 && !of(r, 'jabHit').length && r.lost < 2, 'a guard that was in time counts, though it comes late', `${list(r)}, ${r.lost.toFixed(1)} lost`);
  smooth(r, 'a late guard');

  // the other way about: the rival's punch
  r = await p.evaluate(() => { __set(1.3); const v = __there.shoppers[1]; const out = __watch(1.6, i => { v.cmd.attack = i >= 2 && i < 6; }); v.cmd.attack = false; return out; });
  ok(of(r, 'contact').length === 1 && of(r, 'contact')[0].b === 0 && of(r, 'hurt').length === 1 && of(r, 'hurt')[0].felt && r.heard.length === 1 && r.hits.length === 1, 'being hit is felt when it lands, and once', list(r));
  smooth(r, 'being hit');

  // the last punch of a fight: the slow motion is theirs alone
  r = await p.evaluate(() => { __set(1.3, 4); return __watch(3, i => { if (i < 5) __click(i); }); });
  const slow = r.frames.filter(x => x.pace[1] > 0.05 && x.pace[1] < 0.95).length;
  ok(of(r, 'ko').length === 1 && slow >= 8, 'somebody knocked out goes down in slow motion', `${slow} frames of it · ${list(r)}`);
  smooth(r, 'a knock-out');
  ok(!errors.length, 'no errors on the page', errors.slice(0, 4).join(' / '));
  await b.close(); process.exit(bad ? 1 : 0);
})();

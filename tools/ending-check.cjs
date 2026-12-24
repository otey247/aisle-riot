// The staged ending after the buzzer (src/client/finale.ts), checked on the dev build without drawing it:
//   node tools/ending-check.cjs <url> [toyrun|skips|lss|ties|cams]   (no group: all of them, one after the other)
// The order and length of its parts, that nobody is told who won before the podium says so, that the replay's cameras have
// the blow in plain view, who stands where, that the match it is made from is not touched, and every way of skipping it.
const lib = require('./ending-lib.cjs');
const [, , url, only] = process.argv;
let bad = 0; const errors = [];
const ok = (c, label, detail = '') => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${label}${detail !== '' ? ' · ' + detail : ''}`); };

// in the page: note what is said and shown, and when, from the buzzer on
const watch = (p) => p.evaluate(() => {
  const g = __game, L = window.__log = { parts: [], pa: [], end: [], shots: [], t: 0 }, f = g.finale;
  if (!g.ui.__cap) { const c = g.ui.__cap = g.ui.caption, e = g.audio.__ev = g.audio.event; g.ui.caption = (s, k) => { if (k !== 'color') window.__log.pa.push([window.__log.t, s, f.part, f.called]); c(s, k); }; g.audio.event = (ev, w, me) => { if (ev.type === 'end') window.__log.end.push([window.__log.t, f.part, f.called]); e(ev, w, me); }; }
  __pump(20, () => g.w.ms.phase === 'ended'); L.t = 0;
  window.__sum = () => JSON.stringify([g.w.shoppers.map(s => [s.x, s.y, s.z, s.score, s.place, s.state, s.comp, s.tote]), g.w.carts.map(c => [c.x, c.y, c.items, c.owner]), g.w.items.map(i => [i.loc, i.x, i.y])]);
  window.__go = (sec, stop) => __pump(sec, () => {
    L.t += 1 / 30; const last = L.parts[L.parts.length - 1]; if (!last || last[0] !== f.part) L.parts.push([f.part, L.t]);
    if (f.part === 'replay' && !f.cutting) { // the blow, through each camera
      const T = f.tape, b = T.clip.blow, key = 'shot' + f.shot;
      if (Math.abs(T.t) < 0.06 && !L.shots.some(s => s.key === key)) {
        const c = g.view.still, V = T.w.shoppers[b.b], A = b.a >= 0 ? T.w.shoppers[b.a] : V, look = Math.atan2(c.ly - c.py, c.lx - c.px), off = s => Math.abs(((Math.atan2(s.y - c.py, s.x - c.px) - look + 9.4248) % 6.2832) - 3.1416) * 57.3, asp = innerWidth / innerHeight, half = Math.atan(Math.tan(c.fov / 114.6) * asp) * 57.3;
        L.shots.push({ key, kind: b.kind, half: Math.round(half), victim: Math.round(off(V)), other: Math.round(off(A)), clear: +g.view.sight(T.w, c.px, c.py, c.pz, V.x, V.y, V.z + 0.9).toFixed(2), clearA: +g.view.sight(T.w, c.px, c.py, c.pz, A.x, A.y, A.z + 0.9).toFixed(2), dist: +Math.hypot(V.x - c.px, V.y - c.py).toFixed(1), ang: Math.atan2(c.py - b.y, c.px - b.x) });
      }
    }
    return stop && stop();
  });
});
const go = (p, sec, stop) => p.evaluate(([sec, stop]) => { const hit = __go(sec, stop ? new Function('g', 'f', 'return ' + stop).bind(null, __game, __game.finale) : null); const f = __game.finale; return { hit, part: f.part, t: f.t, called: f.called, state: __game.state, log: __log }; }, [sec, stop]);
const stage = (p) => p.evaluate(() => {
  const g = __game, f = g.finale, s = f.world, w = g.w;
  return { on: [...f.on].map(([id, o]) => ({ id, ...o, place: w.shoppers[id].place, z: +s.shoppers[id].z.toFixed(2) })), groups: f.groups, all: s.shoppers.map(o => ({ id: o.id, x: +o.x.toFixed(2), y: +o.y.toFixed(2), z: o.z, state: o.state })), places: w.shoppers.map(o => o.place), me: g.me, sealed: g.view.studio.sealed, loose: s.carts.filter(c => c.loose > s.time).length };
});
const near = (all) => { let m = 9; for (const a of all) for (const b of all) if (a.id < b.id) m = Math.min(m, Math.hypot(a.x - b.x, a.y - b.y)); return m; };

async function standing(p) {
  const early = await stage(p);
  ok(early.all.every(o => o.z === 0) && early.sealed, 'until the names are called the steps are empty and the scoreboard says nothing', `${early.all.filter(o => o.z > 0).length} up`);
  ok(!early.loose, 'nothing is still up for grabs on the set', early.loose);
  await go(p, 20, 'f.called'); const st = await stage(p);
  const should = st.places.map((pl, id) => ({ pl, id })).filter(o => o.pl <= 3), per = [0, 0, 0];
  ok(st.on.every(o => o.step === o.place - 1), 'everybody on a step stands on their own place\'s', st.on.map(o => `#${o.id} ${o.place}→step ${o.step + 1}`).join(', '));
  for (const o of st.on) per[o.step]++;
  ok(per.every((n, i) => n === Math.min(3, should.filter(o => o.pl === i + 1).length)), 'the top three places are all up there, up to three to a step', per.join('/'));
  if (st.places[st.me] <= 3) ok(st.on.some(o => o.id === st.me), 'the player has a step of their own');
  ok(st.all.length === 16 && st.all.every(o => o.state === 'foot' && o.x > 32 && o.x < 52 && o.y > 40 && o.y < 45), 'all sixteen are on the set, on their feet');
  ok(near(st.all) > 0.4, 'nobody stands in anybody', near(st.all).toFixed(2) + ' m at the closest');
  return st;
}
function replay(log) {
  ok(log.shots.length === 2, 'the replay shows the blow from two cameras', log.shots.map(s => `${s.kind} at ${s.dist} m`).join(', '));
  for (const s of log.shots) ok(s.victim < s.half && s.clear > 0.95, `${s.key === 'shot0' ? 'wide' : 'close'} camera: the one who is hit is in the picture, with nothing in the way`, `${s.victim}° off centre of ${s.half}°, clear ${s.clear}; the other one ${s.other}°, clear ${s.clearA}`);
  if (log.shots.length === 2) { const d = Math.abs(((log.shots[0].ang - log.shots[1].ang + 9.4248) % 6.2832) - 3.1416) * 57.3; ok(d > 35, 'the two cameras are at different angles', Math.round(d) + '°'); }
}
function told(log, winner) {
  const call = log.pa.filter(l => /buzzer!|last shopper standing!|share the win/.test(l[1]));
  ok(call.length === 1 && call[0][2] !== 'beat' && call[0][2] !== 'replay' && call[0][3], 'the PA names the winner once, at the podium', call.map(c => `${c[0].toFixed(1)} s: ${c[1]}`).join(' | '));
  ok(log.end.length === 1 && log.end[0][2], 'the end stinger waits for it too', log.end.map(e => e[0].toFixed(1) + ' s').join(', '));
}

const groups = {
  async toyrun(p) {
    const r = await lib.run(p, { place: 9 }); await watch(p);
    const before = await p.evaluate(() => [__sum(), __game.host.profile.matches]);
    let s = await go(p, 14, "f.part === 'podium'"); replay(s.log);
    await standing(p);
    s = await go(p, 30, "g.state === 'results'");
    const names = s.log.parts.map(x => x[0]).join(' ');
    ok(/^(off )?beat replay podium you hold$/.test(names), 'its parts, in order', s.log.parts.map(x => `${x[0]} ${x[1].toFixed(1)} s`).join(', '));
    ok(s.state === 'results' && s.log.t > 15 && s.log.t < 26, 'and then the receipt', s.log.t.toFixed(1) + ' s after the buzzer');
    told(s.log);
    const after = await p.evaluate(() => [__sum(), __game.host.profile.matches]);
    ok(before[0] === after[0], 'the match it is made from is not touched'); ok(after[1] === before[1] + 1, 'one episode is put on the profile');
    ok(r.tapeMsPerTick < 1.5, 'keeping the tape costs little', r.tapeMsPerTick + ' ms a tick here');
    await go(p, 3); await p.evaluate(() => { __game.toTitle(); }); s = await go(p, 0.5);
    const off = await p.evaluate(() => ({ staged: __game.view.staged, set: __game.view.set.group.visible, world: __game.finale.world, ui: document.querySelector('.fin').classList.contains('off') }));
    ok(s.part === 'off' && !off.staged && !off.set && !off.world && off.ui, 'the title has none of it left', JSON.stringify(off));
  },
  async skips(p) {
    await lib.run(p, { place: 12 }); await watch(p);
    const press = async () => { await p.keyboard.down('Enter'); await go(p, 0.05); await p.keyboard.up('Enter'); };
    let s = await go(p, 0.1); await press(); s = await go(p, 0.1); ok(s.part === 'beat', 'a press on the buzzer itself does not skip', s.part);
    s = await go(p, 8, "f.part === 'replay' && f.t > 0.8"); await press(); s = await go(p, 0.6); ok(s.part === 'podium' && !s.called, 'a press skips the replay, to the podium', s.part);
    s = await go(p, 0.6); await press(); s = await go(p, 0.2); ok(s.part === 'podium' && s.called, 'the next goes to the winner'); told(s.log);
    s = await go(p, 0.4); await press(); s = await go(p, 0.1); ok(s.state !== 'results', 'but not before the winner has had a moment', s.state); s = await go(p, 1.2); await press(); s = await go(p, 0.2); ok(s.state === 'results' && s.part === 'hold', 'and the next to the receipt', s.state);
    // held down or mashed all the way: every part still gets its moment, and the winner is still called
    await lib.run(p, { place: 5, seconds: 12 }); await watch(p);
    for (let i = 0; i < 60 && s.state !== 'ending'; i++) s = await go(p, 0.03);
    for (let i = 0; i < 90; i++) { await press(); s = await go(p, 0.03); if (s.state === 'results') break; }
    ok(s.state === 'results' && s.log.t > 3, 'mashing gets there without missing the winner', `${s.log.t.toFixed(1)} s, ${s.log.parts.map(x => x[0]).join(' ')}`); told(s.log);
    // straight to the receipt from the middle of the replay (the shell can)
    await lib.run(p, { place: 5, seconds: 14 }); await watch(p); await go(p, 9, "f.part === 'replay'"); await p.evaluate(() => __game.finish()); s = await go(p, 0.3);
    ok(s.state === 'results' && s.part === 'hold', 'finishing from the replay leaves the podium lit behind the receipt', s.part); told(s.log);
    // reduce motion, and nothing worth replaying
    await lib.run(p, { place: 2, seconds: 12, calm: true, noBest: true }); await watch(p); s = await go(p, 30, "g.state === 'results'");
    ok(/^(off )?beat podium hold$/.test(s.log.parts.map(x => x[0]).join(' ')), 'with nothing on the tape it goes straight to the podium; a player on it has no shot of their own', s.log.parts.map(x => x[0]).join(' ')); told(s.log);
    // a new episode from the receipt starts clean
    const clean = await p.evaluate(() => { __game.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); return { part: __game.finale.part, staged: __game.view.staged, best: __game.tape.best, set: __game.view.set.group.visible }; });
    ok(clean.part === 'off' && !clean.staged && !clean.best && !clean.set, 'the next episode starts clean', JSON.stringify(clean));
  },
  async lss(p) {
    await lib.run(p, { mode: 'lss', place: 1 }); await watch(p); let s = await go(p, 14, "f.part === 'podium'"); if (s.log.shots.length) replay(s.log); await standing(p);
    s = await go(p, 30, "g.state === 'results'"); told(s.log);
    ok(/^(off )?beat (replay )?podium hold$/.test(s.log.parts.map(x => x[0]).join(' ')), 'Last Shopper, won: its parts, in order', s.log.parts.map(x => `${x[0]} ${x[1].toFixed(1)} s`).join(', '));
    await lib.run(p, { mode: 'lss', place: 7, seconds: 25 }); await watch(p); await go(p, 14, "f.part === 'podium'"); const st = await standing(p);
    ok(st.places[0] === 7, 'the player went out seventh', st.places[0]);
    s = await go(p, 30, "g.state === 'results'"); told(s.log); ok(s.log.parts.some(x => x[0] === 'you'), 'and gets a shot of their own');
    // practice keeps its short ending
    const pr = await p.evaluate(async () => { __free(); __draw = true; __game.startMatch({ mode: 'practice', minutes: 10, difficulty: 1 }); for (let i = 0; i < 4 || __game.view.busy; i++) await new Promise(r => requestAnimationFrame(() => setTimeout(r))); __own(); __draw = false; await new Promise(r => { const c = new MessageChannel(); let n = 0; c.port1.onmessage = () => (++n > 400 ? r() : c.port2.postMessage(0)); c.port2.postMessage(0); }); const w = __game.w; w.ms.winners = [0]; w.ms.phase = 'ended'; w.ms.t = 0; __pump(1); const a = __game.finale.part, st = __game.state; __pump(4, () => __game.state === 'results'); return [a, st, __game.state]; });
    ok(pr[0] === 'off' && pr[2] === 'results', 'practice keeps its short ending', pr.join(' '));
  },
  async cams(p) { // the replay's cameras over eight different matches
    let seen = 0, all = 0; const rows = [];
    for (let i = 0; i < 8; i++) {
      await lib.run(p, { seconds: 14 + i * 3, seed: 0.05 + i * 0.117, mode: i & 1 ? 'lss' : 'toyrun', place: 6 }); await watch(p);
      const s = await go(p, 14, "f.part === 'podium'");
      for (const k of s.log.shots) { all++; const good = k.victim < k.half && k.clear > 0.95; if (good) seen++; rows.push(`${k.kind} ${k.key === 'shot0' ? 'wide' : 'close'} ${k.dist} m${good ? '' : ' MISSED ' + JSON.stringify(k)}`); }
    }
    ok(all >= 8 && seen === all, 'whatever was hit, both cameras see it land', `${seen} of ${all}: ${rows.join(', ')}`);
  },
  async ties(p) {
    const base = {}; for (let i = 0; i < 16; i++) base[i] = 3 + (i % 5);
    for (const [label, sc] of [['two share first', { 0: 30, 5: 30, 7: 21 }], ['the player shares third with two more', { 3: 40, 4: 30, 0: 20, 8: 20, 9: 20 }], ['five share second', { 3: 40, 0: 20, 1: 20, 2: 20, 6: 20, 10: 20 }], ['all sixteen level', Object.fromEntries(Object.keys(base).map(k => [k, 9]))]]) {
      await lib.run(p, { seconds: 8, scores: { ...base, ...sc } }); await watch(p); let s = await go(p, 14, "f.part === 'podium'"); console.log('  ' + label); await standing(p);
      s = await go(p, 30, "g.state === 'results'"); told(s.log); ok(s.state === 'results', 'ends on the receipt', s.log.parts.map(x => x[0]).join(' '));
    }
  },
};
(async () => {
  const b = await lib.launch();
  for (const k of only ? [only] : Object.keys(groups)) { console.log('== ' + k); const p = await lib.open(b, url, { w: 640, h: 360, errors }); await groups[k](p); await p.close(); }
  ok(!errors.length, 'no page errors', errors.slice(0, 3).join(' | '));
  await b.close(); console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });

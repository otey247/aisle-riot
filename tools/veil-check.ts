// Is a player among strangers told all that they could see, and nothing of where the rest are? (src/net/sight.ts, veil.ts)
//   npm run veil                               three matches at once
//   node out/veil-check.cjs match <mode> <seed> <seconds>
//                                              A match with sixteen browsers following it, one for every contestant. After
//                                              every step each of them is held against the match: whoever they are told
//                                              about has to be right, whoever they are not has to be nowhere, and nobody
//                                              who could be on their screen may be missing. The walls are looked up in the
//                                              store itself here, and not worked out the way the server does it
import { spawn } from 'node:child_process';
import { World } from '../src/sim/world';
import { TICK, type Mode } from '../src/sim/defs';
import { Loc, type SimEvent } from '../src/sim/state';
import { Caster, PER_UPDATE, type Listener } from '../src/net/cast';
import { Mirror } from '../src/net/mirror';
import { NOWHERE, OUTSIDE } from '../src/net/table';
import { differences } from './net-compare';

const [, , what, mode = 'toyrun', seed = '1', secs = '80'] = process.argv;
let fails = 0; const seenBefore = new Map<string, number>();
const fail = (kind: string, detail: string) => { fails++; const n = (seenBefore.get(kind) ?? 0) + 1; seenBefore.set(kind, n); if (n <= 3) console.log('FAIL', kind, detail); };

/** how far ahead of the news a player's own contestant may be on their screen, steps: 300 ms there, back and in line */
const AHEAD = 18, CAMERA = 4.5;

function match() {
  const w = new World({ mode: mode as Mode, seed: +seed, duration: +secs - 11, shoppers: 16, humans: [], skill: 0.6, cover: true }), cast = new Caster(w, 0, true), n = w.shoppers.length;
  const walls = w.map.solids.filter(s => s.kind === 'partition' || s.kind === 'outer');
  /** nothing in the way but what stands on the floor */
  const clear = (ax: number, ay: number, bx: number, by: number) => !walls.some(s => {
    let t0 = 0, t1 = 1; const dx = bx - ax, dy = by - ay;
    for (const [p, d, lo, hi] of [[ax, dx, s.x0, s.x1], [ay, dy, s.y0, s.y1]]) { if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return false; continue; } let a = (lo - p) / d, b = (hi - p) / d; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) return false; }
    return true;
  });
  const to: Listener[] = [], ms: Mirror[] = [], late: { l: Listener; m: Mirror | null; at: number }[] = [];
  for (let i = 0; i < n; i++) { const l = cast.join(i); to.push(l); ms.push(new Mirror(l.out.shift()!)); }
  let bytes = 0, tell = 0, sim = 0, hidden = 0, pairs = 0, steps = 0, moves = 0, untold = 0; const events = { all: 0, told: 0 };
  /** who was told of whom, and where everybody was, that many steps ago */
  const past: { told: Uint8Array; x: Float64Array; y: Float64Array; z: Float64Array; out: boolean[] }[] = []; let watched = 0, missing = 0;
  for (let i = 0; i < (+secs + 5) / TICK && w.ms.phase !== 'ended' || i % PER_UPDATE; i++) {
    // (somebody comes in late, twice, and is told only what they could see like everybody else)
    if (i === 3001 || i === 4400) { const l = cast.join(i % 7); late.push({ l, m: null, at: i }); }
    let t = performance.now(); w.step(); sim += performance.now() - t;
    const truth = w.events.map(e => ({ ...e }));
    t = performance.now(); cast.step(); tell += performance.now() - t; steps++;
    const live = w.ms.phase === 'play', told = new Uint8Array(n * n).fill(live ? 0 : 1);
    kept.push(snap(w, truth)); if (kept.length > 4) kept.shift();
    for (let v = 0; v < n; v++) { for (const m of to[v].out.splice(0)) { bytes += m.length; ms[v].hear(m); } while (ms[v].step()) hold(ms[v], v); }
    for (const o of late) for (const m of o.l.out.splice(0)) { if (!o.m) { o.m = new Mirror(m); hold(o.m, o.l.me); } else { o.m.hear(m); while (o.m.step()) hold(o.m, o.l.me); } }
    /** one player's screen against the match as it was at that step */
    function hold(m: Mirror, v: number) {
      const k = kept.find(o => o.tick === m.w.tick)!, who = m.own.who >= 0 ? m.own.who : v, as = `seed ${seed} step ${k.tick}, contestant ${v}`; if (!k) { fail('a step nobody knows of', as); return; }
      if (!k.live) return;
      const near = (a: number, b: number) => Math.abs(a - b) < 0.02;
      m.w.shoppers.forEach((s, id) => {
        const o = k; if (id !== v) pairs++;
        const there = s.x > OUTSIDE;
        if (there ? !near(s.x, o.x[id]) || !near(s.y, o.y[id]) : !near(s.x, NOWHERE) || !near(s.y, NOWHERE) || s.speed > 0.04 || Math.abs(s.vx) > 0.04 || Math.abs(s.vy) > 0.04 || s.act || s.gadget) fail('somebody is neither where they are nor nowhere', `${as}: ${id} at ${s.x} ${s.y} going ${s.vx} ${s.vy} ${s.speed}, and is at ${o.x[id]} ${o.y[id]}`);
        if (s.dept !== o.dept[id] || s.score !== o.score[id] || Math.abs(s.comp - o.comp[id]) > 0.02) fail('what everybody knows of somebody is wrong', `${as}: ${id}`);
        if (!there) hidden++; else if (m === ms[v]) toldAt(k.tick)[v * n + id] = 1;
      });
      if (m.w.shoppers[who].x < OUTSIDE) fail('a player is not told where they are themselves', as);
      m.w.carts.forEach((c, id) => {
        const there = c.x > OUTSIDE;
        if (there ? !near(c.x, k.cx[id]) || !near(c.y, k.cy[id]) : !near(c.x, NOWHERE) || c.driver >= 0 || c.thief >= 0) fail('a cart is neither where it is nor nowhere', `${as}: ${id}`);
        if (there && c.driver >= 0 && m.w.shoppers[c.driver].x < OUTSIDE) fail('a cart gives away who is pushing it', `${as}: cart ${id}`);
        if (!there && c.owner === who) fail('a player is not told where their own cart is', as);
      });
      m.w.rides.forEach((c, id) => { if (c.x < OUTSIDE ? c.driver >= 0 : !near(c.x, k.rx[id])) fail('a car is neither where it is nor nowhere', `${as}: ${id}`); if (c.driver >= 0 && m.w.shoppers[c.driver].x < OUTSIDE) fail('a car gives away who is driving it', as); });
      // boxes: right wherever they can see, in the order they lie in
      const sees = (x: number, y: number) => (x - k.x[who]) ** 2 + (y - k.y[who]) ** 2 < 100;
      m.w.map.bays.forEach((b, i) => { if (sees(b.x, b.y) && b.items.join() !== k.bays[i]) fail('a shelf in plain sight is not as it is', `${as}: shelf ${i} has ${b.items}, not ${k.bays[i]}`); });
      m.w.shoppers.forEach((s, i) => { if (s.x > OUTSIDE && sees(s.x, s.y) && s.tote.join() !== k.totes[i]) fail('a tote in plain sight is not as it is', `${as}: ${i} has ${s.tote}, not ${k.totes[i]}`); });
      m.w.carts.forEach((c, i) => { if (c.x > OUTSIDE && (sees(c.x, c.y) || c.owner === who) && c.items.join() !== k.carts[i]) fail('a cart in plain sight is not as it is', `${as}: ${i} has ${c.items}, not ${k.carts[i]}`); });
      k.pieces.forEach((p, i) => {
        const q = m.w.pieces[i]; if (!q) { fail('a piece is missing', as); return; }
        if (sees(p.x, p.y) || p.owner === who) { if (q.alive !== p.alive || (p.alive && !near(q.x, p.x)) || (p.alive && q.items.join() !== p.items)) fail('something built in plain sight is not as it is', `${as}: ${i} ${q.alive} ${q.x} [${q.items}], not ${p.alive} ${p.x} [${p.items}]`); }
        else if (q.alive && !near(q.x, p.x)) fail('something built is where it never was', as);
      });
      let away = 0;
      for (const it of m.w.items) { const [loc, ref, x, y] = k.items[it.id] ?? []; if (loc === undefined) continue; if (it.loc !== loc || it.ref !== ref) { away++; const h = k.holder(loc, ref); if (loc === Loc.Ground ? sees(x, y) : h && sees(h[0], h[1])) fail('a box in plain sight is not where it is', `${as}: box ${it.id} in ${it.loc}/${it.ref}, not ${loc}/${ref}`); } }
      untold += away; moves++;
      // whatever is told of somebody who is nowhere says nothing of where they are
      events.all += k.events.length; events.told += m.w.events.length;
      for (const e of m.w.events) {
        if (e.x === undefined || e.type === 'hurt' || e.type === 'contact') continue;
        const real = k.events.some(o => o.type === e.type && o.a === e.a && Math.abs(o.x! - e.x!) < 0.01); if (!real && e.x !== NOWHERE) fail('something is said to have happened where it did not', `${as}: ${JSON.stringify(e)}`);
        if (real && LOUD.has(e.type) && e.a !== undefined && m.w.shoppers[e.a]?.x < OUTSIDE && e.a !== who) fail('an event gives away where somebody is', `${as}: ${JSON.stringify(e)}, by somebody at ${k.x[e.a].toFixed(1)} ${k.y[e.a].toFixed(1)}`);
      }
    }
    function toldAt(tick: number) { return tick === w.tick ? told : past[past.length - 1]?.told ?? told; }
    // nobody who could be on somebody's screen may be missing from it: they are seen from where the player has got to since
    past.push({ told, x: Float64Array.from(w.shoppers, s => s.x), y: Float64Array.from(w.shoppers, s => s.y), z: Float64Array.from(w.shoppers, s => s.z), out: w.shoppers.map(s => s.state === 'out' || s.state === 'ko') });
    if (past.length > AHEAD + 1) past.shift();
    const was = past[0];
    if (live && past.length > AHEAD && i % 3 === 0) for (let v = 0; v < n; v++) {
      if (was.out[v] || past[AHEAD].out[v]) continue;
      const x = past[AHEAD].x[v], y = past[AHEAD].y[v]; if (Math.hypot(x - was.x[v], y - was.y[v]) > 6) continue; // (put back on the floor somewhere else)
      const eyes = [[x, y]]; for (let a = 0; a < 8; a++) { const ex = x + Math.cos(a * Math.PI / 4) * CAMERA, ey = y + Math.sin(a * Math.PI / 4) * CAMERA; if (clear(x, y, ex, ey)) eyes.push([ex, ey]); }
      for (let o = 0; o < n; o++) { if (o === v || was.out[o]) continue; if (!eyes.some(([ex, ey]) => clear(ex, ey, was.x[o], was.y[o]))) continue; watched++; if (!was.told[v * n + o]) { missing++; if (Math.hypot(x - was.x[o], y - was.y[o]) < 30) fail('somebody who could be on the screen is missing from it', `seed ${seed} step ${w.tick}: ${v} at ${x.toFixed(1)} ${y.toFixed(1)} looks at ${o} at ${was.x[o].toFixed(1)} ${was.y[o].toFixed(1)}`); } }
    }
  }
  // (through two doorways at once, from the far end of the store, somebody may turn up a moment late)
  if (missing > watched / 1e4) fail('too many turn up late', `${missing} of ${watched}`);
  // when it is over there is nothing to hide
  // (what lies on the floor is in the order each of them came across it)
  if (w.ms.phase === 'ended') for (let v = 0; v < n; v++) { ms[v].w.drops.sort((a, b) => a.id - b.id); const d = differences(w, ms[v].w, v, to[v].who, { events: false }).filter(s => !/^(slopes|pieces|items)/.test(s)); if (d.length) fail('the end is not the same for everybody', `${v}: ${d.slice(0, 3).join('; ')}`); }
  const r = (x: number, d = 2) => x.toFixed(d);
  console.log(`${fails ? 'FAIL' : 'ok  '} ${mode} seed ${seed}, ${Math.round(steps * TICK)} s: ${r(100 * hidden / Math.max(1, pairs), 0)}% of rivals out of sight, ${r(bytes / n / (steps * TICK) / 1024)} KB a second each, ${r(tell / steps)} ms a step to tell all sixteen (${r(sim / steps)} to play it), ${r(100 * events.told / Math.max(1, events.all), 0)}% of what happens is told, ${r(untold / Math.max(1, moves), 0)} boxes not where a player thinks, ${watched} looks at somebody who could be seen${missing ? `, ${missing} of them missing` : ''}`);
}
/** events that happen where whoever did them is */
const LOUD = new Set(['buildDone', 'goldGrab', 'glowGrab', 'respawn', 'gadgetBreak', 'wipeout', 'jumpScore', 'bigAir', 'grab', 'pickup']);
interface Kept { tick: number; live: boolean; x: number[]; y: number[]; z: number[]; dept: number[]; score: number[]; comp: number[]; cx: number[]; cy: number[]; rx: number[]; bays: string[]; totes: string[]; carts: string[]; pieces: { x: number; y: number; alive: boolean; owner: number; items: string }[]; items: [number, number, number, number][]; events: SimEvent[]; holder(loc: Loc, ref: number): [number, number] | null }
const kept: Kept[] = [];
function snap(w: World, events: SimEvent[]): Kept {
  const s = w.shoppers, c = w.carts, k = { tick: w.tick, live: w.ms.phase === 'play', x: s.map(o => o.x), y: s.map(o => o.y), z: s.map(o => o.z), dept: s.map(o => o.dept), score: s.map(o => o.score), comp: s.map(o => o.comp), cx: c.map(o => o.x), cy: c.map(o => o.y), rx: w.rides.map(o => o.x), bays: w.map.bays.map(b => b.items.join()), totes: s.map(o => o.tote.join()), carts: c.map(o => o.items.join()), pieces: w.pieces.map(p => ({ x: p.x, y: p.y, alive: p.alive, owner: p.owner, items: p.items.join() })), items: w.items.map(i => [i.loc, i.ref, i.x, i.y] as [number, number, number, number]), events };
  return { ...k, holder: (loc, ref) => (loc === Loc.Bay ? [w.map.bays[ref].x, w.map.bays[ref].y] : loc === Loc.Tote ? [k.x[ref], k.y[ref]] : loc === Loc.Cart ? [k.cx[ref], k.cy[ref]] : loc === Loc.Bin ? [k.pieces[ref].x, k.pieces[ref].y] : null) };
}

if (what === 'match') { match(); process.exit(fails ? 1 : 0); }
const runs = [['toyrun', 1, 80], ['toyrun', 5, 80], ['lss', 2, 80]];
let bad = 0, left = runs.length;
for (const r of runs) spawn(process.execPath, [process.argv[1], 'match', ...r.map(String)], { stdio: 'inherit' }).on('exit', c => { if (c) bad++; if (!--left) { console.log(bad ? `${bad} of ${runs.length} matches went wrong` : 'everybody is told what they could see, and nobody is told where the rest are'); process.exit(bad ? 1 : 0); } });

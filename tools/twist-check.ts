// The rules of a season's episodes, in whole matches with bots: each of them does what it says, two of them run side by
// side in one process without noticing, and a match that comes over a connection has the same rules as the one it is.
//   npm run twists        [seconds of a Toy Run]
import { spawn } from 'node:child_process';
import { World, type MatchOpts } from '../src/sim/world';
import { SKILL } from '../src/sim/bots';
import { worth } from '../src/sim/rules';
import { Caster } from '../src/net/cast';
import { Mirror } from '../src/net/mirror';
import { EPISODES } from '../src/client/season';
import { BOARDED, PALLETS, another } from '../src/sim/floor';
import { deptAt } from '../src/sim/map';

const [, , what, id = '', seed = '1', secs = '300'] = process.argv, RIVAL = 4, TOP = 9;
let bad = 0;
const ok = (name: string, is: boolean, more: unknown = '') => { if (!is) bad++; console.log(`${is ? 'ok  ' : 'FAIL'} ${name}${more !== '' ? ': ' + more : ''}`); };
const optsOf = (id: string, seed: number, secs: number): MatchOpts => { const e = EPISODES[id]; return { mode: e.mode, seed, duration: e.mode === 'toyrun' ? secs : 600, shoppers: 16, humans: [], skill: SKILL[1], rules: e.rules?.(RIVAL, TOP), floor: (e.moved ? another(0, seed * 91 + id.length) : 0) + (e.boards ? BOARDED : 0) + (e.pallets ? PALLETS : 0), skipIntro: true }; };
/** a match in one line: enough to tell two of them apart */
const sum = (w: World) => [w.tick, w.time.toFixed(3), ...w.shoppers.map(s => `${s.x.toFixed(4)},${s.y.toFixed(4)},${s.score},${s.comp.toFixed(2)},${s.place}`)].join(' ');
const alone = (o: MatchOpts, till: number) => { const w = new World(o); while (w.ms.phase !== 'ended' && w.time < till) w.step(); return sum(w); };

function episode() {
  const e = EPISODES[id], o = optsOf(id, +seed, +secs), w = new World(o), cast = new Caster(w), as = `${e.name}, seed ${seed}`;
  const l = cast.join(0), m = new Mirror(l.out.shift()!), called: { k: string; on: number; at: number }[] = [], won: string[] = [];
  let armed = -1, behind = 0, restocks = 0, drift = 0, reds = 0, over = 0, stood = Infinity, flown = 0;
  const still = w.shoppers.map(() => ({ x: 0, y: 0, t: 0, most: 0 }));
  while (w.ms.phase !== 'ended') {
    w.step(); cast.step(); if (armed < 0) armed = w.shoppers.filter(s => s.gadget).length; // (things are handed out at the first step)
    for (const x of l.out.splice(0)) m.hear(x);
    while (m.step()) { /* as fast as it comes */ }
    for (const ev of w.events) {
      if (ev.type === 'segWarn') called.push({ k: ev.k!, on: ev.a!, at: w.time }); if (ev.type === 'segEnd') won.push(ev.k!);
      if (ev.type === 'restock') restocks++; if (ev.type === 'bigAir' && ev.z) flown++;
    }
    if (w.map.shut >= 0 && w.tick % 10 === 0) for (const s of w.shoppers) if (deptAt(s.x, s.y) === w.map.shut && s.y > 1) behind++;
    if (w.tick % 30 === 0 && w.ms.phase === 'play') {
      if (m.w.tick === w.tick) for (const s of w.shoppers) if (m.w.shoppers[s.id].score !== s.score) drift++;
      let r = 0; for (const s of w.shoppers) { const c = w.carts[s.cartId], b = w.binOf(s.id); r += worth(w, s.tote) - s.tote.length + (c ? worth(w, c.items) - c.items.length : 0) + (b ? worth(w, b.items) - b.items.length : 0); }
      reds = Math.max(reds, r); if (o.rules?.ramps) stood = Math.min(stood, w.pieces.filter(p => p.alive && p.show).length);
      w.shoppers.forEach((s, i) => { const q = still[i]; if (s.state === 'out' || s.act || s.downT > 0 || Math.hypot(s.x - q.x, s.y - q.y) > 1) { q.x = s.x; q.y = s.y; q.t = w.time; } q.most = Math.max(q.most, w.time - q.t); if (process.env.WHY && w.time - q.t > 40 && w.tick % 600 === 0) console.log(s.name, s.state, s.x.toFixed(1), s.y.toFixed(1), JSON.stringify((s.brain as any)?.goal), s.cartId, s.tote.length); });
    }
    if (w.ms.seg && w.time > w.ms.duration - 0.05) over++;
  }
  // (the last of it is still on its way)
  for (let i = 0; i < 12; i++) { w.step(); cast.step(); for (const x of l.out.splice(0)) m.hear(x); while (m.step()) { /* to the end */ } }
  const times = (k: string) => called.filter(c => c.k === k).length, list = called.map(c => `${c.k}${c.on >= 0 ? ' on ' + c.on : ''} ${c.at.toFixed(0)}`).join(', ');
  ok(`${as}: it ends, and somebody has won`, w.ms.winners.length > 0 && (e.mode === 'lss' || w.time >= +secs - 0.1), `${w.time.toFixed(0)} s, ${w.ms.winners.join(' and ')}; ${list}`);
  ok(`${as}: whoever hears of it over a connection has the same`, drift === 0 && JSON.stringify(m.w.rules) === JSON.stringify(w.rules) && [...m.w.red].join() === [...w.red].join() && m.w.shoppers.every((s, i) => s.place === w.shoppers[i].place), [drift, JSON.stringify(m.w.rules), m.w.red.size, m.w.shoppers.map(s => s.place)].join(' '));
  const longest = Math.max(...still.map(s => s.most)); ok(`${as}: nobody is stuck`, longest < 60, `${longest.toFixed(0)} s in one place at the most`);
  if (e.mode === 'toyrun') ok(`${as}: the last segment is over by the buzzer`, over === 0);
  if (id === 'clearance') { ok(`${as}: twenty red tags in the store, and they are fought over`, w.red.size === 20 && reds >= 8, `${reds} of them in somebody's hands at once`); ok(`${as}: a red tag counts as two`, w.shoppers.every(s => s.score === s.sTote + s.sCart + s.sBin + s.prize)); }
  if (o.rules?.bag?.length === 1) ok(`${as}: nothing but ${o.rules.bag[0]}`, called.length >= 4 && times(o.rules.bag[0]) === called.length, called.length);
  if (id === 'samples') ok(`${as}: everybody walks in armed`, armed === 16, armed);
  if (e.boards) ok(`${as}: nobody gets behind the boards`, behind === 0, behind);
  if (id === 'stunts') { ok(`${as}: the Big Jump comes twice`, times('jump') === 2); ok(`${as}: the four ramps stand all night, and are flown off`, stood === 4 && flown >= 12, `${flown} times on somebody's card`); }
  if (id === 'rush') ok(`${as}: four restocks, and segments between them`, restocks === 4 && called.length >= 3, `${restocks} and ${called.length}`);
  if (id === 'grudge') ok(`${as}: a bounty on the rival, then one on the player`, called[0]?.k === 'bounty' && called[0].on === RIVAL && called[1]?.k === 'bounty' && (called[1].on === 0 || w.shoppers[0].state === 'out'));
  if (id === 'works') { const b = w.shoppers.filter(s => s.stat.built).length; ok(`${as}: most of them build something`, b >= 8, b); }
  if (id === 'finale') ok(`${as}: all five segments, the Golden Box last`, called.length === 5 && new Set(called.map(c => c.k)).size === 5 && called[4].k === 'golden' && called[3].on === TOP, won.length);
}
/** two of them a step at a time in turn, and each on its own */
function together() {
  for (const [a, b] of [['clearance', 'stunts'], ['works', 'grudge'], ['finale', 'dark']]) {
    const oa = optsOf(a, 31, 300), ob = optsOf(b, 32, 300), wa = new World(oa), wb = new World(ob);
    for (let i = 0; i < 60 * 70; i++) { wa.step(); wb.step(); }
    ok(`${EPISODES[a].name} and ${EPISODES[b].name} side by side are what they are alone`, sum(wa) === alone(oa, wa.time - 1e-6) && sum(wb) === alone(ob, wb.time - 1e-6));
  }
}
if (what === 'play') { episode(); process.exit(bad ? 1 : 0); }
else if (what === 'together') { together(); process.exit(bad ? 1 : 0); }
else {
  const jobs = [['together'], ...Object.keys(EPISODES).flatMap(e => [1, 2].map(s => ['play', e, String(s), what ?? '300']))]; let left = jobs.length, wrong = 0;
  const go = () => { const j = jobs.shift(); if (!j) return; spawn(process.execPath, [__filename, ...j], { stdio: 'inherit' }).on('exit', c => { if (c) wrong++; if (!--left) { console.log(wrong ? `${wrong} went wrong` : 'all of them are as they should be'); process.exit(wrong ? 1 : 0); } go(); }); };
  for (let i = 0; i < 4; i++) go();
}

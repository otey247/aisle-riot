// Sixteen personalities (src/sim/temper.ts): whole matches of nothing but bots, and then
//   is it fair?        nobody wins more than their share, and everybody's average place stays in the middle
//   can you tell?      everybody's own move turns up, and what they are known for is something they do more than most
//   does it still run? the invariants hold, nobody stands about, and Last Shopper Standing lasts as long as it did
//   node out/temper-check.cjs [toy runs] [rounds of last shopper] [seed]      (npm run temper: 40 and 24, four at a time)
import { fork } from 'node:child_process';
import { World } from '../src/sim/world';
import { CONTESTANTS } from '../src/sim/defs';
import { TEMPER } from '../src/sim/temper';
import { SKILL } from '../src/sim/bots';
import { check } from './invariants';

type Mode = 'toyrun' | 'lss';
interface Line { mode: Mode; seed: number; t: number; stuck: number; who: string; r: { place: number; moves: number; k: Record<string, number> }[]; }
const KNOWN: [string, string][] = [ // what each is known for, in something that can be counted
  ['', ''], ['late', 'boxes taken in the last minute'], ['slip', 'swings slipped'], ['wall', 'walls built'], ['paid', 'floored whoever floored them last'], ['ram', 'people run over with a cart or tackled'], ['bow', 'bows taken'], ['back', 'boxes taken back from whoever took theirs'],
  ['cart', 'carts taken'], ['dart', 'darts landed'], ['snatch', 'boxes lifted out of a cart'], ['wall', 'walls built'], ['dark', 'hits landed in the dark'], ['air', 'hits by air'], ['mow', 'people run over with a ride-on'], ['near', 'seconds spent within reach of ten boxes'],
];

function play(mode: Mode, seed: number): Line {
  const w = new World({ mode, seed, duration: 600, shoppers: 16, humans: [], skill: SKILL[1], skipIntro: true });
  const r = w.shoppers.map(() => ({ place: 0, moves: 0, k: {} as Record<string, number> }));
  const add = (id: number | undefined, k: string, n = 1) => { if (id !== undefined && id >= 0) r[id].k[k] = (r[id].k[k] || 0) + n; };
  const from = w.shoppers.map(s => ({ x: s.x, y: s.y, t: 0 })), last = w.shoppers.map(() => -1), stolen = w.shoppers.map(() => 0);
  const down = w.shoppers.map(() => -1);
  let stuck = 0, who = '';
  while (w.ms.phase !== 'ended' && w.tick < 60 * 760) {
    w.step();
    const seg = w.ms.seg, dark = !!seg && seg.kind === 'lights' && seg.phase === 'live';
    for (const e of w.events) {
      if (e.type === 'move') { r[e.a!].moves++; if (process.env.MOVES) console.error(w.time.toFixed(1), w.shoppers[e.a!].name, e.k, e.b); }
      else if (e.type === 'evade') add(e.a, 'slip');
      else if (e.type === 'buildDone' && e.k === 'wall') add(e.a, 'wall');
      else if (e.type === 'knockdown') { if ((e.a ?? -1) >= 0) { if (down[e.a!] === e.b) { add(e.a, 'paid'); down[e.a!] = -1; } down[e.b!] = e.a!; } }
      else if (e.type === 'ram') add(e.a, w.shoppers[e.a!]?.state === 'ride' ? 'mow' : 'ram');
      else if (e.type === 'tackleHit') add(e.a, 'ram');
      else if (e.type === 'taunt') add(e.a, 'bow');
      else if (e.type === 'snatch') add(e.a, 'snatch');
      else if (e.type === 'retagDone' && e.k !== '-1') add(e.a, 'cart');
      else if (e.type === 'dartHit' && (e.a ?? -1) >= 0) add(e.a, 'dart');
      else if (e.type === 'ballHit' || e.type === 'gunked') add(e.a, 'air');
      if ((e.type === 'retagDone' || e.type === 'snatch' || e.type === 'binTake')) {
        const a = e.a!, v = e.type === 'retagDone' ? +(e.k ?? -1) : e.type === 'snatch' ? w.carts[e.b!]?.owner ?? -1 : w.pieces[e.b!]?.owner ?? -1;
        if (v >= 0) { if (last[a] === v) add(a, 'back'); last[v] = a; }
      }
      if (e.type === 'hurt' && dark) add(e.a, 'dark');
    }
    if (w.tick % 30 === 0) check(w);
    if (w.ms.phase !== 'play') continue;
    for (const s of w.shoppers) {
      if (s.stat.stolen !== stolen[s.id]) { if (600 - w.time < 62) add(s.id, 'late', s.stat.stolen - stolen[s.id]); stolen[s.id] = s.stat.stolen; }
      if (s.cartId >= 0 && w.carts[s.cartId].items.length >= 10 && Math.hypot(w.carts[s.cartId].x - s.x, w.carts[s.cartId].y - s.y) < 4) add(s.id, 'near', 1 / 60);
      const a = from[s.id], live = s.state !== 'ko' && s.state !== 'out', g = s.brain.goal.k;
      if (!live || s.act || s.atkT > 0 || s.fireCd > 0 || s.cmd.interact || g === 'move' || (g === 'guard' && 600 - w.time < 40) || Math.hypot(s.x - a.x, s.y - a.y) > 0.7) { a.x = s.x; a.y = s.y; a.t = 0; }
      else { a.t += 1 / 60; if (a.t > stuck) { stuck = a.t; who = `${s.name} ${g} at ${w.time.toFixed(0)}s (${s.x.toFixed(1)}, ${s.y.toFixed(1)})`; } }
    }
  }
  for (const s of w.shoppers) r[s.id].place = s.place;
  return { mode, seed, t: w.time, stuck, who, r };
}

if (process.argv[2] === 'play') {
  for (const job of process.argv.slice(3)) { const [m, s] = job.split(':'); const line = play(m as Mode, +s); if (process.send) process.send(line); else console.log(JSON.stringify(line)); }
} else void main();

async function main() {
  const toys = +(process.argv[2] ?? 40), rounds = +(process.argv[3] ?? 24), seed0 = +(process.argv[4] ?? 1000), got: Line[] = [];
  const jobs = [...Array.from({ length: toys }, (_, i) => `toyrun:${seed0 + i}`), ...Array.from({ length: rounds }, (_, i) => `lss:${seed0 + 1000 + i}`)];
  const lanes: string[][] = [[], [], [], []]; jobs.forEach((j, i) => lanes[i % 4].push(j));
  await Promise.all(lanes.filter(l => l.length).map(l => new Promise<void>((ok, no) => {
    const c = fork(process.argv[1], ['play', ...l]);
    c.on('message', m => { got.push(m as Line); if (got.length % 8 === 0) console.log(`  ${got.length} of ${jobs.length}`); });
    c.on('exit', code => (code ? no(new Error('a match went wrong')) : ok()));
  })));
  const bad: string[] = [], avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / (a.length || 1), name = (i: number) => CONTESTANTS[i].name;
  for (const [mode, share, lo, hi] of [['toyrun', 0.2, 5.5, 11], ['lss', 0.21, 5, 11.5]] as [Mode, number, number, number][]) {
    const ms = got.filter(l => l.mode === mode); if (!ms.length) continue;
    const t = ms.map(l => l.t).sort((a, b) => a - b);
    console.log(`\n${mode}: ${ms.length} matches, ${Math.round(avg(t))} s on average (median ${Math.round(t[t.length >> 1])}), longest stand-still ${Math.max(...ms.map(l => l.stuck)).toFixed(0)} s: ${ms.sort((a, b) => b.stuck - a.stuck)[0].who}`);
    const rows = CONTESTANTS.map((_, i) => ({ i, wins: ms.filter(l => l.r[i].place === 1).length, place: avg(ms.map(l => l.r[i].place)), moves: avg(ms.map(l => l.r[i].moves)), none: ms.filter(l => !l.r[i].moves).length }));
    for (const o of [...rows].sort((a, b) => a.place - b.place)) {
      const k = KNOWN[o.i][0], per = CONTESTANTS.map((_, j) => avg(ms.map(l => l.r[j].k[k] || 0))), rank = 1 + per.filter(v => v > per[o.i] + 1e-9).length;
      console.log(`  ${name(o.i).padEnd(7)} place ${o.place.toFixed(1).padStart(4)}  won ${String(o.wins).padStart(2)}  ${o.i ? `${TEMPER[o.i].call.padEnd(17)} ${o.moves.toFixed(1).padStart(4)} a match${o.none ? ` (not at all in ${o.none})` : ''}`.padEnd(52) : ''.padEnd(52)} ${k ? `${KNOWN[o.i][1]}: ${per[o.i].toFixed(1)}, number ${rank}` : ''}`);
      if (o.wins > Math.ceil(ms.length * share)) bad.push(`${name(o.i)} wins ${o.wins} of ${ms.length} (${mode})`);
      if (o.place < lo || o.place > hi) bad.push(`${name(o.i)} finishes ${o.place.toFixed(1)} on average (${mode})`);
      const once = o.i === 1 || o.i === 12; // (Jules's comes at the end, Lux's when the lights go out; and a pen takes Mika half a minute)
      if (mode === 'toyrun' && o.i && o.moves < (once ? 0.6 : o.i === 3 ? 2 : 3)) bad.push(`${name(o.i)}'s move is seen ${o.moves.toFixed(1)} times a match`);
      if (mode === 'toyrun' && k && rank > (ms.length < 24 ? 5 : 3)) bad.push(`${name(o.i)} is only number ${rank} for ${KNOWN[o.i][1]}`);
    }
    console.log(`  ${rows.filter(o => o.wins).length} different winners`);
    if (Math.max(...ms.map(l => l.stuck)) > 75) bad.push(`somebody stood still for ${Math.max(...ms.map(l => l.stuck)).toFixed(0)} s (${mode})`);
    if (mode === 'lss' && (t[t.length >> 1] < 520 || t[t.length >> 1] > 625)) bad.push(`Last Shopper Standing takes ${Math.round(t[t.length >> 1])} s`);
  }
  console.log(bad.length ? '\n' + bad.map(b => 'FAIL ' + b).join('\n') : '\npersonalities ok');
  process.exit(bad.length ? 1 : 0);
}

// The Big Jump, played over and over by sixteen rivals: how many jumps, how far, who wins, what goes wrong.
//   npx esbuild tools/sim-jump.ts --bundle --platform=node --outfile=out/sim-jump.cjs --log-level=error
//   node out/sim-jump.cjs [matches=6] [mode=toyrun] [skill=0.6] [-v]
import { World } from '../src/sim/world';
import { deptAt } from '../src/sim/map';
import { DEPT_SHORT } from '../src/sim/defs';
import { FOOT, LIP, alongOf, sideOf } from '../src/sim/bigjump';

const [N = '6', mode = 'toyrun', skill = '0.6'] = process.argv.slice(2).filter(a => a !== '-v'), verbose = process.argv.includes('-v');
const all: number[] = [], raws: number[] = [], bests: number[] = [], perSeg: number[] = [], why: Record<string, number> = {}, lips: number[] = [];
let segs = 0, none = 0, late = 0, flats = 0, tricks = 0, upAt = 0, entered = 0, bops = 0, boosts = 0, stuck = 0, first = 0, ko = 0; const dirs = [0, 0, 0, 0], who = new Set<string>(); let jumpers = 0;
for (let m = 0; m < +N; m++) {
  const w = new World({ mode: mode as 'toyrun', seed: 100 + m * 77, duration: 600, shoppers: 16, humans: [], skill: +skill, skipIntro: true });
  while (w.ms.phase !== 'play') w.step();
  let cur = -1, n = 0, landed = -1; const by = new Set<number>();
  for (let i = 0; i < 60 * 590 && w.ms.phase === 'play'; i++) {
    if (!w.ms.seg && w.ms.bag[w.ms.bag.length - 1] !== 'jump') w.ms.bag.push('jump'); // nothing else on tonight
    w.step();
    const g = w.ms.seg, j = g?.jump;
    if (j && g!.n !== cur) { cur = g!.n; segs++; n = 0; by.clear(); dirs[j.dir]++; landed = -1; }
    for (const e of w.events) {
      if (e.type === 'rampUp') upAt += g!.t;
      if (e.type === 'jumpScore') { n++; by.add(e.a!); all.push(e.n! / 10); raws.push(e.z! / 10); if (landed < 0) { landed = g!.t; first += g!.t; } }
      if (!j || g!.phase === 'done') { if (e.type === 'segEnd' && j) { if (g!.wonN) bests.push(j.best); else none++; if (j.late) late++; perSeg.push(n); entered += j.entered; jumpers += by.size; if (verbose) console.log(`seed ${100 + m * 77} at ${w.time.toFixed(0)}s from ${DEPT_SHORT[j.from]}: ${n} jumps by ${by.size}/${j.entered}, best ${j.best}`); } continue; }
      if (e.type === 'launch' && e.b === j.piece) lips.push(e.n! / 10);
      if (e.type === 'wipeout') why[e.k!] = (why[e.k!] ?? 0) + 1;
      if (e.type === 'slam') flats++; if (e.type === 'trick') tricks++; if (e.type === 'bop') bops++; if (e.type === 'boost') boosts++;
      if (e.type === 'ko') ko++;
      if (e.type === 'knockdown') { const s = w.shoppers[e.a!], a = alongOf(j.dir, s.x, s.y); if (a < LIP && a > FOOT - 18 && Math.abs(sideOf(j.dir, s.x, s.y)) < 3) why.runway = (why.runway ?? 0) + 1; }
    }
    if (j && g!.phase === 'live') for (const s of w.shoppers) if (s.brain?.flier && s.speed < 0.3 && s.state === 'cart' && s.brain.goal.k === 'show' && s.brain.goal.step !== 2) stuck++;
  }
  void deptAt; void who;
}
const st = (a: number[]) => { const b = a.slice().sort((x, y) => x - y), q = (p: number) => b[Math.min(b.length - 1, Math.floor(b.length * p))]; return `min ${b[0]} p10 ${q(0.1)} median ${q(0.5)} p90 ${q(0.9)} max ${b[b.length - 1]}`; };
console.log(`${segs} segments, ways ${dirs.join('/')}, nobody jumped ${none}, won after the bell ${late}, ramp up at ${(upAt / segs).toFixed(1)} s, first landing ${(first / (segs - none)).toFixed(1)} s in`);
console.log(`jumps a segment ${st(perSeg)}, entered ${(entered / segs).toFixed(1)}, got a jump in ${(jumpers / segs).toFixed(1)}, seconds stood still ${(stuck / 60 / segs).toFixed(1)}`);
console.log(`metres flown ${st(raws)}`); console.log(`scored ${st(all)}`); console.log(`winning ${st(bests)}`); console.log(`lip speed ${st(lips)}`);
console.log(`a segment: flattened ${(flats / segs).toFixed(1)}, tricks ${(tricks / segs).toFixed(1)}, bags ${(bops / segs).toFixed(1)}, kick-offs ${(boosts / segs).toFixed(1)}, KOs ${(ko / segs).toFixed(1)}`, JSON.stringify(why));

// What a match is made of: who holds what, what puts people on the floor, how often carts and ride-ons hit anybody.
//   npx esbuild tools/sim-use.ts --bundle --platform=node --outfile=out/use.cjs && node out/use.cjs toyrun|lss [seed0] [n] [skill]
import { World } from '../src/sim/world';
import { CONTESTANTS } from '../src/sim/defs';
const [mode = 'toyrun', seed0 = '400', count = '2', skill = '0.62'] = process.argv.slice(2);
const WEAPONS = new Set(['bat', 'homer', 'noodle', 'gunk', 'marbles', 'dodgeball', 'blaster']), WHEELS = new Set(['ram', 'bowl', 'cart', 'ride-on', 'crash']);
const add = (o: Record<string, number>, k: string, n = 1) => { o[k] = (o[k] || 0) + n; };
const ev: Record<string, number> = {}, floors: Record<string, number> = {}, kos: Record<string, number> = {}, state: Record<string, number> = {}, held: Record<string, number> = {};
const n = +count; let score = 0, prize = 0, boxes = 0, len = 0;
for (let seed = +seed0; seed < +seed0 + n; seed++) {
  const w = new World({ mode: mode as any, seed, duration: 600, shoppers: 16, humans: [], skill: +skill, skipIntro: true, names: CONTESTANTS.map(c => c.name) } as any);
  let t = 0;
  while (w.ms.phase !== 'ended' && t++ < 60 * 640) {
    w.step();
    for (const e of w.events) {
      add(ev, e.type);
      if (e.type === 'knockdown') add(floors, e.k!);
      if (e.type === 'ko') add(kos, e.k!);
      if (e.type === 'spill') boxes += e.n ?? 0;
    }
    if (t % 60 === 0) for (const s of w.shoppers) { if (s.state === 'out' || s.state === 'ko') continue; add(state, s.state); add(held, s.gadget ? s.gadget.kind : 'nothing'); }
  }
  len += w.time / n;
  for (const s of w.shoppers) { score += s.score / n / 16; prize += s.prize / n; }
}
const pct = (o: Record<string, number>) => { const q = Object.values(o).reduce((a, b) => a + b, 0) || 1; return Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(100 * v / q).toFixed(0)}%`).join(', '); };
const share = (o: Record<string, number>, set: Set<string>) => { const q = Object.values(o).reduce((a, b) => a + b, 0) || 1; return (100 * Object.entries(o).reduce((a, [k, v]) => a + (set.has(k) ? v : 0), 0) / q).toFixed(0) + '%'; };
const per = (k: string) => ((ev[k] || 0) / n).toFixed(1);
console.log(`== ${mode} seeds ${seed0}+${n} skill ${skill}, per match (${len.toFixed(0)} s)`);
console.log(`armed ${(100 - 100 * (held.nothing || 0) / Object.values(held).reduce((a, b) => a + b, 0)).toFixed(0)}% of the time | floors ${per('knockdown')}: ${share(floors, WEAPONS)} by weapon, ${share(floors, WHEELS)} on wheels | KOs ${per('ko')}`);
console.log(`rams ${per('ram')} broadsides ${per('broadside')} bowled ${per('bowl')} strikes ${per('strike')} boxes shaken from carts ${(boxes / n).toFixed(1)} | stand grabs ${per('standGrab')} catches ${per('ballCatch')} | theft ${per('retagDone')} | score per shopper ${score.toFixed(1)}, prizes ${prize.toFixed(1)}`);
console.log(`floors: ${pct(floors)}`); console.log(`KOs: ${pct(kos)}`); console.log(`on: ${pct(state)}`); console.log(`holding: ${pct(held)}`);

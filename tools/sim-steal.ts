// How much stealing a match has, and where the attempts go: carts taken from a rival, abandoned carts tagged, boxes lifted.
//   npx esbuild tools/sim-steal.ts --bundle --platform=node --outfile=out/steal.cjs && node out/steal.cjs [seed0] [n] [skill]
import { World } from '../src/sim/world';
import { CONTESTANTS } from '../src/sim/defs';
const [seed0 = '500', count = '4', skill = '0.62'] = process.argv.slice(2);
const n = +count, c: Record<string, number> = {}, why: Record<string, number> = {}, endG: Record<string, number> = {}, by: Record<string, number> = {};
const add = (o: Record<string, number>, k: string, v = 1) => { o[k] = (o[k] || 0) + v; };
let robbed = new Array(16).fill(0); const most: number[] = []; let open = 0, openN = 0, foot = 0, footN = 0; const lead: number[] = [];
for (let seed = +seed0; seed < +seed0 + n; seed++) {
  const w = new World({ mode: 'toyrun', seed, duration: 600, shoppers: 16, humans: [], skill: +skill, skipIntro: true, names: CONTESTANTS.map(x => x.name) } as any);
  const goal: string[] = [], from: number[] = [], lost = new Map<number, { by: number; t: number }>(); let t = 0;
  while (w.ms.phase !== 'ended' && t++ < 60 * 640) {
    w.step();
    for (const e of w.events) {
      if (e.type === 'retagStart') { add(c, e.n! >= 0 ? 'start' : 'startNeutral'); from[e.a!] = e.n!; }
      else if (e.type === 'retagCancel') { if (from[e.a!] >= 0) add(why, String(e.k)); }
      else if (e.type === 'retagDone') {
        const prev = +e.k!;
        if (prev < 0) { add(c, 'neutral'); continue; }
        add(c, 'stolen'); if (e.s) add(c, e.s); add(c, 'stolenBoxes', e.n!); robbed[prev]++; add(by, (w.shoppers[e.a!].brain as any).persona);
        const l = lost.get(e.a!); if (l && l.by === prev && w.time - l.t < 75) add(c, 'tookBack');
        lost.set(prev, { by: e.a!, t: w.time });
      } else if (e.type === 'snatch') add(c, 'snatch'); else if (e.type === 'binTake') add(c, 'binTake');
      else if (e.type === 'release' ) add(c, 'release');
    }
    for (const s of w.shoppers) {
      const g = (s.brain as any)?.goal; if (!g) continue;
      const k = g.k as string; if (k === 'steal' && goal[s.id] !== 'steal') add(c, w.carts[g.id].owner >= 0 ? 'goal' : 'goalNeutral');
      if (goal[s.id] === 'steal' && k !== 'steal') add(endG, k);
      goal[s.id] = k;
    }
    if (t % 60 === 0) {
      let o = 0; for (const x of w.carts) { if (x.owner < 0 || x.driver >= 0 || x.items.length < 4) continue; const p = w.shoppers[x.owner]; if (p.state === 'ko' || Math.hypot(p.x - x.x, p.y - x.y) > 7) o++; }
      open += o; openN++;
      for (const s of w.shoppers) { footN++; if (s.state === 'foot') foot++; }
    }
  }
  most.push(Math.max(...robbed)); robbed = new Array(16).fill(0);
  const sc = w.shoppers.map(s => s.score).sort((a, b) => b - a); lead.push(sc[0] - sc[1]);
}
const per = (k: string) => ((c[k] || 0) / n).toFixed(1);
const list = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v / n).toFixed(1)}`).join(', ');
console.log(`== seeds ${seed0}+${n} skill ${skill}, per match`);
console.log(`carts stolen ${per('stolen')} (${per('stolenBoxes')} boxes, ${per('loose')} off a driver just knocked down, ${per('back')} won back) | tries: set out ${per('goal')}, hands on ${per('start')} | abandoned carts tagged ${per('neutral')} | boxes lifted: cart ${per('snatch')}, bin ${per('binTake')}`);
console.log(`cut short by: ${list(why)}`); console.log(`after a try: ${list(endG)}`); console.log(`thieves: ${list(by)}`);
console.log(`loaded carts left alone at any moment ${(open / openN).toFixed(2)} | on foot ${(100 * foot / footN).toFixed(0)}% | most one shopper was robbed ${most.join(' ')} | winning margin ${lead.join(' ')}`);

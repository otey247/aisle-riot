// Scratch: 4-shopper LSS, shopper 0 at one skill vs three at another: how often does shopper 0 win?  node out/sim-duel.cjs <a> <b> <n>
import { World } from '../src/sim/world';
const a = process.argv.slice(2);
const sa = Number(a[0] || 0.6), sb = Number(a[1] || 0.25), n = Number(a[2] || 40);
let win = 0, t = 0; const pl = [0, 0, 0, 0];
for (let seed = 1; seed <= n; seed++) {
  const w = new World({ mode: 'lss', seed, duration: 600, shoppers: 4, humans: [], skill: sb, skipIntro: true });
  w.shoppers.forEach((s, i) => { const b: any = s.brain; b.skill = i === 0 ? sa : sb; b.persona = 'brawler'; b.aggr = 0.6; b.wantGear = true; });
  while (w.ms.phase !== 'ended') w.step();
  if (w.shoppers[0].place === 1) win++;
  pl[w.shoppers[0].place - 1]++;
  t += w.time;
}
console.log(`skill ${sa} vs three at ${sb}: wins ${win}/${n} (fair share ${(n / 4).toFixed(0)}), places ${pl.join('/')}, avg length ${(t / n).toFixed(0)}s`);

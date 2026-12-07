// Scratch: average placing by shopper index (spawn / update-order bias).  node out/sim-index.cjs <mode> <n> [skill]
import { World } from '../src/sim/world';
const a = process.argv.slice(2);
const mode = (a[0] || 'lss') as any, n = Number(a[1] || 16), skill = Number(a[2] || 0.6);
const pl = new Array(16).fill(0), hit = new Array(16).fill(0), first = new Array(16).fill(0);
for (let seed = 1; seed <= n; seed++) {
  const w = new World({ mode, seed, duration: 600, shoppers: 16, humans: [], skill, skipIntro: true });
  w.shoppers.forEach(s => { const b: any = s.brain; b.skill = skill; if (process.env.SAME) { b.persona = mode === 'lss' ? 'brawler' : 'raider'; b.aggr = 0.6; b.wantGear = true; } });
  while (w.ms.phase !== 'ended') { w.step(); for (const e of w.events) if (e.type === 'hurt' && e.b !== undefined && (e.a ?? -1) >= 0) { hit[e.b]++; if (w.time < 120) first[e.b]++; } }
  w.shoppers.forEach((s, i) => { pl[i] += s.place; });
}
console.log('place ', pl.map(v => (v / n).toFixed(1)).join(' '));
console.log('hits  ', hit.map(v => (v / n).toFixed(0)).join(' '));
console.log('hits<2m', first.map(v => (v / n).toFixed(1)).join(' '));

// Scratch: half the field at one skill, half at another; does skill buy placing?  node out/sim-mixed.cjs <mode> <lo> <hi> <n>
import { World } from '../src/sim/world';
const a = process.argv.slice(2);
const mode = (a[0] || 'lss') as any, lo = Number(a[1] || 0.25), hi = Number(a[2] || 1), n = Number(a[3] || 8);
let pl = 0, ph = 0, sl = 0, sh = 0;
const ev: Record<string, number[]> = {};
let dl = 0, dh = 0;
for (let seed = 1; seed <= n; seed++) {
  const w = new World({ mode, seed, duration: 600, shoppers: 16, humans: [], skill: 0.6, skipIntro: true });
  w.shoppers.forEach((s, i) => { (s.brain as any).skill = (i + seed) % 2 ? hi : lo; });
  while (w.ms.phase !== 'ended') { w.step(); for (const e of w.events) if (['dart', 'dartHit', 'swing', 'batHit', 'shove', 'shoveHit', 'throw', 'ballHit', 'dodge'].includes(e.type) && (e.a ?? -1) >= 0) { const k = ev[e.type] || (ev[e.type] = [0, 0]); k[(e.a! + seed) % 2]++; } }
  w.shoppers.forEach((s, i) => { if ((i + seed) % 2) dh += s.stat.dmg; else dl += s.stat.dmg; });
  w.shoppers.forEach((s, i) => { if ((i + seed) % 2) { ph += s.place; sh += s.score; } else { pl += s.place; sl += s.score; } });
}
console.log('dmg lo/hi', (dl / n).toFixed(0), (dh / n).toFixed(0), JSON.stringify(ev));
console.log(`${mode}: skill ${lo} avg place ${(pl / (8 * n)).toFixed(2)} score ${(sl / (8 * n)).toFixed(1)} | skill ${hi} avg place ${(ph / (8 * n)).toFixed(2)} score ${(sh / (8 * n)).toFixed(1)}`);

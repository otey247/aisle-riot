// Scratch: opening stock per item kind.  esbuild tools/sim-stock.ts --bundle --platform=node --outfile=out/sim-stock.cjs && node out/sim-stock.cjs
import { World } from '../src/sim/world';
import { ITEMS } from '../src/sim/defs';
const w = new World({ mode: 'toyrun', seed: 1, duration: 600, shoppers: 16, humans: [], skill: 0.6, skipIntro: true });
const n: Record<string, number> = {}, bays: Record<string, number> = {};
for (const it of w.items) n[it.kind] = (n[it.kind] || 0) + 1;
for (const b of w.map.bays) bays[b.kind] = (bays[b.kind] || 0) + 1;
let total = 0, small = 0;
for (const k in n) { total += n[k]; if (ITEMS[k as keyof typeof ITEMS].bulk === 1) small += n[k]; }
console.log(Object.keys(ITEMS).map(k => `${k}: ${n[k] || 0} in ${bays[k] || 0} bays`).join('\n'));
console.log('total', total, 'small', small, 'bays', w.map.bays.length, 'dress', w.map.dress.length);

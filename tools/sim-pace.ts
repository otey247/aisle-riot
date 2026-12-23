// How often does one shopper actually get into a fight, and what do the show segments do to the match?
//   npx esbuild tools/sim-pace.ts --bundle --platform=node --outfile=out/pace.cjs && node out/pace.cjs toyrun|lss [seed0] [n] [skill] [log]
import { World } from '../src/sim/world';
import { CONTESTANTS } from '../src/sim/defs';
const HIT = new Set(['jabHit', 'chargeHit', 'tackleHit', 'batHit', 'noodleHit', 'dartHit', 'ballHit', 'ram', 'gunked', 'slip']);
const [mode, seed0 = '1', count = '6', skill = '0.6', log = ''] = process.argv.slice(2);
const gaps: number[] = [], margins: number[] = [], wins: number[] = [], leads: number[] = [], lens: number[] = [];
let kd = 0, ko = 0, quiet = 0, mins = 0, prizes = 0, paybacks = 0, grudges = 0, winPrize = 0, n = 0;
const segs: Record<string, { n: number; won: number; near: number; hits: number; kos: number; prize: number; t: number; hum: number; starts: number[] }> = {};
for (let seed = +seed0; seed < +seed0 + +count; seed++) {
  const w = new World({ mode: mode as any, seed, duration: 600, shoppers: 16, humans: [], skill: +skill, skipIntro: true, names: CONTESTANTS.map(c => c.name) } as any);
  const last = new Array(16).fill(0); let t = 0, lead = -1, lc = 0, cur = '', peak = 0;
  while (w.ms.phase !== 'ended' && t < 60 * 640) {
    w.step(); t++;
    for (const e of w.events) {
      if (HIT.has(e.type)) { if (cur) segs[cur].hits++; for (const id of [e.a, e.b]) if (id !== undefined && id >= 0 && id < 16) { const g = w.time - last[id]; if (g > 3) gaps.push(g); last[id] = w.time; } }
      if (e.type === 'knockdown') kd++;
      if (e.type === 'ko') { ko++; if (cur) segs[cur].kos++; }
      if (e.type === 'segWarn') { cur = e.k!; const s = segs[cur] ??= { n: 0, won: 0, near: 0, hits: 0, kos: 0, prize: 0, t: 0, hum: 0, starts: [] }; s.n++; s.starts.push(Math.round(w.time)); peak = 0; }
      if (e.type === 'segEnd') { const s = segs[cur]; if (e.a! >= 0) s.won++; s.prize += e.n!; s.near += peak; cur = ''; }
      if (e.type === 'prize') prizes += e.n!;
      if (e.type === 'payback') paybacks++;
      if (e.type === 'grudge') grudges++;
      if (log && e.type === 'pa') console.log(w.time.toFixed(0) + 's ' + e.s);
    }
    if (cur) segs[cur].t += 1 / 60;
    if (t % 60 === 0) {
      const g = w.ms.seg; if (g && g.phase !== 'done') { const k = w.shoppers.filter(s => s.state !== 'out' && s.state !== 'ko' && (g.kind === 'lights' ? s.dept === g.dept : Math.hypot(s.x - g.x, s.y - g.y) < 9)).length; if (k > peak) peak = k; }
      let b = 0; for (const s of w.shoppers) if (s.score > w.shoppers[b].score) b = s.id; if (b !== lead) { lead = b; lc++; }
      for (const s of w.shoppers) if (s.state !== 'out') { mins += 1 / 60; if (w.time - last[s.id] > 60) quiet += 1 / 60; }
    }
  }
  n++; leads.push(lc); lens.push(Math.round(w.time));
  const sc = w.shoppers.slice().sort((a, b) => b.score - a.score); margins.push(sc[0].score - sc[1].score); wins.push(sc[0].score); winPrize += sc[0].prize;
}
gaps.sort((a, b) => a - b);
const q = (p: number) => gaps[Math.floor(gaps.length * p)]?.toFixed(0);
console.log(`${mode} seeds ${seed0}+${n}: gap median ${q(.5)}s p75 ${q(.75)}s p90 ${q(.9)}s | quiet >60s ${(100 * quiet / mins).toFixed(0)}% | per shopper: knockdowns ${(kd / n / 16).toFixed(1)} KOs ${(ko / n / 16).toFixed(1)} paybacks ${(paybacks / n / 16).toFixed(2)} grudges ${(grudges / n / 16).toFixed(2)} | winner ${wins.join('/')} (${(winPrize / n).toFixed(1)} from prizes) margin ${margins.join('/')} lead changes ${leads.join('/')} | length ${lens.join('/')} | prizes per match ${(prizes / n).toFixed(1)}`);
for (const k in segs) { const s = segs[k]; console.log(`  ${k}: ${(s.n / n).toFixed(1)} per match, won ${(100 * s.won / s.n).toFixed(0)}%, avg prize ${(s.prize / s.n).toFixed(1)}, lasts ${(s.t / s.n).toFixed(0)}s, peak crowd ${(s.near / s.n).toFixed(1)}, hits ${(s.hits / s.n).toFixed(0)}, KOs ${(s.kos / s.n).toFixed(1)}, called at ${s.starts.slice(0, 14).join(' ')}`); }

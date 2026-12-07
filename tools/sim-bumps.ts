// Where and why do bot-driven carts hit things? node out/sim-bumps.cjs <seed>
import { World } from '../src/sim/world';
const seed = Number(process.argv[2] || 1);
const w = new World({ mode: 'toyrun', seed, duration: 600, shoppers: 16, humans: [], skill: 0.6, skipIntro: true });
const byGoal: Record<string, number> = {}, cells: Record<string, number> = {};
let n = 0; const samples: string[] = [];
while (w.ms.phase !== 'ended') {
  w.step();
  for (const e of w.events) if (e.type === 'cartCrash' && (e.a ?? -1) >= 0 && e.n !== 3) {
    const c = w.carts[e.a!]; if (!c || c.driver < 0) continue;
    const s = w.shoppers[c.driver]; const b = s.brain;
    n++; byGoal[b.goal.k] = (byGoal[b.goal.k] || 0) + 1;
    const key = `${Math.round(c.x / 4) * 4},${Math.round(c.y / 4) * 4}`; cells[key] = (cells[key] || 0) + 1;
    if (samples.length < 40 && n % 7 === 0) samples.push(`${w.time.toFixed(0)}s s${s.id} ${b.goal.k}#${b.goal.id} v=${e.n!.toFixed(1)} at (${c.x.toFixed(1)},${c.y.toFixed(1)}) yaw ${c.yaw.toFixed(2)} dest (${b.destX.toFixed(1)},${b.destY.toFixed(1)}) pi ${b.pi}/${b.path.length} rev ${b.reverseT.toFixed(1)} thr ${s.cmd.throttle.toFixed(1)} items ${c.items.length}`);
  }
}
console.log('driven bumps', n, byGoal);
console.log(Object.entries(cells).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => k + ':' + v).join('  '));
console.log(samples.join('\n'));

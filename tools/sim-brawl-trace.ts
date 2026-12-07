// Scratch: event counts and a timeline for one duel.  node out/sim-brawl-trace.cjs <kitA> <kitB> [seed] [skill] [lines]
import { World } from '../src/sim/world';
import { T } from '../src/sim/defs';
const [ka, kb] = [process.argv[2] || 'bat', process.argv[3] || 'fists'];
const seed = Number(process.argv[4] || 1), skill = Number(process.argv[5] || 0.7), lines = Number(process.argv[6] || 60);
const gear = (k: string) => k === 'fists' ? null : { kind: k, ammo: k === 'blaster' ? T.dartClip : k === 'balls' ? T.ballCount : k === 'gunk' ? T.gunkCount : k === 'marbles' ? T.marblesCount : 0, reload: 0 };
const w = new World({ mode: 'lss', seed, duration: 600, shoppers: 2, humans: [], skill, skipIntro: true });
while (w.ms.phase !== 'play') w.step();
w.shoppers.forEach((s, i) => { const br: any = s.brain; br.skill = skill; br.persona = 'brawler'; br.aggr = 0.9; br.wantGear = false; s.x = 39 + i * 6; s.y = 42; s.gadget = gear(i ? kb : ka) as any; s.protect = 0; });
const t0 = w.time; const ev: Record<string, number> = {}; let n = 0;
while (w.ms.phase === 'play' && w.time - t0 < 90) {
  w.shoppers.forEach((s, i) => { const k = i ? kb : ka; const br: any = s.brain; if (k !== 'fists' && !s.gadget && s.state !== 'out') s.gadget = gear(k) as any; br.thinkT = 99; if (br.goal.k !== 'fight') br.goal = { k: 'fight', id: 1 - i, x: 0, y: 0, t: 0, step: 0 }; });
  w.step();
  for (const e of w.events) {
    if (['score', 'pa', 'count', 'phase'].includes(e.type)) continue;
    const key = e.type + (e.type === 'hurt' ? ':' + e.k + '>' + e.b : e.a !== undefined ? ':' + e.a : '');
    ev[key] = (ev[key] || 0) + 1;
    if (n++ < lines) console.log((w.time - t0).toFixed(2), e.type, 'a', e.a, 'b', e.b, 'n', e.n, e.k ?? '', '| comp', w.shoppers.map(s => s.comp.toFixed(0)).join('/'), 'd', Math.hypot(w.shoppers[0].x - w.shoppers[1].x, w.shoppers[0].y - w.shoppers[1].y).toFixed(1));
  }
}
console.log('end', (w.time - t0).toFixed(1), w.shoppers.map(s => `${s.state} ${s.comp.toFixed(0)}`).join(' | '));
console.log(Object.entries(ev).sort().map(([k, v]) => k + '=' + v).join('  '));

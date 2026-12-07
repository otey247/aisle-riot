// Scratch: one-on-one duels between loadouts.  esbuild tools/sim-brawl.ts --bundle --platform=node --outfile=out/sim-brawl.cjs && node out/sim-brawl.cjs [n] [skill]
// Two brawler bots are dropped on the Demo Court with fixed gear; reports who wins, how long it takes, and the longest spell either spent unable to act.
import { World } from '../src/sim/world';
import { T, GadgetKind } from '../src/sim/defs';
type Kit = GadgetKind | 'fists';
const n = Number(process.argv[2] || 40), skill = Number(process.argv[3] || 0.7);
const gear = (k: Kit) => k === 'fists' ? null : { kind: k, ammo: k === 'blaster' ? T.dartClip : k === 'balls' ? T.ballCount : k === 'gunk' ? T.gunkCount : k === 'marbles' ? T.marblesCount : k === 'bat' ? T.batUses : k === 'noodle' ? T.noodleUses : 0, reload: 0 };
function duel(a: Kit, b: Kit) {
  let winA = 0, winB = 0, draw = 0, time = 0, floored = 0, kd = 0;
  for (let seed = 1; seed <= n; seed++) {
    const w = new World({ mode: 'lss', seed, duration: 600, shoppers: 2, humans: [], skill, skipIntro: true });
    while (w.ms.phase !== 'play') w.step();
    w.shoppers.forEach((s, i) => {
      const br: any = s.brain; br.skill = skill; br.persona = 'brawler'; br.aggr = 0.9; br.wantGear = false;
      s.x = 39 + i * 6; s.y = 42 + (seed % 3) - 1; s.yaw = i ? Math.PI : 0;
      s.gadget = gear(i ? b : a) as any; s.protect = 0;
    });
    const t0 = w.time; const fl = [0, 0];
    while (w.ms.phase === 'play' && w.time - t0 < 90) {
      // keep the kit topped up so the match-up is the kit, not the ammo count
      w.shoppers.forEach((s, i) => { const k = i ? b : a; if (k !== 'fists' && !s.gadget && s.state !== 'out') s.gadget = gear(k) as any; (s.brain as any).wantGear = false; });
      w.shoppers.forEach((s, i) => { const br: any = s.brain; br.thinkT = 99; if (br.goal.k !== 'fight') br.goal = { k: 'fight', id: 1 - i, x: 0, y: 0, t: 0, step: 0 }; });
      w.step();
      for (const e of w.events) if (e.type === 'knockdown') kd++;
      w.shoppers.forEach((s, i) => { if (s.downT > 0 || s.stun > 0.05) { fl[i] += 1 / 60; if (fl[i] > floored) floored = fl[i]; } else fl[i] = 0; });
    }
    const [p, q] = w.shoppers;
    if (p.state === 'out' && q.state !== 'out') winB++; else if (q.state === 'out' && p.state !== 'out') winA++; else draw++;
    time += w.time - t0;
  }
  console.log(`${a.padEnd(8)} vs ${b.padEnd(8)}: ${String(winA).padStart(3)} - ${String(winB).padEnd(3)} (draw/timeout ${draw})  avg ${(time / n).toFixed(1)}s  knockdowns/duel ${(kd / n).toFixed(1)}  longest helpless ${floored.toFixed(2)}s`);
}
const pairs: [Kit, Kit][] = [['fists', 'fists'], ['bat', 'fists'], ['noodle', 'fists'], ['noodle', 'bat'], ['blaster', 'fists'], ['balls', 'fists'], ['gunk', 'fists'], ['marbles', 'fists'], ['bat', 'bat'], ['blaster', 'bat']];
for (const [a, b] of pairs) duel(a, b);

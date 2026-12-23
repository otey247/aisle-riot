// A match from the player's chair: how often trouble comes, how often you end up on the floor, and how long you last.
// Averages over sixteen bots hide what one-life pacing does to the person holding the controller, so measure both.
//   npx esbuild tools/sim-seat.ts --bundle --platform=node --outfile=out/seat.cjs && node out/seat.cjs lss|toyrun [seed0] [n] [active|idle]
// active: plays like a bot of the same skill. idle: walks out of closing rooms, wanders, never throws a punch.
import { World } from '../src/sim/world';
import { CONTESTANTS } from '../src/sim/defs';
import { initBot, botThink } from '../src/sim/bots';
const HIT = new Set(['jabHit', 'chargeHit', 'tackleHit', 'batHit', 'noodleHit', 'dartHit', 'ballHit', 'ram', 'gunked', 'slip']);
const [mode = 'lss', seed0 = '80', count = '4', style = 'active'] = process.argv.slice(2);
for (const [level, skill] of [['easy', 0.3], ['normal', 0.62], ['hard', 0.95]] as const) {
  const res: { place: number; t: number }[] = [], gaps: number[] = []; let floored = 0, kod = 0, rammed = 0, robbed = 0, robs = 0, back = 0, again = 0, floors = 0, mins = 0, quiet = 0;
  for (let seed = +seed0; seed < +seed0 + +count; seed++) {
    const w = new World({ mode: mode as any, seed, duration: 600, shoppers: 16, humans: [0], skill, skipIntro: true, names: CONTESTANTS.map(c => c.name) } as any);
    const me = w.shoppers[0]; let t = 0, last = 0, lastFall = -99;
    if (!me.brain) initBot(w, me);
    const b = me.brain as any;
    while (w.ms.phase !== 'ended' && t < 60 * 640 && me.state !== 'out') {
      if (style === 'idle') {
        const g = b.goal;
        if (g.k === 'fight' || g.k === 'show' || g.k === 'cover' || (g.k === 'roam' && g.step === 1)) b.goal = { k: 'wait', id: -1, x: 4, y: 0, t: 0, step: 0 };
        b.scrapAt = 1e9;
      }
      botThink(w, me); // the seat stays a human one: the field treats it as the player
      if (style === 'idle') me.cmd.attack = me.cmd.brace = me.cmd.taunt = false;
      w.step(); t++;
      for (const e of w.events) {
        if (HIT.has(e.type) && (e.a === 0 || e.b === 0)) { const g = w.time - last; if (g > 3) gaps.push(g); last = w.time; }
        if (e.type === 'knockdown' && e.a === 0) { floored++; if (w.time - lastFall < 8) again++; lastFall = w.time; }
        if (e.type === 'knockdown' && e.b === 0) floors++;
        if (e.type === 'ko' && e.b === 0) kod++;
        if (e.type === 'ram' && e.b === 0) rammed++;
        if (e.type === 'retagDone' && e.k === '0') robbed++;
        if (e.type === 'retagDone' && e.a === 0 && Number(e.k) > 0) { robs++; if (e.s === 'back') back++; }
      }
      if (t % 60 === 0) { mins += 1 / 60; if (w.time - last > 60) quiet += 1 / 60; }
    }
    let place = 1;
    if (mode === 'lss') place = me.state === 'out' ? w.aliveCount() + 1 : 1; else for (const o of w.shoppers) if (o.score > me.score) place++;
    res.push({ place, t: Math.round(w.time) });
  }
  gaps.sort((a, b) => a - b); res.sort((a, b) => a.place - b.place);
  console.log(`${mode} ${style} ${level}: place@seconds ${res.map(r => r.place + '@' + r.t).join(' ')} | floored ${(floored / mins).toFixed(1)}/min (${again} of ${floored} within 8 s of the last), knocked out ${(kod / res.length).toFixed(1)} and rammed ${(rammed / res.length).toFixed(1)} a match${mode === 'lss' ? '' : `, cart stolen ${(robbed / res.length).toFixed(1)} times, stole ${(robs / res.length).toFixed(1)} (${(back / res.length).toFixed(1)} won back)`} | floors others ${(floors / mins).toFixed(1)}/min | gap median ${gaps[gaps.length >> 1]?.toFixed(0)}s | quiet >60s ${(100 * quiet / mins).toFixed(0)}%`);
}

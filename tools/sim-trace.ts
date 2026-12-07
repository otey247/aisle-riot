// Scratch: follow one bot.  node out/sim-trace.cjs <mode> <seed> <bot> <t0> <t1> [step]
import { World } from '../src/sim/world';
const a = process.argv.slice(2);
const mode = a[0] as any, seed = Number(a[1]), id = Number(a[2]), t0 = Number(a[3]), t1 = Number(a[4]), st = Number(a[5] || 0.5);
const w = new World({ mode, seed, duration: 600, shoppers: 16, humans: [], skill: Number(process.env.SKILL || 0.6), skipIntro: true });
let next = t0;
if (process.env.DBG) (globalThis as any).DBGBOT = -1;
const hp = { x: 0, y: 0 };
while (w.ms.phase !== 'ended' && w.time < t1) {
  if (process.env.DBG && w.time >= t0) (globalThis as any).DBGBOT = id;
  w.step();
  const s = w.shoppers[id], b = s.brain, g = b.goal;
  for (const e of w.events) if ((e.a === id || e.b === id) && w.time >= t0) console.log(`   ev ${w.time.toFixed(2)} ${JSON.stringify(e)}`);
  if (w.time >= next) {
    next += st;
    const c = s.cartId >= 0 ? w.carts[s.cartId] : null;
    const ok = c ? w.nav.parkPoint(c.x, c.y, hp, 22) : false;
    console.log(`${w.time.toFixed(1)} ${s.state} (${s.x.toFixed(2)},${s.y.toFixed(2)}) v${s.speed.toFixed(1)} ${g.k}#${g.id} s${g.step} t${g.t.toFixed(1)} g(${g.x.toFixed(1)},${g.y.toFixed(1)}) comp${s.comp.toFixed(0)} sc${s.score} tote${s.tote.length} ` +
      (c ? `cart(${c.x.toFixed(2)},${c.y.toFixed(2)}) yaw${c.yaw.toFixed(2)} n${c.items.length} blk${w.nav.blocked(c.x, c.y, true) ? 1 : 0} park${ok ? `(${hp.x.toFixed(1)},${hp.y.toFixed(1)})` : '-'} ` : '') +
      `thr${s.cmd.throttle.toFixed(2)} st${s.cmd.steer.toFixed(2)} pathOk${b.pathOk ? 1 : 0} pi${b.pi}/${b.path.length} dest(${b.destX.toFixed(1)},${b.destY.toFixed(1)}) stuckN${b.stuckN} rev${b.reverseT.toFixed(1)} act=${s.act?.kind ?? '-'} skill${b.skill.toFixed(2)} ${b.persona}`);
  }
}
{
  const s = w.shoppers[id]; const c = s.cartId >= 0 ? w.carts[s.cartId] : null;
  const x = c ? c.x : s.x, y = c ? c.y : s.y;
  console.log('pieces near', w.pieces.filter(p => p.alive && Math.hypot(p.x - x, p.y - y) < 4).map(p => `${p.kind}(${p.x.toFixed(1)},${p.y.toFixed(1)}) rot${(p as any).rot} owner${p.owner}`).join(' '));
  console.log('carts near', w.carts.filter(k => k !== c && Math.hypot(k.x - x, k.y - y) < 4).map(k => `#${k.id}(${k.x.toFixed(1)},${k.y.toFixed(1)}) drv${k.driver}`).join(' '));
  console.log('shoppers near', w.shoppers.filter(k => k !== s && Math.hypot(k.x - x, k.y - y) < 4).map(k => `#${k.id}(${k.x.toFixed(1)},${k.y.toFixed(1)}) ${k.state} ${k.brain.goal.k}`).join(' '));
  let grid = '';
  for (let gy = y + 3; gy >= y - 3; gy -= 0.5) { for (let gx = x - 4; gx <= x + 4; gx += 0.5) grid += Math.abs(gx - x) < 0.25 && Math.abs(gy - y) < 0.25 ? 'C' : Math.abs(gx - s.x) < 0.25 && Math.abs(gy - s.y) < 0.25 ? 'S' : w.nav.blocked(gx, gy, false) ? '#' : w.nav.blocked(gx, gy, true) ? '+' : '.'; grid += '\n'; }
  console.log(grid);
}

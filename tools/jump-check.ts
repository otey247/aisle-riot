// The Big Jump, checked without a screen: the set goes up and comes down cleanly whichever way it faces, the tape measure
// is honest, and the bell is fair to whoever is still in the air.
//   npx esbuild tools/jump-check.ts --bundle --platform=node --outfile=out/jump-check.cjs --log-level=error && node out/jump-check.cjs
import { World } from '../src/sim/world';
import { BigJump, FOOT, JUMP_DIR, LANDING, LIP, RUN, alongOf, course, sideOf } from '../src/sim/bigjump';
import { SHOW_RAMP, T } from '../src/sim/defs';
import { deptAt } from '../src/sim/map';
import { cartFree } from '../src/sim/interact';
import { rampSites, uphill } from '../src/sim/ramps';
import type { EvType, Segment, SimEvent, Shopper } from '../src/sim/state';

let bad = 0, good = 0;
const ok = (name: string, pass: boolean, got: unknown = '') => { if (pass) { good++; console.log('ok   ' + name); } else { bad++; console.log('FAIL ' + name + ' — ' + JSON.stringify(got)); } };
const find = (ev: SimEvent[], t: EvType) => ev.find(e => e.type === t);

/** a store with everybody parked out of the way and the Big Jump about to be called facing `dir` */
function called(dir: number, o: { mode?: 'toyrun' | 'lss'; n?: number; before?: (w: World) => void } = {}) {
  for (let seed = 1; seed < 60; seed++) {
    const n = o.n ?? 3, w = new World({ mode: o.mode ?? 'toyrun', seed, duration: 600, shoppers: n, humans: Array.from({ length: n }, (_, i) => i), skill: 0.5, skipIntro: true });
    while (w.ms.phase !== 'play') w.step();
    w.ms.segAt = 0; w.ms.bag = ['jump'];
    // stand everybody where the crew would pick this end of the store
    const r = course(dir, RUN); for (const s of w.shoppers) { s.x = r.x + 3 + s.id * 0.8; s.y = r.y + 3; s.protect = 0; }
    o.before?.(w);
    for (let i = 0; i < 30 && !w.ms.seg; i++) w.step();
    const g = w.ms.seg; if (g?.jump && g.jump.dir === dir) return { w, g, j: g.jump as BigJump };
  }
  throw new Error('never faced ' + dir);
}
const until = (w: World, f: () => boolean, secs = 80) => { const ev: SimEvent[] = []; for (let i = 0; i < secs * 60 && !f(); i++) { w.step(); ev.push(...w.events); } return ev; };
/** one run at it: `kick` is how far short of the ramp to kick off (99: never) */
function run(w: World, g: Segment, s: Shopper, o: { kick?: number; trick?: number; start?: number; speed?: number; stop?: (ev: SimEvent[]) => boolean } = {}) {
  const j = g.jump!, c = w.carts[s.cartId], u = JUMP_DIR[j.dir], p = course(j.dir, o.start ?? RUN), v = o.speed ?? 0, ev: SimEvent[] = [];
  Object.assign(c, { x: p.x, y: p.y, z: 0, vz: 0, yaw: Math.atan2(u[1], u[0]), vx: u[0] * v, vy: u[1] * v, driver: s.id, fly: 0, ramp: -1, air: false });
  Object.assign(s, { state: 'cart', x: p.x, y: p.y, downT: 0, stun: 0, noGrip: 0, protect: 0, downImm: 0, boostCd: 0, comp: 100, act: null });
  let peak = 0, up = false;
  for (let i = 0; i < 600; i++) {
    const a = alongOf(j.dir, c.x, c.y);
    Object.assign(s.cmd, { throttle: 1, steer: 0, sprint: true, dodge: false, release: false, taunt: o.trick !== undefined && c.fly > o.trick && !s.prevTaunt, attack: a > FOOT - (o.kick ?? 99) && !s.prevAttack && c.fly <= 0 && a < LIP });
    w.step(); ev.push(...w.events); peak = Math.max(peak, c.z);
    if (o.stop?.(ev)) break;
    if (c.fly > 0) up = true; else if (up) break;
  }
  return { ev, peak, n: (find(ev, 'jumpScore')?.n ?? 0) / 10, z: (find(ev, 'jumpScore')?.z ?? 0) / 10, style: find(ev, 'jumpScore')?.b ?? 0 };
}
const live = (w: World, g: Segment) => until(w, () => g.phase === 'live');

for (let dir = 0; dir < 4; dir++) {
  const way = ['+x', '+y', '-x', '-y'][dir];
  const mid = course(dir, (FOOT + LIP) / 2);
  const { w, g, j } = called(dir, { n: 4 });
  // somebody standing where it is going, somebody's cart parked there, and somebody's ramp built there
  Object.assign(w.shoppers[1], { x: mid.x, y: mid.y }); Object.assign(w.carts[2], { x: mid.x + 0.4, y: mid.y + 0.8, vx: 0, vy: 0 });
  const own = w.addPiece('wall', 3, course(dir, FOOT + 0.4).x, course(dir, FOOT + 0.4).y, 0);
  const ev = until(w, () => j.piece >= 0, 6), p = w.pieces[j.piece];
  ok(`${way}: it goes up during the call, in the doorway, facing the court`, !!find(ev, 'rampUp') && g.phase === 'warn' && Math.abs(p.x - mid.x) < 0.01 && uphill(p).x === JUMP_DIR[dir][0] && uphill(p).y === JUMP_DIR[dir][1] && p.top === SHOW_RAMP.top, p);
  const out = (x: number, y: number, r: number) => x < p.x0 - r || x > p.x1 + r || y < p.y0 - r || y > p.y1 + r;
  ok(`${way}: nobody and nothing is left underneath`, out(w.shoppers[1].x, w.shoppers[1].y, 0.2) && out(w.carts[2].x, w.carts[2].y, 0.2) && !own.alive, [w.shoppers[1].x, w.shoppers[1].y, w.carts[2].x, w.carts[2].y, own.alive]);
  ok(`${way}: the crowd is sent to where it comes down`, deptAt(g.x, g.y) === 4 && Math.abs(alongOf(dir, g.x, g.y) - LANDING) < 0.01 && Math.abs(sideOf(dir, g.x, g.y)) < 0.01, [g.x, g.y]);
  w.damagePiece(p, 9999, 1); ok(`${way}: nobody breaks it`, p.alive);
  live(w, g);
  const flat = run(w, g, w.shoppers[0]), kick = run(w, g, w.shoppers[0], { kick: -1 }), soon = run(w, g, w.shoppers[0], { kick: 4 });
  ok(`${way}: a plain run goes 13.5 to 15.5 m, a kick on the ramp 17.5 to 19.5, one too soon in between`, flat.z > 13.5 && flat.z < 15.5 && kick.z > 17.5 && kick.z < 19.5 && soon.z >= flat.z - 0.2 && soon.z < kick.z - 2, [flat.z, soon.z, kick.z]);
  ok(`${way}: it stays under the rocket (wheels below 3.4 m) and comes down inside the court`, kick.peak < 3.4 && deptAt(w.carts[0].x, w.carts[0].y) === 4, [kick.peak, w.carts[0].x, w.carts[0].y]);
  const before = w.shoppers[0].score, end = until(w, () => g.phase === 'done');
  ok(`${way}: the best of three takes it`, g.won === 0 && Math.abs(j.best - kick.n) < 0.01 && w.shoppers[0].score - before === T.jumpPrize && find(end, 'segEnd')?.k === 'jump', [g.won, j.best, w.shoppers[0].score - before]);
  until(w, () => !w.ms.seg);
  ok(`${way}: the crew take it away again`, !p.alive && w.groundAt(mid.x, mid.y, 2) === 0, w.groundAt(mid.x, mid.y, 2));
}
{
  const { w, g, j } = called(0, { n: 4 }); live(w, g); g.len = 999;
  const s = w.shoppers[0];
  const plain = run(w, g, s, { kick: -1 }), trick = run(w, g, s, { kick: -1, trick: 0.05 }), late = run(w, g, s, { kick: -1, trick: 0.72 });
  ok('a landed trick is worth two metres', trick.style === 1 && Math.abs(trick.n - trick.z - T.jumpStyle) < 0.01, trick.n - plain.n);
  ok('a trick begun too late is a wipeout and scores nothing', !!find(late.ev, 'wipeout') && !find(late.ev, 'jumpScore'), late.ev.map(e => e.type));
  // somebody standing where it comes down
  const at = course(0, LIP + plain.z + 0.2); Object.assign(w.shoppers[1], { x: at.x, y: at.y, vx: 0, vy: 0, protect: 0, downT: 0, downImm: 0, impactImm: 0, comp: 100, state: 'foot' });
  const flat = run(w, g, s, { kick: -1 });
  ok('landing on somebody is worth two metres', w.shoppers[1].downT > 0 && flat.style === 1 && Math.abs(flat.n - flat.z - T.jumpStyle) < 0.01, [w.shoppers[1].downT, flat.style, flat.n, flat.z]);
  const best = j.best; j.best = 0; g.holder = -1; const c = w.carts[0];
  for (const it of w.items) { if (cartFree(w, c) <= 0) break; if (it.loc === 0 && w.bulkOf([it.id]) <= cartFree(w, c)) w.moveItem(it, 3, 0); }
  const full = run(w, g, s, { kick: -1 }); ok('a full cart falls 2 to 4 m short of an empty one', plain.z - full.z > 2 && plain.z - full.z < 4, [plain.z, full.z]);
  j.best = best; g.holder = 0; w.shoppers[2].x = 5; w.shoppers[2].y = 5;
  const lead = run(w, g, w.shoppers[2]); ok('a shorter jump by somebody else changes nothing at the top', g.holder === 0 && j.best === best && find(lead.ev, 'jumpScore')?.k === '' && j.mine[2] > 13, [g.holder, j.best, j.mine]);
  // a bop bag costs you some speed and gets up again
  Object.assign(c, { x: j.bags[0].x - 2, y: j.bags[0].y, z: 0, vx: 8, vy: 0, yaw: 0, driver: 0, fly: 0, ramp: -1 }); Object.assign(s, { state: 'cart', downT: 0 }); let v = 0; const ev: SimEvent[] = [];
  for (let i = 0; i < 40 && !find(ev, 'bop'); i++) { v = Math.hypot(c.vx, c.vy); Object.assign(s.cmd, { throttle: 0.6, steer: 0, attack: false, sprint: false }); w.step(); ev.push(...w.events); }
  ok('a bop bag takes some of your speed', !!find(ev, 'bop') && s.speed < v && s.speed > v * 0.7, [v, s.speed]);
}
{
  const { w, g } = called(1, { n: 3 }); live(w, g); g.len = 999;
  const s = w.shoppers[0], r = run(w, g, s, { kick: -1, stop: ev => !!find(ev, 'launch') }); void r;
  g.len = g.t; // the bell, with somebody at the lip
  const ev = until(w, () => g.phase === 'done');
  ok('whoever is in the air at the bell still counts', !!find(ev, 'segOver') && g.won === 0 && g.jump!.late && !!find(ev, 'jumpScore'), [g.won, ev.map(e => e.type).filter(t => /seg|jump/.test(t))]);
}
{
  const { w, g } = called(2, { n: 3 }); live(w, g); const sum = w.shoppers.map(s => s.score).join(); const ev = until(w, () => g.phase === 'done');
  ok('nobody jumps, nobody wins', g.won === -1 && w.shoppers.map(s => s.score).join() === sum && find(ev, 'segEnd')?.n === 0, [g.won, find(ev, 'segEnd')]);
}
{
  const { w, g, j } = called(3, { n: 3 }); live(w, g); g.len = 999;
  // a track-kit ramp of your own does not count
  const q = rampSites(w.map, w.nav).find(r => r.dash && !r.over && deptAt(r.x, r.y) === 0)!, s = w.shoppers[0], c = w.carts[0], yaw = Math.atan2(q.y - q.ry, q.x - q.rx); w.addPiece('ramp', 0, q.x, q.y, q.rot);
  Object.assign(c, { x: q.rx, y: q.ry, z: 0, yaw, vx: Math.cos(yaw) * 7, vy: Math.sin(yaw) * 7, driver: 0, fly: 0, ramp: -1 }); Object.assign(s, { state: 'cart', downT: 0, protect: 0 }); const ev: SimEvent[] = [];
  for (let i = 0; i < 200; i++) { Object.assign(s.cmd, { throttle: 1, steer: 0, sprint: true, attack: false }); w.step(); ev.push(...w.events); }
  ok('only the show ramp counts', !!find(ev, 'cartLand') && !find(ev, 'jumpScore') && j.jumps === 0, [j.jumps, ev.map(e => e.type).filter(t => /land|jump|launch/i.test(t))]);
}
for (let dir = 0; dir < 4; dir++) {
  const { w, g, j } = called(dir, { mode: 'lss', n: 8 }); until(w, () => j.piece >= 0, 6);
  const u = JUMP_DIR[dir], face = Math.atan2(u[1], u[0]), mine = j.grid.map(id => w.carts[w.shoppers[id].cartId]);
  ok(`Last Shopper ${['+x', '+y', '-x', '-y'][dir]}: the carts are brought round, pointing at the ramp, clear of the run`, mine.length === 8 && mine.every(c => deptAt(c.x, c.y) === j.from && Math.abs(c.yaw - face) < 0.01 && Math.abs(sideOf(dir, c.x, c.y)) > 1.6 && !w.nav.blocked(c.x, c.y, true)), mine.map(c => [c.x.toFixed(1), c.y.toFixed(1), deptAt(c.x, c.y)])); void g;
}
{
  // the shutters: with the way through closed there is no jump to be had, and the show goes on with something else
  const w = new World({ mode: 'lss', seed: 3, duration: 600, shoppers: 4, humans: [0, 1, 2, 3], skill: 0.5, skipIntro: true }); while (w.ms.phase !== 'play') w.step();
  for (const d of [1, 3]) w.closed[d] = true; w.ms.bag = ['cord', 'jump']; w.ms.segAt = 0; until(w, () => !!w.ms.seg, 3);
  ok('no straight run left: it is not called', !!w.ms.seg && w.ms.seg.kind !== 'jump', w.ms.seg?.kind);
}
console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);

// Rules checks for weapons, rams and stealing carts (src/sim/shopper.ts, cart.ts, stands.ts): the simulation alone, no browser.
//   npx esbuild tools/selftest-scraps.ts --bundle --platform=node --outfile=out/selftest-scraps.cjs --log-level=error && node out/selftest-scraps.cjs
import { World } from '../src/sim/world';
import { CONTESTANTS, T, Mode, GadgetKind, freshGadget } from '../src/sim/defs';
import { Loc, type SimEvent } from '../src/sim/state';
import { gripCart } from '../src/sim/interact';

let fails = 0;
const ok = (cond: unknown, what: string) => { if (!cond) { fails++; console.log('FAIL', what); } else console.log('ok  ', what); };

// an empty stretch of the lane west of the Demo Court, everybody else parked at the far wall doing nothing
const X = 16, Y = 42;
function stage(mode: Mode = 'toyrun') {
  const w = new World({ mode, seed: 7, duration: 600, shoppers: mode === 'practice' ? 2 : 16, humans: Array.from({ length: 16 }, (_, i) => i), skill: 0.6, skipIntro: true, names: CONTESTANTS.map(c => c.name) });
  while (w.ms.phase !== 'play') w.step();
  w.ms.segAt = 1e9;
  for (const s of w.shoppers) { s.state = 'foot'; s.x = 5 + s.id * 4.6; s.y = 77.4; s.protect = 0; }
  for (const c of w.carts) { c.driver = -1; c.x = 5 + c.id * 4.6; c.y = 80.4; }
  const seen: SimEvent[] = [];
  const run = (n: number, f?: () => void) => { for (let i = 0; i < n; i++) { f?.(); w.step(); for (const e of w.events) seen.push({ ...e }); } };
  const put = (id: number, x: number, y: number, yaw = 0) => { const s = w.shoppers[id]; s.x = x; s.y = y; s.yaw = s.aimYaw = s.cmd.aimYaw = yaw; return s; };
  const drive = (id: number, x: number, y: number, yaw: number, v: number) => { const s = w.shoppers[id], c = w.carts[id]; s.state = 'cart'; s.cartId = id; c.driver = id; c.x = x; c.y = y; c.yaw = yaw; c.vx = Math.cos(yaw) * v; c.vy = Math.sin(yaw) * v; c.speed = v; s.x = x - Math.cos(yaw) * 1.1; s.y = y - Math.sin(yaw) * 1.1; return c; };
  const arm = (id: number, k: GadgetKind) => { w.shoppers[id].gadget = freshGadget(k); w.shoppers[id].hands = false; };
  const has = (t: string, a?: number, b?: number) => seen.some(e => e.type === t && (a === undefined || e.a === a) && (b === undefined || e.b === b));
  const ball = (by: number, x: number, vx: number) => w.projs.push({ id: 9000 + w.projs.length, kind: 'ball', owner: by, x, y: Y, z: 1.2, vx, vy: 0, vz: 1, life: 3, bounces: 0, dead: false } as never);
  return { w, seen, run, put, drive, arm, has, ball };
}
const tap = (w: World, id: number, f: 'attack' | 'interact', on: boolean) => { w.shoppers[id].cmd[f] = on; };

{ // stands: full at the start, tap to take, empty, refilled
  const { w, run, put, has } = stage();
  ok(w.stands.length === 10 && w.stands.every(s => s.drop >= 0), 'ten stands, all stocked');
  const inLane = w.stands.filter(s => w.map.lanes.some(l => s.x > l.x0 && s.x < l.x1 && s.y > l.y0 && s.y < l.y1) || w.map.pads.some(p => s.x > p.x0 && s.x < p.x1 && s.y > p.y0 && s.y < p.y1));
  ok(!inLane.length && w.stands.every(s => !w.nav.blocked(s.x, s.y, false)), 'stands are on open floor, clear of lanes and entrance pads');
  const st = w.stands[4], kind = st.kind, s = put(0, st.x - 1, st.y);
  run(3); tap(w, 0, 'interact', true); run(2); tap(w, 0, 'interact', false); run(2);
  ok(s.gadget?.kind === kind && has('standGrab', 0, 4) && st.drop < 0, 'a tap takes the weapon off the stand');
  ok(s.score === 0 && s.tote.length === 0, 'it scores nothing and takes no room');
  s.x = 5; run(Math.ceil(T.standRefill * 60) + 5);
  ok(st.drop >= 0 && has('standStock', undefined, 4), 'the stand is refilled');
}
{ // off a cart
  const { w, run, drive } = stage();
  const st = w.stands[6]; drive(0, st.x - 0.6, st.y - 1, 0, 0); run(3);
  tap(w, 0, 'interact', true); run(2); tap(w, 0, 'interact', false); run(2);
  ok(w.shoppers[0].gadget && w.shoppers[0].state === 'cart', 'a driver can take one without letting go of the cart');
  const f = stage(), sp = f.w.stands[6]; f.drive(0, sp.x - 6, sp.y - 1.1, 0, 8);
  // at a run, one press as it comes alongside
  let k = 0; f.run(60, () => { const s = f.w.shoppers[0]; s.cmd.throttle = 1; s.cmd.sprint = true; s.cmd.interact = sp.x - f.w.carts[0].x < 2.4 && k++ < 8; });
  ok(f.w.shoppers[0].gadget && f.w.carts[0].speed > 6, 'even at a run, with one press on the way past');
}
ok(stage('practice').w.stands.length === 0, 'no stands in the Practice Aisle');

{ // bat: stars, then the floor
  const { w, run, put, arm, has } = stage();
  put(0, X, Y); arm(0, 'bat'); const v = put(1, X + 1.4, Y, Math.PI);
  const swing = () => { put(0, X, Y); put(1, X + 1.4, Y, Math.PI); v.kx = v.ky = 0; tap(w, 0, 'attack', true); run(2); tap(w, 0, 'attack', false); run(56); };
  swing(); ok(has('rattled', 1, 0) && !has('knockdown', 1), 'one swing of the bat: seeing stars, still standing');
  swing(); ok(has('knockdown', 1, 0), 'the next one floors them');
  const g = stage(); g.put(0, X, Y); g.arm(0, 'bat'); const u = g.put(1, X + 1.4, Y, Math.PI); u.cmd.brace = true; g.run(30);
  tap(g.w, 0, 'attack', true); g.run(2); tap(g.w, 0, 'attack', false); g.run(34);
  ok(!g.has('rattled', 1), 'a guard keeps the stars away');
}
{ // stars wear off
  const { w, run, put, arm, has } = stage();
  put(0, X, Y); arm(0, 'bat'); put(1, X + 1.4, Y, Math.PI);
  tap(w, 0, 'attack', true); run(2); tap(w, 0, 'attack', false); run(34 + Math.ceil(T.rattleTime * 60));
  ok(has('rattled', 1) && w.shoppers[1].rattle <= 0, 'the stars wear off');
}
{ // darts and the noodle
  const shoot = (g: ReturnType<typeof stage>, n: number) => { for (let i = 0; i < n; i++) { g.w.projs.push({ id: 9500 + i, kind: 'dart', owner: 2, x: X + 3, y: Y, z: 1.2, vx: -24, vy: 0, vz: 0.6, life: 2, bounces: 0, dead: false } as never); g.run(18); } };
  const a = stage(); a.put(1, X, Y, 0); shoot(a, 2); ok(!a.has('rattled', 1), 'two darts sting'); shoot(a, 1); ok(a.has('rattled', 1, 2), 'the third in a row leaves them seeing stars');
  const b = stage(); b.put(1, X, Y, 0).cmd.brace = true; b.run(30); shoot(b, 6); ok(!b.has('rattled', 1), 'not through a guard');
  const c = stage(); c.put(0, X, Y); c.arm(0, 'noodle'); c.put(1, X + 1.5, Y, Math.PI).rattle = 2; tap(c.w, 0, 'attack', true); c.run(2); tap(c.w, 0, 'attack', false); c.run(20);
  ok(c.has('knockdown', 1, 0), 'a noodle floors somebody already seeing stars');
}
{ // dodgeballs
  const a = stage(); a.put(1, X, Y, 0); a.ball(2, X + 4, -17); a.run(30);
  ok(a.has('rattled', 1, 2) && !a.has('knockdown', 1), 'a dodgeball leaves somebody standing still seeing stars');
  const b = stage(); b.put(1, X, Y, 0); b.run(40, () => { const c = b.w.shoppers[1].cmd; c.mx = 1; c.my = 0; c.sprint = true; }); b.ball(2, b.w.shoppers[1].x + 5, -17); b.run(30, () => { const c = b.w.shoppers[1].cmd; c.mx = 1; c.sprint = true; });
  ok(b.has('knockdown', 1, 2), 'and takes a runner off their feet');
  const c = stage(); const s = c.put(1, X, Y, 0); c.ball(2, X + 4, -17); c.run(5); s.cmd.brace = true; c.run(25);
  ok(c.has('ballCatch', 1, 2) && s.gadget?.kind === 'balls' && !c.has('hurt', 2, 1), 'a guard raised at the last moment catches it');
  const d = stage(); const t = d.put(1, X, Y, 0); t.cmd.brace = true; d.run(60); d.ball(2, X + 4, -17); d.run(30);
  ok(!d.has('ballCatch') && !d.has('rattled', 1), 'a guard held all along only blocks it');
}
{ // rams
  const { w, run, put, drive, has, seen } = stage();
  const v = put(1, X + 5, Y); put(2, X + 7.5, Y + 0.3); drive(0, X, Y, 0, 11.4);
  for (const it of w.items) { if (v.tote.length >= 4) break; if (it.loc === Loc.Bay && it.kind === w.items[0].kind) w.moveItem(it, Loc.Tote, 1); }
  const had = v.tote.length;
  run(80, () => { w.shoppers[0].cmd.throttle = 1; w.shoppers[0].cmd.sprint = true; });
  ok(has('knockdown', 1, 0), 'a full-speed ram floors them');
  ok(had === 4 && v.tote.length <= had - 3, `and shakes the boxes out (${had} to ${v.tote.length})`);
  ok(has('bowl', 0, 2), 'they take down whoever they land on');
  ok(seen.some(e => e.type === 'strike' && e.a === 0 && e.n === 2) && w.shoppers[0].prize === T.strikePrize, 'two down from one run is a strike worth a prize box');
  const s = stage(); s.put(1, X + 4, Y); s.drive(0, X, Y, 0, 4); s.run(60, () => { s.w.shoppers[0].cmd.throttle = 0.5; });
  ok(!s.has('knockdown', 1), 'a cart at walking pace only nudges');
}
{ // cart into cart
  const { w, run, drive, has } = stage();
  const c = drive(1, X + 6, Y, Math.PI, 4); drive(0, X, Y, 0, 11.4);
  for (const it of w.items) { if (c.items.length >= 6) break; if (it.loc === Loc.Bay) w.moveItem(it, Loc.Cart, 1); }
  run(60, () => { w.shoppers[0].cmd.throttle = 1; w.shoppers[0].cmd.sprint = true; });
  ok(has('broadside') && has('spill') && c.items.length < 6, 'a head-on crash at speed spills the other cart');
  ok(has('knockdown', 1, 0), 'and throws the driver');
}
{ // stealing: two seconds on a parked cart, one on a loose one, and winning it back
  const fill = (g: ReturnType<typeof stage>, id: number, n: number) => { const c = g.w.carts[id]; for (const it of g.w.items) { if (c.items.length >= n) break; if (it.loc === Loc.Bay) g.w.moveItem(it, Loc.Cart, id); } return c; };
  // stand someone at the handle and hold until it is theirs; how long that took
  const take = (g: ReturnType<typeof stage>, id: number, cart: number, limit = 180) => {
    const c = g.w.carts[cart], s = g.w.shoppers[id]; c.vx = c.vy = 0; g.put(id, c.x - Math.cos(c.yaw) * 0.95, c.y - Math.sin(c.yaw) * 0.95, c.yaw); s.state = 'foot'; s.noGrip = s.downT = s.stun = 0; s.kx = s.ky = 0;
    let n = 0; s.cmd.target = { kind: 'handle', id: cart }; s.cmd.interact = true;
    while (c.owner !== id && n < limit) { g.run(1); n++; }
    s.cmd.interact = false; s.cmd.target = null; g.run(2); return n / 60;
  };
  const g = stage(), c = fill(g, 1, 8); c.x = X; c.y = Y; c.yaw = 0;
  const slow = take(g, 0, 1); ok(c.owner === 0 && Math.abs(slow - T.retagTime) < 0.15, `a parked cart takes two seconds (${slow.toFixed(2)})`);
  ok(g.w.shoppers[1].cartId === -1 && g.w.shoppers[1].lostCart === 1, 'and its owner knows which one to look for');
  ok(g.w.shoppers[0].score === 8, 'every box inside counts for the thief');
  const h = stage(), d = fill(h, 1, 8); h.drive(1, X + 6, Y, Math.PI, 4); h.drive(0, X, Y, 0, 11.4);
  h.run(50, () => { h.w.shoppers[0].cmd.throttle = 1; h.w.shoppers[0].cmd.sprint = true; });
  h.w.shoppers[0].cmd.throttle = 0; h.w.shoppers[0].cmd.sprint = false;
  ok(d.driver < 0 && d.loose > h.w.time, 'knocking a driver off leaves the cart loose');
  const quick = take(h, 2, 1); ok(d.owner === 2 && Math.abs(quick - T.looseTime) < 0.15 && h.seen.some(e => e.type === 'retagDone' && e.a === 2 && e.s === 'loose'), `a loose cart takes one second (${quick.toFixed(2)})`);
  h.w.shoppers[2].state = 'foot'; d.driver = -1; h.run(30); take(h, 1, 1);
  ok(d.owner === 1 && h.seen.some(e => e.type === 'retagDone' && e.a === 1 && e.s === 'back') && h.w.shoppers[1].lostCart === -1, 'taking it back counts as taking it back');
  const k = stage(), e = fill(k, 1, 8); k.drive(1, X, Y, 0, 0); k.w.shoppers[1].cmd.release = true; k.run(3); k.w.shoppers[1].cmd.release = false;
  ok(e.driver < 0 && e.loose < k.w.time, 'letting go on purpose does not make it loose');
  const p = stage(), q = fill(p, 1, 8); q.x = X + 4; q.y = Y; q.yaw = 0; q.vx = q.vy = 0; p.put(0, X, Y); p.run(2);
  p.run(200, () => { const s = p.w.shoppers[0]; s.cmd.interact = true; s.cmd.mx = s.x < X + 2.9 ? 1 : 0; s.cmd.my = 0; s.cmd.aimYaw = 0; s.cmd.aimX = s.x + 2; s.cmd.aimY = s.y; });
  ok(q.owner === 0, 'holding the button on the way there still counts');
  const back = stage(), zb = fill(back, 1, 8); zb.x = 82.52; zb.y = 1.41; zb.yaw = 2.4; zb.vx = zb.vy = 0; const yb = back.put(1, 81.6, 2.3, -0.8); const held = gripCart(back.w, yb, zb); back.run(5); yb.cmd.release = true; back.run(3); yb.cmd.release = false;
  back.run(90, () => { yb.cmd.mx = -0.7; yb.cmd.my = 0.7; yb.cmd.sprint = true; });
  ok(held && Math.hypot(yb.x - 82.52, yb.y - 1.41) > 2.5, `nobody ends up trapped behind a cart in a corner (at ${yb.x.toFixed(1)}, ${yb.y.toFixed(1)})`);
  const wall = stage(), zw = fill(wall, 1, 8); zw.x = 83.4; zw.y = 55.1; zw.yaw = -3.1; zw.vx = zw.vy = 0; const yw = wall.put(1, 82.32, 55.18, 0); wall.run(2);
  wall.run(4, () => { yw.cmd.aimYaw = 0; yw.cmd.aimX = zw.x; yw.cmd.aimY = zw.y; yw.cmd.interact = true; }); yw.cmd.interact = false; wall.run(4);
  ok(yw.state === 'cart', 'a cart with its handle against a wall can still be taken hold of');
  wall.run(90, () => { yw.cmd.throttle = -1; });
  ok(Math.hypot(yw.x - 82.32, yw.y - 55.18) > 1.2, `and pulled out from there (at ${yw.x.toFixed(1)}, ${yw.y.toFixed(1)})`);
  const pen = stage(), car = pen.w.rides[0], kp = pen.put(0, 63.32, -4.68, 0); car.x = 63.55; car.y = -4.45; car.vx = car.vy = 0; car.driver = -1;
  pen.run(180, () => { kp.cmd.mx = 0.64; kp.cmd.my = 0.77; kp.cmd.sprint = true; });
  ok(Math.hypot(kp.x - 63.32, kp.y + 4.68) > 1.5, `nor behind a parked toy car (at ${kp.x.toFixed(1)}, ${kp.y.toFixed(1)})`);
  const nook = stage(), kn = nook.put(0, 83.32, 83.32, 0); let hops = 0;
  nook.run(240, () => { kn.cmd.mx = -0.65; kn.cmd.my = -0.76; for (const e of nook.w.events) if (e.type === 'vault') hops++; });
  ok(Math.hypot(kn.x - 83.32, kn.y - 83.32) > 1.5, `nor in the gap where two wall shelves meet (at ${kn.x.toFixed(1)}, ${kn.y.toFixed(1)})`);
  const lean = stage(), kl = lean.put(0, 82, 55, 0); lean.run(60, () => { kl.cmd.mx = 1; kl.cmd.my = 0; }); const lx = kl.x, ly = kl.y; lean.run(300, () => { kl.cmd.mx = 1; kl.cmd.my = 0; });
  ok(Math.hypot(kl.x - lx, kl.y - ly) < 0.1, `but leaning on a shelf does nothing odd (at ${kl.x.toFixed(1)}, ${kl.y.toFixed(1)})`);
  const m = stage(), f = fill(m, 1, 8); m.drive(1, X, Y, 0, 0); f.loose = m.w.time + T.looseWindow; f.driver = -1; m.w.shoppers[1].state = 'foot'; m.run(Math.ceil(T.looseWindow * 60) + 5);
  const late = take(m, 0, 1); ok(Math.abs(late - T.retagTime) < 0.15, 'five seconds later it is back to two');
}
console.log(fails ? `${fails} FAILED` : 'all weapon, ram and stealing checks passed');
process.exit(fails ? 1 : 0);

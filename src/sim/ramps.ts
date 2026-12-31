// Launch ramps. A track kit folds out into a ramp with a booster strip down the middle: anything on wheels that is
// pointed up it leaves the lip flying. In the air a driver can lean, brake or throw a trick; what is underneath when
// the wheels come down is their problem. The show stamps a Frequent Flyer card for every ramp a contestant gets big
// air off, and pays in prize boxes.
import { T, TICK, PIECES, STORE } from './defs';
import type { World } from './world';
import type { Shopper, Cart, Ride, Piece } from './state';
import { angleDiff, clamp } from './util';
import { evade, inLine, exitRide, hurt, knockdown, launch, ranOver, releaseHandle } from './shopper';
import { cartLoad, spillCart } from './cart';
import { award } from './segments';
import { jumped } from './bigjump';
import { slopeHeight, type StoreMap } from './map';
import { siteCheck } from './interact';
import type { Nav } from './nav';

const dt = TICK;
/** anything on wheels that can leave the floor */
export type Flier = Cart | Ride;
export const freshFlight = () => ({ ramp: -1, fly: 0, jx: 0, jy: 0, trick: 0, tricks: 0, hops: 0, want: -9 });

const isCart = (o: Flier): o is Cart => 'items' in o;
const driverOf = (w: World, o: Flier): Shopper | null => (o.driver >= 0 ? w.shoppers[o.driver] : null);
/** the way up a ramp piece */
export function uphill(p: Piece): { x: number; y: number } { const d = (p.rot + 1) % 4; return { x: [1, 0, -1, 0][d], y: [0, 1, 0, -1][d] }; }

function rampAt(w: World, x: number, y: number, z: number): Piece | null {
  for (const p of w.pieces) {
    if (!p.alive || p.kind !== 'ramp' || x < p.x0 || x > p.x1 || y < p.y0 || y > p.y1) continue;
    if (Math.abs(slopeHeight(w.dynSlopes[p.slope], x, y) - z) < 0.12) return p;
  }
  return null;
}

/** Wheels on the floor: on a ramp and headed up it, the booster strip takes over. */
export function onWheels(w: World, o: Flier) {
  const p = w.dynSlopes.length ? rampAt(w, o.x, o.y, o.z) : null;
  if (!p) { o.ramp = -1; return; }
  o.ramp = p.id;
  const u = uphill(p), v = o.vx * u.x + o.vy * u.y;
  if (v < T.rampCatch || Math.cos(angleDiff(Math.atan2(u.y, u.x), o.yaw)) < 0.7) return;
  const add = Math.max(0, Math.min(p.show ? T.showTop : T.rampTop, v + (p.show ? T.showBoost : T.rampBoost) * dt) - v);
  o.vx += u.x * add; o.vy += u.y * add;
  // the side rails keep the nose straight
  o.yaw += clamp(angleDiff(Math.atan2(u.y, u.x), o.yaw), -T.rampRail * dt, T.rampRail * dt);
}

/** The floor has gone from under the wheels: over the lip at speed that is a launch, anywhere else just a drop. */
export function leaves(w: World, o: Flier): boolean {
  const p = o.ramp >= 0 ? w.pieces[o.ramp] : null;
  if (!p || !p.alive) return false;
  const u = uphill(p), v = o.vx * u.x + o.vy * u.y;
  const past = (o.x - (u.x > 0 ? p.x1 : u.x < 0 ? p.x0 : o.x)) * u.x + (o.y - (u.y > 0 ? p.y1 : u.y < 0 ? p.y0 : o.y)) * u.y;
  if (past < -0.01 || v < T.launchMin) { o.ramp = -1; return false; }
  const s = driverOf(w, o);
  o.vz = launchVz(v, isCart(o) ? cartLoad(w, o) : 0.5, p.show);
  o.fly = dt; o.air = true; o.jx = o.x; o.jy = o.y; o.trick = 0; o.tricks = 0; o.hops = 0;
  if (s) s.protect = 0;
  w.emit('launch', { a: s ? s.id : -1, b: p.id, n: Math.round(v * 10), x: o.x, y: o.y, k: isCart(o) ? String(o.id) : '' });
  if (s && w.time - o.want < T.trickEarly) startTrick(w, o);
  return true;
}
/** how hard the lip throws: faster is higher, a full cart hangs lower */
export const launchVz = (v: number, load: number, show = false) => Math.min(show ? T.showVz : T.launchVz, v * T.launchKick) * (1 - T.launchLoad * load);

/** The show-off button: in the air it throws a trick, on the way up it asks for one off the lip. */
export function wantTrick(w: World, o: Flier) {
  if (o.fly > 0) startTrick(w, o); else if (o.ramp >= 0) o.want = w.time;
}
function startTrick(w: World, o: Flier) {
  if (o.trick > 0 || o.tricks >= T.trickMax || o.driver < 0) return;
  o.trick = T.trickTime; o.want = -9;
  w.emit('trickGo', { a: o.driver, b: o.ramp });
}

const hits = (x0: number, y0: number, x1: number, y1: number, px: number, py: number, r: number) => {
  const qx = clamp(px, x0, x1), qy = clamp(py, y0, y1);
  return (px - qx) * (px - qx) + (py - qy) * (py - qy) < r * r;
};
const out = { x: 0, y: 0 };
/**
 * From on top of something: the shortest hop that puts the whole body over open floor with nothing taller in between.
 * Sets the velocity for it: clear of the edge by the time the wheels are back down at this height.
 */
function wayDown(w: World, o: Flier, offs: number[], radii: number[]): boolean {
  const reach = 9, fx = Math.cos(o.yaw), fy = Math.sin(o.yaw), near = w.map.solids.filter(s => !s.walk && Math.abs(s.x0 + s.x1 - 2 * o.x) < s.x1 - s.x0 + 2 * reach + 4 && Math.abs(s.y0 + s.y1 - 2 * o.y) < s.y1 - s.y0 + 2 * reach + 4);
  const mine = w.pieces.filter(p => p.alive && p.kind !== 'ramp' && p.owner === o.driver);
  // 0 open floor, 1 over something it can bounce on, 2 something in the way
  const at = (x: number, y: number) => {
    let r = 0;
    for (let k = 0; k < offs.length; k++) {
      const px = x + fx * offs[k], py = y + fy * offs[k], q = radii[k];
      if (px < q || py < q || px > STORE - q || py > STORE - q || (o.z > T.signZ && signAt(w.map, px, py))) return 2;
      for (const s of near) if (hits(s.x0, s.y0, s.x1, s.y1, px, py, q + 0.06)) { if (s.top <= o.z + T.skimLip) r = 1; else if (hits(s.x0, s.y0, s.x1, s.y1, px, py, q - 0.04)) return 2; }
      for (const p of mine) if (hits(p.x0, p.y0, p.x1, p.y1, px, py, q + 0.06)) { if (p.top <= o.z + T.skimLip) r = 1; else return 2; }
    }
    return r;
  };
  const g = T.launchGravity; let best = 99;
  for (let k = 0; k < 24; k++) {
    const a = k * Math.PI / 12, ux = Math.cos(a), uy = Math.sin(a);
    for (let d = 0.4; d < reach; d += 0.4) {
      const c = at(o.x + ux * d, o.y + uy * d);
      if (c === 2) break;
      if (c === 1) continue;
      const up = Math.max(2 * T.skimHop / g, d / 7), v = (d + 0.12) / (up - 2 * dt), vz = g * up / 2, land = v * (vz + Math.sqrt(vz * vz + 2 * g * o.z)) / g;
      const cost = d + 3 * at(o.x + ux * land, o.y + uy * land); // (somewhere to come down, too)
      if (cost < best) { best = cost; o.vx = ux * v; o.vy = uy * v; o.vz = vz; }
      break;
    }
  }
  return best < 99;
}
/** the signs over the doorways: 1 a wall you cross along x, 2 along y, 0 clear */
function signAt(map: StoreMap, x: number, y: number): number {
  for (const d of map.doors) if (x > d.x0 - 0.3 && x < d.x1 + 0.3 && y > d.y0 - 0.3 && y < d.y1 + 0.3) return d.axis === 0 ? 1 : 2;
  return 0;
}
/**
 * What the wheels are about to pass over. Shelf tops are skipped off, other people's walls, screens and bins are gone
 * through. Offsets and radii are the circles the body is made of. True when something stopped them dead.
 */
export function skim(w: World, o: Flier, nx: number, ny: number, offs: number[], radii: number[]): boolean {
  const door = o.z > T.signZ ? signAt(w.map, nx, ny) : 0;
  if (door && !signAt(w.map, o.x, o.y)) { // head first into the sign: the driver stays there, the cart drops
    const vn = Math.abs(door === 1 ? o.vx : o.vy), dir = Math.sign(door === 1 ? o.vx : o.vy);
    if (door === 1) o.vx *= -0.2; else o.vy *= -0.2;
    o.vz = Math.min(o.vz, 0);
    w.emit('cartCrash', { a: isCart(o) ? o.id : -1, n: vn, x: o.x, y: o.y });
    splat(w, o, vn, door === 1 ? -dir : 0, door === 1 ? 0 : -dir, 'sign');
    return true;
  }
  const fx = Math.cos(o.yaw), fy = Math.sin(o.yaw);
  const over = (x0: number, y0: number, x1: number, y1: number) => offs.some((f, k) => hits(x0, y0, x1, y1, nx + fx * f, ny + fy * f, radii[k]));
  let top = 0;
  for (const s of w.map.solids) if (!s.walk && s.top > top && o.z < s.top && s.top <= o.z + T.skimLip && Math.abs(s.x0 + s.x1 - 2 * nx) < s.x1 - s.x0 + 3 && Math.abs(s.y0 + s.y1 - 2 * ny) < s.y1 - s.y0 + 3 && over(s.x0, s.y0, s.x1, s.y1)) top = s.top;
  for (const p of w.pieces) {
    if (!p.alive || p.kind === 'ramp' || o.z >= p.top || !over(p.x0, p.y0, p.x1, p.y1)) continue;
    if (p.owner !== o.driver) { w.damagePiece(p, 999, o.driver); w.emit('smash', { a: o.driver, b: p.id, x: p.x, y: p.y, k: p.kind }); o.vx *= 0.85; o.vy *= 0.85; }
    else if (p.top > top && p.top <= o.z + T.skimLip) top = p.top;
  }
  if (top <= 0) return false;
  // clipped it: up and on, a bit slower each time. Out of puff on top of something, the shortest way down
  o.z = top + 0.01; o.vz = T.skimHop; o.hops++;
  if (o.hops < 3) { o.vx *= 0.88; o.vy *= 0.88; }
  if ((o.hops >= 2 || Math.hypot(o.vx, o.vy) < 3) && wayDown(w, o, offs, radii)) o.hops = Math.max(o.hops, 2);
  w.emit('cartCrash', { a: isCart(o) ? o.id : -1, n: 3.5, x: o.x, y: o.y });
  return false;
}

/** One tick in the air. */
export function flight(w: World, o: Flier) {
  o.fly += dt; o.air = true;
  o.vz -= T.launchGravity * dt; o.z += o.vz * dt;
  if (o.trick > 0 && (o.trick -= dt) <= 0) { o.trick = 0; o.tricks++; if (o.driver >= 0) w.emit('trick', { a: o.driver, b: o.ramp }); }
  const g = w.groundAt(o.x, o.y, o.z, true);
  if (o.z <= g) { o.z = g; touchdown(w, o); }
}
/** Into the side of something tall at speed: the cart stops, the driver does not. */
export function splat(w: World, o: Flier, vn: number, nx: number, ny: number, what: 'wall' | 'sign' = 'wall') {
  const s = driverOf(w, o);
  if (!s || vn < T.splatSpeed) return;
  wipeout(w, o, s, what, nx, ny);
}

function touchdown(w: World, o: Flier) {
  const s = driverOf(w, o), ramp = o.ramp, flop = o.trick > 0, tricks = o.tricks, high = o.fly;
  const dist = Math.hypot(o.x - o.jx, o.y - o.jy);
  o.vz = 0; o.air = false; o.fly = 0; o.trick = 0; o.tricks = 0; o.hops = 0; o.ramp = -1;
  w.emit('cartLand', { a: isCart(o) ? o.id : -1, b: s ? s.id : -1, n: Math.round(dist * 10), x: o.x, y: o.y });
  if (high > 0.3) slam(w, o, s ? s.id : -1);
  if (!s) return;
  if (flop) { const sp = Math.hypot(o.vx, o.vy) || 1; wipeout(w, o, s, 'trick', o.vx / sp, o.vy / sp); return; }
  if (w.pieces[ramp]?.show) jumped(w, s, dist, tricks, w.time - high);
  bigAir(w, s, dist, tricks, ramp);
}

/** Everybody and everything near where the wheels came down. */
function slam(w: World, o: Flier, by: number) {
  const load = isCart(o) ? cartLoad(w, o) : 0.6, r = T.slamR + load * 0.5;
  const sp = Math.hypot(o.vx, o.vy) || 1, fx = o.vx / sp, fy = o.vy / sp;
  const floor = (t: Shopper) => {
    if (t.id === by || (t.state !== 'foot' && t.state !== 'cart') || t.downT > 0 || t.protect > 0) return;
    if (t.dodgeT > 0 || inLine(w, t, 0, 0) === 'dodge') { if (by >= 0) evade(w, t, by, 'cart'); return; }
    let ux = t.x - o.x, uy = t.y - o.y; const d = Math.hypot(ux, uy) || 1;
    ux = ux / d + fx * 0.6; uy = uy / d + fy * 0.6; const m = Math.hypot(ux, uy) || 1; ux /= m; uy /= m;
    t.impactImm = T.impactImmune;
    const theirs = t.state === 'cart' ? w.carts[t.cartId] : null;
    hurt(w, t, T.slamDmg + load * 8, by, 'slam', ux, uy);
    if ((t.state as string) !== 'foot' && (t.state as string) !== 'cart') return;
    if (!knockdown(w, t, by, 'slam', T.ramBigDown, true, ux, uy)) return;
    launch(w, t, by, ux, uy, T.slamPush, T.ramBigVz);
    if (theirs) spillCart(w, theirs, ux, uy, by, T.broadsideSpeed + 4);
    if (by >= 0) w.shoppers[by].stat.rams++;
    w.emit('slam', { a: by, b: t.id, n: Math.round(sp * 10), x: t.x, y: t.y });
    ranOver(w, by, t.x, t.y);
  };
  for (const t of w.shoppers) if (Math.abs(t.z - o.z) < 1.1 && Math.hypot(t.x - o.x, t.y - o.y) < r) floor(t);
  for (const c of w.carts) {
    if (c === o || Math.abs(c.z - o.z) > 0.9) continue;
    const dx = c.x - o.x, dy = c.y - o.y, d = Math.hypot(dx, dy) || 1;
    if (d > r) continue;
    if (c.driver >= 0) floor(w.shoppers[c.driver]);
    // a parked one belonging to somebody else is boxes everywhere
    else if (by >= 0 && c.owner !== by) spillCart(w, c, dx / d, dy / d, by, T.broadsideSpeed + 4);
    c.vx += dx / d * 3.5; c.vy += dy / d * 3.5;
  }
  for (const p of w.pieces) if (p.alive && p.kind !== 'ramp' && p.owner !== by && hits(p.x0, p.y0, p.x1, p.y1, o.x, o.y, r * 0.8)) w.damagePiece(p, T.slamPiece, by);
}

function wipeout(w: World, o: Flier, s: Shopper, why: 'trick' | 'wall' | 'sign', ux: number, uy: number) {
  if (s.downImm > 0 || !knockdown(w, s, -1, 'wipeout', T.ramBigDown, true, ux, uy)) { if (s.state === 'cart') releaseHandle(w, s, true); else exitRide(w, s, true); }
  else launch(w, s, s.id, ux, uy, 8, 4.2); // (whoever they skid into goes down on their account)
  if (isCart(o)) { spillCart(w, o, ux, uy, -1); o.vx *= 0.4; o.vy *= 0.4; }
  w.emit('wipeout', { a: s.id, x: s.x, y: s.y, k: why });
}

/** Down in one piece. Far enough, and off a ramp not yet on the card, and the show pays. */
function bigAir(w: World, s: Shopper, dist: number, tricks: number, ramp: number) {
  s.stat.jumps++;
  const best = dist > w.ms.airBest + 0.05 && dist >= T.bigAir;
  if (dist > s.stat.air) s.stat.air = dist;
  if (dist < T.bigAir) return;
  if (best) { w.ms.airBest = dist; w.ms.airBy = s.id; }
  const fresh = ramp >= 0 && s.flown.length < T.flyerStamps && !s.flown.includes(ramp);
  let n = 0;
  if (fresh) { s.flown.push(ramp); n = 1 + tricks; if (s.flown.length === T.flyerStamps) n += T.flyerBonus; }
  w.emit('bigAir', { a: s.id, b: ramp, n: Math.round(dist * 10), z: fresh ? s.flown.length : 0, k: tricks ? 'trick' : '', s: best ? 'record' : '', x: s.x, y: s.y });
  if (!fresh || w.mode === 'practice') return;
  award(w, s, n, 'air');
  // the first time somebody else gets paid off it, so does whoever built it
  const p = w.pieces[ramp];
  if (p && p.owner >= 0 && p.owner !== s.id && !p.paid && w.shoppers[p.owner].state !== 'out') { p.paid = true; award(w, w.shoppers[p.owner], 1, 'toll'); }
}

export interface Arc { n: number; pts: Float32Array; x: number; y: number; t: number; /** meets something too tall on the way, or the sign over a door */ wall: boolean; sign: boolean }
export const newArc = (): Arc => ({ n: 0, pts: new Float32Array(3 * 64), x: 0, y: 0, t: 0, wall: false, sign: false });
/** Where wheels leaving here at this speed come down, sampled every other tick (for the pictures; changes nothing). */
export function trace(w: World, x: number, y: number, z: number, vx: number, vy: number, vz: number, arc: Arc): Arc {
  const h = dt * 2; arc.n = 0; arc.t = 0; arc.wall = arc.sign = false; const under = signAt(w.map, x, y) > 0;
  while (arc.n < 64) {
    vz -= T.launchGravity * h; z += vz * h; x += vx * h; y += vy * h; arc.t += h;
    let floor = 0;
    for (const s of w.map.solids) if (hits(s.x0, s.y0, s.x1, s.y1, x, y, T.cartR)) { if (s.top > z + T.skimLip) arc.wall = true; else if (s.walk && x > s.x0 && x < s.x1 && y > s.y0 && y < s.y1) floor = Math.max(floor, s.top); }
    if (z > T.signZ && !under && signAt(w.map, x, y)) arc.wall = arc.sign = true;
    if (arc.wall || z <= floor) z = Math.max(z, floor);
    arc.pts[arc.n * 3] = x; arc.pts[arc.n * 3 + 1] = z; arc.pts[arc.n * 3 + 2] = y; arc.n++;
    if (arc.wall || z <= floor) break;
  }
  arc.x = x; arc.y = y;
  return arc;
}

// ---------- where a ramp is worth building ----------
export interface RampSite {
  x: number; y: number; rot: number;
  /** the start of the run-up */ rx: number; ry: number;
  /** where it comes down */ lx: number; ly: number;
  /** flies over something */ over: boolean;
  /** room for a dash (otherwise a jog is plenty) */ dash: boolean;
}
export const RUN_UP = 4.5;
const sites = new Map<number, RampSite[]>(); // by floor
/** Every spot in the store with a clear run-up, a clear flight and a clear landing. The floor never changes: worked out once. */
export function rampSites(map: StoreMap, nav: Nav): RampSite[] {
  const had = sites.get(map.floor); if (had) return had;
  const list: RampSite[] = [], def = PIECES.ramp;
  const open = (x: number, y: number) => !nav.blockedStatic(x, y, true);
  const land = { x: 0, y: 0, over: false };
  const fly = (x: number, y: number, ux: number, uy: number, v: number): boolean => {
    let z = def.top, vz = launchVz(v, 0.4), px = x + ux * def.d / 2, py = y + uy * def.d / 2;
    land.over = false;
    for (let i = 0; z > 0 && i < 200; i++) {
      vz -= T.launchGravity * dt * 2; z += vz * dt * 2; px += ux * v * dt * 2; py += uy * v * dt * 2;
      if (px < 1 || py < 1 || px > STORE - 1 || py > STORE - 1 || (z > T.signZ - 0.15 && signAt(map, px, py))) return false;
      for (const s of map.solids) if (hits(s.x0, s.y0, s.x1, s.y1, px, py, 0.8)) { if (s.top > z + 0.1) return false; land.over = true; }
    }
    land.x = px; land.y = py;
    return open(px, py) && open(px + ux * 1.5, py + uy * 1.5) && open(px + ux * 3, py + uy * 3) && open(px - uy * 0.8, py + ux * 0.8) && open(px + uy * 0.8, py - ux * 0.8);
  };
  for (let x = 2; x <= 82; x += 0.5) for (let y = 2; y <= 82; y += 0.5) {
    if (!open(x, y)) continue;
    for (let rot = 0; rot < 4; rot++) {
      const d = (rot + 1) % 4, ux = [1, 0, -1, 0][d], uy = [0, 1, 0, -1][d];
      if (siteCheck(map, 'ramp', x, y, rot)) continue;
      let ok = true;
      for (let t = def.d / 2; ok && t <= def.d / 2 + RUN_UP; t += 0.5) ok = open(x - ux * t, y - uy * t);
      if (!ok || !fly(x, y, ux, uy, 9)) continue;
      const jog = { ...land }, dash = fly(x, y, ux, uy, T.rampTop) && open(x - ux * (def.d / 2 + 6), y - uy * (def.d / 2 + 6)), at = dash ? land : jog;
      list.push({ x, y, rot, rx: x - ux * (def.d / 2 + RUN_UP - 0.5), ry: y - uy * (def.d / 2 + RUN_UP - 0.5), lx: at.x, ly: at.y, over: at.over, dash });
    }
  }
  if (sites.size > 3) sites.delete(sites.keys().next().value!); // (a server plays on many floors)
  sites.set(map.floor, list); return list;
}

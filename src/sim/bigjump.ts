// The Big Jump: a show segment. The crew unfold a ramp twice the size of a track kit in one of the Demo Court's four
// doorways, stand a row of bop bags in front of it and call it. The run-up is the aisle behind; the flight goes across
// the court, past the audience. The longest jump at the bell wins, and showing off is worth metres: two for a landed
// trick, two for everybody underneath. Whoever is on foot in the landing zone can guess how that goes.
import { T, TICK, DeptId, DEPT, SHOW_RAMP, STORE } from './defs';
import type { World } from './world';
import type { BigJump, Cart, Ride, Segment, Shopper } from './state';
import { Loc } from './state';
import type { Flier } from './ramps';
import { standing } from './rules';

const dt = TICK, MID = STORE / 2;
export const JUMP_DIR = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
/** the department behind the ramp, and the one through the far doorway, for each way it can fly */
const FROM = [DEPT.building, DEPT.plush, DEPT.sports, DEPT.checkouts], TO = [DEPT.sports, DEPT.checkouts, DEPT.building, DEPT.plush];
/** distances along the flight path, from the middle of the court: foot and lip of the ramp, the start of the run-up,
 *  and where a decent jump comes down */
export const FOOT = -11.8, LIP = FOOT + SHOW_RAMP.d, RUN = -28, LANDING = LIP + 13.5;
const BAG0 = 3.2, BAG_GAP = 1.45, BAGS = 6;
/** seconds into the call: the floor is cleared, the ramp goes up, and it goes up regardless */
const CARTS_AT = 1.4, CLEAR_AT = 0.8, UP_AT = 2.6, UP_BY = 5;

/** a point on the course: metres along the flight path from the middle of the court, metres to its left */
export const course = (dir: number, along: number, side = 0) => { const [ux, uy] = JUMP_DIR[dir]; return { x: MID + ux * along - uy * side, y: MID + uy * along + ux * side }; };
export const alongOf = (dir: number, x: number, y: number) => (x - MID) * JUMP_DIR[dir][0] + (y - MID) * JUMP_DIR[dir][1];
export const sideOf = (dir: number, x: number, y: number) => (y - MID) * JUMP_DIR[dir][0] - (x - MID) * JUMP_DIR[dir][1];

/** Which way tonight: the run-up nearest the crowd, out of the ones with an open floor at both ends. */
export function pickCourse(w: World, clear: (d: number) => boolean, last: number): BigJump | null {
  let best = -1, bs = 1e9;
  for (let d = 0; d < 4; d++) {
    if (!clear(FROM[d]) || !clear(TO[d]) || !clear(DEPT.court)) continue;
    const p = course(d, RUN); let sum = 0, n = 0;
    for (const s of w.shoppers) if (s.state !== 'ko' && s.state !== 'out') { sum += Math.hypot(s.x - p.x, s.y - p.y); n++; }
    const sc = sum / (n || 1) + w.rng.range(0, 7) + (FROM[d] === last ? 8 : 0);
    if (sc < bs) { bs = sc; best = d; }
  }
  if (best < 0) return null;
  const dir = best as BigJump['dir'], bags = [];
  for (let i = 0; i < BAGS; i++) bags.push({ ...course(dir, LIP + BAG0 + i * BAG_GAP), t: -9, ux: 1, uy: 0, n: 0 });
  return { dir, from: FROM[dir] as DeptId, piece: -1, best: 0, bx: 0, by: 0, mine: w.shoppers.map(() => 0), jumps: 0, late: false, grid: [], entered: 0, bags, downs: [] };
}

/** With one life each nobody pushes a cart about, so the crew fetch them: people at home first, then whoever is nearest. */
export function lineUp(w: World, j: BigJump) {
  const r = course(j.dir, RUN), far = (s: Shopper) => (s.bot ? 1000 : 0) + Math.hypot(s.x - r.x, s.y - r.y);
  j.grid = w.shoppers.filter(s => s.state === 'foot' && s.away <= 0 && s.cartId >= 0 && w.carts[s.cartId].owner === s.id && w.carts[s.cartId].driver < 0)
    .sort((a, b) => far(a) - far(b)).slice(0, T.jumpGrid).map(s => s.id);
}
function wheelOut(w: World, j: BigJump) {
  const [ux, uy] = JUMP_DIR[j.dir]; let slot = 0;
  for (const id of j.grid) {
    const s = w.shoppers[id], c = s.cartId >= 0 ? w.carts[s.cartId] : null;
    if (!c || c.driver >= 0 || c.thief >= 0 || c.owner !== id) continue;
    for (; slot < 16; slot++) {
      const p = course(j.dir, RUN + 2 + (slot >> 1) * 2.1, slot & 1 ? 2.35 : -2.35);
      if (w.nav.blocked(p.x, p.y, true) || [...w.carts, ...w.rides].some(o => o !== c && Math.hypot(o.x - p.x, o.y - p.y) < 1.3) || w.shoppers.some(o => o.state === 'foot' && Math.hypot(o.x - p.x, o.y - p.y) < 0.9)) continue;
      Object.assign(c, { x: p.x, y: p.y, z: 0, vx: 0, vy: 0, vz: 0, yaw: Math.atan2(uy, ux), fly: 0, ramp: -1, loose: -1 });
      w.emit('cartDrop', { a: id, b: c.id, x: p.x, y: p.y });
      slot++; break;
    }
  }
}

/** Stagehands: anything loose on this stretch is walked off to the nearer side. */
function sweepOff(w: World, dir: number, a0: number, a1: number, half: number, push: number, everybody: boolean) {
  const [ux, uy] = JUMP_DIR[dir];
  const off = (x: number, y: number, pad: number) => {
    const a = alongOf(dir, x, y), s = sideOf(dir, x, y);
    return a < a0 - pad || a > a1 + pad || Math.abs(s) > half + pad ? 0 : s < 0 ? -1 : 1;
  };
  const roll = (o: Cart | Ride) => {
    if (o.driver >= 0 && !everybody) return;
    const k = off(o.x, o.y, 0.6); if (!k || o.fly > 0) return;
    const v = o.vx * -uy + o.vy * ux, add = k * push - v; // (only ever sideways: what they were doing along the aisle is their business)
    if (add * k > 0) { o.vx += -uy * add; o.vy += ux * add; }
  };
  for (const c of w.carts) roll(c);
  for (const r of w.rides) roll(r);
  if (!everybody) return;
  for (const s of w.shoppers) { const k = s.state === 'foot' ? off(s.x, s.y, T.shopperR) : 0; if (k) { s.kx = -uy * k * push * 1.2; s.ky = ux * k * push * 1.2; } }
  for (const it of w.items) {
    if (it.loc !== Loc.Ground || !it.rest) continue;
    const k = off(it.x, it.y, 0.3); if (!k) continue;
    it.rest = false; it.vx = -uy * k * 3.4; it.vy = ux * k * 3.4; it.vz = 2.6;
  }
  for (const d of w.drops) { const k = d.alive && d.stand === undefined ? off(d.x, d.y, 0.3) : 0; if (k) { d.x += -uy * k * push * dt; d.y += ux * k * push * dt; } }
  for (const h of w.hazards) if (off(h.x, h.y, 0)) h.life = Math.min(h.life, 0.3);
}
const inTheWay = (w: World, dir: number) => {
  const on = (x: number, y: number, pad: number) => { const a = alongOf(dir, x, y); return a > FOOT - pad && a < LIP + pad && Math.abs(sideOf(dir, x, y)) < SHOW_RAMP.w / 2 + pad; };
  return w.shoppers.some(s => s.state !== 'ko' && s.state !== 'out' && on(s.x, s.y, T.shopperR)) || [...w.carts, ...w.rides].some(o => on(o.x, o.y, 0.5));
};
function raise(w: World, seg: Segment, j: BigJump) {
  const [ux, uy] = JUMP_DIR[j.dir], half = SHOW_RAMP.w / 2;
  // whoever would not take a hint is stood to one side of it
  for (const o of [...w.shoppers.filter(s => s.state === 'foot'), ...w.carts, ...w.rides]) {
    const a = alongOf(j.dir, o.x, o.y), s = sideOf(j.dir, o.x, o.y), pad = 0.6;
    if (a < FOOT - pad || a > LIP + pad || Math.abs(s) > half + pad) continue;
    const to = (s < 0 ? -1 : 1) * (half + pad + 0.05) - s; o.x += -uy * to; o.y += ux * to;
  }
  const up = standing(w, j.dir); if (up) { j.piece = up.id; return; } // (it has been up all night)
  const at = course(j.dir, (FOOT + LIP) / 2);
  // anything built in the doorway since goes back in its box
  for (const p of w.pieces) if (p.alive && Math.abs(p.x - at.x) < (p.x1 - p.x0) / 2 + 2.3 && Math.abs(p.y - at.y) < (p.y1 - p.y0) / 2 + 2.3) w.removePiece(p, 'dismantle');
  const p = w.addPiece('ramp', -1, at.x, at.y, (j.dir + 3) % 4, true);
  j.piece = p.id;
  w.emit('rampUp', { b: p.id, x: at.x, y: at.y });
  void seg;
}
/** Everything back in the van. */
export function strikeSet(w: World, j: BigJump) { const p = j.piece >= 0 && !w.rules.ramps ? w.pieces[j.piece] : null; if (p && p.alive) w.removePiece(p, 'dismantle'); }

/** Bop bags wobble, get flattened and stand up again. They take some of your speed with them. */
function stepBags(w: World, j: BigJump) {
  const bump = (o: { x: number; y: number; z: number; vx: number; vy: number }, by: number, r: number, wheels: boolean) => {
    const sp = Math.hypot(o.vx, o.vy);
    if (o.z > T.bagTop || sp < (wheels ? 1.2 : 2.2)) return;
    for (let i = 0; i < j.bags.length; i++) {
      const b = j.bags[i], dx = b.x - o.x, dy = b.y - o.y;
      if (w.time - b.t < 0.45 || Math.abs(dx) > 1.4 || Math.abs(dy) > 1.4 || Math.hypot(dx, dy) > r + T.bagR || dx * o.vx + dy * o.vy < 0) continue;
      b.t = w.time; b.ux = o.vx / sp; b.uy = o.vy / sp; b.n = sp;
      if (wheels) { o.vx *= T.bagSlow; o.vy *= T.bagSlow; }
      w.emit('bop', { a: by, b: i, n: Math.round(sp * 10), x: b.x, y: b.y });
    }
  };
  for (const c of w.carts) bump(c, c.driver, T.cartR + 0.25, true);
  for (const r of w.rides) bump(r, r.driver, T.rideR + 0.1, true);
  for (const s of w.shoppers) if (s.state === 'foot') bump(s, s.id, T.shopperR, false);
}

export function stepJumpSet(w: World, seg: Segment, j: BigJump) {
  if (seg.phase === 'warn' && j.grid.length && seg.t >= CARTS_AT && seg.t - dt < CARTS_AT) wheelOut(w, j);
  if (j.piece < 0) {
    if (seg.t > CLEAR_AT) sweepOff(w, j.dir, FOOT, LIP, SHOW_RAMP.w / 2, 3, true);
    if (seg.t > UP_BY || (seg.t > UP_AT && !inTheWay(w, j.dir))) raise(w, seg, j);
  }
  if (seg.phase !== 'done') {
    sweepOff(w, j.dir, RUN - 2, FOOT - 0.6, 1.3, 2.2, false);
    sweepOff(w, j.dir, LIP + 0.6, LANDING + 4, 1.3, 2.2, false);
  }
  if (seg.phase !== 'warn' || seg.t > 6) stepBags(w, j);
}

/** Somebody off the show's ramp who has not come down yet, or is on the way up it. */
export function airborne(w: World, j: BigJump): Shopper | null {
  const off = (o: Flier) => o.ramp === j.piece && o.driver >= 0 && (o.fly > 0 || o.vx * JUMP_DIR[j.dir][0] + o.vy * JUMP_DIR[j.dir][1] > T.launchMin);
  for (const o of w.carts) if (off(o)) return w.shoppers[o.driver];
  for (const o of w.rides) if (off(o)) return w.shoppers[o.driver];
  return null;
}

/** Down in one piece off the show's ramp: the tape measure comes out. */
export function jumped(w: World, s: Shopper, dist: number, tricks: number, from: number) {
  const seg = w.ms.seg, j = seg?.jump;
  if (!seg || !j || seg.phase !== 'live') return;
  const under = j.downs.filter(d => d.by === s.id && d.t >= from - 0.02).length, style = tricks + Math.min(3, under);
  const flown = Math.round(dist * 10), total = flown + style * T.jumpStyle * 10;
  j.jumps++;
  j.mine[s.id] = Math.max(j.mine[s.id], total / 10);
  const lead = total / 10 > j.best + 0.05;
  if (lead) { j.best = total / 10; j.bx = s.x; j.by = s.y; j.late = seg.over; seg.holder = s.id; }
  w.emit('jumpScore', { a: s.id, n: total, z: flown, b: style, k: lead ? 'lead' : '', x: s.x, y: s.y });
}

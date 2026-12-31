// Show segments: every minute or so the host stops the shopping and gives everybody the same reason to be in the
// same place. Five of them, one at a time, never on top of a restock, a closure or the buzzer.
//   golden  carry the golden box: whoever is holding it at the bell keeps the prize
//   bounty  prize boxes on the front-runner's head: every time they are floored, one changes hands
//   lights  one department goes dark, glow boxes on the floor: bank what you are still holding when the lights return
//   jump    the crew put up a ramp the size of a van in a doorway of the Demo Court: longest jump at the bell wins (bigjump.ts)
//   cord    a pull-cord drops into the Demo Court: every second on it counts, and the last hand on it dumps the gunk tank on the front-runner
// Grudges live here too: shoppers remember who hit and robbed them, and flooring that person pays.
import { T, TICK, DeptId, DEPT } from './defs';
import type { World } from './world';
import { SegKind, Segment, Shopper, Token } from './state';
import { deptAt } from './map';
import { about, type Announcement } from './announce';
import { hurt, knockdown } from './shopper';
import { cancelAct } from './interact';
import { LANDING, LIP, airborne, course, lineUp, pickCourse, stepJumpSet, strikeSet } from './bigjump';

const dt = TICK;
export const CORD_X = 42, CORD_Y = 42;
const DEPT_NAME = ['Games', 'Plush', 'Wheels', 'the Building Yard', 'the Demo Court', 'Sports', 'Dolls', 'Checkouts', 'the Party aisle'];
const up = (s: Shopper) => s.state !== 'ko' && s.state !== 'out';

// Who is winning right now: most boxes in a Toy Run, most knockouts (then composure) with one life each.
export function frontRunner(w: World, except = -1): Shopper | null {
  let best: Shopper | null = null, bs = -1;
  for (const s of w.shoppers) {
    if (s.id === except || !up(s)) continue;
    const v = w.mode === 'lss' ? s.stat.kos * 1000 + s.comp : s.score;
    if (v > bs) { bs = v; best = s; }
  }
  return best;
}

// Prize boxes count as boxes in a Toy Run and cannot be stolen; in Last Shopper Standing they are composure.
export function award(w: World, s: Shopper, n: number, why: string) {
  if (n <= 0 || s.gone) return;
  if (w.mode === 'lss') { if (s.state !== 'out') s.comp = Math.min(T.composure, s.comp + n * T.prizeComp); }
  else s.prize += n;
  w.emit('prize', { a: s.id, n, k: why });
}

// ---------- calling a segment ----------
/** so many restocks that waiting for them would leave room for nothing else */
const restless = (w: World) => (w.rules.restocks?.length ?? 0) > 2;
function clearRoom(w: World, d: number, until: number): boolean {
  if (w.closed[d] || (d === DEPT.court && restless(w))) return false; // (on a night of restocks the court has enough on)
  for (const c of w.ms.closures) if (!c.done && c.at < until && c.depts.includes(d)) return false;
  return true;
}
function pickRoom(w: World, until: number, avoid: number): DeptId {
  // three candidates out of a hat, then whichever is nearest to the crowd
  let best = -1, bs = 1e9;
  for (let k = 0; k < 9 && (k < 3 || best < 0); k++) {
    const d = w.rng.int(9);
    if (d === avoid || !clearRoom(w, d, until)) continue;
    const p = w.map.recovery[d];
    let sum = 0, n = 0;
    for (const s of w.shoppers) if (up(s)) { sum += Math.hypot(s.x - p.x, s.y - p.y); n++; }
    const sc = sum / (n || 1);
    if (sc < bs) { bs = sc; best = d; }
  }
  return (best < 0 ? DEPT.court : best) as DeptId;
}

const LEN: Record<SegKind, number> = { golden: T.goldTime, bounty: T.bountyTime, lights: T.lightsTime, cord: T.cordTime, jump: T.jumpTime };
const LONGEST = Math.max(...Object.values(LEN));

// quiet: the store PA has just named the target, so the call itself waits for the start
function call(w: World, kind: SegKind, quiet = false, on = -1): boolean {
  const ms = w.ms, mark = on >= 0 && up(w.shoppers[on]) && !w.shoppers[on].gone ? w.shoppers[on] : null;
  const front = kind === 'bounty' ? mark ?? frontRunner(w) : null;
  if (kind === 'bounty' && !front) return false; // (a small room, and everybody in it is flat out)
  const until = w.time + T.segWarn + LEN[kind] + T.goldOver + 4;
  const last = ms.segRoom;
  const jump = kind === 'jump' ? pickCourse(w, d => clearRoom(w, d, until), last) : null;
  if (kind === 'jump' && !jump) return false; // (no straight run left with the shutters coming down)
  const dept: DeptId = jump ? jump.from : kind === 'cord' ? DEPT.court : kind === 'bounty' ? DEPT.court : pickRoom(w, until, last);
  const p = jump ? course(jump.dir, LANDING) : kind === 'cord' ? { x: CORD_X, y: CORD_Y } : w.map.recovery[dept];
  const seg: Segment = { kind, n: ++ms.segN, phase: 'warn', t: 0, len: T.segWarn, x: p.x, y: p.y, z: 0, dept, holder: -1, pool: 0, pull: 0, tokens: [], won: -1, wonN: 0, over: false, quiet };
  if (jump) { seg.jump = jump; if (w.mode === 'lss') lineUp(w, jump); }
  ms.seg = seg; ms.segRoom = kind === 'bounty' ? last : dept;
  if (front) {
    const f = front;
    seg.holder = f.id; seg.pool = T.bountyPool; seg.x = f.x; seg.y = f.y; seg.dept = f.dept;
  } else if (kind === 'golden') seg.tokens.push(token(w, p.x, p.y, 7.2));
  w.emit('segWarn', { k: kind, a: seg.holder, n: dept, x: seg.x, y: seg.y });
  if (quiet) return true;
  const room = roomName(w, dept), lss = w.mode === 'lss';
  const r = w.rng.int(mark ? 2 : 3); // (the third way of calling a bounty says that they are in front)
  if (kind === 'golden') w.pa([
    `Golden box, coming down in ${room}. Whoever is holding it at the bell keeps it. Hug it like rent money.`,
    `Eyes up in ${room}. One golden box, one winner, thirty seconds of poor decisions.`,
    `There is a golden box over ${room}. Carry it, defend it, and do not trust your friends.`][r], 'show');
  else if (kind === 'bounty') { const h = w.shoppers[seg.holder], n = h.name; w.pa(about([h], to => (to ? [
    'New segment! There is a price on you. Every time you hit the floor, somebody gets paid.',
    'You are having far too nice a day. Prizes for anybody who puts you on the floor.',
    'Let us talk about you. In front, unbothered, and now worth money horizontal.'] : [
    `New segment! There is a price on ${n}. Every time ${n} hits the floor, somebody gets paid.`,
    `${n} is having far too nice a day. Prizes for anybody who puts ${n} on the floor.`,
    `Let us talk about ${n}. In front, unbothered, and now worth money horizontal.`])[r]), 'show'); }
  else if (kind === 'lights') w.pa([
    `Lights out in ${room} in ten seconds. Glow boxes on the floor. Mind the elbows, you will not see them.`,
    `We did not pay the electric in ${room}. Glow boxes for anyone brave or badly supervised.`,
    `Somebody is about to trip a breaker in ${room}. Get in, grab the glow boxes, stay on your feet.`][r], 'show');
  else if (kind === 'jump') w.pa(lss ? [
    `The Big Jump! The crew have wheeled your carts round to ${room}, and there is a very large ramp in front of them. Longest jump wins.`,
    `Somebody has parked your carts in ${room}, pointing at a ramp. It is the Big Jump, and yes, it still counts if you land on somebody.`,
    `Carts at the ready over in ${room}! One ramp, one very hard floor, one life each. It is the Big Jump!`][r] : [
    `The Big Jump! There is a ramp going up between ${room} and the Demo Court. Bring a cart. Longest jump wins.`,
    `Clear the aisle out of ${room}. It is the Big Jump, and the insurance people have gone home.`,
    `Get on something with wheels and get to ${room}. One very large ramp, one very hard floor. It is the Big Jump!`][r], 'show');
  else w.pa(lss ? `The pull cord is dropping in the Demo Court. Last hand on it sends the gunk tank to whoever is in front.` : [
    `The pull cord is coming down in the Demo Court. Haul it all the way and the gunk tank lands on whoever is winning.`,
    `Who wants to pull the cord? Demo Court. The leader does not want you to. That is the appeal.`,
    `The gunk tank is full and the pull cord is dropping in the Demo Court. The leader may wish to intervene.`][r], 'show');
  return true;
}

function token(w: World, x: number, y: number, z: number): Token {
  return { id: w.ms.tokenId++, x, y, z, vx: 0, vy: 0, vz: 0, rest: false, alive: true, born: w.time, from: -1, lock: 0 };
}

function begin(w: World, seg: Segment) {
  seg.phase = 'live'; seg.t = 0; seg.len = LEN[seg.kind];
  // the last segment of the night has to be over by the buzzer
  if (w.ms.segFinal && w.rules.last) seg.len = Math.min(seg.len, w.ms.duration - w.time - T.goldOver - 2);
  if (seg.kind === 'bounty') { const o = w.shoppers[seg.holder]; if (!up(o)) { const f = frontRunner(w); if (f) seg.holder = f.id; } }
  // the one-minute call named the leader; the price on their head is news of its own, once that call is done
  if (seg.kind === 'bounty' && seg.quiet) { const o = w.shoppers[seg.holder]; w.pa(about([o], to => (to ? 'Three prize boxes on your head. Everybody heard that.' : `Three prize boxes on ${o.name}'s head. Go and get them.`)), 'show'); }
  if (seg.kind === 'lights') {
    // scattered over open floor, apart from one another
    const d = seg.dept, x0 = (d % 3) * 28, y0 = Math.floor(d / 3) * 28;
    for (let guard = 0; seg.tokens.length < T.glowCount && guard < 400; guard++) {
      const x = x0 + w.rng.range(2, 26), y = y0 + w.rng.range(2, 26);
      if (w.nav.blocked(x, y, false) || deptAt(x, y) !== d) continue;
      const gap = guard < 250 ? 5 : 2;
      if (seg.tokens.some(k => Math.hypot(k.x - x, k.y - y) < gap)) continue;
      seg.tokens.push(token(w, x, y, 2.5));
    }
  }
  w.emit('segStart', { k: seg.kind, a: seg.holder, n: seg.dept, x: seg.x, y: seg.y });
}

function end(w: World, seg: Segment, won: number, n: number, text: string | Announcement) {
  seg.phase = 'done'; seg.t = 0; seg.len = T.segDone; seg.won = won; seg.wonN = n;
  for (const s of w.shoppers) { s.gold = false; s.glow = 0; }
  seg.tokens.length = 0;
  w.emit('segEnd', { k: seg.kind, a: won, b: seg.holder, n, x: seg.x, y: seg.y });
  if (text) w.pa(text, 'show');
}

const prizeWords = (w: World, n: number) => (w.mode === 'lss' ? 'a big breath of composure' : n === 1 ? 'one prize box' : `${n} prize boxes`);

function win(w: World, seg: Segment, s: Shopper, n: number, text: string | Announcement) {
  award(w, s, n, seg.kind);
  end(w, seg, s.id, n, text);
}

// ---------- what a fall costs ----------
// Called whenever somebody hits the floor (or is knocked out), before anything else happens to them.
export function onFloored(w: World, v: Shopper, by: number, ko: boolean) {
  const seg = w.ms.seg;
  const o = by >= 0 && by !== v.id && !w.shoppers[by].gone ? w.shoppers[by] : null; // (marbles outlast whoever left them)
  if (v.gold) dropGold(w, v, by);
  if (v.glow > 0) spillGlow(w, v, by);
  if (seg && seg.jump && o) { seg.jump.downs.push({ by, t: w.time }); if (seg.jump.downs.length > 24) seg.jump.downs.shift(); }
  if (seg && seg.kind === 'bounty' && seg.phase === 'live' && v.id === seg.holder && o && seg.pool > 0) {
    const n = ko ? seg.pool : 1;
    seg.pool -= n;
    award(w, o, n, 'bounty');
    w.emit('bountyHit', { a: o.id, b: v.id, n: seg.pool, x: v.x, y: v.y });
    if (seg.pool <= 0) end(w, seg, o.id, n, about([o, v], to => (to === o ? 'That is the lot! You take the last of the bounty. ' : `That is the lot! ${o.name} takes the last of the bounty. `) + (to === v ? 'You may get up now.' : `${v.name}, you may get up now.`)));
  }
  // one life each: putting somebody on the floor is what the audience came for, and they pay in composure
  if (o && w.mode === 'lss' && o.state !== 'out' && o.comp < T.composure) {
    o.comp = Math.min(T.composure, o.comp + T.floorComp);
    w.emit('crowdPay', { a: o.id, b: v.id, n: T.floorComp });
  }
  // settling a score
  if (o) {
    const paid = o.rival === v.id;
    remember(w, v, o.id, ko ? 2.5 : 1);
    if (paid) {
      // it does the soul good; finishing the job pays as well
      o.heat[v.id] = 0; o.rival = -1;
      o.comp = Math.min(T.composure, o.comp + T.paybackComp);
      if (ko && w.mode !== 'lss') award(w, o, 1, 'payback');
      w.emit('payback', { a: o.id, b: v.id, n: ko ? 1 : 0, x: v.x, y: v.y });
    }
  }
}

function dropGold(w: World, v: Shopper, by: number) {
  const seg = w.ms.seg;
  v.gold = false;
  if (!seg || seg.kind !== 'golden') return;
  seg.holder = -1;
  const k = token(w, v.x, v.y, v.z + 1.2), a = w.rng.range(0, 6.283), sp = w.rng.range(2.5, 4.5);
  k.vx = Math.cos(a) * sp; k.vy = Math.sin(a) * sp; k.vz = 5; k.from = v.id; k.lock = T.goldLock;
  seg.tokens.push(k);
  w.emit('goldDrop', { a: v.id, b: by, x: v.x, y: v.y });
}
export function putDownGold(w: World, s: Shopper) { if (s.gold) dropGold(w, s, -1); }

export function spillGlow(w: World, v: Shopper, by: number) {
  const seg = w.ms.seg, n = v.glow;
  v.glow = 0;
  if (!seg || seg.kind !== 'lights') return;
  for (let i = 0; i < n; i++) {
    const k = token(w, v.x, v.y, v.z + 1), a = w.rng.range(0, 6.283), sp = w.rng.range(2, 4.5);
    k.vx = Math.cos(a) * sp; k.vy = Math.sin(a) * sp; k.vz = w.rng.range(3, 5); k.from = v.id; k.lock = T.goldLock;
    seg.tokens.push(k);
  }
  w.emit('glowSpill', { a: v.id, b: by, n, x: v.x, y: v.y });
}

// ---------- the cord ----------
export const cordLive = (w: World) => { const g = w.ms.seg; return !!g && g.kind === 'cord' && g.phase === 'live' && g.won < 0; };
export function pullCord(w: World, s: Shopper) {
  const seg = w.ms.seg;
  if (!seg || !cordLive(w)) return;
  const v = frontRunner(w, s.id);
  seg.holder = v ? v.id : -1;
  w.emit('cordPull', { a: s.id, b: v ? v.id : -1, x: seg.x, y: seg.y });
  if (v) w.ms.dumps.push({ t: T.dumpDelay, v: v.id, by: s.id, x: v.x, y: v.y });
  win(w, seg, s, T.cordPrize, about(v ? [s, v] : [s], to => (to === s ? 'You pull it! ' : `${s.name} pulls it! `) + (!v ? 'And nobody is standing under it. Wasteful.' : to === v ? 'Now look up. Actually, do not look up.' : `${v.name}, look up. Actually, do not look up.`)));
}

function stepDumps(w: World) {
  const ds = w.ms.dumps;
  if (!ds.length) return;
  for (const d of ds) {
    const v = d.v >= 0 ? w.shoppers[d.v] : null;
    if (d.t === T.dumpDelay) w.emit('dump', { a: d.by, b: d.v, x: v ? v.x : d.x, y: v ? v.y : d.y });
    if (v && up(v)) { d.x = v.x; d.y = v.y; }
    d.t -= dt;
    if (d.t > 0) continue;
    // the lot lands: the target cannot dodge it, and anyone standing close shares it
    for (const s of w.shoppers) {
      if (!up(s) || s.protect > 0) continue;
      const dx = s.x - d.x, dy = s.y - d.y, dist = Math.hypot(dx, dy);
      const mark = s.id === d.v;
      if (!mark && (dist > T.dumpR || s.id === d.by)) continue;
      const ux = dist > 0.01 ? dx / dist : 1, uy = dist > 0.01 ? dy / dist : 0;
      if (mark) s.downImm = 0;
      if (mark && w.mode !== 'lss') {
        // the front-runner's haul goes across the floor: tote first, then the cart if they are on the handle
        const c = s.state === 'cart' ? w.carts[s.cartId] : null;
        for (let k = 0; k < T.dumpSpill; k++) {
          const from = s.tote.length ? s.tote : c && c.items.length ? c.items : null;
          if (!from) break;
          const it = w.items[from[from.length - 1]], a = w.rng.range(0, 6.283), sp = w.rng.range(2, 4.5);
          s.stat.lost++;
          w.toGround(it, s.x, s.y, s.z + 1, Math.cos(a) * sp, Math.sin(a) * sp, w.rng.range(3, 5.5));
          w.emit('dropItem', { a: s.id, b: it.id, x: s.x, y: s.y });
        }
      }
      const dmg = Math.min(mark ? T.dumpDmg : T.dumpDmg * 0.5, Math.max(0, s.comp - 1)); // humiliating, never fatal
      if (dmg > 0) hurt(w, s, dmg, d.by, 'gunk', ux, uy, 0.3);
      knockdown(w, s, d.by, 'gunk', mark ? T.dumpDown : T.downTime, false, ux, uy);
      s.gunkT = Math.max(s.gunkT, T.gunkTime);
      w.emit('gunked', { a: s.id, b: d.by });
    }
    const h = w.addHazard('gunk', d.by, d.x, d.y);
    w.emit('gunkSplat', { a: d.by, b: h.id, x: d.x, y: d.y, z: 0 });
    w.emit('dumpHit', { a: d.by, b: d.v, x: d.x, y: d.y });
  }
  let n = 0;
  for (const d of ds) if (d.t > 0) ds[n++] = d;
  ds.length = n;
}

// ---------- loose prizes ----------
function stepToken(w: World, k: Token) {
  if (k.lock > 0) k.lock -= dt;
  if (k.rest) return;
  k.vz -= T.gravity * 0.8 * dt;
  k.z += k.vz * dt;
  w.collide(k.x + k.vx * dt, k.y + k.vy * dt, 0.35, k.z, false);
  if (w.hit) { const dot = k.vx * w.hnx + k.vy * w.hny; if (dot < 0) { k.vx -= 1.6 * dot * w.hnx; k.vy -= 1.6 * dot * w.hny; } }
  k.x = Math.max(0.6, Math.min(83.4, w.cx)); k.y = Math.max(0.6, Math.min(83.4, w.cy));
  const g = w.groundAt(k.x, k.y, k.z + 0.3, false);
  if (k.z <= g) {
    k.z = g;
    if (k.vz < -2.5) { k.vz *= -0.4; k.vx *= 0.6; k.vy *= 0.6; }
    else { k.vz = 0; k.vx *= 0.75; k.vy *= 0.75; if (k.vx * k.vx + k.vy * k.vy < 0.05) { k.rest = true; k.vx = k.vy = 0; } }
  }
}
// the nearest shopper with both feet on the floor and a hand free
function taker(w: World, k: Token, r: number): Shopper | null {
  let best: Shopper | null = null, bd = r;
  for (const s of w.shoppers) {
    if (s.state !== 'foot' || s.away > 0 || s.downT > 0 || s.gold || Math.abs(s.z - k.z) > 1.3 || (k.lock > 0 && s.id === k.from)) continue;
    const d = Math.hypot(s.x - k.x, s.y - k.y);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

// ---------- per tick ----------
export function stepSegments(w: World) {
  const ms = w.ms;
  stepDumps(w);
  coolGrudges(w);
  if (w.mode === 'practice') return;
  const seg = ms.seg;
  if (!seg) { schedule(w); return; }
  seg.t += dt;
  if (seg.jump) stepJumpSet(w, seg, seg.jump);
  if (seg.phase === 'warn') {
    if (seg.kind === 'golden') { const k = seg.tokens[0]; k.z = 1.1 + 6.1 * Math.max(0, 1 - seg.t / T.segWarn) ** 1.4; }
    if (seg.kind === 'bounty') track(w, seg);
    if (seg.t >= seg.len) begin(w, seg);
    return;
  }
  if (seg.phase === 'done') {
    if (seg.t >= seg.len) { if (seg.jump) strikeSet(w, seg.jump); ms.seg = null; ms.segAt = w.time + (w.mode === 'lss' ? w.rng.range(T.segGapLssMin, T.segGapLssMax) : w.rng.range(T.segGapMin, T.segGapMax)); }
    return;
  }
  const bell = seg.t >= seg.len;
  switch (seg.kind) {
    case 'golden': {
      if (seg.holder < 0) {
        const k = seg.tokens[0];
        stepToken(w, k);
        seg.x = k.x; seg.y = k.y; seg.z = k.z;
        const s = taker(w, k, 1.0);
        if (s) {
          cancelAct(w, s, 'hit'); s.gold = true; s.protect = 0; s.preview = null; s.charge = 0; s.holdT = s.cmd.attack ? -1 : 0; s.combo = 0; seg.holder = s.id; seg.tokens.length = 0;
          w.emit('goldGrab', { a: s.id, x: s.x, y: s.y });
        }
      }
      if (seg.holder >= 0) {
        const s = w.shoppers[seg.holder];
        seg.x = s.x; seg.y = s.y; seg.z = s.z;
        if (bell) win(w, seg, s, T.goldPrize, about([s], to => (seg.over ? (to ? 'The bell went ages ago and you still want it! ' : `The bell went ages ago and ${s.name} still wants it! `) + `Golden box, ${prizeWords(w, T.goldPrize)}.` : (to ? 'And that is the bell! You keep the golden box. ' : `And that is the bell! ${s.name} keeps the golden box. `) + `That is ${prizeWords(w, T.goldPrize)}.`)));
      } else if (bell && !seg.over) { seg.over = true; w.pa('That is the bell and nobody is holding it! Next hand on the box wins.', 'show'); w.emit('segOver', { k: seg.kind, x: seg.x, y: seg.y }); }
      else if (seg.over && seg.t > seg.len + T.goldOver) end(w, seg, -1, 0, 'Nobody? Really? A golden box, just sitting there. Take it away, Gary.');
      break;
    }
    case 'bounty': {
      const o = w.shoppers[seg.holder];
      track(w, seg);
      if (!up(o)) { end(w, seg, -1, 0, about([o], to => (to ? 'You did that all on your own. ' : `${o.name} managed that without any help. `) + 'The bounty goes back in the drawer.')); break; }
      if (bell) win(w, seg, o, seg.pool, about([o], seg.pool === T.bountyPool ? to => (to ? 'Not a mark on you! ' : `Not a mark on ${o.name}! `) + 'The whole bounty stays right where it was.' : to => (to ? 'Time! And you are still upright, more or less. You keep what is left of the bounty.' : `Time! ${o.name} is still upright, more or less, and keeps what is left of the bounty.`)));
      break;
    }
    case 'lights': {
      for (let i = seg.tokens.length - 1; i >= 0; i--) {
        const k = seg.tokens[i];
        stepToken(w, k);
        if (deptAt(k.x, k.y) !== seg.dept) { k.vx = k.vy = 0; const p = w.map.recovery[seg.dept]; k.x += Math.sign(p.x - k.x) * 0.1; k.y += Math.sign(p.y - k.y) * 0.1; k.rest = false; }
        const s = taker(w, k, 0.95);
        if (!s) continue;
        s.glow++; s.protect = 0; seg.tokens.splice(i, 1);
        w.emit('glowGrab', { a: s.id, n: s.glow, x: k.x, y: k.y });
      }
      // glow boxes stay in the dark: take them through a doorway and they are on the floor behind you
      for (const s of w.shoppers) if (s.glow > 0 && deptAt(s.x, s.y) !== seg.dept) spillGlow(w, s, -1);
      if (bell) {
        let best: Shopper | null = null, tie = false;
        for (const s of w.shoppers) { if (s.glow > (best ? best.glow : 0)) { best = s; tie = false; } else if (best && s.glow === best.glow && s.glow > 0) tie = true; }
        const n = best ? best.glow : 0, b = best;
        for (const s of w.shoppers) if (s.glow > 0) award(w, s, s.glow, 'lights');
        end(w, seg, b ? b.id : -1, n, !b ? 'Lights up! And nobody is holding anything. A triumph of cooperation.' : tie ? `Lights up! It is a tie for best burglar. Everybody banks what they are holding.` : about([b], to => (to ? 'Lights up! You come' : `Lights up! ${b.name} comes`) + ` out with ${n} glow ${n === 1 ? 'box' : 'boxes'}. Everybody else, check your pockets.`));
      }
      break;
    }
    case 'jump': {
      const j = seg.jump!;
      if (!bell) break;
      // the bell has gone, but nobody argues with somebody in mid-air
      const up = seg.t < seg.len + T.jumpOver ? airborne(w, j) : null;
      if (up) { if (!seg.over) { seg.over = true; w.emit('segOver', { k: seg.kind, a: up.id, x: up.x, y: up.y }); } break; }
      if (seg.holder < 0) { end(w, seg, -1, 0, 'That is the bell, and not one of you got off the ground. The ramp is very hurt.'); break; }
      const s = w.shoppers[seg.holder], m = j.best.toFixed(1);
      win(w, seg, s, T.jumpPrize, about([s], to => (j.late ? 'It came down after the bell and it counts! ' : 'That is the bell! ') + (to ? 'You take' : `${s.name} takes`) + ` the Big Jump with ${m} metres. That is ${prizeWords(w, T.jumpPrize)}, and a word with the insurers.`));
      break;
    }
    case 'cord': {
      seg.holder = -1;
      for (const s of w.shoppers) if (s.act && s.act.kind === 'cord') seg.holder = s.id;
      if (bell) {
        // nobody earned it, so everybody near it does
        ms.dumps.push({ t: T.dumpDelay, v: -1, by: -1, x: seg.x, y: seg.y });
        end(w, seg, -1, 0, 'Stand clear of the cord! Time is up, nobody pulled it, and the tank does not care.');
      }
      break;
    }
  }
}
function track(w: World, seg: Segment) { const o = w.shoppers[seg.holder]; seg.x = o.x; seg.y = o.y; seg.z = o.z; seg.dept = o.dept; }

/** Somebody has left the show: their jump is off the board, and the next best leads. */
export function forget(w: World, s: Shopper) {
  const seg = w.ms.seg, j = seg?.jump;
  if (!seg || !j) return;
  j.mine[s.id] = 0;
  if (seg.holder !== s.id || seg.phase === 'done') return;
  j.best = Math.max(...j.mine);
  seg.holder = j.best > 0 ? j.mine.indexOf(j.best) : -1;
  const p = course(j.dir, LIP + j.best); j.bx = p.x; j.by = p.y;
}

// ---------- the running order ----------
/** With one life each: nothing is closing, the carpet is not out, and there is somebody left to play it. */
function quietTime(w: World): boolean {
  const ms = w.ms, time = w.time;
  if (time > 498) return false; // the carpet needs no help
  for (const c of ms.closures) if (!c.done && c.at - 30 - time < T.segWarn + LONGEST && c.at - time > -1) return false;
  return !ms.closures.some(c => c.done && time - c.at < 5) && w.aliveCount() > 3;
}
function schedule(w: World) {
  const ms = w.ms, time = w.time, left = ms.duration - time, { rundown, bag, last = 'bounty' } = w.rules;
  // what has been promised comes when it was promised, or as soon after that as there is room for it
  const next = rundown?.[ms.segDue], until = next ? next.at * ms.duration - time : Infinity;
  if (next && until <= 0) {
    if (w.mode === 'toyrun' ? left < T.segWarn + LEN[next.kind] + 4 : !quietTime(w)) { if (w.mode === 'toyrun') ms.segDue++; return; }
    ms.segDue++; if (call(w, next.kind, false, next.on)) ms.segLast = next.kind;
    return;
  }
  if (time < ms.segAt) return;
  if (w.mode === 'toyrun') {
    // the last segment of a Toy Run is always the bounty, called with the one-minute warning
    if (left <= 60) {
      if (ms.segFinal || left < T.segWarn + 20) return;
      ms.segFinal = true;
      if (last !== 'bounty') { call(w, last); return; }
      const f = frontRunner(w);
      if (!f) return;
      call(w, 'bounty', w.shoppers.filter(s => s.score === f.score && !s.gone).length === 1); // the one-minute call already named them
      ms.seg!.len = 5;
      return;
    }
    const room = T.segWarn + LONGEST + 4;
    if (left < 60 + room || until < room) return;
    // a restock is its own reason to be in the Demo Court: stay clear of it
    if (!restless(w)) for (const r of ms.restocks) if (r.done ? time - r.at < 9 : r.at - time < room) return;
  } else {
    if (!quietTime(w) || until < T.segWarn + LONGEST + 4) return;
  }
  if (bag && !bag.length) return;
  if (!ms.bag.length) { ms.bag = w.rng.shuffle(bag?.slice() ?? ['golden', 'bounty', 'lights', 'cord', 'jump'] as SegKind[]); if (ms.bag[ms.bag.length - 1] === ms.segLast) ms.bag.reverse(); }
  const kind = ms.bag.pop()!;
  if (call(w, kind)) ms.segLast = kind;
}

// ---------- grudges ----------
// a: the one who will remember. by: the one they will remember. n: how much it stung.
export function remember(w: World, a: Shopper, by: number, n: number) {
  if (by < 0 || by === a.id || w.mode === 'practice') return;
  a.heat[by] = Math.min(12, a.heat[by] + n);
  if (a.heat[by] < T.grudgeAt || a.rival === by) return;
  if (a.rival >= 0 && a.heat[a.rival] >= a.heat[by]) return;
  a.rival = by;
  w.emit('grudge', { a: a.id, b: by, n: Math.round(a.heat[by]) });
}
/** `s` came in with a grudge that lasts the whole show, against this one (-1: they did not) */
export const kept = (w: World, s: Shopper): number => w.opts.grudges?.find(g => g.a === s.id && g.keep)?.b ?? -1;
function coolGrudges(w: World) {
  if (w.tick % 60) return;
  // (after getting even it takes them half a minute to be cross again: whoever they are after has that long to get away)
  for (const g of w.opts.grudges ?? []) if (g.keep && w.shoppers[g.b].state !== 'out') {
    const s = w.shoppers[g.a]; if (s.heat[g.b] < T.keptHeat) s.heat[g.b] = Math.min(T.keptHeat, s.heat[g.b] + 0.27);
    if (s.rival < 0 && s.heat[g.b] >= T.grudgeAt) s.rival = g.b;
  }
  for (const s of w.shoppers) {
    for (let i = 0; i < s.heat.length; i++) if (s.heat[i] > 0) s.heat[i] = Math.max(0, s.heat[i] - T.grudgeCool);
    if (s.rival >= 0 && (s.heat[s.rival] < T.grudgeAt * 0.4 || w.shoppers[s.rival].state === 'out')) { s.rival = -1; }
  }
}
export const segName: Record<SegKind, string> = { golden: 'Golden Box', bounty: 'Bounty', lights: 'Lights Out', cord: 'Pull the Cord', jump: 'The Big Jump' };
/** what it is called on the air: the department that stands in the room tonight */
export const roomName = (w: World, room: number) => DEPT_NAME[w.map.plan[room]];

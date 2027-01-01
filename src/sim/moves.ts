// Fifteen contestants, fifteen moves. Each one is made of things anybody can do: what is theirs is when they do it. A move
// begins when its owner feels like it (want), then runs as the goal 'move' until it is done or has gone wrong (go).
// Every one can be seen coming, and temper.ts says what to do about each.
import { ITEMS, T, TICK } from './defs';
import type { World } from './world';
import { Loc, type Cart, type Focus, type Shopper } from './state';
import { angleDiff, clamp } from './util';
import { deptAt } from './map';
import { handlePos, inReach, siteCheck, cartFree, toteFree } from './interact';
import { temper, type MoveKind } from './temper';
import {
  G, alive, attackersOn, buildAt, clearRun, fight, goTo, hold, inDoorway, kitBay, myCart, nearestEnemy, openDept, park, quietPoint, sees, spared, standNear, tap,
  type Brain, type Goal,
} from './bots';

const dt = TICK;
/** what a contestant's move remembers between one time and the next */
export interface Mine {
  at: number; n: number; // when they may do it again, and how often they have
  floorBy: number; floorAt: number; // who put them on the floor last
  robBy: number; robAt: number; robN: number; // who helped themselves last, and to how much
  seg: number; // the last segment they took a bow at, or went wild in
  shopAt: number; // when to look for what the move needs again
  hot: number; // until when they are not themselves
  gate: number; // the doorway they last stood in with a hand out
}
export const freshMine = (at: number): Mine => ({ at, n: 0, floorBy: -1, floorAt: -99, robBy: -1, robAt: -99, robN: 0, seg: -1, shopAt: 0, hot: -1, gate: -1 });

interface Move {
  /** Is this the moment? True if they have something to do now (having set the goal). */
  want(w: World, s: Shopper, b: Brain): boolean;
  /** One tick of it. */
  go?(w: World, s: Shopper, b: Brain, g: Goal): void;
}

const near = (a: { x: number; y: number }, o: { x: number; y: number }) => Math.hypot(a.x - o.x, a.y - o.y);
const toward = (s: Shopper, o: { x: number; y: number }) => Math.atan2(o.y - s.y, o.x - s.x);
/** o is looking at s */
const facing = (o: Shopper, s: Shopper) => Math.cos(angleDiff(Math.atan2(s.y - o.y, s.x - o.x), o.state === 'foot' ? o.aimYaw : o.yaw));
const here = (w: World, x: number, y: number) => !w.closed[deptAt(x, y)];
const left = (w: World) => (w.mode === 'lss' ? 600 : w.ms.duration) - w.time;
const lss = (w: World) => w.mode === 'lss';

/** off they go: the goal, and the word for it over their head */
function begin(w: World, s: Shopper, b: Brain, foe: number, rest: number, x = 0, y = 0) {
  b.goal = G('move', foe, x, y); b.flee = false; b.chargeHold = 0;
  told(w, s, b, foe, rest);
}
function told(w: World, s: Shopper, b: Brain, foe: number, rest: number) {
  b.mine.n++; b.mine.at = w.time + rest;
  w.emit('move', { a: s.id, b: foe, k: temper(s.id).move });
}
const done = (b: Brain) => { b.goal = G('none'); b.flee = false; b.chargeHold = 0; };
/** fit enough to start something, and not in the middle of something else */
const fit = (s: Shopper, comp: number) => s.comp > comp && !s.act && !s.gold && s.downT <= 0 && s.stun <= 0 && s.state !== 'ride';
/** somebody a contestant may go for: up, not under protection, and (with one life each) not already beaten */
const fair = (w: World, s: Shopper, o: Shopper) => o !== s && alive(o) && o.protect <= 0 && attackersOn(w, o.id, s) < 2 && (o.dept === s.dept || openDept(w, o.dept, 15));

// ---------- Jules: last orders ----------
const orders: Move = {
  want(w, s, b) {
    if (lss(w)) {
      // the closer waits until two others have worn each other out
      if (!fit(s, 45) || s.state !== 'foot') return false;
      const o = w.shoppers.find(p => fair(w, s, p) && p.comp < 60 && w.time - p.lastHurt < 5 && p.lastAttacker !== s.id && near(p, s) < 20 && sees(w, s, p.x, p.y, 20));
      if (!o) return false;
      begin(w, s, b, o.id, 24); return true;
    }
    if (left(w) > 62 || left(w) < 7 || !fit(s, 30)) return false;
    const c = myCart(w, s), have = c ? c.items.length : 0;
    let best: Cart | null = null, bn = have + 2;
    for (const t of w.carts) if (t.owner !== s.id && t.items.length > bn && here(w, t.x, t.y) && near(t, s) < 12 + left(w) * 5 && !(t.thief >= 0) && !spared(w, s, t)) { bn = t.items.length; best = t; }
    if (!best) return false;
    begin(w, s, b, best.owner, 30, best.id); return true;
  },
  go(w, s, b, g) {
    if (lss(w)) { const o = w.shoppers[g.id]; if (!alive(o) || g.t > 9 || o.downT > 0) { done(b); b.scrapAt = w.time + 10; return; } fight(w, s, b, o); return; }
    const t = w.carts[g.x];
    if (t.owner === s.id || g.t > 26 || !here(w, t.x, t.y)) { done(b); return; }
    const d = near(t, s);
    if (s.state === 'cart') { if (d < 14 || g.t > 12) park(w, s, b); else goTo(w, s, b, t.x, t.y, 9); return; }
    if (t.driver >= 0 && d < 9) { b.goal = G('fight', t.driver); b.goal.step = 1; return; }
    if (t.driver < 0 && d < 8) { b.goal = G('steal', t.id); return; }
    if (goTo(w, s, b, t.x, t.y, 1) || (!b.pathOk && g.t > 2)) done(b);
  },
};

// ---------- Ren: freeze ----------
const freeze: Move = {
  want(w, s, b) {
    if (s.state !== 'foot' || !fit(s, 20) || s.dodgeCd > 0 || s.gadget && s.gadget.kind !== 'bat' && s.gadget.kind !== 'noodle') return false;
    for (const o of w.shoppers) {
      if (o === s || !alive(o) || o.state !== 'foot' || o.downT > 0) continue;
      const d = near(o, s);
      if (d > 5.5 || !w.los(s.x, s.y, o.x, o.y)) continue;
      const og = o.brain ? (o.brain as Brain).goal : null;
      const closing = -((o.vx) * (o.x - s.x) + (o.vy) * (o.y - s.y)) / (d || 1);
      if ((og && (og.k === 'fight' || og.k === 'move') && og.id === s.id) || (!o.bot && closing > 3 && facing(o, s) > 0.9)) { begin(w, s, b, o.id, 11); return true; }
    }
    return false;
  },
  go(w, s, b, g) {
    const o = w.shoppers[g.id], cmd = s.cmd, d = near(o, s);
    if (!alive(o) || s.state !== 'foot' || d > 9) { done(b); return; }
    cmd.aimYaw = toward(s, o);
    if (g.step === 1) { // their turn is over
      if (g.t > 3.2 || o.downT > 0) { done(b); return; }
      fight(w, s, b, o); return;
    }
    const swing = o.atkT > 0 || o.tackleT > 0 || (o.tellK !== '' && o.tellOn === s.id && o.tellT < 0.12) || o.charge > 0.5;
    if (swing && d < (o.tackleT > 0 ? 4 : 2.7) && s.dodgeCd <= 0) {
      const a = cmd.aimYaw + (b.strafe * Math.PI) / 2;
      cmd.dodge = !s.prevDodge; cmd.mx = Math.cos(a); cmd.my = Math.sin(a);
      g.step = 1; g.t = 0; b.hesT = 0; b.hesOn = true; return;
    }
    if (g.t > 2.6) done(b); // (nobody came: back to the shopping)
  },
};

// ---------- Mika: by the book ----------
const kits = (w: World, s: Shopper, kind: 'bricks', c: Cart | null) => [...s.tote, ...(c && near(c, s) < 2.6 ? c.items : [])].filter(i => w.items[i].kind === kind);
/** a tub to hand, or a goal that fetches one */
function fetchTub(w: World, s: Shopper, b: Brain, maxD: number): boolean {
  if (w.time < b.mine.shopAt) return false;
  b.mine.shopAt = w.time + 5;
  const c = myCart(w, s);
  if (toteFree(w, s) < 2 && !(s.state === 'cart' && c && cartFree(w, c) >= 2)) return false;
  const bay = kitBay(w, s, k => k.kind === 'bricks', maxD);
  if (!bay) return false;
  b.goal = G('gear', bay.id, 1); return true;
}
const X = [0, 0];
/** put a wall up at x, y: out of the cart into the tote first, if that is where the tub is */
function putWall(w: World, s: Shopper, b: Brain, g: Goal, x: number, y: number, rot: number, spread: number): 'done' | 'fail' | 'busy' {
  const c = myCart(w, s), id = kits(w, s, 'bricks', c)[0];
  if (id === undefined && !s.preview) return 'fail';
  const it = id === undefined ? null : w.items[id];
  if (it && it.loc === Loc.Cart) {
    if (toteFree(w, s) < 2) { const small = s.tote.find(i => ITEMS[w.items[i].kind].bulk <= cartFree(w, c!)); if (small === undefined) return 'fail'; s.cmd.actions.push({ a: 'toCart', item: small }); }
    else s.cmd.actions.push({ a: 'toTote', item: it.id });
    return 'busy';
  }
  return buildAt(w, s, b, id ?? s.tote[0], x, y, rot, spread, true);
}
const site = (w: World, c: Cart, along: number, sg: number) => siteCheck(w.map, 'wall', c.x + (along ? 1.35 * sg : 0), c.y + (along ? 0 : 1.35 * sg), along);
const pen: Move = {
  want(w, s, b) {
    if (w.pieceCount(s.id) >= T.maxPieces - 1 || !fit(s, 35) || left(w) < 25) return false;
    const c = myCart(w, s);
    if (lss(w)) {
      // a corner of their own: one wall between them and the room
      if (s.state !== 'foot') return false;
      if (!s.tote.some(i => w.items[i].kind === 'bricks')) return !nearestEnemy(w, s, 9) && fetchTub(w, s, b, 34);
      const e = nearestEnemy(w, s, 16);
      if (!e || near(e, s) < 4.5 || inDoorway(w, s.x, s.y, 3)) return false;
      const a = toward(s, e);
      begin(w, s, b, e.id, 26, s.x + Math.cos(a) * 1.6, s.y + Math.sin(a) * 1.6); b.goal.step = 10; return true;
    }
    if (!c || c.items.length < 3 || c.z > 0.1) return false;
    const have = kits(w, s, 'bricks', c).length;
    if (have < 1) return fetchTub(w, s, b, 40);
    if (near(c, s) > 2.6 || (s.state === 'cart' && s.speed > 7)) return false;
    // stopped, or nearly, square to the aisle, with room for a wall down one side at least (a shelf does for the other)
    const along = Math.abs(Math.cos(c.yaw)) > 0.7 ? 0 : 1;
    if (Math.min(Math.abs(Math.cos(c.yaw)), Math.abs(Math.sin(c.yaw))) > 0.5 || inDoorway(w, c.x, c.y, 3)) return false;
    if ((site(w, c, along, 1) && site(w, c, along, -1)) || w.pieces.some(p => p.alive && Math.abs(p.x - c.x) < 4 && Math.abs(p.y - c.y) < 4)) return false;
    begin(w, s, b, -1, 16, c.x, c.y); return true;
  },
  go(w, s, b, g) {
    const c = myCart(w, s), cmd = s.cmd;
    if (g.step >= 10) {
      const e = w.shoppers[g.id];
      if (g.step === 10) {
        const r = putWall(w, s, b, g, g.x, g.y, Math.abs(Math.cos(toward(s, e))) > 0.7 ? 1 : 0, 1.5);
        if (r === 'busy' && g.t < 7) return;
        g.step = r === 'done' ? 11 : 12; g.t = 0; return;
      }
      if (g.step === 12 || g.t > 14 || !alive(e)) { done(b); return; }
      const o = nearestEnemy(w, s, 3.6);
      if (o) { fight(w, s, b, o); return; }
      cmd.brace = near(e, s) < 9 && e.gadget !== null; cmd.aimYaw = toward(s, e); return;
    }
    if (!c || g.t > 40) { done(b); return; }
    const along = Math.abs(Math.cos(c.yaw)) > 0.7 ? 0 : 1;
    if (g.step === 0) { // the cart stays where the drawing says
      if (s.state === 'cart') { if (s.speed > 0.4) { cmd.throttle = 0; cmd.dodge = true; } else cmd.release = true; return; }
      g.step = 1; g.t = 1; g.n = 0; b.built = w.time; return;
    }
    if (g.step <= 2) {
      const sg = g.step === 1 ? 1 : -1;
      X[0] = c.x + (along ? 1.35 * sg : 0); X[1] = c.y + (along ? 0 : 1.35 * sg);
      // from the handle end, where there is room to stand
      handlePos(c, hp);
      if (!s.preview && !s.act && near(s, { x: hp.x - Math.cos(c.yaw) * 0.6, y: hp.y - Math.sin(c.yaw) * 0.6 }) > 0.7 && g.t < 30 && !goTo(w, s, b, hp.x - Math.cos(c.yaw) * 0.6, hp.y - Math.sin(c.yaw) * 0.6, 0.5, false)) { if (!b.pathOk && g.t > 4) done(b); return; }
      if (!s.preview && siteCheck(w.map, 'wall', X[0], X[1], along)) { g.step++; b.built = w.time; g.n = 0; return; }
      const r = putWall(w, s, b, g, X[0], X[1], along, 0.4);
      if (r === 'busy' && w.time - b.built < 9) return;
      if (s.preview) cmd.actions.push({ a: 'cancel' });
      b.built = w.time; g.n = 0; g.step = r === 'fail' && g.step === 1 && !kits(w, s, 'bricks', c).length ? 4 : g.step + 1; if (g.step >= 3) g.t = Math.max(g.t, 26); return;
    }
    if (g.step === 4) { done(b); return; }
    // (no wall came of it: there is nothing to stand behind)
    if (!w.pieces.some(p => p.alive && p.owner === s.id && Math.abs(p.x - c.x) < 3 && Math.abs(p.y - c.y) < 3)) { b.mine.at = Math.max(b.mine.at, w.time + 24); done(b); return; }
    // at the gate: anybody who wants in has to come this way
    const o = nearestEnemy(w, s, 3.4);
    if (o) { fight(w, s, b, o); return; }
    handlePos(c, hp);
    if (near(s, hp) > 1.2) { goTo(w, s, b, hp.x, hp.y, 0.7, false); return; }
    cmd.aimYaw = c.yaw + Math.PI;
    if (g.t > 33) { b.mine.at = Math.max(b.mine.at, w.time + 24); done(b); } // (they shop for a while before the next one)
  },
};
const hp = { x: 0, y: 0 };

// ---------- Odette: the list ----------
const list: Move = {
  want(w, s, b) {
    const m = b.mine;
    if (m.floorBy < 0 || w.time - m.floorAt > 70 || !fit(s, 34) || left(w) < 6) return false;
    const o = w.shoppers[m.floorBy];
    if (o.state === 'out' || w.closed[o.dept]) { m.floorBy = -1; return false; }
    if (!alive(o) || o.protect > 0 || !fair(w, s, o)) return false;
    begin(w, s, b, o.id, lss(w) ? 12 : 26); return true;
  },
  go(w, s, b, g) {
    const o = w.shoppers[g.id], m = b.mine;
    if (o.downT > 0 && o.lastAttacker === s.id && w.time - o.lastHurt < 1.5) { m.floorBy = -1; b.tauntAt = w.time + 0.7; done(b); return; } // crossed off
    if (!alive(o) || o.protect > 0 || g.t > 34 || s.comp < 22 || w.closed[o.dept]) { if (g.t > 34) m.floorBy = -1; done(b); return; }
    if (s.state === 'cart' && near(o, s) < 7 && o.state !== 'foot') { park(w, s, b); return; }
    fight(w, s, b, o);
  },
};

// ---------- Bram: full send ----------
const send: Move = {
  want(w, s, b) {
    if (!fit(s, 34) || left(w) < 8) return false;
    if (lss(w) || s.state !== 'cart') {
      // no cart to hand: a run-up and a flying tackle
      if (s.state !== 'foot' || s.tackleCd > 0 || (!lss(w) && b.goal.k !== 'none')) return false;
      let best: Shopper | null = null, bd = lss(w) ? 11 : 7;
      for (const o of w.shoppers) { const d = near(o, s); if (fair(w, s, o) && o.state === 'foot' && o.downT <= 0 && d < bd && d > 2.6 && w.los(s.x, s.y, o.x, o.y)) { bd = d; best = o; } }
      if (!best) return false;
      begin(w, s, b, best.id, 12); b.goal.step = 5; return true;
    }
    const c = w.carts[s.cartId];
    let best: Shopper | null = null, bs = 0;
    for (const o of w.shoppers) {
      if (!fair(w, s, o) || (o.state !== 'foot' && o.state !== 'cart') || o.downT > 0 || o.downImm > 0 || o.impactImm > 0) continue;
      const d = near(o, c);
      if (d < 3 || d > 20 || !w.los(c.x, c.y, o.x, o.y) || !clearRun(w, c.x, c.y, o.x, o.y)) continue;
      const sc = (1 + (o.state === 'cart' ? 0.4 : 0) + (s.rival === o.id ? 1 : 0)) / (d + 8);
      if (sc > bs) { bs = sc; best = o; }
    }
    if (!best) { b.mine.at = w.time + 0.7; return false; }
    begin(w, s, b, best.id, 13); return true;
  },
  go(w, s, b, g) {
    const o = w.shoppers[g.id], cmd = s.cmd;
    if (!alive(o) || g.t > 7 || o.state === 'ride') { done(b); return; }
    if (g.step >= 5) {
      if (s.state !== 'foot' || o.downT > 0) { done(b); return; }
      cmd.aimYaw = toward(s, o); const d = near(o, s);
      if (g.step === 5) { // back, for the run-up
        cmd.mx = -Math.cos(cmd.aimYaw); cmd.my = -Math.sin(cmd.aimYaw);
        if (d > 6 || g.t > 0.7) g.step = 6;
        return;
      }
      b.tackleOk = true; fight(w, s, b, o); if (s.tackleT > 0) { done(b); b.scrapAt = w.time + 3; } return;
    }
    if (s.state !== 'cart') { done(b); return; }
    const c = w.carts[s.cartId], d = near(o, c), a = Math.atan2(o.y + o.vy * 0.3 - c.y, o.x + o.vx * 0.3 - c.x), diff = angleDiff(a, c.yaw);
    cmd.aimYaw = c.yaw;
    if (g.step === 0) {
      // nose round, then back up as far as there is floor for
      const bx = c.x - Math.cos(c.yaw) * 1.5, by = c.y - Math.sin(c.yaw) * 1.5, room = !w.nav.blocked(bx, by, true);
      if (Math.abs(diff) > 0.5) { cmd.steer = clamp(diff * 3, -1, 1); cmd.throttle = 0.35; if (g.t > 2.6) done(b); return; }
      if (d < 12 && room && g.y < 1.5) { g.y += dt; cmd.throttle = -1; cmd.steer = clamp(-diff * 2, -1, 1); return; }
      g.step = 1; g.t = 0; s.boostCd = Math.min(s.boostCd, 0.6); return;
    }
    b.ram = true;
    const look = 0.9 + s.speed * 0.2;
    if ((g.t > 0.7 && Math.abs(diff) > 1.2) || d < 0.6 || g.t > 4.5 || (d > look + 0.6 && g.t > 0.7 && w.nav.blocked(c.x + Math.cos(c.yaw) * look, c.y + Math.sin(c.yaw) * look, false))) { done(b); return; }
    cmd.steer = clamp(diff * 3, -1, 1); cmd.throttle = 1; cmd.sprint = true;
    if (s.boostCd <= 0 && Math.abs(diff) < 0.2 && d < 7 && s.speed > 4.5) cmd.attack = !s.prevAttack;
  },
};

// ---------- Sunny: first in line ----------
const first: Move = {
  // (going at all is up to wantsShow in bots.ts, which never says no to Sunny; this is the bow)
  want(w, s, b) {
    const seg = w.ms.seg;
    if (!seg || seg.n === b.mine.seg || seg.phase === 'done' || s.state !== 'foot' || s.act || s.tauntT > 0 || s.downT > 0 || Math.hypot(seg.x - s.x, seg.y - s.y) > 6.5 || seg.holder === s.id) return false;
    b.mine.seg = seg.n;
    // the first one there, or as good as
    let n = 0;
    for (const o of w.shoppers) if (o !== s && alive(o) && Math.hypot(seg.x - o.x, seg.y - o.y) < 6) { n++; if (near(o, s) < 2) return false; }
    if (n > 6) return false;
    begin(w, s, b, -1, 5); return true;
  },
  go(w, s, b, g) {
    if (g.step === 0) { s.cmd.taunt = !s.prevTaunt; if (s.tauntT > 0) g.step = 1; }
    if (g.t > 1.6 || (g.step === 0 && g.t > 0.5) || w.time - s.lastHurt < 0.2) done(b);
  },
};

// ---------- Dex: rewind ----------
const rewind: Move = {
  want(w, s, b) {
    const m = b.mine;
    if (lss(w)) {
      // nothing to take back but the last scrap: once they have their breath, the same again from the top
      if (b.hurtBy < 0 || w.time - b.hurtT < 4 || w.time - b.hurtT > 45 || !fit(s, 52) || s.state !== 'foot') return false;
      const o = w.shoppers[b.hurtBy];
      if (!fair(w, s, o) || near(o, s) > 34) return false;
      b.hurtT = -99; begin(w, s, b, o.id, 14); return true;
    }
    if (m.robBy < 0 || w.time - m.robAt > 24 || !fit(s, 28) || left(w) < 5) return false;
    const o = w.shoppers[m.robBy];
    if (o.state === 'out' || !here(w, o.x, o.y)) { m.robBy = -1; return false; }
    if (o.protect > 0) return false;
    begin(w, s, b, o.id, 4, m.robN); b.goal.y = s.stat.stolen; return true;
  },
  go(w, s, b, g) {
    const o = w.shoppers[g.id], m = b.mine;
    if (lss(w)) { if (!alive(o) || o.downT > 0 || o.protect > 0 || g.t > 14 || s.comp < 30) done(b); else fight(w, s, b, o); return; }
    // even again, or it is gone for good
    if (s.stat.stolen - g.y >= Math.max(1, g.x)) { m.robBy = -1; done(b); b.tauntAt = w.time + 0.4; return; }
    if (g.t > 22 || s.comp < 20 || !here(w, o.x, o.y)) { m.robBy = -1; done(b); return; }
    const t = s.lostCart >= 0 && w.carts[s.lostCart].owner === o.id ? w.carts[s.lostCart] : o.cartId >= 0 ? w.carts[o.cartId] : null;
    if (t && t.driver < 0 && t.items.length && near(t, s) < 12) {
      if (s.state === 'cart') { park(w, s, b); return; }
      if (o.state === 'foot' && near(o, s) < 1.7 && o.downT <= 0) { fight(w, s, b, o); return; }
      if (s.lostCart === t.id) { b.goal = G('steal', t.id); return; }
      if (toteFree(w, s) < ITEMS[w.items[t.items[t.items.length - 1]].kind].bulk) { m.robBy = -1; done(b); return; }
      const f: Focus = { kind: 'side', id: t.id };
      if (inReach(w, s, f)) { s.cmd.aimYaw = toward(s, t); hold(s, f); return; }
      if (!goTo(w, s, b, t.x, t.y, 1.3) && !b.pathOk && g.t > 3) done(b);
      return;
    }
    if (!alive(o)) { done(b); return; }
    fight(w, s, b, o);
  },
};

// ---------- Pilar: trade up ----------
const trade: Move = {
  want(w, s, b) {
    if (lss(w)) {
      // the same idea with toys: an empty hand, or a spent one, for whatever is on the nearest stand
      if (s.gadget && s.gadget.ammo > 2 || !fit(s, 30)) return false;
      const st = standNear(w, s, 34);
      if (!st) return false;
      told(w, s, b, -1, 20); b.goal = G('stand', st.id); b.goal.step = 7; return true;
    }
    if (!fit(s, 36) || left(w) < 9) return false;
    const c = myCart(w, s), have = c ? c.items.length : -1;
    let best: Cart | null = null, bs = 0;
    for (const t of w.carts) {
      if (t.owner === s.id || t.driver >= 0 || t.thief >= 0 || t.items.length < have + 2 || t.items.length < 4 || !here(w, t.x, t.y) || spared(w, s, t) || (t.id === b.shunId && w.time < b.shunT)) continue;
      const d = near(t, s), o = t.owner >= 0 ? w.shoppers[t.owner] : null;
      if (d > 42 || (o && alive(o) && near(o, t) < 6)) continue;
      const sc = (t.items.length - have) / (d + 10);
      if (sc > bs) { bs = sc; best = t; }
    }
    if (!best) { b.mine.at = w.time + 2.5; return false; }
    begin(w, s, b, best.owner, 50, best.id); return true;
  },
  go(w, s, b, g) {
    const t = w.carts[g.x];
    if (t.owner === s.id || t.driver >= 0 || g.t > 20 || !here(w, t.x, t.y)) { done(b); return; }
    const d = near(t, s);
    if (s.state === 'cart') { if (d < 6 || g.t > 11) park(w, s, b); else if (!goTo(w, s, b, t.x, t.y, 5) && !b.pathOk && g.t > 2) done(b); return; }
    if (d < 9) { b.goal = G('steal', t.id); return; }
    if (goTo(w, s, b, t.x, t.y, 1) || (!b.pathOk && g.t > 2)) done(b);
  },
};

// ---------- Koji: three initials ----------
const initials: Move = {
  want(w, s, b) {
    if (!fit(s, 26)) return false;
    if (!s.gadget || s.gadget.kind !== 'blaster') {
      if (s.gadget || w.time < b.mine.shopAt || (!lss(w) && left(w) < 40)) return false;
      b.mine.shopAt = w.time + 12;
      const st = w.stands.find(q => q.drop >= 0 && q.kind === 'blaster' && !w.closed[q.dept] && near(q, s) < 36);
      if (st) { b.goal = G('stand', st.id); return true; }
      const bay = kitBay(w, s, k => ITEMS[k.kind].gadget === 'blaster', 46);
      if (!bay || toteFree(w, s) < ITEMS[bay.kind].bulk) return false;
      b.goal = G('gear', bay.id); return true;
    }
    if (s.gadget.reload > 0 || s.gadget.ammo < 3) return false;
    let best: Shopper | null = null, bs = 0;
    for (const o of w.shoppers) {
      if (!fair(w, s, o) || o.downT > 0 || attackersOn(w, o.id, s) > 0) continue;
      const d = near(o, s);
      if (d < 4 || d > 15 || !sees(w, s, o.x, o.y, 16)) continue;
      const c = o.cartId >= 0 ? w.carts[o.cartId].items.length : 0, sc = (1 + c * 0.08 + (s.rival === o.id ? 1 : 0)) / (d + 6);
      if (sc > bs) { bs = sc; best = o; }
    }
    if (!best) { b.mine.at = w.time + 0.8; return false; }
    begin(w, s, b, best.id, lss(w) ? 13 : 17); return true;
  },
  go(w, s, b, g) {
    const o = w.shoppers[g.id], d = near(o, s);
    if (s.state === 'cart') { park(w, s, b); return; }
    if (!alive(o) || o.downT > 0 || o.protect > 0 || g.t > 7 || !s.gadget || s.gadget.kind !== 'blaster' || d > 20) { if (o.downT > 0 && o.lastAttacker === s.id) b.tauntAt = w.time + 0.6; done(b); return; }
    // too close for comfort: give ground, still facing them
    if (d < 3.2) { const a = toward(s, o); s.cmd.mx = -Math.cos(a); s.cmd.my = -Math.sin(a); s.cmd.aimYaw = a; if (g.t > 1.5 && d < 2) { b.goal = G('fight', o.id); b.goal.step = 2; } return; }
    fight(w, s, b, o);
  },
};

// ---------- Wren: behind you ----------
const behind: Move = {
  want(w, s, b) {
    if (!fit(s, 30) || left(w) < 8) return false;
    if (lss(w)) {
      if (s.state !== 'foot') return false;
      let best: Shopper | null = null, bd = 13;
      for (const o of w.shoppers) { const d = near(o, s); if (fair(w, s, o) && o.state === 'foot' && o.downT <= 0 && d < bd && d > 2.5 && facing(o, s) < 0.1 && w.los(s.x, s.y, o.x, o.y)) { bd = d; best = o; } }
      if (!best) return false;
      begin(w, s, b, best.id, 15); return true;
    }
    if (toteFree(w, s) < 1) return false;
    let best: Cart | null = null, bs = 0;
    for (const t of w.carts) {
      if (t.owner < 0 || t.owner === s.id || t.driver >= 0 || !t.items.length || Math.hypot(t.vx, t.vy) > 0.6 || !here(w, t.x, t.y)) continue;
      const o = w.shoppers[t.owner], d = near(t, s);
      if (d > 26 || ITEMS[w.items[t.items[t.items.length - 1]].kind].bulk > toteFree(w, s) || !w.los(s.x, s.y, t.x, t.y)) continue;
      const sc = (1 + (near(o, t) < 9 ? 1.5 : 0)) / (d + 6); // (it is no fun if nobody is there to turn round)
      if (sc > bs) { bs = sc; best = t; }
    }
    if (!best) { b.mine.at = w.time + 1.5; return false; }
    begin(w, s, b, best.owner, 17, best.id); b.goal.y = s.stat.stolen; return true;
  },
  go(w, s, b, g) {
    const o = w.shoppers[g.id], cmd = s.cmd;
    if (g.t > 15) { done(b); return; }
    if (lss(w)) {
      if (!alive(o) || s.state !== 'foot' || o.downT > 0) { done(b); return; }
      const d = near(o, s);
      if (d > 2.4) { // round the back, at a walk
        const a = o.aimYaw + Math.PI, x = o.x + Math.cos(a) * 1.5, y = o.y + Math.sin(a) * 1.5;
        if (facing(o, s) > 0.55 && d < 8 && g.step === 0) { g.step = 1; }
        if (g.step === 1 && g.t > 5) { b.goal = G('fight', o.id); return; }
        goTo(w, s, b, w.nav.blocked(x, y, false) ? o.x : x, w.nav.blocked(x, y, false) ? o.y : y, 0.4, d > 7); return;
      }
      if (g.x === 0) { g.x = 1; b.chargeHold = T.chargeMin + 0.2; } // the first one is a big one
      fight(w, s, b, o); if (w.time - s.lastHurt < 0.3) b.goal = G('fight', o.id); return;
    }
    const t = w.carts[g.x];
    if (t.driver >= 0 || !t.items.length || s.stat.stolen - g.y >= 3 || toteFree(w, s) < ITEMS[w.items[t.items[t.items.length - 1]].kind].bulk) {
      // away again before anybody counts
      const took = s.stat.stolen > g.y; done(b);
      if (took) { const p = quietPoint(w, s, o, false); b.goal = G('roam', -1, p.x, p.y); }
      return;
    }
    const d = near(t, s);
    if (s.state === 'cart') { if (d < 10 || g.t > 7) park(w, s, b); else goTo(w, s, b, t.x, t.y, 8); return; }
    // looked at: nothing to see here
    if (alive(o) && near(o, s) < 8 && facing(o, s) > 0.6 && w.los(o.x, o.y, s.x, s.y) && g.step < 200 && d > 1.4) { g.step++; cmd.aimYaw = toward(s, o) + Math.PI * 0.6; cmd.mx = cmd.my = 0; return; }
    const f: Focus = { kind: 'side', id: t.id };
    if (inReach(w, s, f)) { cmd.aimYaw = toward(s, t); hold(s, f); return; }
    if (!goTo(w, s, b, t.x, t.y, 1.3, d > 8) && !b.pathOk && g.t > 2) done(b);
  },
};

// ---------- Tavi: zoning ----------
const toll: Move = {
  want(w, s, b) {
    if (!fit(s, 45) || left(w) < 34) return false;
    const c = myCart(w, s), tub = kits(w, s, 'bricks', c).length > 0;
    if (!tub) return (lss(w) || !!c) && w.pieceCount(s.id) < T.maxPieces && fetchTub(w, s, b, 40);
    if (w.pieceCount(s.id) >= T.maxPieces) return false;
    // the busiest doorway hereabouts, and the side of it we are on
    let bs = 0, bx = 0, by = 0, bi = -1;
    for (const d of w.map.doors) {
      if (d.court || d.id === b.mine.gate || w.closed[d.a] || w.closed[d.b] || w.warn[d.a] >= 0 || w.warn[d.b] >= 0) continue;
      const r = Math.hypot(d.cx - s.x, d.cy - s.y);
      if (r > 24) continue;
      const sg = d.axis === 0 ? (s.x < d.cx ? -1 : 1) : (s.y < d.cy ? -1 : 1), x = d.axis === 0 ? d.cx + sg * 2.75 : d.cx, y = d.axis === 0 ? d.cy : d.cy + sg * 2.75;
      let n = 0; for (const o of w.shoppers) if (o !== s && alive(o) && Math.hypot(o.x - d.cx, o.y - d.cy) < 18) n++;
      const sc = (1 + n) / (r + 9);
      if (sc > bs) { bs = sc; bx = x; by = y; bi = d.id; }
    }
    if (bi < 0) { b.mine.at = w.time + 3; return false; }
    begin(w, s, b, bi, 44, bx, by); return true;
  },
  go(w, s, b, g) {
    const d = w.map.doors[g.id], c = myCart(w, s), cmd = s.cmd, horiz = d.axis === 1;
    // (after that they shop for a while like anybody else, and the next gate is another one)
    if (g.t > 46 || w.closed[s.dept] || s.comp < 24) { if (s.preview) cmd.actions.push({ a: 'cancel' }); b.mine.gate = g.id; b.mine.at = w.time + 28; done(b); return; }
    if (g.step === 0) {
      if (s.state === 'cart') { // the cart waits on our side of the gate
        const ix = horiz ? g.x : g.x + Math.sign(g.x - d.cx) * 3.4, iy = horiz ? g.y + Math.sign(g.y - d.cy) * 3.4 : g.y;
        if (near(c!, { x: ix, y: iy }) < 1.4 || goTo(w, s, b, ix, iy, 1.2) || g.t > 12 || (!b.pathOk && g.t > 2)) park(w, s, b);
        return;
      }
      if (near(s, g) > 1.1 && g.t < 20 && !goTo(w, s, b, g.x + (horiz ? 0 : Math.sign(g.x - d.cx) * 1), g.y + (horiz ? Math.sign(g.y - d.cy) * 1 : 0), 0.8)) { if (!b.pathOk && g.t > 3) done(b); return; }
      g.step = 1; b.built = w.time; g.n = 0;
    }
    if (g.step <= 2) {
      const off = (g.step === 1 ? 1 : -1) * 2.75, x = g.x + (horiz ? off : 0), y = g.y + (horiz ? 0 : off);
      const r = w.pieceCount(s.id) >= T.maxPieces ? 'fail' : putWall(w, s, b, g, x, y, horiz ? 0 : 1, 0.7);
      if (r === 'busy' && w.time - b.built < 9) return;
      if (s.preview) cmd.actions.push({ a: 'cancel' });
      if (r === 'done' && g.t < 24) g.t = 24; // (rent is due from now)
      g.step = kits(w, s, 'bricks', null).length || (c && near(c, s) < 2.6 && kits(w, s, 'bricks', c).length) ? g.step + 1 : 3; b.built = w.time; g.n = 0; return;
    }
    // in the gap, with a hand out: whoever is carrying something pays, one at a time
    let o: Shopper | null = null, bd = 3.6;
    for (const p of w.shoppers) { const q = near(p, g); if (fair(w, s, p) && p.downT <= 0 && q < bd && w.los(s.x, s.y, p.x, p.y)) { bd = q; o = p; } }
    if (o) { fight(w, s, b, o); return; }
    if (near(s, g) > 0.7) { goTo(w, s, b, g.x, g.y, 0.4, false); return; }
    cmd.aimYaw = horiz ? (g.y > d.cy ? -Math.PI / 2 : Math.PI / 2) : (g.x > d.cx ? Math.PI : 0);
  },
};

// ---------- Lux: torch time ----------
const torch: Move = {
  want(w, s, b) {
    const seg = w.ms.seg, m = b.mine;
    if (!seg || seg.kind !== 'lights' || seg.phase !== 'live' || seg.n === m.seg) return false;
    m.seg = seg.n; m.hot = w.time + seg.len - seg.t; b.segN = seg.n; b.segIn = true;
    b.aggr = 1; b.snatchAt = b.scrapAt = b.stealAt = 0;
    told(w, s, b, -1, 1); return false; // (the segment itself takes it from here)
  },
};

// ---------- Nell: return to sender ----------
const back: Move = {
  want(w, s, b) {
    if (b.hurtBy < 0 || w.time - b.hurtT > 26 || !fit(s, 22) || b.hurtT <= b.mine.robAt) return false; // (robAt: the last one answered)
    const o = w.shoppers[b.hurtBy];
    if (!alive(o) || !here(w, o.x, o.y)) return false;
    const armed = s.gadget && (s.gadget.kind === 'balls' || s.gadget.kind === 'gunk' || s.gadget.kind === 'blaster');
    if (!armed) {
      if (s.gadget || w.time < b.mine.shopAt) return false;
      b.mine.shopAt = w.time + 8;
      const st = w.stands.find(q => q.drop >= 0 && (q.kind === 'balls' || q.kind === 'gunk' || q.kind === 'blaster') && !w.closed[q.dept] && near(q, s) < 30);
      if (st) { b.goal = G('stand', st.id); return true; }
      const bay = kitBay(w, s, k => { const q = ITEMS[k.kind].gadget; return q === 'balls' || q === 'gunk'; }, 34);
      if (!bay || toteFree(w, s) < ITEMS[bay.kind].bulk) return false;
      b.goal = G('gear', bay.id); return true;
    }
    if (o.protect > 0 || near(o, s) > 30) return false;
    b.mine.robAt = w.time; begin(w, s, b, o.id, 5); b.goal.x = o.lastHurt; return true;
  },
  go(w, s, b, g) {
    const o = w.shoppers[g.id];
    if (s.state === 'cart') { park(w, s, b); return; }
    if (!alive(o) || !s.gadget || g.t > 8 || (o.lastHurt > g.x && o.lastAttacker === s.id)) { done(b); return; } // delivered
    if (s.hands) { s.cmd.actions.push({ a: 'hands', v: false }); return; }
    fight(w, s, b, o);
  },
};

// ---------- Gus: mowing the lawn ----------
const AISLE = [6, 42, 78];
const mow: Move = {
  want(w, s, b) {
    if (!fit(s, 42) || left(w) < 22) return false;
    let best = -1, bd = lss(w) ? 40 : 58;
    for (const r of w.rides) { const d = near(r, s); if (r.driver < 0 && d < bd && here(w, r.x, r.y)) { bd = d; best = r.id; } }
    if (best < 0) { b.mine.at = w.time + 3; return false; }
    b.goal = G('move', best); b.mine.at = w.time + 50; return true; // (it is called when the engine is running)
  },
  go(w, s, b, g) {
    const cmd = s.cmd;
    if (s.state === 'cart') { park(w, s, b); return; }
    if (s.state === 'foot') {
      const r = w.rides[g.id];
      if (g.step > 0 || r.driver >= 0 || g.t > 22) { done(b); return; }
      const f: Focus = { kind: 'ride', id: r.id };
      if (inReach(w, s, f)) { tap(s, b, f); return; }
      if (!goTo(w, s, b, r.x, r.y, 1.2) && !b.pathOk && g.t > 2) done(b);
      return;
    }
    const r = w.rides[s.rideId];
    if (g.step === 0) {
      // the nearest of the store's long aisles that is open from end to end
      let bs = 1e9;
      for (let k = 0; k < 6; k++) {
        const along = k < 3, at = AISLE[k % 3], off = Math.abs((along ? r.y : r.x) - at);
        let shut = 0; for (let e = 0; e < 3; e++) { const q = AISLE[e]; if (!here(w, along ? q : at, along ? at : q)) shut++; }
        const sc = off + shut * 30 + (at === 42 ? 14 : 0);
        if (sc < bs) { bs = sc; g.x = k; }
      }
      g.y = (g.x < 3 ? r.x : r.y) < 42 ? 0 : 1; g.step = 1; g.t = 0; b.built = 0;
      told(w, s, b, -1, 78);
    }
    if (g.t > 21 || s.comp < 34 || s.gunkT > 0 && g.t > 4) { cmd.release = true; return; }
    if (s.speed < 1) { if ((b.built += dt) > 2.4) { cmd.release = true; return; } } else b.built = 0;
    b.ram = true;
    // anybody in the long grass
    for (const o of w.shoppers) {
      if (o === s || (o.state !== 'foot' && o.state !== 'cart') || o.protect > 0 || o.downT > 0 || o.impactImm > 0) continue;
      const d = near(o, r);
      if (d > 9 || d < 1 || Math.abs(angleDiff(Math.atan2(o.y - r.y, o.x - r.x), r.yaw)) > 0.45 || !w.los(r.x, r.y, o.x, o.y)) continue;
      goTo(w, s, b, o.x + o.vx * 0.25, o.y + o.vy * 0.25, 0.3); return;
    }
    const along = g.x < 3, at = AISLE[g.x % 3], end = g.y ? 9 : 75;
    const x = along ? end : at, y = along ? at : end;
    if (Math.abs((along ? r.x : r.y) - end) < 4 || !here(w, x, y) || goTo(w, s, b, x, y, 3) || (!b.pathOk && g.t > 3)) g.y = g.y ? 0 : 1;
  },
};

// ---------- Faye: mint condition ----------
const mint: Move = {
  want(w, s, b) {
    if (lss(w)) {
      // a corner with nothing behind it, and anybody who comes into it
      const o = s.state === 'foot' && fit(s, 40) ? nearestEnemy(w, s, 4) : null;
      if (!o || !fair(w, s, o) || o.state !== 'foot') return false;
      begin(w, s, b, o.id, 12, s.x, s.y); return true;
    }
    const c = myCart(w, s);
    if (!c || c.items.length < 10 || s.gold) return false;
    // somebody is looking at them
    if (s.state === 'foot' ? near(c, s) < 7 : s.comp > 30) for (const o of w.shoppers) {
      if (!fair(w, s, o) || o.downT > 0 || o.state === 'ride' || near(o, c) > 3.4 || !w.los(c.x, c.y, o.x, o.y)) continue;
      if (s.state === 'cart' && o.state === 'cart') continue;
      begin(w, s, b, o.id, 9); return true;
    }
    return false;
  },
  go(w, s, b, g) {
    const o = w.shoppers[g.id], c = myCart(w, s), home = lss(w) || !c ? g : c;
    if (!alive(o) || o.downT > 0 || o.protect > 0 || g.t > 8 || near(o, home) > 5.5) { done(b); if (!lss(w) && s.state === 'foot') b.goal = G('toCart'); return; }
    if (s.state === 'cart') { if (near(o, s) < 2.6) s.cmd.release = true; else b.goal = G('guard'); return; }
    fight(w, s, b, o);
  },
};
/** Faye does not leave ten boxes for anything */
export const stays = (w: World, s: Shopper) => { const c = myCart(w, s); return temper(s.id).move === 'mint' && w.mode === 'toyrun' && !!c && c.items.length >= 10; };

const MOVES: Record<MoveKind, Move> = { orders, freeze, pen, list, send, first, rewind, trade, initials, behind, toll, torch, return: back, mow, mint };

/** asked every time they think, before anything ordinary. True: they have made up their mind. */
export function ownMove(w: World, s: Shopper, b: Brain): boolean {
  const k = temper(s.id).move;
  if (!k || b.persona === 'dummy' || b.ref) return false;
  if (b.goal.k === 'move') return true; // (go decides when it is over)
  if (b.mine.hot > 0 && w.time > b.mine.hot) { b.mine.hot = -1; b.aggr = temper(s.id).aggr; } // the lights are back on
  if (w.time < b.mine.at && k !== 'torch') return false;
  if (w.mode === 'lss' && w.time < 6) return false;
  return MOVES[k].want(w, s, b);
}
export function doMove(w: World, s: Shopper, b: Brain) {
  const m = MOVES[temper(s.id).move as MoveKind];
  if (m?.go) m.go(w, s, b, b.goal); else done(b);
}
/** somebody helped themselves to what is s's */
export function robbed(w: World, s: Shopper, by: number, n: number) {
  const b = s.brain as Brain | null;
  if (!b || by === s.id || by < 0) return;
  if (b.mine.robBy !== by || w.time - b.mine.robAt > 20) b.mine.robN = 0;
  b.mine.robBy = by; b.mine.robN += n; if (temper(s.id).move === 'rewind') b.mine.robAt = w.time;
}

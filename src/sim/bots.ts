// AI contestants. They play through the same command interface a human does:
// every grab, shove, retag and build is validated by the simulation exactly as a player's would be.
import { T, TICK, ITEMS, DEPT, PIECES } from './defs';
import type { World } from './world';
import { Shopper, Cart, Focus, Loc, Cmd } from './state';
import { Bay, deptAt, deptCenter } from './map';
import { angleDiff, clamp } from './util';
import { inReach, toteFree, cartFree, binFree, handlePos, placeCheck, gripCart } from './interact';
import { CART_HANDLE } from './cart';
import { releaseHandle } from './shopper';

const dt = TICK;

type GoalKind = 'none' | 'shop' | 'toCart' | 'getCart' | 'steal' | 'snatch' | 'fight' | 'defend' | 'pickup' | 'gear' | 'evac' | 'roam' | 'guard' | 'bin' | 'stock' | 'wait';
interface Goal { k: GoalKind; id: number; x: number; y: number; t: number; step: number; }

interface Brain {
  persona: 'sweeper' | 'raider' | 'builder' | 'brawler' | 'dummy';
  aggr: number; greed: number; skill: number;
  goal: Goal;
  thinkT: number;
  path: number[]; pi: number; pathT: number; destX: number; destY: number; pathCart: boolean; pathOk: boolean;
  stuckT: number; lastX: number; lastY: number; stuckN: number; reverseT: number; jitterT: number; jx: number; jy: number;
  tapT: number; holdFocus: Focus | null;
  wantGear: boolean; gearTried: number;
  hurtBy: number; hurtT: number;
  strafe: number; strafeT: number;
  reactT: number;
  binTried: number;
  stole: boolean;
  lastSeen: number;
  aimX: number; aimY: number;
  avoid: number;
}

const hp = { x: 0, y: 0 };
const G = (k: GoalKind, id = -1, x = 0, y = 0): Goal => ({ k, id, x, y, t: 0, step: 0 });

export function initBot(w: World, s: Shopper) {
  const r = w.rng;
  const roll = r.next();
  const persona: Brain['persona'] = w.mode === 'practice' ? 'dummy' : w.mode === 'lss' ? (roll < 0.5 ? 'brawler' : roll < 0.8 ? 'raider' : 'builder') : roll < 0.34 ? 'sweeper' : roll < 0.62 ? 'raider' : roll < 0.82 ? 'builder' : 'brawler';
  const b: Brain = {
    persona,
    aggr: persona === 'brawler' ? r.range(0.7, 1) : persona === 'raider' ? r.range(0.5, 0.85) : r.range(0.1, 0.45),
    greed: r.range(0.4, 1), skill: clamp(w.opts.skill + r.range(-0.15, 0.15), 0.05, 1),
    goal: G('none'), thinkT: r.range(0, 0.4),
    path: [], pi: 0, pathT: 0, destX: 0, destY: 0, pathCart: false, pathOk: false,
    stuckT: 0, lastX: s.x, lastY: s.y, stuckN: 0, reverseT: 0, jitterT: 0, jx: 0, jy: 0,
    tapT: 0, holdFocus: null,
    wantGear: persona === 'brawler' ? r.chance(0.95) : persona === 'raider' ? r.chance(0.7) : r.chance(w.mode === 'lss' ? 0.9 : 0.25), gearTried: 0,
    hurtBy: -1, hurtT: -99, strafe: r.chance(0.5) ? 1 : -1, strafeT: 0, reactT: 0, binTried: 0, stole: false, lastSeen: -99, aimX: s.x, aimY: s.y, avoid: -1,
  };
  s.brain = b;
}

// ---------- perception ----------
function sees(w: World, s: Shopper, x: number, y: number, range = 26): boolean {
  const d = Math.hypot(x - s.x, y - s.y);
  if (d < 6) return true;
  if (d > range) return false;
  return w.los(s.x, s.y, x, y);
}
function myCart(w: World, s: Shopper): Cart | null { return s.cartId >= 0 ? w.carts[s.cartId] : null; }

// ---------- navigation ----------
function plan(w: World, s: Shopper, b: Brain, x: number, y: number, cart: boolean) {
  const ox = cart ? w.carts[s.cartId].x : s.x, oy = cart ? w.carts[s.cartId].y : s.y;
  b.pathOk = w.nav.findPath(ox, oy, x, y, cart, w.closed, b.path);
  b.pi = 0; b.pathT = 0.9 + w.rng.next() * 0.5; b.destX = x; b.destY = y; b.pathCart = cart;
}

// Head for (x,y). Returns true once within arriveR.
function goTo(w: World, s: Shopper, b: Brain, x: number, y: number, arriveR: number, run = true): boolean {
  const cmd = s.cmd;
  const driving = s.state === 'cart' || s.state === 'ride';
  const px = s.state === 'cart' ? w.carts[s.cartId].x : s.x, py = s.state === 'cart' ? w.carts[s.cartId].y : s.y;
  const dFinal = Math.hypot(x - px, y - py);
  if (dFinal <= arriveR) { if (driving) { cmd.throttle = 0; cmd.dodge = true; } return true; }
  b.pathT -= dt;
  if (b.pathT <= 0 || Math.hypot(b.destX - x, b.destY - y) > 1.2 || b.pathCart !== (s.state === 'cart')) plan(w, s, b, x, y, s.state === 'cart');
  let tx = x, ty = y, last = true;
  if (b.pathOk && b.path.length) {
    const reach = driving ? 1.5 : 0.6;
    while (b.pi < b.path.length - 2 && Math.hypot(b.path[b.pi] - px, b.path[b.pi + 1] - py) < reach) b.pi += 2;
    tx = b.path[b.pi]; ty = b.path[b.pi + 1];
    last = b.pi >= b.path.length - 2;
  }
  const d = Math.hypot(tx - px, ty - py);

  // stuck handling
  b.stuckT += dt;
  if (b.stuckT > 0.8) {
    const moved = Math.hypot(px - b.lastX, py - b.lastY);
    b.lastX = px; b.lastY = py; b.stuckT = 0;
    if (moved < (driving ? 0.35 : 0.5)) {
      b.stuckN++;
      if (driving) b.reverseT = 0.7 + w.rng.next() * 0.4;
      else { b.jitterT = 0.45; const a = w.rng.range(0, 6.28); b.jx = Math.cos(a); b.jy = Math.sin(a); }
      b.pathT = 0;
      if (b.stuckN >= 4 && s.state === 'cart') { releaseHandle(w, s, false); b.stuckN = 0; b.goal = G('toCart'); }
    } else b.stuckN = Math.max(0, b.stuckN - 1);
  }

  if (s.state === 'cart' || s.state === 'ride') {
    const yaw = s.state === 'cart' ? w.carts[s.cartId].yaw : w.rides[s.rideId].yaw;
    const sp = s.speed;
    const diff = angleDiff(Math.atan2(ty - py, tx - px), yaw);
    cmd.aimYaw = yaw;
    if (b.reverseT > 0) { b.reverseT -= dt; cmd.throttle = -1; cmd.steer = diff > 0 ? -0.9 : 0.9; return false; }
    cmd.steer = clamp(diff * 2.4, -1, 1);
    const ad = Math.abs(diff);
    cmd.throttle = ad > 1.5 ? 0.12 : ad > 0.8 ? 0.4 : ad > 0.35 ? 0.75 : 1;
    // slow for the corner at the next waypoint
    let turn = 0;
    if (!last) turn = Math.abs(angleDiff(Math.atan2(b.path[b.pi + 3] - ty, b.path[b.pi + 2] - tx), Math.atan2(ty - py, tx - px)));
    const cornerV = last ? 1.5 : turn > 1.1 ? 3 : turn > 0.5 ? 4.6 : 20;
    if (sp > cornerV && d < (sp * sp - cornerV * cornerV) / 14 + 0.8) { cmd.throttle = 0; cmd.dodge = sp > cornerV + 1.5; }
    cmd.sprint = run && ad < 0.14 && d > 8 && s.stun <= 0;
    if (last && dFinal < 2.2) cmd.throttle = Math.min(cmd.throttle, 0.3);
    // do not plough into shoppers standing dead ahead unless feeling aggressive
    return false;
  }
  let mx = (tx - px) / (d || 1), my = (ty - py) / (d || 1);
  if (b.jitterT > 0) { b.jitterT -= dt; mx = mx * 0.3 + b.jx; my = my * 0.3 + b.jy; }
  // sidestep bodies in the way
  for (const o of w.shoppers) {
    if (o === s || o.state === 'ko' || o.state === 'out') continue;
    const ox = o.x - s.x, oy = o.y - s.y, od = Math.hypot(ox, oy);
    if (od > 1.3 || od < 0.01 || ox * mx + oy * my < 0) continue;
    const side = ox * -my + oy * mx > 0 ? -1 : 1;
    mx += -my * side * 0.7; my += mx * side * 0.7;
  }
  const m = Math.hypot(mx, my) || 1;
  cmd.mx = mx / m; cmd.my = my / m;
  cmd.sprint = run && dFinal > 4;
  cmd.aimYaw = Math.atan2(my, mx);
  return false;
}

function hold(s: Shopper, f: Focus) { s.cmd.target = f; s.cmd.interact = true; }
// press E for a couple of ticks, then let go
function tap(s: Shopper, b: Brain, f: Focus) {
  b.tapT += dt;
  s.cmd.target = f;
  s.cmd.interact = b.tapT < 0.05 || (b.tapT > 0.3 && b.tapT < 0.35);
  if (b.tapT > 0.6) b.tapT = 0;
}

// ---------- choosing ----------
function bestBay(w: World, s: Shopper, b: Brain, smallOnly: boolean, maxDist = 999): Bay | null {
  const c = myCart(w, s);
  const viaCart = s.state === 'cart' || (!!c && cartFree(w, c) > 0 && Math.hypot(c.x - s.x, c.y - s.y) < 30);
  const free = viaCart && c ? cartFree(w, c) : toteFree(w, s);
  if (free <= 0) return null;
  const px = s.x, py = s.y;
  let best: Bay | null = null, bs = 0;
  for (const bay of w.map.bays) {
    const n = bay.items.length;
    if (!n || w.closed[bay.dept] || (w.warn[bay.dept] >= 0 && w.warn[bay.dept] < 20)) continue;
    const def = ITEMS[bay.kind];
    if (def.bulk > free || (smallOnly && def.bulk > 1)) continue;
    if (bay.z > 1.5) continue; // display-bridge pedestals: leave to humans
    const d = Math.hypot(bay.x - px, bay.y - py);
    if (d > maxDist) continue;
    const take = Math.min(n, Math.floor(free / def.bulk));
    let sc = (take / Math.pow(def.bulk, 0.8)) / (d + 7);
    if (def.bulk === 1) sc *= 1.6;
    // crowded shelves are worth less
    if (bay.id === b.avoid) continue;
    if (viaCart && !bay.cartOk && def.bulk > toteFree(w, s)) continue;
    for (const o of w.shoppers) {
      if (o === s || o.state === 'out') continue;
      if (Math.abs(o.x - bay.x) < 3 && Math.abs(o.y - bay.y) < 3) sc *= 0.55;
      // someone already heading there will have emptied it
      const og = o.brain ? (o.brain as Brain).goal : null;
      if (og && og.k === 'shop' && og.id === bay.id) sc *= n <= 3 ? 0.2 : 0.5;
    }
    sc *= 0.85 + ((bay.id * 7 + s.id * 13) % 10) * 0.03;
    if (sc > bs) { bs = sc; best = bay; }
  }
  return best;
}

function gadgetBay(w: World, s: Shopper): Bay | null {
  let best: Bay | null = null, bd = 1e9;
  for (const bay of w.map.bays) {
    if (!bay.items.length || !ITEMS[bay.kind].gadget || w.closed[bay.dept] || bay.z > 1.5) continue;
    if (w.warn[bay.dept] >= 0) continue;
    const d = Math.hypot(bay.x - s.x, bay.y - s.y);
    if (d < bd) { bd = d; best = bay; }
  }
  return best;
}

function stealTarget(w: World, s: Shopper, b: Brain): Cart | null {
  const mine = myCart(w, s);
  const have = mine ? mine.items.length : -2;
  let best: Cart | null = null, bs = 0;
  for (const c of w.carts) {
    if (c.owner === s.id || c.driver >= 0 || (c.thief >= 0 && c.thief !== s.id)) continue;
    if (w.closed[deptAt(c.x, c.y)]) continue;
    const gain = c.items.length - have;
    const need = c.owner < 0 ? 1 : 3 - b.aggr * 1.5;
    if (gain < need) continue;
    const d = Math.hypot(c.x - s.x, c.y - s.y);
    if (!sees(w, s, c.x, c.y, 24)) continue;
    // a watched cart is a risk
    let guard = 1;
    if (c.owner >= 0) { const o = w.shoppers[c.owner]; if (o.state !== 'ko' && o.state !== 'out' && Math.hypot(o.x - c.x, o.y - c.y) < 5) guard = b.aggr > 0.6 ? 0.7 : 0.2; }
    const sc = (gain * guard) / (d + 6);
    if (sc > bs) { bs = sc; best = c; }
  }
  return best;
}

function nearestEnemy(w: World, s: Shopper, range: number): Shopper | null {
  let best: Shopper | null = null, bd = range;
  for (const o of w.shoppers) {
    if (o === s || o.state === 'ko' || o.state === 'out' || o.protect > 0) continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d < bd && sees(w, s, o.x, o.y, range)) { bd = d; best = o; }
  }
  return best;
}

function safePoint(w: World, s: Shopper): { x: number; y: number } {
  // every department always has an outward route toward the Court
  if (w.carpetR !== Infinity) return { x: 42 + ((s.id % 5) - 2) * 0.8, y: 42 + ((s.id % 3) - 1) * 0.8 };
  const d = s.dept;
  const r = (d / 3) | 0, c = d % 3;
  const corner = (r !== 1 && c !== 1);
  if (corner) {
    // leave through the paired side if it is still open and not about to close, otherwise the other neighbour
    const opts = [r * 3 + 1, 3 + c];
    for (const o of opts) if (!w.closed[o] && w.warn[o] < 0) { const p = w.map.recovery[o]; return { x: p.x, y: p.y }; }
  }
  const a = (s.id * 2.399) % 6.283;
  return { x: 42 + Math.cos(a) * 7, y: 42 + Math.sin(a) * 7 };
}

function fleePoint(w: World, s: Shopper, e: Shopper): { x: number; y: number } {
  let best = w.map.recovery[4], bs = -1e9;
  for (let d = 0; d < 9; d++) {
    if (w.closed[d] || (w.warn[d] >= 0 && w.warn[d] < 40)) continue;
    const p = w.map.recovery[d];
    const sc = Math.hypot(p.x - e.x, p.y - e.y) - Math.hypot(p.x - s.x, p.y - s.y) * 0.8;
    if (sc > bs) { bs = sc; best = p; }
  }
  return best;
}

function decide(w: World, s: Shopper, b: Brain) {
  const g = b.goal;
  const c = myCart(w, s);
  const time = w.time;
  const lss = w.mode === 'lss';

  // --- closing time overrides everything ---
  const danger = w.closed[s.dept] || (w.warn[s.dept] >= 0 && w.warn[s.dept] < 24) || (w.carpetR !== Infinity && Math.hypot(s.x - 42, s.y - 42) > Math.max(1.5, w.carpetR - 1.5));
  if (danger) { if (g.k !== 'evac') { const p = safePoint(w, s); b.goal = G('evac', -1, p.x, p.y); } return; }
  if (g.k === 'evac') b.goal = G('none');

  // --- someone is at my cart ---
  if (c && c.driver !== s.id && s.state === 'foot' && g.k !== 'defend') {
    const d = Math.hypot(c.x - s.x, c.y - s.y);
    if (c.thief >= 0 && d < 28) { b.goal = G('defend', c.thief); return; }
  }
  // --- fight back ---
  if (time - b.hurtT < 1.2 && b.hurtBy >= 0 && g.k !== 'fight' && g.k !== 'defend') {
    const o = w.shoppers[b.hurtBy];
    const armed = !!s.gadget;
    const mine = (armed ? 1.7 : 1) * s.comp, theirs = (o.gadget ? 1.7 : 1) * o.comp;
    const willing = lss ? mine >= theirs * 0.8 || Math.hypot(o.x - s.x, o.y - s.y) < 2.5 : (armed && b.aggr > 0.3) || b.aggr > 0.65;
    if (o.state !== 'ko' && o.state !== 'out' && willing && (s.state !== 'cart' || b.aggr > 0.6)) { b.goal = G('fight', o.id); return; }
    if (lss && o.state !== 'out' && !willing && g.k !== 'roam') { const p = fleePoint(w, s, o); b.goal = G('roam', -1, p.x, p.y); return; }
  }
  if (g.k === 'fight' || g.k === 'defend') {
    const o = w.shoppers[g.id];
    const losing = lss && g.k === 'fight' && o && s.comp < 32 && o.comp > s.comp + 15 && Math.hypot(o.x - s.x, o.y - s.y) > 2.5;
    if (losing) { const p = fleePoint(w, s, o); b.goal = G('roam', -1, p.x, p.y); return; }
    const lost = !o || o.state === 'ko' || o.state === 'out' || g.t > (lss ? 14 : 7) || Math.hypot(o.x - s.x, o.y - s.y) > 30;
    if (!lost) return;
    b.goal = G('none');
  }
  if (g.k !== 'none' && g.t < 45) {
    // commitments stay unless they became pointless
    if (g.k === 'shop') { const bay = w.map.bays[g.id]; if (bay.items.length && !w.closed[bay.dept]) return; }
    else if (g.k === 'steal' || g.k === 'snatch') { const t = w.carts[g.id]; if (t.owner !== s.id && t.driver < 0 && (g.k === 'steal' || t.items.length) && g.t < 18) return; }
    else if (g.k === 'guard') { if (g.t < 6) return; }
    else if (g.k === 'wait') { if (g.t < g.x) return; }
    else return;
  }
  b.goal = G('none');
  if (b.persona === 'dummy') { b.goal = G('wait', -1, 1); return; }

  // --- no cart: get one ---
  if (!c && !lss) { b.goal = G('getCart'); return; }

  // --- gear up ---
  if (b.wantGear && !s.gadget && b.gearTried < 3 && s.state !== 'ride') {
    const bay = gadgetBay(w, s);
    if (bay && (lss || Math.hypot(bay.x - s.x, bay.y - s.y) < 22)) { b.gearTried++; b.goal = G('gear', bay.id); return; }
  }

  if (lss) {
    // gear first, pick fights you can win, back off and recover when you cannot
    const e = nearestEnemy(w, s, 20);
    const armed = !!s.gadget;
    if (e) {
      const d = Math.hypot(e.x - s.x, e.y - s.y);
      const mine = (armed ? 1.7 : 1) * s.comp, theirs = (e.gadget ? 1.7 : 1) * e.comp;
      const early = time < 50 + b.aggr * 40;
      if (d < 3.2 || (!early && mine >= theirs * (1.25 - b.aggr * 0.5) && (armed || b.aggr > 0.55))) { b.goal = G('fight', e.id); return; }
      if (d < 9 && mine < theirs) { const p = fleePoint(w, s, e); b.goal = G('roam', -1, p.x, p.y); return; }
    }
    if (!armed && b.gearTried < 6) {
      const bay = gadgetBay(w, s);
      if (bay) { b.gearTried++; b.goal = G('gear', bay.id); return; }
    }
    const open: number[] = [];
    for (let d = 0; d < 9; d++) if (!w.closed[d] && w.warn[d] < 0) open.push(d);
    // drift toward the Court as the floor shrinks; hold a quiet spot otherwise
    const d = open.length && w.rng.chance(0.7) ? open[w.rng.int(open.length)] : DEPT.court;
    const p = d === DEPT.court ? { x: 42 + w.rng.range(-10, 10), y: 42 + w.rng.range(-10, 10) } : w.map.recovery[d];
    b.goal = G('roam', -1, p.x + w.rng.range(-3, 3), p.y + w.rng.range(-3, 3));
    return;
  }

  // --- Toy Run economy ---
  const left = w.ms.duration - time;
  const cFree = c ? cartFree(w, c) : 0, tFree = toteFree(w, s);
  // loose boxes nearby are free points
  if (tFree > 0 || (s.state === 'cart' && cFree > 0)) {
    let bi = -1, bd = 9;
    for (const it of w.items) {
      if (it.loc !== Loc.Ground) continue;
      const d = Math.hypot(it.x - s.x, it.y - s.y);
      if (d < bd && ITEMS[it.kind].bulk <= (s.state === 'cart' ? cFree : tFree) && !w.closed[deptAt(it.x, it.y)]) { bd = d; bi = it.id; }
    }
    if (bi >= 0) { b.goal = G('pickup', bi); return; }
  }
  // theft
  if (left > 4 && (b.persona === 'raider' || b.persona === 'brawler' || w.rng.chance(0.35))) {
    const t = stealTarget(w, s, b);
    if (t) { b.goal = G('steal', t.id); return; }
  }
  // raiders shake drivers off a better cart; brawlers just like a scrap
  if ((b.persona === 'raider' || b.persona === 'brawler') && time - b.lastSeen > 9 && left > 6) {
    const have = c ? c.items.length : -3;
    let best: Shopper | null = null, bs = 0;
    for (const o of w.shoppers) {
      if (o === s || o.state === 'ko' || o.state === 'out' || o.protect > 0) continue;
      const d = Math.hypot(o.x - s.x, o.y - s.y);
      if (d > 20 || !sees(w, s, o.x, o.y, 20)) continue;
      let sc = 0;
      if (o.cartId >= 0 && o.state === 'cart') sc = (w.carts[o.cartId].items.length - have - 2) / (d + 5);
      else if (b.persona === 'brawler' && d < 9 && (s.gadget || b.aggr > 0.8)) sc = 0.25 / (d + 5);
      if (sc > bs) { bs = sc; best = o; }
    }
    if (best) { b.lastSeen = time; b.goal = G('fight', best.id); return; }
  }
  // the restock is announced: go if there is room for small boxes
  if (w.ms.restockIn >= 0 && w.ms.restockIn < 14 && (cFree >= 3 || tFree >= 2) && Math.hypot(s.x - 42, s.y - 42) < 46 && b.greed > 0.5) {
    const a = (s.id * 1.7) % 6.283;
    b.goal = G('wait', -1, w.ms.restockIn + 0.2, 0);
    b.goal.k = 'roam'; b.goal.x = 42 + Math.cos(a) * 5.2; b.goal.y = 42 + Math.sin(a) * 5.2;
    return;
  }
  // endgame: lock the tag by holding the handle
  if (left < 28 && c && c.items.length >= 3) {
    if (s.state !== 'cart') { b.goal = G('toCart'); return; }
    b.goal = G('guard'); return;
  }
  // builders fetch a tent kit early and set up a bin once the cart has something worth stashing
  if (b.persona === 'builder' && c && !w.binOf(s.id) && b.binTried < 3 && left > 90) {
    const tent = [...s.tote, ...c.items].find(id => w.items[id].kind === 'tent');
    if (tent !== undefined && c.items.length >= 5 && Math.hypot(c.x - s.x, c.y - s.y) < 6) { b.binTried++; b.goal = G('bin', tent); return; }
    if (tent === undefined && b.gearTried < 5 && (cFree >= 2 || tFree >= 2)) {
      let kb: Bay | null = null, kd = 48;
      for (const bay of w.map.bays) { if (bay.kind !== 'tent' || !bay.items.length || w.closed[bay.dept]) continue; const d = Math.hypot(bay.x - s.x, bay.y - s.y); if (d < kd) { kd = d; kb = bay; } }
      if (kb) { b.gearTried++; b.goal = G('gear', kb.id, 1); return; }
    }
  }
  const myBin = w.binOf(s.id);
  if (myBin && s.tote.length >= 2 && binFree(w, myBin) > 0 && Math.hypot(myBin.x - s.x, myBin.y - s.y) < 40) { b.goal = G('stock', myBin.id); return; }

  // shopping: through the cart while it has room, then top up the tote
  if (c && cFree > 0) {
    if (s.state !== 'cart' && (s.tote.length >= 3 || tFree <= 0 || Math.hypot(c.x - s.x, c.y - s.y) < 12)) { b.goal = G('toCart'); return; }
    const bay = bestBay(w, s, b, false);
    if (bay) { b.goal = G('shop', bay.id); return; }
  }
  if (tFree > 0) {
    const bay = bestBay(w, s, b, cFree <= 0 && tFree < 2, c && cFree <= 0 ? 34 : 999);
    if (bay) { b.goal = G('shop', bay.id); return; }
  }
  // full up: raiders go hunting, everyone else guards
  if (b.persona === 'raider' || b.persona === 'brawler') {
    const d = w.rng.int(9);
    const p = w.map.recovery[d];
    b.goal = G('roam', -1, p.x + w.rng.range(-3, 3), p.y + w.rng.range(-3, 3));
    return;
  }
  if (c && s.state !== 'cart') { b.goal = G('toCart'); return; }
  b.goal = G('guard');
}

// ---------- fighting ----------
function fight(w: World, s: Shopper, b: Brain, o: Shopper) {
  const cmd = s.cmd;
  if (s.state === 'cart') {
    // ram them if they are on foot and we are feeling it, otherwise let go and scrap
    if (b.aggr > 0.75 && o.state === 'foot' && Math.hypot(o.x - s.x, o.y - s.y) > 4) { goTo(w, s, b, o.x, o.y, 0.5); cmd.sprint = true; return; }
    cmd.release = true; return;
  }
  if (s.state === 'ride') { goTo(w, s, b, o.x, o.y, 0.5); return; }
  const dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy);
  const los = d < 3 || w.los(s.x, s.y, o.x, o.y);
  const g = s.gadget;
  // aim with a little human sloppiness
  const lead = g && g.kind === 'balls' ? d / T.ballSpeed : 0;
  b.aimX += ((o.x + o.vx * lead) - b.aimX) * Math.min(1, (6 + b.skill * 10) * dt);
  b.aimY += ((o.y + o.vy * lead) - b.aimY) * Math.min(1, (6 + b.skill * 10) * dt);
  const aim = Math.atan2(b.aimY - s.y, b.aimX - s.x);
  b.strafeT -= dt;
  if (b.strafeT <= 0) { b.strafeT = 0.6 + w.rng.next() * 1.2; b.strafe = -b.strafe; }
  const ux = dx / (d || 1), uy = dy / (d || 1);
  if (g && g.kind === 'blaster') {
    const want = 8;
    if (!los || d > 16) { goTo(w, s, b, o.x, o.y, 1); return; }
    cmd.mx = ux * clamp((d - want) * 0.5, -1, 1) - uy * b.strafe * 0.8; cmd.my = uy * clamp((d - want) * 0.5, -1, 1) + ux * b.strafe * 0.8;
    cmd.aimYaw = aim; cmd.brace = d > 5;
    cmd.attack = g.reload <= 0 && Math.abs(angleDiff(aim, s.yaw)) < 0.25;
    return;
  }
  if (g && g.kind === 'balls') {
    if (!los || d > 13) { goTo(w, s, b, o.x, o.y, 1); return; }
    cmd.mx = ux * clamp((d - 6.5) * 0.5, -1, 1) - uy * b.strafe * 0.7; cmd.my = uy * clamp((d - 6.5) * 0.5, -1, 1) + ux * b.strafe * 0.7;
    cmd.aimYaw = aim;
    cmd.attack = Math.abs(angleDiff(aim, s.yaw)) < 0.2;
    return;
  }
  const range = g && g.kind === 'bat' ? T.batRange - 0.25 : T.shoveRange - 0.2;
  // against a driver, come at the flank: a front shove will not shake the handle loose
  let tx = o.x, ty = o.y;
  if (o.state === 'cart' && !g) {
    const cy = w.carts[o.cartId].yaw;
    const side = (s.x - o.x) * -Math.sin(cy) + (s.y - o.y) * Math.cos(cy) > 0 ? 1 : -1;
    tx = o.x - Math.sin(cy) * side * 0.9 - Math.cos(cy) * 0.3; ty = o.y + Math.cos(cy) * side * 0.9 - Math.sin(cy) * 0.3;
  }
  if (d > range) {
    if (los && d < 5) { const m = Math.hypot(tx - s.x, ty - s.y) || 1; cmd.mx = (tx - s.x) / m; cmd.my = (ty - s.y) / m; cmd.sprint = true; }
    else goTo(w, s, b, tx, ty, 0.8);
    cmd.aimYaw = Math.atan2(dy, dx);
  } else {
    cmd.mx = -uy * b.strafe * 0.5; cmd.my = ux * b.strafe * 0.5;
    cmd.aimYaw = Math.atan2(dy, dx);
    cmd.attack = Math.abs(angleDiff(cmd.aimYaw, s.yaw)) < 0.5 || d < 1;
  }
  // reactions: sidestep a bat wind-up, brace against a shove
  if (o.atkT > 0 && d < 2.4 && s.state === 'foot') {
    b.reactT += dt;
    if (b.reactT > 0.3 - b.skill * 0.22) {
      if (o.atkKind === 'bat' && s.dodgeCd <= 0 && w.rng.chance(0.5 + b.skill * 0.4)) { cmd.dodge = true; cmd.mx = -ux; cmd.my = -uy; }
      else if (!g && o.atkKind === 'shove') { cmd.brace = true; cmd.attack = false; cmd.aimYaw = Math.atan2(dy, dx); }
    }
  } else b.reactT = 0;
}

// ---------- acting ----------
function execute(w: World, s: Shopper, b: Brain) {
  const cmd = s.cmd;
  const g = b.goal;
  g.t += dt;
  const c = myCart(w, s);
  switch (g.k) {
    case 'none': case 'wait': return;
    case 'evac': {
      // bring the cart only if already holding it
      if (goTo(w, s, b, g.x, g.y, 2.2)) b.goal = G('none');
      return;
    }
    case 'roam': {
      if (goTo(w, s, b, g.x, g.y, 2.5) || g.t > 25) b.goal = G('none');
      return;
    }
    case 'guard': {
      if (s.state !== 'cart') { b.goal = G('toCart'); return; }
      // keep rolling so nobody gets a clean side shove
      if (g.step === 0) { const p = w.map.recovery[s.dept]; g.x = p.x + w.rng.range(-6, 6); g.y = p.y + w.rng.range(-6, 6); g.step = 1; }
      if (goTo(w, s, b, g.x, g.y, 2, false)) g.step = 0;
      cmd.sprint = false;
      return;
    }
    case 'shop': case 'gear': {
      const bay = w.map.bays[g.id];
      const f: Focus = { kind: 'bay', id: bay.id };
      const def = ITEMS[bay.kind];
      if (g.k === 'gear' && g.step >= 1) {
        // open the box we just took
        if (s.state === 'cart') { cmd.release = true; return; }
        if (s.gadget) { b.goal = G('none'); return; }
        const id = [...s.tote, ...(c && Math.hypot(c.x - s.x, c.y - s.y) < 2 ? c.items : [])].find(i => ITEMS[w.items[i].kind].gadget);
        if (id === undefined) { b.goal = G('none'); return; }
        if (!s.act) cmd.actions.push({ a: 'open', item: id });
        return;
      }
      if (!bay.items.length) { b.goal = G('none'); return; }
      let viaCart = s.state === 'cart';
      // cart is full but the tote has room: let go and carry it by hand
      if (viaCart && cartFree(w, c!) < def.bulk && toteFree(w, s) >= def.bulk && Math.hypot(bay.x - s.x, bay.y - s.y) < 36) { cmd.release = true; return; }
      const free = viaCart ? cartFree(w, c!) : toteFree(w, s);
      if (free < def.bulk) {
        if (g.k === 'gear' && !viaCart && s.tote.length) { cmd.actions.push({ a: 'drop', item: s.tote[0] }); return; }
        b.goal = G('none'); return;
      }
      // a cart with room should come along; go fetch it first
      if (!viaCart && c && cartFree(w, c) >= def.bulk && g.k === 'shop' && Math.hypot(c.x - s.x, c.y - s.y) < 30 && s.state === 'foot' && toteFree(w, s) < T.toteCap) {
        b.goal = G('toCart'); return;
      }
      if (inReach(w, s, f)) {
        if (viaCart) { cmd.throttle = 0; cmd.dodge = s.speed > 0.6; cmd.aimYaw = w.carts[s.cartId].yaw; }
        else cmd.aimYaw = Math.atan2(bay.y - s.y, bay.x - s.x);
        if (g.k === 'gear') {
          tap(s, b, f);
          const got = [...s.tote, ...(viaCart ? c!.items : [])].some(i => w.items[i].kind === bay.kind);
          if (got) { b.tapT = 0; if (g.x === 1) b.goal = G('none'); else g.step = 1; }
        }
        else hold(s, f);
        return;
      }
      if (viaCart) {
        // park where a cart fits; if the shelf is out of reach from there, go the last steps on foot
        if (goTo(w, s, b, bay.px, bay.py, bay.cartOk ? 0.3 : 0.9) || (!bay.cartOk && Math.hypot(bay.px - c!.x, bay.py - c!.y) < 1.6 && s.speed < 1)) {
          if (toteFree(w, s) >= def.bulk) cmd.release = true; else { b.avoid = bay.id; b.goal = G('none'); }
        }
      } else goTo(w, s, b, bay.ax, bay.ay, 0.3);
      if (!b.pathOk || g.t > 32) { b.avoid = bay.id; b.goal = G('none'); }
      return;
    }
    case 'toCart': {
      if (!c) { b.goal = G('none'); return; }
      if (s.state === 'cart') { b.goal = G('none'); return; }
      handlePos(c, hp);
      const fH: Focus = { kind: 'handle', id: c.id };
      if (inReach(w, s, fH)) {
        cmd.aimYaw = Math.atan2(c.y - s.y, c.x - s.x);
        if (s.tote.length && cartFree(w, c) > 0 && g.step === 0) { hold(s, { kind: 'side', id: c.id }); if (!s.act && g.t > 0.5 && s.pressed) g.step = 1; return; }
        if (s.noGrip <= 0) gripCart(w, s, c);
        return;
      }
      // the handle is behind the cart; approach from there
      goTo(w, s, b, c.x + Math.cos(c.yaw) * (CART_HANDLE - 0.35), c.y + Math.sin(c.yaw) * (CART_HANDLE - 0.35), 0.35);
      if (g.t > 30) b.goal = G('none');
      return;
    }
    case 'getCart': {
      if (s.cartId >= 0) { b.goal = G('toCart'); return; }
      if (g.step === 0) {
        // prefer a neutral cart in sight, otherwise the nearest return rack
        let bc = -1, bd = 26;
        for (const o of w.carts) { if (o.owner >= 0 || o.driver >= 0 || w.closed[deptAt(o.x, o.y)]) continue; const d = Math.hypot(o.x - s.x, o.y - s.y) - o.items.length * 2; if (d < bd && sees(w, s, o.x, o.y)) { bd = d; bc = o.id; } }
        if (bc >= 0) { b.goal = G('steal', bc); return; }
        let br = 0, rd = 1e9;
        for (const sp of w.map.spawns) { const d = Math.hypot(sp.rackX - s.x, sp.rackY - s.y); if (d < rd && !w.closed[sp.dept]) { rd = d; br = sp.id; } }
        g.id = br; g.step = 1;
      }
      const sp = w.map.spawns[g.id];
      const f: Focus = { kind: 'rack', id: sp.id };
      if (inReach(w, s, f)) { cmd.aimYaw = Math.atan2(sp.rackY - s.y, sp.rackX - s.x); hold(s, f); return; }
      goTo(w, s, b, sp.rackX + Math.cos(sp.yaw) * 1.25, sp.rackY + Math.sin(sp.yaw) * 1.25, 0.4);
      return;
    }
    case 'steal': case 'snatch': {
      const t = w.carts[g.id];
      if (s.state === 'cart') { cmd.release = true; return; }
      if (s.state === 'ride') { cmd.release = true; return; }
      if (t.owner === s.id) { b.stole = true; b.goal = G('none'); return; }
      if (t.driver >= 0) { b.goal = b.aggr > 0.5 ? G('fight', t.driver) : G('none'); return; }
      const f: Focus = { kind: g.k === 'steal' ? 'handle' : 'side', id: t.id };
      if (inReach(w, s, f)) {
        cmd.aimYaw = Math.atan2(t.y - s.y, t.x - s.x);
        // deal with the owner first if they are right on top of us
        if (t.owner >= 0) { const o = w.shoppers[t.owner]; if (o.state === 'foot' && Math.hypot(o.x - s.x, o.y - s.y) < 1.6 && s.shoveCd <= 0 && !s.act) { cmd.aimYaw = Math.atan2(o.y - s.y, o.x - s.x); cmd.attack = true; return; } }
        hold(s, f);
        return;
      }
      if (g.k === 'steal') goTo(w, s, b, t.x + Math.cos(t.yaw) * (CART_HANDLE - 0.35), t.y + Math.sin(t.yaw) * (CART_HANDLE - 0.35), 0.35);
      else goTo(w, s, b, t.x, t.y, 1.3);
      return;
    }
    case 'defend': {
      if (!c) { b.goal = G('getCart'); return; }
      if (s.state === 'cart') { b.goal = G('none'); return; }
      const th = c.thief >= 0 ? w.shoppers[c.thief] : null;
      if (th && Math.hypot(th.x - s.x, th.y - s.y) < 9) { fight(w, s, b, th); return; }
      handlePos(c, hp);
      if (inReach(w, s, { kind: 'handle', id: c.id })) { if (s.noGrip <= 0) gripCart(w, s, c); return; }
      goTo(w, s, b, c.x + Math.cos(c.yaw) * (CART_HANDLE - 0.35), c.y + Math.sin(c.yaw) * (CART_HANDLE - 0.35), 0.35);
      return;
    }
    case 'fight': {
      const o = w.shoppers[g.id];
      if (!o || o.state === 'ko' || o.state === 'out') { b.goal = G('none'); return; }
      // a shaken-off driver leaves a cart for the taking
      if (o.state === 'foot' && o.noGrip > 0.4 && o.cartId >= 0 && w.mode !== 'lss' && s.state === 'foot') {
        const oc = w.carts[o.cartId];
        if (oc.items.length > (c ? c.items.length : -1) && Math.hypot(oc.x - s.x, oc.y - s.y) < 5) { b.goal = G('steal', oc.id); return; }
      }
      fight(w, s, b, o);
      return;
    }
    case 'pickup': {
      const it = w.items[g.id];
      if (it.loc !== Loc.Ground || g.t > 10) { b.goal = G('none'); return; }
      const f: Focus = { kind: 'item', id: it.id };
      if (inReach(w, s, f) && it.z < 0.7) { tap(s, b, f); cmd.dodge = s.state === 'cart' && s.speed > 1; return; }
      goTo(w, s, b, it.x, it.y, 0.9);
      return;
    }
    case 'bin': {
      // park, unfold the tent kit beside the cart, then stash the tote in it
      if (s.state === 'cart') { cmd.release = true; return; }
      if (w.binOf(s.id)) { b.goal = G('stock', w.binOf(s.id)!.id); return; }
      const it = w.items[g.id];
      if (it.loc === Loc.Gone || g.t > 12) { b.goal = G('none'); return; }
      if (!s.preview) { if (g.step > 40) { b.goal = G('none'); return; } cmd.actions.push({ a: 'build', item: it.id }); g.step++; return; }
      // sample spots around until the preview is legal
      if (!s.preview.ok && !s.act) {
        const a = (g.step * 0.9) % 6.283, r = 2.2 + (g.step % 3) * 0.7;
        cmd.buildX = s.x + Math.cos(a) * r; cmd.buildY = s.y + Math.sin(a) * r;
        if (g.step % 4 === 3) cmd.actions.push({ a: 'rot' });
        g.step++;
        if (g.step > 40) { cmd.actions.push({ a: 'cancel' }); b.goal = G('none'); }
        return;
      }
      cmd.buildX = s.preview.x; cmd.buildY = s.preview.y;
      cmd.aimYaw = Math.atan2(s.preview.y - s.y, s.preview.x - s.x);
      cmd.interact = true;
      return;
    }
    case 'stock': {
      const p = w.pieces[g.id];
      if (!p.alive || !s.tote.length || binFree(w, p) <= 0 || g.t > 25) { b.goal = G('none'); return; }
      if (s.state === 'cart') {
        // drive up close, then let go
        if (Math.hypot(p.x - s.x, p.y - s.y) < 5) cmd.release = true; else goTo(w, s, b, p.x + p.ox * 2.6, p.y + p.oy * 2.6, 1.5);
        return;
      }
      const f: Focus = { kind: 'bin', id: p.id };
      if (inReach(w, s, f)) { cmd.aimYaw = Math.atan2(p.y - s.y, p.x - s.x); hold(s, f); return; }
      const half = (p.rot % 2 ? p.x1 - p.x0 : p.y1 - p.y0) / 2;
      if (goTo(w, s, b, p.x + p.ox * (half + 0.9), p.y + p.oy * (half + 0.9), 0.45) || !b.pathOk) { if (g.t > 6) b.goal = G('none'); }
      return;
    }
  }
}

function resetCmd(c: Cmd) {
  c.mx = c.my = 0; c.throttle = c.steer = 0;
  c.sprint = c.interact = c.attack = c.brace = c.dodge = c.release = c.dismantle = false;
  c.target = null;
}

function dummy(w: World, s: Shopper, b: Brain) {
  // the practice shopper: wheels the player's cart away once the lesson calls for it
  const tut = w.ms.tut;
  const me = w.shoppers[0];
  if (!tut || tut.step !== 2) { if (s.state === 'cart' && tut && tut.step > 2) s.cmd.release = true; return; }
  if (!b.stole && tut.t > 0.6) {
    const c = me.cartId >= 0 ? w.carts[me.cartId] : null;
    if (c) {
      if (c.driver >= 0) releaseHandle(w, me, true);
      if (s.cartId >= 0) w.carts[s.cartId].owner = -1;
      me.cartId = -1; c.owner = s.id; s.cartId = c.id; c.thief = -1;
      s.x = c.x + Math.cos(c.yaw) * -1; s.y = c.y + Math.sin(c.yaw) * -1;
      gripCart(w, s, c);
      w.emit('retagDone', { a: s.id, b: c.id, n: c.items.length, k: '0' });
    }
    b.stole = true;
    return;
  }
  if (s.state === 'cart') {
    const laps = [[20, 6], [6, 8], [6, 22], [9, 6]];
    const p = laps[b.pi % laps.length];
    const saved = b.pi;
    if (goTo(w, s, b, p[0], p[1], 2, false)) b.pi = saved + 1; else b.pi = saved;
    s.cmd.throttle = Math.min(s.cmd.throttle, 0.55); s.cmd.sprint = false;
  }
}

export function botThink(w: World, s: Shopper) {
  const b = s.brain as Brain;
  const cmd = s.cmd;
  const keepAim = cmd.aimYaw;
  resetCmd(cmd);
  cmd.aimYaw = keepAim;
  if (s.state === 'ko' || s.state === 'out' || w.ms.phase !== 'play') { b.goal = G('none'); return; }
  if (s.lastHurt === w.time && s.lastAttacker >= 0) { b.hurtBy = s.lastAttacker; b.hurtT = w.time; }
  if (b.persona === 'dummy') {
    const saved = b.pi; dummy(w, s, b); if (s.state !== 'cart') b.pi = saved;
    cmd.aimX = s.x + Math.cos(cmd.aimYaw) * 2; cmd.aimY = s.y + Math.sin(cmd.aimYaw) * 2;
    return;
  }
  b.thinkT -= dt;
  if (b.thinkT <= 0 || b.goal.k === 'none') { b.thinkT = 0.22 + w.rng.next() * 0.2; decide(w, s, b); }
  execute(w, s, b);
  // snap decisions that cannot wait for the next think
  if (s.state === 'foot' && b.goal.k !== 'fight' && b.goal.k !== 'defend' && b.goal.k !== 'evac' && w.time - b.hurtT < 0.1 && b.hurtBy >= 0 && (b.aggr > 0.6 || s.gadget)) b.thinkT = 0;
  cmd.aimX = s.x + Math.cos(cmd.aimYaw) * 2; cmd.aimY = s.y + Math.sin(cmd.aimYaw) * 2;
}
export { PIECES, placeCheck };

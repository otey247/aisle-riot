// AI contestants. They play through the same command interface a human does:
// every grab, shove, retag and build is validated by the simulation exactly as a player's would be.
import { T, TICK, ITEMS, DEPT, PIECES } from './defs';
import type { World } from './world';
import { Shopper, Cart, Focus, Loc, Cmd, Piece, Stand, type TellKind, type Segment, type BigJump } from './state';
import { Bay, deptAt } from './map';
import { angleDiff, clamp, lerp } from './util';
import { inReach, toteFree, cartFree, binFree, handlePos, handleWalled, placeCheck, gripCart, isLoose, footprint } from './interact';
import { CART_HANDLE, CART_DRIVER, cartLoad } from './cart';
import { releaseHandle } from './shopper';
import { cordLive, kept, CORD_X, CORD_Y } from './segments';
import { rampSites, uphill, type RampSite } from './ramps';
import { FOOT, JUMP_DIR, LIP, RUN, alongOf, course, sideOf } from './bigjump';
import { temper, type Persona } from './temper';
import { doMove, freshMine, ownMove, stays, type Mine } from './moves';

const dt = TICK;

/** Bot skill by the difficulty setting. */
export const SKILL = [0.3, 0.62, 0.95];

type GoalKind = 'move' | 'stand' | 'run' | 'none' | 'dump' | 'clear' | 'shop' | 'toCart' | 'getCart' | 'steal' | 'snatch' | 'raid' | 'fight' | 'defend' | 'pickup' | 'gear' | 'evac' | 'roam' | 'guard' | 'bin' | 'wall' | 'stock' | 'wait' | 'ride' | 'cover' | 'show' | 'ramp' | 'jump';
// step meaning for 'fight': 0 scrap, 1 shake a driver off a cart worth taking, 2 answering an attack
export interface Goal { k: GoalKind; id: number; x: number; y: number; t: number; step: number; n: number; } // n: tries at the wall in hand, for goals that count their steps themselves

export interface Brain {
  persona: Persona;
  mine: Mine; built: number; // their own move (moves.ts), and how long the wall in hand has taken
  aggr: number; greed: number; skill: number;
  goal: Goal;
  thinkT: number;
  path: number[]; pi: number; pathT: number; destX: number; destY: number; pathCart: boolean; pathOk: boolean;
  segX: number; segY: number; planAt: number; navKey: number;
  stuckT: number; lastX: number; lastY: number; stuckN: number; reverseT: number; esc: number; wedgeN: number; wedgeAt: number; wedgeX: number; wedgeY: number; watchX: number; watchY: number; watchT: number; jitterT: number; jx: number; jy: number;
  tapT: number; holdFocus: Focus | null;
  wantGear: boolean; gearTried: number;
  hurtBy: number; hurtT: number;
  strafe: number; strafeT: number;
  reactT: number;
  binTried: number; wallTried: number;
  rampy: boolean; rampRot: number; rampTried: number; jumpAt: number; trickAt: number; // builds ramps; how many so far; when to look for one to jump next; how long into the flight to try a trick
  stole: boolean;
  lastSeen: number; hurtSeen: number; hesT: number; hesOn: boolean;
  aimX: number; aimY: number; aimErr: number; aimErrT: number;
  avoid: number;
  stealAt: number; scrapAt: number; snatchAt: number; rideAt: number; // earliest time for the next attempt
  ram: boolean; // this tick's driving is meant to hit someone
  flee: boolean; // current roam is a retreat: sprint, do not pick fights on the way
  cartBan: number; // do not walk back to the cart before this time (it was unreachable)
  upgrading: boolean; // cart has been full once: from now on only small boxes are worth the space
  ignore: number[]; // boxes this shopper threw out on purpose
  chargeHold: number; // seconds left holding the attack down for a charge or home-run swing
  tackleOk: boolean; // in the mood for a flying tackle on this approach
  baitT: number; // backing off after tipping out marbles
  tauntAt: number; // showboat at this time (-1: no)
  throwD: number; // lob distance for this tick's aim point
  reactRoll: number; // one roll per incoming move: decides whether it gets answered at all
  ramT: number; ramId: number; // an opportunist ram in progress
  flier: boolean; runSide: number; kickAt: number; // the Big Jump: here to jump it, which side of the aisle to queue on, and how far short of the ramp to kick off (99: they forget)
  segN: number; segIn: boolean; foe: number; foeT: number; // show segments: the last one weighed up, whether to join, and who is in the way right now
  grudgeAt: number; // earliest time to go looking for a rival again
  looseAt: number; backAt: number; // the same for pouncing on a loose cart, and for going after the one who took theirs
  standAt: number; ramAt: number; // earliest time to detour for a TRY ME stand, and to line somebody up with the cart
  diveBy: number; diveT: number; // the runaway cart or ball already weighed up, and when to look again
  burstAt: number; shunId: number; shunT: number; // free to keep firing at a player until then
  fists: boolean; // this scrap is bare hands, whatever is on their back
  ref?: boolean;
}

const hp = { x: 0, y: 0 };
export const G = (k: GoalKind, id = -1, x = 0, y = 0): Goal => ({ k, id, x, y, t: 0, step: 0, n: 0 });

export function initBot(w: World, s: Shopper) {
  const r = w.rng;
  const lss = w.mode === 'lss';
  // who they are is settled (temper.ts); a little give either way, so nobody is quite the same twice
  const t = temper(s.id), persona: Persona = w.mode === 'practice' ? 'dummy' : t.persona;
  const skill = clamp(w.opts.skill + t.edge + r.range(-0.06, 0.06), 0.05, 1);
  const b: Brain = {
    persona, mine: freshMine(r.range(lss ? 8 : 6, 24)), built: 0,
    aggr: clamp(t.aggr + r.range(-0.08, 0.08), 0.05, 1),
    greed: clamp(t.greed + r.range(-0.1, 0.1), 0.3, 1), skill,
    goal: G('none'), thinkT: r.range(0, 0.4),
    path: [], pi: 0, pathT: 0, destX: 0, destY: 0, pathCart: false, pathOk: false, segX: s.x, segY: s.y, planAt: -9, navKey: -1,
    stuckT: 0, lastX: s.x, lastY: s.y, stuckN: 0, reverseT: 0, esc: 0, wedgeN: 0, wedgeAt: -99, wedgeX: 0, wedgeY: 0, watchX: 0, watchY: 0, watchT: 0, jitterT: 0, jx: 0, jy: 0,
    tapT: 0, holdFocus: null,
    wantGear: r.chance(lss ? Math.max(0.6, t.gear) : t.gear), gearTried: 0,
    hurtBy: -1, hurtT: -99, strafe: r.chance(0.5) ? 1 : -1, strafeT: 0, reactT: 0, binTried: 0, wallTried: 0, stole: false, lastSeen: -99, hurtSeen: -99, hesT: 0, hesOn: false,
    aimX: s.x, aimY: s.y, aimErr: 0, aimErrT: 0, avoid: -1,
    stealAt: r.range(25, 70), scrapAt: lss ? r.range(14, 45) : r.range(30, 80), // (the warm-up is there to be used)
    snatchAt: r.range(15, 50), rideAt: r.range(40, 160),
    ram: false, flee: false, cartBan: -1, burstAt: -1, shunId: -1, shunT: 0, upgrading: false, ignore: [],
    chargeHold: 0, tackleOk: false, baitT: 0, tauntAt: -1, throwD: 2, reactRoll: 0, ramT: 0, ramId: -1,
    flier: false, runSide: 0, kickAt: 99, segN: 0, segIn: false, foe: -1, foeT: 0, grudgeAt: 0, looseAt: r.range(10, 30), backAt: 0, standAt: r.range(2, 40), ramAt: r.range(12, 45), diveBy: -1, diveT: 0, fists: false,
    rampy: t.ramps || r.chance(0.15), rampRot: 0, rampTried: 0, jumpAt: r.range(20, 60), trickAt: 9,
  };
  s.brain = b;
}

// ---------- perception ----------
export function sees(w: World, s: Shopper, x: number, y: number, range = 26): boolean {
  const d = Math.hypot(x - s.x, y - s.y);
  if (d < 6) return true;
  const b = s.brain as Brain;
  if (d > range * (0.55 + 0.45 * b.skill)) return false;
  return w.los(s.x, s.y, x, y);
}
export function myCart(w: World, s: Shopper): Cart | null { return s.cartId >= 0 ? w.carts[s.cartId] : null; }
export const alive = (o: Shopper) => o.state !== 'ko' && o.state !== 'out';
const GEAR_POWER: Record<string, number> = { bat: 1.8, blaster: 1.6, balls: 1.6, noodle: 1.45, gunk: 1.35, marbles: 1.15 };
const power = (o: Shopper) => (o.gadget ? GEAR_POWER[o.gadget.kind] : 1) * o.comp;
export function attackersOn(w: World, id: number, except: Shopper): number {
  let n = 0;
  for (const o of w.shoppers) { if (o === except || !alive(o) || !o.brain) continue; const g = (o.brain as Brain).goal; if (g.k === 'fight' && g.id === id) n++; }
  return n;
}
export function inDoorway(w: World, x: number, y: number, pad = 1.2): boolean {
  for (const d of w.map.doors) if (x > d.x0 - pad && x < d.x1 + pad && y > d.y0 - pad && y < d.y1 + pad) return true;
  return false;
}

// does anything in the tote fit the bin?
function binTakes(w: World, s: Shopper, p: Piece): boolean {
  const free = binFree(w, p);
  for (const id of s.tote) if (ITEMS[w.items[id].kind].bulk <= free) return true;
  return false;
}

// ---------- navigation ----------
function plan(w: World, s: Shopper, b: Brain, x: number, y: number, wheels: boolean) {
  const ox = s.state === 'cart' ? w.carts[s.cartId].x : s.x, oy = s.state === 'cart' ? w.carts[s.cartId].y : s.y;
  b.pathOk = w.nav.findPath(ox, oy, x, y, wheels, w.closed, b.path);
  b.pi = 0; b.pathT = 5 + w.rng.next() * 2; b.destX = x; b.destY = y; b.pathCart = wheels;
  b.segX = ox; b.segY = oy; b.planAt = w.time; b.navKey = navKey(w);
}
function navKey(w: World) { let k = w.nav.version * 16; for (let d = 0; d < 9; d++) if (w.closed[d]) k++; return k; }

/** Round to where the handle can be taken from: behind the cart, or alongside it when its back is to a wall. */
function toHandle(w: World, s: Shopper, b: Brain, c: Cart): boolean {
  if (handleWalled(w, c)) return goTo(w, s, b, c.x, c.y, w.rayHit(s.x, s.y, c.x, c.y, s.z + 1.25) >= 1 ? 1.15 : 0.3); // (not from the other side of the wall)
  if (c.z - s.z > 0.7) return goTo(w, s, b, c.x, c.y, 0.3); // (up on somebody's ramp, and the handle out over the high end: up after it, and take it from there)
  return goTo(w, s, b, c.x + Math.cos(c.yaw) * (CART_HANDLE - 0.35), c.y + Math.sin(c.yaw) * (CART_HANDLE - 0.35), 0.35);
}

// Head for (x,y). Returns true once within arriveR.
export function goTo(w: World, s: Shopper, b: Brain, x: number, y: number, arriveR: number, run = true, cap = 99): boolean {
  const cmd = s.cmd;
  const wheels = s.state === 'cart' || s.state === 'ride';
  const px = s.state === 'cart' ? w.carts[s.cartId].x : s.x, py = s.state === 'cart' ? w.carts[s.cartId].y : s.y;
  if (Math.hypot(x - px, y - py) <= arriveR) { if (wheels) { cmd.throttle = 0; cmd.dodge = s.speed > 0.4; } b.stuckT = 0; b.stuckN = 0; return true; }
  // a cart sitting where carts do not fit (a pit aisle, a shelf corner, beside a new bin) first follows the walking
  // route out to the nearest floor that takes a cart
  let wedged = false;
  if (s.state === 'cart' && w.nav.blocked(px, py, true) && w.nav.parkPoint(px, py, hp, 22) && Math.hypot(hp.x - px, hp.y - py) > 1.2) { wedged = true; x = hp.x; y = hp.y; arriveR = 0.3; }
  const layer = wheels && !wedged;
  const dFinal = Math.hypot(x - px, y - py);

  // replan when the destination moved, the grid changed, the plan is stale, or after a failed search has cooled off
  b.pathT -= dt;
  const since = w.time - b.planAt;
  const moved = Math.hypot(b.destX - x, b.destY - y);
  if (b.pathCart !== layer || (moved > (wedged ? 0.6 : 1.2) && since > 0.45) || (b.navKey !== navKey(w) && since > 0.3) || (b.pathOk ? b.pathT <= 0 : since > 1.4)) plan(w, s, b, x, y, layer);

  let tx = x, ty = y, last = true, turn = 0, dB = dFinal;
  if (b.pathOk && b.path.length) {
    const p = b.path;
    const reach = wheels ? clamp(0.9 + s.speed * 0.16, 1, 2) : 0.6;
    for (;;) {
      if (b.pi >= p.length - 2) break;
      const bx = p[b.pi], by = p[b.pi + 1];
      const sx = bx - b.segX, sy = by - b.segY, l2 = sx * sx + sy * sy;
      const passed = l2 > 0.01 && ((px - b.segX) * sx + (py - b.segY) * sy) / l2 >= 1;
      if (Math.hypot(bx - px, by - py) < reach || passed) { b.segX = bx; b.segY = by; b.pi += 2; } else break;
    }
    const bx = p[b.pi], by = p[b.pi + 1];
    last = b.pi >= p.length - 2;
    dB = Math.hypot(bx - px, by - py);
    tx = bx; ty = by;
    if (wheels) {
      // carrot on the current leg: pulls the cart back onto the planned line instead of cutting across shelving
      const sx = bx - b.segX, sy = by - b.segY, ls = Math.hypot(sx, sy);
      if (ls > 0.3) {
        const t = clamp(((px - b.segX) * sx + (py - b.segY) * sy) / (ls * ls), 0, 1);
        const along = Math.min(ls, t * ls + clamp(1.1 + s.speed * 0.28, 1.2, 3));
        tx = b.segX + (sx / ls) * along; ty = b.segY + (sy / ls) * along;
      }
      if (!last) turn = Math.abs(angleDiff(Math.atan2(p[b.pi + 3] - by, p[b.pi + 2] - bx), Math.atan2(by - b.segY, bx - b.segX)));
    }
  }
  const d = Math.hypot(tx - px, ty - py);

  // stuck handling
  b.stuckT += dt;
  if (b.stuckT > 0.7) {
    const progress = Math.hypot(px - b.lastX, py - b.lastY);
    b.lastX = px; b.lastY = py; b.stuckT = 0;
    if (progress < (wheels ? 0.3 : 0.45)) {
      b.stuckN++;
      if (wheels) {
        // back out, unless what is behind is solid or backing out already failed: then pivot on the spot
        b.reverseT = 0.6 + w.rng.next() * 0.5;
        const yw = s.state === 'ride' ? w.rides[s.rideId].yaw : w.carts[s.cartId].yaw;
        w.collide(s.x - Math.cos(yw) * 0.6, s.y - Math.sin(yw) * 0.6, T.shopperR, s.z, false);
        const behind = w.hit;
        b.esc = behind === (b.stuckN % 2 === 1) ? 1 : 0; // (and whichever it was that did not help, the other one next)
      }
      else {
        b.jitterT = 0.45; const a = w.rng.range(0, 6.28); b.jx = Math.cos(a); b.jy = Math.sin(a);
        if (w.nav.blocked(px, py, false)) {
          // squeezed in behind something: make for the nearest open floor that is actually in view
          let bd = 1e9;
          for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
            const qx = px + i * 0.5, qy = py + j * 0.5, qd = Math.hypot(i, j);
            if (qd >= bd || qd < 1 || w.nav.blocked(qx, qy, false) || w.rayHit(px, py, qx, qy, s.z + 0.35) < 1) continue;
            bd = qd; b.jx = i / qd * 1.6; b.jy = j / qd * 1.6; b.jitterT = 0.8;
          }
        }
      }
      b.planAt = -9; // replan on the next tick
      if (b.stuckN >= 3 && s.state === 'cart') {
        // let go and walk round to the handle: taking it again swings the cart clear of whatever pinned it
        const k = w.carts[s.cartId];
        releaseHandle(w, s, false); b.stuckN = 0;
        if (Math.hypot(k.x - b.wedgeX, k.y - b.wedgeY) > 1.5 || w.time - b.wedgeAt > 30) { b.wedgeX = k.x; b.wedgeY = k.y; b.wedgeAt = w.time; b.wedgeN = 0; }
        // three goes without shifting it: leave it be and work on foot for a while
        if (++b.wedgeN >= 3) { b.wedgeN = 0; b.cartBan = w.time + 40; if (b.goal.k !== 'evac') b.goal = G('none'); }
        else if (b.goal.k !== 'evac') b.goal = G('toCart');
      } else if (b.stuckN >= 3 && s.state === 'ride') { cmd.release = true; b.stuckN = 0; }
      else if (b.stuckN >= 5) { b.stuckN = 0; b.avoid = b.goal.k === 'shop' ? b.goal.id : b.avoid; b.goal = G('none'); }
    } else b.stuckN = Math.max(0, b.stuckN - 1);
  }

  if (wheels) {
    const ride = s.state === 'ride';
    const yaw = ride ? w.rides[s.rideId].yaw : w.carts[s.cartId].yaw;
    const sp = s.speed;
    cmd.aimYaw = yaw;
    const diff = angleDiff(Math.atan2(ty - py, tx - px), yaw);
    if (b.reverseT > 0) {
      b.reverseT -= dt;
      if (b.esc === 1) { cmd.throttle = 0.15; cmd.steer = diff > 0 ? 1 : -1; } else { cmd.throttle = -0.7; cmd.steer = diff > 0 ? -0.9 : 0.9; }
      return false;
    }
    cmd.steer = clamp(diff * 2.6, -1, 1);
    const ad = Math.abs(diff);
    const load = ride ? 0 : cartLoad(w, w.carts[s.cartId]);
    const dec = (ride ? 14 : lerp(T.cartBrake, T.cartBrakeFull, load)) * 0.7;
    const top = ride ? (b.ram ? 11.8 : 8.5) : T.cartPush;
    const canDash = !ride && run && b.skill > 0.45 && s.stun <= 0;
    let vmax = Math.min(cap, wedged ? 2 : run ? (canDash ? T.cartDash : top) : Math.min(top, 3.6));
    // swing the nose round before building speed
    if (ad > 1.5) vmax = Math.min(vmax, 1.1); else if (ad > 0.8) vmax = Math.min(vmax, 2.4); else if (ad > 0.4) vmax = Math.min(vmax, 4.4); else if (ad > 0.16) vmax = Math.min(vmax, top);
    // slow for the corner at the next waypoint, and for the stop at the end
    if (!last) { const vc = turn > 1.1 ? 2.4 : turn > 0.6 ? 3.6 : turn > 0.3 ? 5.2 : 99; vmax = Math.min(vmax, Math.sqrt(vc * vc + 2 * dec * Math.max(0, dB - 0.8))); }
    if (!b.ram) vmax = Math.min(vmax, Math.sqrt(1 + 2 * dec * 0.8 * Math.max(0, dFinal - arriveR - 0.2)));
    // marbles ahead: a sharp driver eases off before the casters find them
    if (w.hazards.length && sp > T.marblesCartSpeed - 0.6) for (const h of w.hazards) {
      if (h.dead || h.kind !== 'marbles' || h.owner === s.id || ((h.id * 7 + s.id * 3) % 10) >= b.skill * 12) continue;
      if (Math.hypot(h.x - px, h.y - py) < h.r + 1.2 + sp * 0.25) { vmax = Math.min(vmax, T.marblesCartSpeed - 0.6); break; }
    }
    // whisker: something solid close ahead
    const fx = Math.cos(yaw), fy = Math.sin(yaw);
    const look = 0.9 + sp * 0.32;
    if (sp > 2 && w.nav.blocked(px + fx * look, py + fy * look, false)) vmax = Math.min(vmax, 1.8);
    // opportunists: a rival on foot dead ahead of a rolling cart is an invitation
    if (!ride && !b.ram && b.ramT <= 0 && b.aggr > 0.35 && b.skill > 0.3 && s.boostCd <= 0 && sp > 3.2 && w.mode !== 'practice') for (const o of w.shoppers) {
      if (o === s || o.state !== 'foot' || o.protect > 0 || o.downImm > 0 || o.downT > 0) continue;
      const ox = o.x - px, oy = o.y - py, f = ox * fx + oy * fy;
      if (f < 2.6 || f > 8.5 || Math.abs(ox * -fy + oy * fx) > 0.5 + f * 0.14) continue;
      if (!w.los(px, py, o.x, o.y) || !w.rng.chance(0.25 + 0.5 * b.aggr)) continue;
      b.ramT = 1.3; b.ramId = o.id; break;
    }
    if (b.ramT > 0 && !ride) {
      b.ramT -= dt;
      const o = w.shoppers[b.ramId];
      const ox = o.x + o.vx * 0.2 - px, oy = o.y + o.vy * 0.2 - py, f = ox * fx + oy * fy;
      if (o.state !== 'foot' || f < 0.2 || f > 11) b.ramT = 0;
      else {
        // straight at them, kick off, and no braking for anyone
        b.ram = true;
        cmd.steer = clamp(angleDiff(Math.atan2(oy, ox), yaw) * 3, -1, 1);
        cmd.throttle = 1; cmd.sprint = true; cmd.dodge = false;
        if (s.boostCd <= 0 && Math.abs(cmd.steer) < 0.35 && f < 7) cmd.attack = !s.prevAttack;
        return false;
      }
    }
    // do not plough into shoppers standing dead ahead unless that is the point
    if (!b.ram && sp > 3) for (const o of w.shoppers) {
      if (o === s || o.state !== 'foot') continue;
      const ox = o.x - px, oy = o.y - py, f = ox * fx + oy * fy;
      if (f > 0.3 && f < 1.6 + sp * 0.4 && Math.abs(ox * -fy + oy * fx) < 0.75) { vmax = Math.min(vmax, 2.6); cmd.steer = clamp(cmd.steer + (ox * -fy + oy * fx > 0 ? -0.5 : 0.5), -1, 1); break; }
    }
    if (sp > vmax + 0.5) { cmd.throttle = 0; cmd.dodge = sp > vmax + 1.1; }
    else { cmd.throttle = clamp(vmax / top, 0.14, 1); cmd.sprint = canDash && vmax > top + 0.4 && ad < 0.14 && Math.abs(cmd.steer) < 0.4; }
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
    const nmx = mx - my * side * 0.7, nmy = my + mx * side * 0.7;
    mx = nmx; my = nmy;
  }
  // mess on the floor: step round it when there is room, tread carefully when there is not
  let careful = false;
  if (w.hazards.length) for (const h of w.hazards) {
    if (h.dead || (h.kind === 'marbles' && h.owner === s.id)) continue;
    const hx = h.x - s.x, hy = h.y - s.y, hd = Math.hypot(hx, hy);
    if (hd > h.r + 2.4) continue;
    // the dimmer the shopper, the likelier a patch goes unnoticed
    if (((h.id * 7 + s.id * 3) % 10) >= b.skill * 12) continue;
    if (hd < h.r + 0.45) careful = true;
    else if (hx * mx + hy * my > 0 && dFinal > hd) { const side = hx * -my + hy * mx > 0 ? -1 : 1; const k = h.kind === 'marbles' ? 0.9 : 0.5; const nmx = mx - my * side * k, nmy = my + mx * side * k; mx = nmx; my = nmy; }
  }
  const m = Math.hypot(mx, my) || 1;
  const pace = careful ? 0.66 : 1; // under the speed that sends feet out from under them
  cmd.mx = (mx / m) * pace; cmd.my = (my / m) * pace;
  cmd.sprint = run && dFinal > 4 && (b.skill > 0.35 || b.flee) && !careful;
  cmd.aimYaw = Math.atan2(my, mx);
  return false;
}

// hold E, and let go of it for a moment when that press has had its day: whoever was hit in the middle of it starts again
export function hold(s: Shopper, f: Focus) { s.cmd.target = f; s.cmd.interact = !!s.act || !s.consumed; }
// press E for a couple of ticks, then let go
export function tap(s: Shopper, b: Brain, f: Focus) {
  b.tapT += dt;
  s.cmd.target = f;
  s.cmd.interact = b.tapT < 0.05 || (b.tapT > 0.3 && b.tapT < 0.35);
  if (b.tapT > 0.6) b.tapT = 0;
}
// Let go of the handle, but never leave the cart plugging a doorway.
export function park(w: World, s: Shopper, b: Brain) {
  const c = w.carts[s.cartId];
  if (b.goal.t < 25) for (const d of w.map.doors) {
    if (!(c.x > d.x0 - 1.4 && c.x < d.x1 + 1.4 && c.y > d.y0 - 1.4 && c.y < d.y1 + 1.4)) continue;
    // roll clear to whichever side we are already on
    const tx = d.axis === 0 ? d.cx + (c.x >= d.cx ? 4 : -4) : c.x, ty = d.axis === 0 ? c.y : d.cy + (c.y >= d.cy ? 4 : -4);
    goTo(w, s, b, tx, ty, 1.2, false);
    return;
  }
  if (s.speed > 1.5) { s.cmd.throttle = 0; s.cmd.dodge = true; return; }
  s.cmd.release = true;
}

// ---------- choosing ----------
function bestBay(w: World, s: Shopper, b: Brain, smallOnly: boolean, maxDist = 999, assume = 0): Bay | null {
  const c = myCart(w, s);
  const viaCart = s.state === 'cart' || (!!c && w.time > b.cartBan && cartFree(w, c) > 0 && Math.hypot(c.x - s.x, c.y - s.y) < 30);
  const free = assume || (viaCart && c ? cartFree(w, c) : toteFree(w, s));
  if (free <= 0) return null;
  const px = s.x, py = s.y;
  const per = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const o of w.shoppers) if (o !== s && o.state !== 'out') per[o.dept]++;
  let best: Bay | null = null, bs = 0;
  for (const bay of w.map.bays) {
    const n = bay.items.length;
    if (!n || w.closed[bay.dept] || (w.warn[bay.dept] >= 0 && w.warn[bay.dept] < 20)) continue;
    const def = ITEMS[bay.kind];
    if (def.bulk > free || (smallOnly && def.bulk > 1)) continue;
    if (bay.z > 1.5) continue; // display-bridge pedestals: leave to humans
    if (bay.id === b.avoid) continue;
    const d = Math.hypot(bay.x - px, bay.y - py);
    if (d > maxDist) continue;
    if (!assume && viaCart && !bay.cartOk && def.bulk > toteFree(w, s)) continue;
    const take = Math.min(n, Math.floor(free / def.bulk));
    let sc = (take / Math.pow(def.bulk, 0.8)) / (d + 7);
    if (w.red.size && bay.items.some(id => w.red.has(id))) sc *= 1 + 1 / take + b.skill;
    // sharp shoppers know one small box scores the same as a dollhouse
    if (def.bulk === 1) sc *= 1 + b.skill;
    // spread out: busy departments and contested shelves are worth less
    sc /= 1 + 0.16 * per[bay.dept];
    for (const o of w.shoppers) {
      if (o === s || o.state === 'out') continue;
      if (Math.abs(o.x - bay.x) < 3 && Math.abs(o.y - bay.y) < 3) sc *= 0.55;
      // someone already heading there will have emptied it
      const og = o.brain ? (o.brain as Brain).goal : null;
      if (og && og.k === 'shop' && og.id === bay.id) sc *= n <= 3 ? 0.2 : 0.5;
    }
    // a little personal taste; clumsier shoppers choose more by whim
    sc *= 1 - (1 - b.skill) * 0.5 * (((bay.id * 7 + s.id * 13) % 10) / 10) + ((bay.id * 3 + s.id * 5) % 7) * 0.01;
    if (sc > bs) { bs = sc; best = bay; }
  }
  return best;
}

export function kitBay(w: World, s: Shopper, pred: (b: Bay) => boolean, maxD = 1e9): Bay | null {
  let best: Bay | null = null, bd = maxD;
  for (const bay of w.map.bays) {
    if (!bay.items.length || !pred(bay) || w.closed[bay.dept] || bay.z > 1.5 || w.warn[bay.dept] >= 0) continue;
    const d = Math.hypot(bay.x - s.x, bay.y - s.y);
    if (d < bd) { bd = d; best = bay; }
  }
  return best;
}
// the nearest gadget, give or take a personal taste: not everyone reaches for the same toy
function gadgetBay(w: World, s: Shopper, maxD = 1e9): Bay | null {
  let best: Bay | null = null, bc = 1e9;
  for (const bay of w.map.bays) {
    if (!bay.items.length || !ITEMS[bay.kind].gadget || w.closed[bay.dept] || bay.z > 1.5 || w.warn[bay.dept] >= 0) continue;
    const d = Math.hypot(bay.x - s.x, bay.y - s.y);
    if (d > maxD) continue;
    const cost = d - (ITEMS[bay.kind].gadget === temper(s.id).likes ? 26 : 0) + ((bay.kind.length * 5 + bay.kind.charCodeAt(1) * 3 + s.id * 11) % 7) * 2.5 - (bay.kind === 'gunk' ? 5 : 0);
    if (cost < bc) { bc = cost; best = bay; }
  }
  return best;
}

// the nearest TRY ME stand with something on it that nobody closer is already making for
export function standNear(w: World, s: Shopper, maxD: number): Stand | null {
  let best: Stand | null = null, bd = maxD; const likes = temper(s.id).likes;
  for (const st of w.stands) {
    if (st.drop < 0 || w.closed[st.dept] || (w.warn[st.dept] >= 0 && w.warn[st.dept] < 25)) continue;
    const d = Math.hypot(st.x - s.x, st.y - s.y) - (st.kind === likes ? 6 : 0);
    if (d >= bd) continue;
    if (w.shoppers.some(o => o !== s && o.brain && (o.brain as Brain).goal.k === 'stand' && (o.brain as Brain).goal.id === st.id && Math.hypot(o.x - st.x, o.y - st.y) < d)) continue;
    bd = d; best = st;
  }
  return best;
}
// room for a cart all the way from here to there
// ---------- ramps ----------
const spotPath: number[] = [], spotBox = { x0: 0, y0: 0, x1: 0, y1: 0 };
const overlaps = (a: Piece, x: number, y: number, r: number) => x > a.x0 - r && x < a.x1 + r && y > a.y0 - r && y < a.y1 + r;
/** a good place for a ramp near here: clear of everything built since, and in sight of shoppers to land on for choice */
function rampSpot(w: World, x: number, y: number, maxD: number): RampSite | null {
  const top: { q: RampSite; sc: number }[] = [];
  for (const q of rampSites(w.map, w.nav)) {
    const d = Math.hypot(q.rx - x, q.ry - y);
    if (d > maxD || w.closed[deptAt(q.x, q.y)] || w.closed[deptAt(q.lx, q.ly)]) continue;
    if (w.pieces.some(p => p.alive && (overlaps(p, q.x, q.y, 2.4) || overlaps(p, q.rx, q.ry, 1.2) || overlaps(p, q.lx, q.ly, 1.6)))) continue;
    const sc = (q.over ? 2 : 1) * (q.dash ? 1.4 : 1) * (0.7 + w.rng.next() * 0.6) / (d + 5);
    if (top.length < 5 || sc > top[4].sc) { top.push({ q, sc }); top.sort((a, b) => b.sc - a.sc); if (top.length > 5) top.pop(); }
  }
  // the first of the best few that carts can still get round to the foot of from the main aisles, with the ramp there
  for (const { q } of top) {
    const lane = [6, 42, 78], lx = lane.reduce((a, v) => (Math.abs(v - q.x) < Math.abs(a - q.x) ? v : a)), ly = lane.reduce((a, v) => (Math.abs(v - q.y) < Math.abs(a - q.y) ? v : a));
    const byX = Math.abs(lx - q.x) < Math.abs(ly - q.y);
    if (w.nav.routeWith(footprint('ramp', q.x, q.y, q.rot, spotBox), byX ? lx : q.lx, byX ? q.ly : ly, q.rx, q.ry, w.closed, spotPath)) return q;
  }
  return null;
}
/** how far back from the middle of a ramp to start: the crew's is a good deal higher */
const runUp = (p: Piece) => (p.show ? 10 : 5.4);
/** a ramp not yet on this shopper's card, with its run-up within a short drive */
function rampToJump(w: World, s: Shopper, maxD: number): Piece | null {
  if (s.flown.length >= T.flyerStamps) return null;
  const c = w.carts[s.cartId];
  let best: Piece | null = null, bd = maxD;
  for (const p of w.pieces) {
    if (!p.alive || p.kind !== 'ramp' || (p.show && !w.rules.ramps) || s.flown.includes(p.id) || w.closed[p.dept] || w.warn[p.dept] >= 0) continue;
    const u = uphill(p), run = runUp(p), rx = p.x - u.x * run, ry = p.y - u.y * run, d = Math.hypot(rx - c.x, ry - c.y);
    if (d < bd && !w.nav.blocked(rx, ry, true)) { bd = d; best = p; }
  }
  if (best) { const u = uphill(best), run = runUp(best); if (!w.nav.findPath(c.x, c.y, best.x - u.x * run, best.y - u.y * run, true, w.closed, spotPath)) return null; }
  return best;
}

export function clearRun(w: World, x0: number, y0: number, x1: number, y1: number): boolean {
  const d = Math.hypot(x1 - x0, y1 - y0), n = Math.ceil(d / 0.6);
  for (let i = 1; i < n - 2; i++) { const t = i / n; // (they may be standing where a cart cannot quite go)
    if (w.nav.blocked(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, true)) return false; }
  return true;
}
// somebody worth running down: roughly ahead, far enough off to build speed, nothing in the way
function ramTarget(w: World, s: Shopper): Shopper | null {
  const c = w.carts[s.cartId];
  let best: Shopper | null = null, bs = 0;
  for (const o of w.shoppers) {
    if (o === s || (o.state !== 'foot' && o.state !== 'cart') || o.protect > 0 || o.downT > 0 || o.downImm > 0 || o.impactImm > 0) continue;
    if (w.time - o.bump < 4) continue; // they have only just been hit by something
    const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy);
    if (d < 3.5 || d > 19) continue;
    const off = Math.abs(angleDiff(Math.atan2(dy, dx), c.yaw));
    if (off > 1.15 || !w.los(c.x, c.y, o.x, o.y) || !clearRun(w, c.x, c.y, o.x, o.y)) continue;
    // a cart coming the other way is a game of chicken; one going away takes catching
    const away = (o.vx * dx + o.vy * dy) / d;
    if (o.state === 'cart' && away > 3.5) continue;
    const sc = (1 + (s.rival === o.id ? 1 : 0) + Math.min(1, o.tote.length * 0.2) + (o.score > s.score ? 0.3 : 0)) * (1 - off * 0.6) / (d + 6);
    if (sc > bs) { bs = sc; best = o; }
  }
  return best;
}

function stealTarget(w: World, s: Shopper, b: Brain): Cart | null {
  const mine = myCart(w, s);
  const have = mine ? mine.items.length : -2;
  let best: Cart | null = null, bs = 0;
  for (const c of w.carts) {
    if (c.owner === s.id || c.driver >= 0 || (c.thief >= 0 && c.thief !== s.id) || (c.id === b.shunId && w.time < b.shunT)) continue;
    if (w.closed[deptAt(c.x, c.y)] || spared(w, s, c)) continue;
    const gain = c.items.length - have;
    // a tagged cart must be clearly better than your own to be worth the two exposed seconds
    const need = c.owner < 0 ? 1 : 4.6 - b.aggr * 2;
    if (gain < need) continue;
    const d = Math.hypot(c.x - s.x, c.y - s.y);
    if (d > 22 || !sees(w, s, c.x, c.y, 22)) continue;
    // a watched cart is a risk
    let guard = 1;
    if (c.owner >= 0) { const o = w.shoppers[c.owner]; if (alive(o) && Math.hypot(o.x - c.x, o.y - c.y) < 6) guard = b.aggr > 0.6 ? 0.5 : 0.12; }
    const sc = (gain * guard) / (d + 6);
    if (sc > bs) { bs = sc; best = c; }
  }
  return best && bs > 0.12 ? best : null;
}

// Robbed only a moment ago: somebody else's turn (unless it is their own cart they are after).
export const spared = (w: World, s: Shopper, c: Cart) => { const o = c.owner >= 0 ? w.shoppers[c.owner] : null; return !!o && w.time - o.lostT < 75 && s.lostCart !== c.id; };

// A cart whose driver has just been knocked off, close enough to reach before they are back on it.
function looseCart(w: World, s: Shopper, b: Brain): Cart | null {
  const mine = myCart(w, s), have = mine ? mine.items.length : -2;
  let best: Cart | null = null, bs = 0;
  for (const c of w.carts) {
    if (c.owner === s.id || !isLoose(w, c) || c.loose - w.time < 1.3 || (c.thief >= 0 && c.thief !== s.id) || w.closed[deptAt(c.x, c.y)] || spared(w, s, c)) continue;
    const o = w.shoppers[c.owner], ours = o.lastAttacker === s.id && w.time - o.lastHurt < 4;
    const gain = c.items.length - have;
    if (gain < (ours ? 2 : 5 - b.aggr * 2)) continue;
    const d = Math.hypot(c.x - s.x, c.y - s.y);
    if (d > 4.5 + b.aggr * 5 + (ours ? 3 : 0) || !sees(w, s, c.x, c.y, 12)) continue;
    const sc = gain * (ours ? 1.6 : 1) / (d + 4);
    if (sc > bs) { bs = sc; best = c; }
  }
  return best;
}

export function nearestEnemy(w: World, s: Shopper, range: number): Shopper | null {
  let best: Shopper | null = null, bd = range;
  for (const o of w.shoppers) {
    if (o === s || !alive(o) || o.protect > 0) continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d < bd && sees(w, s, o.x, o.y, range)) { bd = d; best = o; }
  }
  return best;
}

// ---------- Last Shopper Standing: where to be ----------
export const openDept = (w: World, d: number, margin: number) => !w.closed[d] && (w.warn[d] < 0 || w.warn[d] > margin);

function safePoint(w: World, s: Shopper): { x: number; y: number } {
  if (w.carpetR !== Infinity) { const a = (s.id * 2.399) % 6.283, r = Math.max(0, w.carpetR) * 0.45; return { x: 42 + Math.cos(a) * r, y: 42 + Math.sin(a) * r }; }
  // nearest department that is staying open, preferring the less crowded one
  let best = 4, bs = 1e9;
  for (let d = 0; d < 9; d++) {
    if (!openDept(w, d, 45)) continue;
    const p = w.map.recovery[d];
    let crowd = 0;
    for (const o of w.shoppers) if (o !== s && alive(o) && o.dept === d) crowd++;
    const sc = Math.hypot(p.x - s.x, p.y - s.y) + crowd * 5 + (d === 4 ? 4 : 0);
    if (sc < bs) { bs = sc; best = d; }
  }
  const p = w.map.recovery[best];
  const a = (s.id * 2.399) % 6.283;
  return best === 4 ? { x: 42 + Math.cos(a) * 8, y: 42 + Math.sin(a) * 8 } : { x: p.x + Math.cos(a) * 3, y: p.y + Math.sin(a) * 3 };
}

// A spot away from everyone else on open floor (also used to break off a losing fight).
export function quietPoint(w: World, s: Shopper, from: Shopper | null, far: boolean): { x: number; y: number } {
  let bx = s.x, by = s.y, bs = -1e9;
  const final = w.carpetR !== Infinity;
  for (let k = 0; k < 12; k++) {
    let x: number, y: number;
    if (final) { const a = w.rng.range(0, 6.283), r = w.rng.range(0, Math.max(0.5, w.carpetR - 1)); x = 42 + Math.cos(a) * r; y = 42 + Math.sin(a) * r; }
    else if (k < 9) { const d = k; if (!openDept(w, d, 50)) continue; const p = w.map.recovery[d]; x = p.x + w.rng.range(-8, 8); y = p.y + w.rng.range(-8, 8); }
    else { x = s.x + w.rng.range(-9, 9); y = s.y + w.rng.range(-9, 9); if (!openDept(w, deptAt(x, y), 50)) continue; }
    if (x < 1 || y < 1 || x > 83 || y > 83 || w.nav.blocked(x, y, false)) continue;
    let near = 40;
    for (const o of w.shoppers) { if (o === s || !alive(o)) continue; const d = Math.hypot(o.x - x, o.y - y); if (d < near) near = d; }
    const travel = Math.hypot(x - s.x, y - s.y);
    let sc = near - travel * (far ? 0.15 : 0.45);
    if (from) {
      // away from the threat, and not a route that runs past them
      const fd = Math.hypot(from.x - x, from.y - y);
      sc += Math.min(fd, 30) * 0.8;
      const ux = (x - s.x) / (travel || 1), uy = (y - s.y) / (travel || 1);
      if ((from.x - s.x) * ux + (from.y - s.y) * uy > 0 && fd < travel) sc -= 20;
      if (travel < 10) sc -= 10;
    }
    if (sc > bs) { bs = sc; bx = x; by = y; }
  }
  return { x: bx, y: by };
}

// The broadcast wants a steady thinning of the field: this is how many shoppers "should" be left by now.
const LSS_CURVE = [[0, 16], [80, 15.6], [180, 12.5], [270, 10], [360, 7.5], [450, 5.2], [540, 3.4], [600, 1]];
function lssPressure(w: World): number {
  const t = w.time, n = w.shoppers.length;
  let want = 1;
  for (let i = 1; i < LSS_CURVE.length; i++) if (t <= LSS_CURVE[i][0]) { const a = LSS_CURVE[i - 1], c = LSS_CURVE[i]; want = lerp(a[1], c[1], (t - a[0]) / (c[0] - a[0])); break; }
  return w.aliveCount() - want * (n / 16);
}
// One life each does not have to mean a quiet store. While the field is thinning on time, a scrap ends with somebody on
// the floor: whoever put them there struts off and the loser gets their breath back. Behind schedule, or on the carpet,
// they finish the job. On Normal the player gets the same deal as everybody else, on Easy a better one, on Hard a worse one.
const SPARE = 38; // composure at which a beaten shopper is left alone
function finishing(w: World, o: Shopper): boolean {
  if (w.time < T.warmUp + 12) return false;
  return w.carpetR !== Infinity || lssPressure(w) > 0.5 - (o.bot ? 0 : (w.opts.skill - 0.62) * 1.2);
}
// How long since anybody laid a hand on them, 0 to 1: keeping out of it is not a way to win a television programme.
const wallflower = (w: World, o: Shopper) => clamp((w.time - Math.max(0, o.lastHurt) - 15) / 40, 0, 1);
// Somebody to go and stand too close to: the nearest shopper fit for a scrap, a rival before anybody else.
function company(w: World, s: Shopper): Shopper | null {
  let best: Shopper | null = null, bs = 70;
  for (const o of w.shoppers) {
    if (o === s || !alive(o) || !openDept(w, o.dept, 30) || (o.comp < SPARE + 8 && !finishing(w, o))) continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d < 6) continue; // already here, and nothing came of it
    const sc = d + attackersOn(w, o.id, s) * 14 - (s.rival === o.id ? 18 : 0) - wallflower(w, o) * 14 + ((o.id * 7 + s.id * 3) % 5);
    if (sc < bs) { bs = sc; best = o; }
  }
  return best;
}

// ---------- show segments ----------
// Is there something on that is worth leaving the shopping for? One roll per segment, and the odds follow character.
function wantsShow(w: World, s: Shopper, b: Brain): boolean {
  const seg = w.ms.seg;
  if (!seg || seg.phase === 'done') return false;
  if (seg.kind === 'bounty' && seg.holder === s.id) return false; // being chased is somebody else's plan
  const lss = w.mode === 'lss';
  const d = Math.hypot(seg.x - s.x, seg.y - s.y);
  if (b.segN !== seg.n) {
    b.segN = seg.n;
    // with one life each, turnout also follows the pace of the show: a field that is thinning too fast stays home
    const keen = lss ? clamp(0.6 + b.aggr * 0.3 + Math.min(0, lssPressure(w)) * 0.13, 0.15, 1) : b.persona === 'brawler' ? 1 : b.persona === 'raider' ? 0.95 : b.persona === 'builder' ? 0.7 : 0.78;
    b.segIn = w.rng.chance(keen * (d > 48 ? 0.75 : d > 30 ? 0.9 : 1) * (0.7 + 0.3 * b.skill));
    b.flier = false;
    const j = seg.jump;
    if (j) {
      // it takes wheels: whoever has some to hand may put their name down, and a few of the rest come to heckle
      const c = myCart(w, s), r = course(j.dir, RUN), wheels = s.state === 'cart' || s.state === 'ride' || (!!c && c.driver < 0 && (j.grid.includes(s.id) || Math.hypot(c.x - s.x, c.y - s.y) < 16));
      b.flier = wheels && j.entered < T.jumpField && w.rng.chance(clamp(0.5 + b.aggr * 0.3 + b.skill * 0.25, 0, 1) * (Math.hypot(r.x - s.x, r.y - s.y) > 60 ? 0.6 : 1));
      if (b.flier) { j.entered++; b.segIn = true; } else b.segIn = b.segIn && w.rng.chance(0.5);
    }
    if (lss) b.fists = w.rng.chance(0.6);
  }
  if (temper(s.id).move === 'first' && !seg.jump) b.segIn = true; // Sunny has never missed one
  if (stays(w, s) && b.goal.k !== 'show') b.segIn = false;
  if (s.gold || s.glow > 0) return true;
  if (!b.segIn) return false;
  // walking wounded sit it out (a prize is composure with one life, so there they are braver)
  if (s.comp < (lss ? 40 : 28)) { if (b.goal.k !== 'show' || s.comp < (lss ? 28 : 16)) return false; }
  // no point setting off for something that will be over on arrival
  if (seg.phase === 'live' && b.goal.k !== 'show' && d / 6 > seg.len - seg.t) return false;
  return openDept(w, seg.dept, 12);
}
// Whoever is in the way: the one who just hit us, a rival, else the nearest within reach of the prize.
function pickFoe(w: World, s: Shopper, b: Brain, r: number, x: number, y: number, xr: number): Shopper | null {
  if (w.time - b.hurtT < 1.4 && b.hurtBy >= 0) { const o = w.shoppers[b.hurtBy]; if (alive(o) && (w.mode !== 'lss' || o.comp >= SPARE || finishing(w, o)) && Math.hypot(o.x - s.x, o.y - s.y) < 5) return o; }
  let best: Shopper | null = null, bs = 1e9;
  for (const o of w.shoppers) {
    if (o === s || !alive(o) || o.protect > 0 || o.state === 'ride') continue;
    if (w.mode === 'lss' && o.comp < SPARE && !o.gold && !finishing(w, o)) continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d > r || Math.hypot(o.x - x, o.y - y) > xr) continue;
    const sc = d + (o.downT > 0 ? 3 : 0) + (o.state === 'cart' ? 2 : 0) - (s.rival === o.id ? 4 : 0) - o.glow * 0.8 - (o.gold ? 6 : 0) + (o.bot ? 0 : lerp(1.5, -1, w.opts.skill));
    if (sc < bs) { bs = sc; best = o; }
  }
  return best && (Math.hypot(best.x - s.x, best.y - s.y) < 3 || sees(w, s, best.x, best.y, r + 2)) ? best : null;
}
// Carrying something everybody wants: keep moving, wallop whoever gets close.
function keepAway(w: World, s: Shopper, b: Brain, g: Goal, dept: number) {
  let near: Shopper | null = null, nd = 1e9;
  for (const o of w.shoppers) { if (o === s || !alive(o) || o.downT > 0.3) continue; const d = Math.hypot(o.x - s.x, o.y - s.y); if (d < nd) { nd = d; near = o; } }
  if (near && nd < 2.1 && s.shoveCd <= 0 && s.atkCd <= 0 && near.state === 'foot') { fight(w, s, b, near); return; }
  if (g.t > g.step || Math.hypot(g.x - s.x, g.y - s.y) < 1.5) {
    // a new spot every couple of seconds: away from the pack, through the emptiest ground
    let bs = -1e9;
    for (let k = 0; k < 10; k++) {
      const a = w.rng.range(0, 6.283), r = w.rng.range(5, 13), x = s.x + Math.cos(a) * r, y = s.y + Math.sin(a) * r;
      if (x < 1.5 || y < 1.5 || x > 82.5 || y > 82.5 || w.nav.blocked(x, y, false) || !openDept(w, deptAt(x, y), 15) || (dept >= 0 && deptAt(x, y) !== dept)) continue;
      let sc = 0;
      for (const o of w.shoppers) {
        if (o === s || !alive(o)) continue;
        const d = Math.hypot(o.x - x, o.y - y), od = Math.hypot(o.x - s.x, o.y - s.y);
        if (d < 12) sc -= 12 - d;
        if (od < 9 && ((o.x - s.x) * Math.cos(a) + (o.y - s.y) * Math.sin(a)) > 0) sc -= (9 - od) * 1.5;
      }
      if (sc > bs) { bs = sc; g.x = x; g.y = y; }
    }
    g.step = g.t + 1.3 + w.rng.next() * 1.2;
  }
  goTo(w, s, b, g.x, g.y, 0.8);
}

function doShow(w: World, s: Shopper, b: Brain, g: Goal) {
  const seg = w.ms.seg, cmd = s.cmd;
  if (!seg || seg.phase === 'done' || (!s.gold && !s.glow && !wantsShow(w, s, b))) { b.goal = G('none'); return; }
  if (seg.jump && b.flier) { doJump(w, s, b, g, seg, seg.jump); return; }
  if (s.state === 'ride') { cmd.release = true; return; }
  const tx = seg.x, ty = seg.y, d = Math.hypot(tx - s.x, ty - s.y);
  // the first look at who is in the way, refreshed a few times a second
  b.foeT -= dt;
  const refresh = b.foeT <= 0;
  if (refresh) b.foeT = 0.25 + (1 - b.skill) * 0.4;
  if (s.state === 'cart') {
    // bring the cart as far as the edge of it; a rival with the prize dead ahead gets the front end first
    const h = seg.phase === 'live' && seg.holder >= 0 && seg.holder !== s.id && seg.kind !== 'cord' && !seg.jump ? w.shoppers[seg.holder] : null;
    if (h && h.state === 'foot' && b.aggr > 0.65 && d < 16 && g.t < 9 && s.comp > 40) { fight(w, s, b, h); return; }
    if (d <= 9 || g.t >= 14 || goTo(w, s, b, tx, ty, 8.5)) park(w, s, b); // (the cart is there: the driver need not be)
    return;
  }
  if (s.gold) { keepAway(w, s, b, g, -1); return; }
  const foe = () => (b.foe >= 0 && alive(w.shoppers[b.foe]) && w.shoppers[b.foe].protect <= 0 ? w.shoppers[b.foe] : null);
  if (seg.phase === 'warn') {
    // early birds: mill about under it, and settle who gets the good spot
    if (d > 5.5) { b.foe = -1; const a = s.id * 2.399; goTo(w, s, b, tx + Math.cos(a) * 3, ty + Math.sin(a) * 3, 1.2); return; }
    if (refresh) { const o = pickFoe(w, s, b, 5, tx, ty, 8); b.foe = o && s.comp > 45 && (b.aggr > 0.35 || w.time - b.hurtT < 2 || s.rival === o.id) ? o.id : -1; }
    const o = foe();
    if (o) { fight(w, s, b, o); return; }
    const a = s.id * 2.399 + w.time * 0.5;
    goTo(w, s, b, tx + Math.cos(a) * 2.6, ty + Math.sin(a) * 2.6, 0.5, false);
    return;
  }
  switch (seg.kind) {
    case 'golden': {
      if (seg.holder < 0) {
        // loose: first hands on it, but not past somebody swinging at us
        if (refresh) { const o = pickFoe(w, s, b, 2, tx, ty, 6); b.foe = o && d > 1.6 && w.time - b.hurtT < 1.2 ? o.id : -1; }
        const o = foe();
        if (o) fight(w, s, b, o); else goTo(w, s, b, tx, ty, 0.2);
        return;
      }
      const h = w.shoppers[seg.holder];
      if (refresh) {
        // everybody wants the carrier; the ones who cannot get near start on each other
        let crowd = 0;
        for (const o of w.shoppers) if (o !== s && o !== h && alive(o) && Math.hypot(o.x - h.x, o.y - h.y) < 2.2) crowd++;
        const o = crowd >= 3 && d > 2.2 || w.time - b.hurtT < 0.8 ? pickFoe(w, s, b, 4, s.x, s.y, 4) : null;
        b.foe = o ? o.id : h.id;
      }
      fight(w, s, b, foe() ?? h);
      return;
    }
    case 'bounty': {
      const h = w.shoppers[seg.holder];
      if (h === s) { b.goal = G('none'); return; }
      if (refresh) {
        let crowd = 0;
        for (const o of w.shoppers) if (o !== s && o !== h && alive(o) && Math.hypot(o.x - h.x, o.y - h.y) < 2.2) crowd++;
        const o = (crowd >= 3 && d > 2.2) || h.downT > 0.3 || w.time - b.hurtT < 0.8 ? pickFoe(w, s, b, 4, s.x, s.y, 4) : null;
        b.foe = o ? o.id : h.id;
      }
      fight(w, s, b, foe() ?? h);
      return;
    }
    case 'lights': {
      if (seg.t > seg.len - 4 && s.glow >= 2) { keepAway(w, s, b, g, seg.dept); return; }
      if (refresh) {
        const o = pickFoe(w, s, b, s.glow >= 2 ? 1.8 : 4.5, s.x, s.y, 5);
        b.foe = o && o.dept === seg.dept && (o.glow > 0 || w.time - b.hurtT < 1 || s.rival === o.id || (b.aggr > 0.6 && Math.hypot(o.x - s.x, o.y - s.y) < 2)) ? o.id : -1;
        // nearest glow box nobody else is standing on
        let bi = -1, bd = 1e9;
        for (const k of seg.tokens) {
          if (k.lock > 0 && k.from === s.id) continue;
          let kd = Math.hypot(k.x - s.x, k.y - s.y);
          for (const p of w.shoppers) if (p !== s && alive(p) && Math.hypot(p.x - k.x, p.y - k.y) < kd - 1) kd += 4;
          if (kd < bd) { bd = kd; bi = k.id; }
        }
        g.id = bi;
        if (bi < 0 && b.foe < 0) {
          // none left lying about: they are all in somebody's hands
          let r: Shopper | null = null, rs = 0;
          for (const p of w.shoppers) { if (p === s || !alive(p) || p.glow <= s.glow - 1 || !p.glow) continue; const sc = p.glow / (Math.hypot(p.x - s.x, p.y - s.y) + 4); if (sc > rs) { rs = sc; r = p; } }
          if (r) b.foe = r.id;
        }
      }
      const o = foe();
      if (o) { fight(w, s, b, o); return; }
      const k = seg.tokens.find(q => q.id === g.id);
      if (k) goTo(w, s, b, k.x, k.y, 0.15); else if (s.glow) keepAway(w, s, b, g, seg.dept); else goTo(w, s, b, tx, ty, 3);
      return;
    }
    case 'jump': {
      // the cheap seats: directly underneath
      if (refresh) { const o = pickFoe(w, s, b, 7, tx, ty, 8); b.foe = o ? o.id : -1; }
      const o = foe();
      if (o) { fight(w, s, b, o); return; }
      const a = s.id * 2.399 + w.time * 0.4;
      goTo(w, s, b, tx + Math.cos(a) * 3, ty + Math.sin(a) * 3, 0.6, false);
      return;
    }
    case 'cord': {
      const on = seg.holder >= 0 && seg.holder !== s.id ? w.shoppers[seg.holder] : null;
      if (on) { fight(w, s, b, on); return; }
      if (refresh) { const o = pickFoe(w, s, b, 3.2, CORD_X, CORD_Y, 3); b.foe = o && !(s.act && s.act.kind === 'cord' && w.time - b.hurtT > 1) && (o.downT <= 0.6) && Math.hypot(o.x - s.x, o.y - s.y) < 2.6 ? o.id : -1; }
      const o = foe();
      if (o && !(s.act && s.act.kind === 'cord')) { fight(w, s, b, o); return; }
      if (d < 1.2 && cordLive(w)) { cmd.aimYaw = Math.atan2(CORD_Y - s.y, CORD_X - s.x); hold(s, { kind: 'cord', id: 0 }); return; }
      goTo(w, s, b, CORD_X, CORD_Y, 0.6);
      return;
    }
  }
}

// ---------- the Big Jump ----------
/** Get the cart, queue, run at it, fly, go round again. */
function doJump(w: World, s: Shopper, b: Brain, g: Goal, seg: Segment, j: BigJump) {
  const cmd = s.cmd, c = myCart(w, s);
  if (s.state === 'foot') {
    if (!c || c.driver >= 0 || w.time < b.cartBan || (Math.hypot(c.x - s.x, c.y - s.y) > 24 && !(seg.phase === 'warn' && j.grid.includes(s.id)))) { b.flier = false; b.foe = -1; return; }
    // knocked off it: some of them take that up with whoever did it first
    const o = w.time - b.hurtT < 1.6 && b.hurtBy >= 0 && b.aggr > 0.55 ? w.shoppers[b.hurtBy] : null;
    if (o && alive(o) && o.state === 'foot' && Math.hypot(o.x - s.x, o.y - s.y) < 3) { fight(w, s, b, o); return; }
    g.step = 0;
    if (inReach(w, s, { kind: 'handle', id: c.id })) { cmd.aimYaw = Math.atan2(c.y - s.y, c.x - s.x); if (s.noGrip <= 0) gripCart(w, s, c); } else toHandle(w, s, b, c);
    return;
  }
  const k = s.state === 'ride' ? w.rides[s.rideId] : c!;
  const a = alongOf(j.dir, k.x, k.y), side = sideOf(j.dir, k.x, k.y);
  cmd.aimYaw = k.yaw;
  if (k.fly > 0) {
    if (g.step !== 3) { g.step = 3; b.trickAt = w.rng.chance(b.skill * 0.7) ? w.rng.range(0.03, 0.3 + (1 - b.skill) * 0.55) : 9; }
    cmd.throttle = 1;
    if (k.fly > b.trickAt && k.tricks === 0) cmd.taunt = !s.prevTaunt;
    return;
  }
  if (g.step === 3) g.step = 0;
  if (g.step === 0) { // the next run: how far back, which side to wait on, and whether they will remember the kick-off
    g.step = 1; g.t = 0; b.runSide = (s.id & 1 ? 1 : -1) * w.rng.range(0.9, 1.6);
    g.x = RUN + 1.5 + (s.id % 5) * 1.7 + (1 - b.skill) * w.rng.range(0, 3);
    b.kickAt = w.rng.chance(0.25 + b.skill * 0.65) ? -0.9 + w.rng.range(-1, 1) * (0.7 + (1 - b.skill) * 6) : 99; // (best is on the ramp: too soon wears off, too late is thin air)
  }
  if (g.step === 1) {
    // back round the side of the ramp, out through the doorway, up the edge of the aisle
    if (a > FOOT - 3 && Math.abs(side) < 16) { const p = course(j.dir, FOOT - 4.5, (side < 0 ? -1 : 1) * 2.7); goTo(w, s, b, p.x, p.y, 1.2); if (!b.pathOk && g.t > 4) b.flier = false; return; }
    const p = course(j.dir, g.x, b.runSide);
    if (a > g.x + 1.6 || a < g.x - 5 || Math.abs(side) > 2.6) { if (!goTo(w, s, b, p.x, p.y, 0.9)) { if (!b.pathOk && g.t > 4) b.flier = false; return; } }
    g.step = 2; g.t = 0;
  }
  const u = JUMP_DIR[j.dir], face = Math.atan2(u[1], u[0]);
  // boxed in on the grid: back out of it, nose to the middle, and try again
  if (g.step === 5) { cmd.throttle = -0.7; cmd.steer = side > 0 ? 1 : -1; if (g.t > 0.55) { g.step = 2; g.t = 1.5; } return; }
  if (g.step === 2) {
    // nose round to the ramp, and wait for the call and for a gap
    const turn = angleDiff(face, k.yaw);
    cmd.steer = clamp(turn * 2.5, -1, 1); cmd.throttle = Math.abs(turn) > 0.5 ? 0.12 : 0; cmd.dodge = Math.abs(turn) <= 0.5 && s.speed > 0.5;
    if (seg.phase !== 'live' || Math.abs(turn) > 0.6) { if (seg.phase !== 'live') g.t = 0; return; }
    if (g.t < 3) for (const o of [...w.carts, ...w.rides]) {
      if (o === k || o.fly > 0) continue;
      const oa = alongOf(j.dir, o.x, o.y);
      const os = sideOf(j.dir, o.x, o.y);
      if (oa > a + 0.4 && oa < a + 8 && oa < LIP && (Math.abs(os) < 1.1 || (oa < a + 2.8 && Math.abs(os - side) < 0.9)) && o.vx * u[0] + o.vy * u[1] < 7) return;
    }
    g.step = 4; g.t = 0; g.y = w.time; cmd.dodge = false;
  }
  if (s.speed > 1.2) g.y = w.time; else if (w.time - g.y > 0.9) { g.step = 5; g.t = 0; return; }
  // the run: nose on the middle of the strip, floor it, and one shove off the back foot at the end
  if (g.t > 8 || a > LIP + 0.5 || (a > FOOT - 1.2 && k.ramp < 0 && Math.abs(side) > 1.35)) { g.step = 0; cmd.throttle = 0; return; }
  const q = course(j.dir, a + 2.6 + s.speed * 0.22), diff = angleDiff(Math.atan2(q.y - k.y, q.x - k.x), k.yaw);
  b.ram = true;
  cmd.steer = clamp(diff * 3, -1, 1); cmd.throttle = Math.abs(diff) > 1.2 ? 0.12 : Math.abs(diff) > 0.5 ? 0.4 : 1; cmd.sprint = Math.abs(diff) < 0.25;
  if (s.state === 'cart' && a > FOOT - b.kickAt && s.boostCd <= 0 && s.speed > 5) cmd.attack = !s.prevAttack;
}

function decideLss(w: World, s: Shopper, b: Brain) {
  const g = b.goal;
  const time = w.time;
  // the carpet phase opens with a stand-off; it turns all-in once the ring is tight
  const carpet = w.carpetR !== Infinity;
  const final = carpet && (time > 548 + (s.id % 5) * 2.5 || w.carpetR < 6.5);
  const P = lssPressure(w);
  // appetite for starting trouble: follows how far the field is ahead of or behind the broadcast's pace
  // (nobody at full composure sits still for long)
  const lethal = carpet || P > 0.5;
  const lust = final ? 1 : lethal ? clamp(0.3 + (carpet ? 0.15 : 0) + Math.max(0, s.comp - 65) * 0.006 + P * 0.2 + (b.aggr - 0.5) * 0.4, 0, 1)
    : clamp(0.5 + b.aggr * 0.3 + (s.comp - 55) * 0.008, 0, 1); // nobody is going home over it: a scrap is just something to do
  const armed = !!s.gadget;
  const mine = power(s);

  // --- put on the floor in a scrap: walk it off, unless it is personal ---
  if (!lethal && s.downT > 0 && b.scrapAt < time + 8) {
    b.scrapAt = time + 8 + w.rng.range(0, 10);
    if (b.aggr < 0.8 && s.rival !== b.hurtBy && b.hurtBy >= 0) { const o = w.shoppers[b.hurtBy], p = quietPoint(w, s, o, true); b.goal = G('roam', o.id, p.x, p.y); b.flee = true; b.hurtBy = -1; return; }
  }
  // --- answering an attack ---
  if (time - b.hurtT < 1.5 && b.hurtBy >= 0 && !(g.k === 'fight' && g.id === b.hurtBy) && !(g.k === 'cover' && g.t < 7)) {
    const o = w.shoppers[b.hurtBy];
    if (alive(o)) {
      const d = Math.hypot(o.x - s.x, o.y - s.y);
      // under fire from range with a brick tub in the tote: wall first, then answer from behind it
      const tub = s.tote.find(id => ITEMS[w.items[id].kind].build === 'wall');
      if (tub !== undefined && d > 6 && o.gadget && o.gadget.kind !== 'bat' && s.state === 'foot' && !s.preview && w.pieceCount(s.id) < T.maxPieces && b.skill > 0.3) { b.goal = G('cover', tub, o.id); b.flee = false; return; }
      const theirs = power(o);
      const stand = final || mine >= theirs * (0.95 - b.aggr * 0.3) || (d < 2.2 && s.comp > 30);
      if (stand) { b.goal = G('fight', o.id); b.goal.step = 2; b.flee = false; return; }
      if (!b.flee || g.t > 2) { const p = quietPoint(w, s, o, true); b.goal = G('roam', o.id, p.x, p.y); b.flee = true; return; }
    }
  }
  if (g.k === 'fight') {
    const o = w.shoppers[g.id];
    const d = o ? Math.hypot(o.x - s.x, o.y - s.y) : 99;
    const gone = !o || !alive(o) || d > 32 || (o.dept !== s.dept && !openDept(w, o.dept, 20));
    if (!gone && !final) {
      const theirs = power(o);
      // break off when it is going badly and there is somewhere to go
      const bail = (22 + (1 - lust) * 26 - b.aggr * 8) * (0.55 + 0.75 * b.skill);
      if (s.comp < bail && theirs > mine * 0.8 && d > 1.2) { const p = quietPoint(w, s, o, true); b.goal = G('roam', o.id, p.x, p.y); b.flee = true; return; }
      // defenders do not give chase; hunters lose interest when the pace is already ahead
      if (g.step === 2 && d > 9 && lust < 0.65) { b.goal = G('none'); return; }
      if (g.t > 9 + lust * 16 && time - b.hurtT > 3) { b.goal = G('none'); b.scrapAt = time + 6 + (1 - lust) * 14; return; }
    }
    if (!gone) return;
    b.goal = G('none');
  }
  if (g.k !== 'none') {
    if (g.k === 'roam') {
      if (b.flee) { const o = g.id >= 0 ? w.shoppers[g.id] : null; if (g.t < 14 && o && alive(o) && Math.hypot(o.x - s.x, o.y - s.y) < 16) return; }
      else if (g.t < 9) {
        // a prowl is interruptible by an opening
        if (!(lust > 0.5 && time > b.scrapAt)) return;
      }
    } else if (g.k === 'gear' || g.k === 'cover') { if (g.t < 28) return; }
    else if (g.k === 'stand') { if (g.t < 12 && w.stands[g.id].drop >= 0 && (!s.gadget || g.step === 7)) return; }
    else if (g.k === 'wait') { if (g.t < g.x) return; }
    else if (g.t < 25) return;
  }
  b.goal = G('none'); b.flee = false;

  const e = nearestEnemy(w, s, 22);
  const ed = e ? Math.hypot(e.x - s.x, e.y - s.y) : 99;

  // --- start something ---
  // sharp shoppers only pick a fight on a healthy bar
  if (time > b.scrapAt && lust > 0.25 && (final || s.comp > lerp(20, 58, b.skill))) {
    let best: Shopper | null = null, bs = 0;
    const cap = final ? 3 : P > 2.5 ? 2 : 1;
    for (const o of w.shoppers) {
      if (o === s || !alive(o) || o.protect > 0 || (o.comp < SPARE + 8 && !finishing(w, o))) continue;
      const d = Math.hypot(o.x - s.x, o.y - s.y);
      if (d > 24 || !sees(w, s, o.x, o.y, 24)) continue;
      if (attackersOn(w, o.id, s) >= cap) continue; // no pile-ons
      if (!lethal && time - o.lastHurt < 5) continue; // let them get up first
      const theirs = power(o);
      const edge = mine / Math.max(20, theirs) * (1 + (w.rng.next() - 0.5) * (1 - b.skill) * 0.9); // poor judges misread the odds
      // difficulty is how the floor treats the player: rookies are mostly left alone, a ruthless field hunts them
      const heat = o.bot ? 1 : lerp(0.45, 1.5, w.opts.skill);
      if (!final && edge * (o.bot ? 1 : lerp(0.6, 1.3, w.opts.skill)) < 1.25 - lust * 0.6) continue;
      if (!o.bot && w.opts.skill < 0.45 && attackersOn(w, o.id, s) >= 1) continue;
      const sc = edge * heat * (s.rival === o.id ? 1.8 : 1) * (1 + wallflower(w, o)) / (d + 6);
      if (sc > bs) { bs = sc; best = o; }
    }
    if (best && (final || w.rng.chance(0.25 + lust * 0.75))) { b.goal = G('fight', best.id); b.fists = w.rng.chance(lethal ? 0.35 : 0.6); return; }
    if (!best) b.scrapAt = time + (lethal ? 1.5 : 0.5);
  }
  // --- keep away from someone who would win ---
  if (e && ed < 6 + b.skill * 7 && power(e) > mine * 1.1 && !final && (lethal || s.comp < SPARE + 8) && (ed < 6 || sees(w, s, e.x, e.y, 20))) { const p = quietPoint(w, s, e, true); b.goal = G('roam', e.id, p.x, p.y); b.flee = true; return; }

  // --- kit ---
  if (!armed && ed > 6) { const st = standNear(w, s, final ? 10 : 24); if (st) { b.goal = G('stand', st.id); return; } }
  if (!armed && b.wantGear && b.gearTried < 10 && ed > 6) {
    const bay = gadgetBay(w, s, final ? 12 : 60);
    if (bay) { b.gearTried++; b.goal = G('gear', bay.id); return; }
  }
  if (b.persona === 'builder' && !final && ed > 8 && b.wallTried < 4 && w.pieceCount(s.id) < 2 && toteFree(w, s) >= 2 && !s.tote.some(id => ITEMS[w.items[id].kind].build === 'wall')) {
    const bay = kitBay(w, s, k => k.kind === 'bricks', 40);
    if (bay) { b.wallTried++; b.goal = G('gear', bay.id, 1); return; }
  }
  // --- fit and at a loose end: go and find somebody to bother ---
  if (s.comp > 52 && time > b.scrapAt - 3) {
    const o = company(w, s);
    if (o) { const a = s.id * 2.399; b.goal = G('roam', o.id, o.x + Math.cos(a) * 3, o.y + Math.sin(a) * 3); b.goal.step = 1; return; }
  }
  // --- prowl: drift between quiet spots, recovering composure ---
  const p = quietPoint(w, s, null, false);
  b.goal = G('roam', -1, p.x, p.y);
}

function decide(w: World, s: Shopper, b: Brain) {
  const g = b.goal;
  const c = myCart(w, s);
  const time = w.time;
  const lss = w.mode === 'lss';

  // --- closing time overrides everything ---
  const lead = 13 + b.skill * 16 + (s.id % 4);
  const danger = w.closed[s.dept] || (w.warn[s.dept] >= 0 && w.warn[s.dept] < lead) || (w.carpetR !== Infinity && Math.hypot(s.x - 42, s.y - 42) > Math.max(1.2, w.carpetR - 1.5));
  if (danger) {
    if (g.k !== 'evac' || g.t > 4) { const p = safePoint(w, s); b.goal = G('evac', -1, p.x, p.y); b.flee = true; }
    return;
  }
  if (g.k === 'evac') { b.goal = G('none'); b.flee = false; }
  // --- the one thing that is theirs: it comes before anything ordinary ---
  if (!(g.k === 'fight' && g.t < 3) && !(c && c.thief >= 0 && g.k !== 'move') && g.k !== 'steal' && g.k !== 'gear' && ownMove(w, s, b)) return;
  // --- the host has called something ---
  if (g.k === 'show') { if (wantsShow(w, s, b)) return; b.goal = G('none'); }
  else if (b.persona !== 'dummy' && w.ms.seg && !(c && c.thief >= 0) && !(lss && g.k === 'fight' && g.t < 6) && wantsShow(w, s, b)) { b.goal = G('show'); b.flee = false; b.foe = -1; return; }
  if (lss) { decideLss(w, s, b); return; }

  // ---------- Toy Run ----------
  const left = w.ms.duration - time;
  // --- someone is at my cart ---
  if (c && c.driver !== s.id && s.state === 'foot' && g.k !== 'defend') {
    const d = Math.hypot(c.x - s.x, c.y - s.y);
    if (c.thief >= 0 && d < 8 + b.skill * 22 && (d < 8 || sees(w, s, c.x, c.y, 30))) { b.goal = G('defend', c.thief); return; }
    // sharp shoppers go back as soon as a rival closes on a loaded, unattended cart
    if (b.skill > 0.7 && c.items.length >= 4 && d < 16 && g.k !== 'toCart') {
      for (const o of w.shoppers) if (o !== s && o.state === 'foot' && Math.hypot(o.x - c.x, o.y - c.y) < 3.5 && sees(w, s, o.x, o.y, 20)) { b.goal = G('toCart'); return; }
    }
  }
  // my cart is plugging a doorway: move it before anything else
  if (c && c.driver < 0 && c.thief < 0 && s.state === 'foot' && time > b.cartBan && g.k !== 'toCart' && g.k !== 'defend' && g.k !== 'fight' && g.t > 1 && inDoorway(w, c.x, c.y, 0.5)) { b.goal = G('toCart'); return; }
  // --- there is a price on my head: anyone closing in is there for one reason ---
  const seg = w.ms.seg;
  if (seg && seg.kind === 'bounty' && seg.phase === 'live' && seg.holder === s.id && g.k !== 'fight') {
    const o = nearestEnemy(w, s, 6);
    if (o && s.state === 'foot') {
      if (s.comp > 40 || b.aggr > 0.7) { b.goal = G('fight', o.id); b.goal.step = 2; } else if (!b.flee) { const p = quietPoint(w, s, o, true); b.goal = G('roam', o.id, p.x, p.y); b.flee = true; }
      return;
    }
  }
  // --- a driver on the floor and a full cart rolling free: drop everything ---
  if (left > 8 && time > b.looseAt && s.state !== 'ride' && b.skill > 0.2 && !s.act && !s.gold && s.comp > 30 && g.k !== 'steal' && g.k !== 'defend' && g.k !== 'run') {
    const t = looseCart(w, s, b);
    if (t) {
      const o = w.shoppers[t.owner], thief = b.persona === 'raider' || b.persona === 'brawler';
      // (how often a player gets this treatment follows the difficulty)
      const keen = (thief ? 0.8 : 0.1 + b.greed * 0.35) * (o.bot ? 1 : lerp(0.35, 1.15, w.opts.skill));
      b.looseAt = time + 6;
      if (w.rng.chance(keen)) { b.looseAt = time + lerp(80, 40, b.skill) * w.rng.range(0.7, 1.3); b.goal = G('steal', t.id); return; }
    }
  }
  // --- somebody drove off with my cart: go and get it back ---
  if (left > 8 && s.lostCart >= 0 && time - s.lostT < T.robbedTime * (0.1 + b.aggr * 0.5) && time > b.backAt && s.state !== 'ride' && s.comp > 40 && b.skill > 0.2 && !s.act && g.k !== 'steal' && g.k !== 'fight') {
    const t = w.carts[s.lostCart], have = c ? c.items.length : -2;
    if (t.owner < 0 || t.owner === s.id || t.items.length <= have + 1 || w.closed[deptAt(t.x, t.y)]) s.lostCart = -1;
    else {
      const d = Math.hypot(t.x - s.x, t.y - s.y);
      if (d < 22 && sees(w, s, t.x, t.y, 22)) {
        const o = t.driver >= 0 ? w.shoppers[t.driver] : null;
        if (!o) { b.backAt = time + 5; b.goal = G('steal', t.id); return; }
        if (o.protect <= 0 && (o.bot ? attackersOn(w, o.id, s) < 2 : attackersOn(w, o.id, s) < 1)) { b.backAt = time + 5; b.goal = G('fight', o.id); b.goal.step = 1; return; }
      } else if (d < 42 && w.nav.nearestFree(t.x, t.y, false, hp)) { b.backAt = time + 4; b.goal = G('roam', -1, hp.x, hp.y); b.goal.step = 2; return; }
      b.backAt = time + 1.5;
    }
  }
  // --- answering an attack: one shove back, not a feud ---
  if (time - b.hurtT < 1.0 && b.hurtBy >= 0 && g.k !== 'fight' && g.k !== 'defend' && s.state === 'foot') {
    const o = w.shoppers[b.hurtBy];
    const willing = (!!s.gadget && b.aggr > 0.3) || b.aggr > 0.6;
    if (alive(o) && willing && Math.hypot(o.x - s.x, o.y - s.y) < 9) { b.goal = G('fight', o.id); b.goal.step = 2; return; }
  }
  if (g.k === 'fight') {
    const o = w.shoppers[g.id];
    const d = o ? Math.hypot(o.x - s.x, o.y - s.y) : 99;
    const limit = g.step === 1 ? 9 : g.step === 2 ? 4 : g.step === 3 ? 14 : o && o.comp < 55 && s.comp > 50 ? 16 : 9;
    let over = !o || !alive(o) || g.t > limit || d > 22 || o.protect > 0;
    if (!over && g.step === 1 && o.state !== 'cart') over = true; // they let go: execute() already switched to the steal
    if (!over && s.comp < 35 && b.aggr < 0.9) over = true;
    if (!over) return;
    b.goal = G('none');
  }
  if (g.k === 'defend') {
    const th = c && c.thief >= 0 ? w.shoppers[c.thief] : null;
    if (c && s.state !== 'cart' && g.t < 12 && (th || Math.hypot(c.x - s.x, c.y - s.y) > 1.5)) return;
    b.goal = c && s.state !== 'cart' ? G('toCart') : G('none');
    if (b.goal.k !== 'none') return;
  }
  // --- wheels under them, a rival in front of them, a clear floor in between: the shopping can wait ---
  if (s.state === 'cart' && c && time > b.ramAt && left > 8 && s.comp > 35 && b.aggr > 0.22 && b.skill > 0.25 && !s.act && g.k !== 'run' && g.k !== 'guard' && g.k !== 'jump') {
    const o = ramTarget(w, s);
    if (o) { b.ramAt = time + lerp(42, 15, b.aggr) * w.rng.range(0.7, 1.4); b.goal = G('run', o.id); return; }
    b.ramAt = time + 0.6;
  }
  // --- a ramp going spare: every one of them is a stamp and a prize box ---
  if (s.state === 'cart' && c && time > b.jumpAt && left > 10 && s.comp > 30 && b.skill > 0.2 && !s.act && !s.gold && g.k !== 'run' && g.k !== 'guard' && g.k !== 'jump') {
    const p = rampToJump(w, s, 15 + b.aggr * 8);
    if (p) { b.jumpAt = time + w.rng.range(14, 34); if (p.owner === s.id || w.rng.chance(0.45 + b.aggr * 0.45)) { b.goal = G('jump', p.id); return; } }
    else b.jumpAt = time + 1.2;
  }
  if (g.k !== 'none' && g.t < 45) {
    // commitments stay unless they became pointless
    if (g.k === 'shop') { const bay = w.map.bays[g.id]; if (bay.items.length && !w.closed[bay.dept]) return; }
    else if (g.k === 'steal' || g.k === 'snatch') { const t = w.carts[g.id]; if (t.owner !== s.id && t.driver < 0 && (g.k === 'steal' || t.items.length) && g.t < 16) return; }
    else if (g.k === 'guard') { if (g.t < 6) return; }
    else if (g.k === 'wait') { if (g.t < g.x) return; }
    else if (g.k === 'ride') { if (g.t < 30) return; }
    else if (g.k === 'stand') { if (g.t < 9 && w.stands[g.id].drop >= 0 && !s.gadget) return; }
    else if (g.k === 'run') { if (g.t < 4 && s.state === 'cart') return; }
    else return;
  }
  const prev = g.k;
  b.goal = G('none'); b.flee = false;
  if (b.persona === 'dummy') { b.goal = G('wait', -1, 1); return; }
  // slower shoppers take a breath between jobs
  if (b.skill < 0.5 && prev !== 'wait' && prev !== 'none' && prev !== 'toCart' && w.rng.chance(0.75 - b.skill)) { b.goal = G('wait', -1, (0.6 - b.skill) * w.rng.range(1.5, 5)); return; }

  // --- no cart: get one ---
  if (!c) { b.goal = G('getCart'); return; }

  const cFree = cartFree(w, c), tFree = toteFree(w, s);
  const onFoot = s.state === 'foot';
  const elective = left > 8 && s.comp > 45 && !stays(w, s);

  // --- unfinished business: go and find the one who did it ---
  if (elective && s.rival >= 0 && time > b.grudgeAt && s.state !== 'ride' && b.aggr + s.heat[s.rival] * 0.06 > 0.45) {
    const o = w.shoppers[s.rival], d = Math.hypot(o.x - s.x, o.y - s.y);
    if (alive(o) && o.protect <= 0 && attackersOn(w, o.id, s) < 2) {
      if (d < 18 && sees(w, s, o.x, o.y, 18)) { b.grudgeAt = time + 22; b.goal = G('fight', o.id); b.goal.step = 3; return; }
      // not in sight: the hot-headed know roughly where to look
      if ((b.aggr > 0.55 || kept(w, s) === o.id) && s.heat[s.rival] > 4 && d < 45 && w.nav.nearestFree(o.x, o.y, s.state === 'cart', hp)) { b.grudgeAt = time + 8; b.goal = G('roam', -1, hp.x, hp.y); return; }
    }
    b.grudgeAt = Math.max(b.grudgeAt, time + 2);
  }
  // --- a weapon going spare on the way past: nearly everybody wants a turn ---
  if (elective && !s.gadget && s.state !== 'ride' && time > b.standAt) {
    const st = standNear(w, s, 9 + b.aggr * 14);
    if (st) { b.goal = G('stand', st.id); return; }
    b.standAt = time + 1.5;
  }
  // --- a getaway car with nobody in it ---
  if (elective && b.aggr > 0.42 && s.state !== 'ride' && time > b.rideAt && left > 60) {
    for (const r of w.rides) {
      if (r.driver >= 0 || Math.hypot(r.x - s.x, r.y - s.y) > (onFoot ? 34 : 18) || w.closed[deptAt(r.x, r.y)]) continue;
      b.rideAt = time + w.rng.range(70, 140); b.goal = G('ride', r.id); return;
    }
    b.rideAt = time + 5;
  }
  // --- gear up (the ones who like trouble) ---
  if (b.wantGear && !s.gadget && b.gearTried < 3 && s.state !== 'ride' && time > 20 && left > 60) {
    const bay = gadgetBay(w, s, 20);
    if (bay && (tFree >= 2 || cFree >= 2)) { b.gearTried++; b.goal = G('gear', bay.id); return; }
  }
  // loose boxes nearby are free points
  if (tFree > 0 || (s.state === 'cart' && cFree > 0)) {
    let bi = -1, bd = 9;
    for (const it of w.items) {
      if (it.loc !== Loc.Ground) continue;
      const d = Math.hypot(it.x - s.x, it.y - s.y);
      const bulk = ITEMS[it.kind].bulk;
      if (b.ignore.includes(it.id) || (b.upgrading && bulk > 1 && it.moved < time - 20)) continue; // thrown out, out of reach, or other people's cast-offs
      if (d < bd && bulk <= (s.state === 'cart' ? cFree : tFree) && !w.closed[deptAt(it.x, it.y)]) { bd = d; bi = it.id; }
    }
    if (bi >= 0) { b.goal = G('pickup', bi); return; }
  }
  // a stray cart jammed in a doorway nearby: boot it through
  if (elective && onFoot && b.skill > 0.3 && (!s.gadget || s.gadget.kind === 'bat') && g.k !== 'clear') for (const t of w.carts) {
    if (t === c || t.driver >= 0 || t.thief >= 0 || Math.hypot(t.x - s.x, t.y - s.y) > 9 || Math.hypot(t.vx, t.vy) > 0.4 || !inDoorway(w, t.x, t.y, 0.6)) continue;
    if (t.owner >= 0 && Math.hypot(w.shoppers[t.owner].x - t.x, w.shoppers[t.owner].y - t.y) < 14) continue;
    if (w.shoppers.some(o => o !== s && o.brain && (o.brain as Brain).goal.k === 'clear' && (o.brain as Brain).goal.id === t.id)) continue;
    b.goal = G('clear', t.id); return;
  }
  // --- theft: an unattended cart clearly better than mine ---
  const thief = b.persona === 'raider' || b.persona === 'brawler';
  if (elective && time > b.stealAt && b.skill > (thief ? 0.3 : 0.5)) {
    const t = stealTarget(w, s, b);
    if (t) { b.stealAt = time + lerp(150, 60, b.skill) * (thief ? 1 : 2.5) * w.rng.range(0.7, 1.4); b.goal = G('steal', t.id); return; }
    b.stealAt = time + 2;
  }
  // a neutral cart with boxes in it is anyone's
  if (elective && onFoot) for (const t of w.carts) {
    if (t.owner >= 0 || t.driver >= 0 || t.thief >= 0 || t.items.length <= c.items.length + 1 || (t.id === b.shunId && time < b.shunT)) continue;
    if (Math.hypot(t.x - s.x, t.y - s.y) < 12 && sees(w, s, t.x, t.y, 14) && !w.closed[deptAt(t.x, t.y)]) { b.goal = G('steal', t.id); return; }
  }
  // --- snatch from a parked cart or raid an open bin on the way past ---
  if (elective && time > b.snatchAt && tFree >= 1 && b.skill > 0.3 && (thief || b.greed > 0.75)) {
    let bt: Cart | null = null, bd = 11;
    for (const t of w.carts) {
      if (t.owner < 0 || t.owner === s.id || t.driver >= 0 || !t.items.length || Math.hypot(t.vx, t.vy) > 0.5) continue;
      const o = w.shoppers[t.owner];
      if (alive(o) && Math.hypot(o.x - t.x, o.y - t.y) < 7) continue;
      const top = ITEMS[w.items[t.items[t.items.length - 1]].kind];
      if (top.bulk > tFree) continue;
      const d = Math.hypot(t.x - s.x, t.y - s.y);
      if (d < bd && sees(w, s, t.x, t.y, 12) && !w.closed[deptAt(t.x, t.y)]) { bd = d; bt = t; }
    }
    if (bt) { b.snatchAt = time + lerp(90, 25, b.skill) * w.rng.range(0.7, 1.3); b.goal = G('snatch', bt.id); return; }
    let bp: Piece | null = null; bd = 14;
    for (const p of w.pieces) {
      if (!p.alive || p.kind !== 'bin' || p.owner === s.id || !p.items.length) continue;
      const o = w.shoppers[p.owner];
      if (alive(o) && Math.hypot(o.x - p.x, o.y - p.y) < 8) continue;
      if (ITEMS[w.items[p.items[p.items.length - 1]].kind].bulk > tFree) continue;
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      if (d < bd && sees(w, s, p.x, p.y, 14)) { bd = d; bp = p; }
    }
    if (bp) { b.snatchAt = time + lerp(90, 25, b.skill) * w.rng.range(0.7, 1.3); b.goal = G('raid', bp.id); return; }
    b.snatchAt = time + 2;
  }
  // --- raiders shake a driver off a much better cart; brawlers pick a short scrap with whoever is ahead ---
  const itching = !!s.gadget && s.gadget.kind !== 'marbles' && b.aggr > 0.25; // holding something that begs to be used
  if (elective && (thief || itching) && time > b.scrapAt && b.skill > 0.35 && s.state !== 'ride') {
    const have = c.items.length;
    let best: Shopper | null = null, bs = 0, kind = 0;
    for (const o of w.shoppers) {
      if (o === s || !alive(o) || o.protect > 0) continue;
      const d = Math.hypot(o.x - s.x, o.y - s.y);
      if (d > 16 || !sees(w, s, o.x, o.y, 16) || attackersOn(w, o.id, s) > 0) continue;
      let sc = 0, k = 0;
      if (o.cartId >= 0 && o.state === 'cart' && w.carts[o.cartId].items.length - have >= 3) { sc = (w.carts[o.cartId].items.length - have) / (d + 5); k = 1; }
      else if ((s.gadget || b.persona === 'brawler') && d < 13 && o.state !== 'ride' && (itching || o.tote.length >= 2 || (b.persona === 'brawler' && o.score >= s.score))) { sc = (0.3 + o.tote.length * 0.1) / (d + 5); k = 0; }
      if (sc > bs) { bs = sc; best = o; kind = k; }
    }
    if (best) { b.scrapAt = time + lerp(80, 22, b.skill) * (itching || b.persona === 'brawler' ? 0.55 : 1.1) * w.rng.range(0.7, 1.4); b.goal = G('fight', best.id); b.goal.step = kind; return; }
    b.scrapAt = time + 2.5;
  }
  // the restock is announced: go if there is room for small boxes
  if (w.ms.restockIn >= 0 && w.ms.restockIn < 14 && (cFree >= 3 || tFree >= 2) && Math.hypot(s.x - 42, s.y - 42) < 46 && b.greed > 0.5 && b.skill > 0.3) {
    const a = (s.id * 1.7 + Math.floor(time / 3) * 0.9) % 6.283; // mill about the display rather than queue
    b.goal = G('roam', -1, 42 + Math.cos(a) * 5.2, 42 + Math.sin(a) * 5.2);
    return;
  }
  // endgame: lock the tag by holding the handle
  if (left < 14 + b.skill * 22 && c.items.length >= 3 && b.skill > 0.3) {
    if (s.state !== 'cart') { b.goal = G('toCart'); return; }
    if (cFree <= 0 || left < 12) { b.goal = G('guard'); return; }
  }
  // builders fetch a tent kit early and set up a bin once the cart has something worth stashing
  if ((b.persona === 'builder' || w.rules.kit || (b.skill > 0.55 && b.greed > 0.62)) && b.skill > 0.3 && left > 90) {
    const mineBin = w.binOf(s.id);
    if (!mineBin && b.binTried < 3) {
      const tent = [...s.tote, ...c.items].find(id => w.items[id].kind === 'tent');
      if (tent !== undefined && c.items.length >= 5 && Math.hypot(c.x - s.x, c.y - s.y) < 6 && !inDoorway(w, s.x, s.y, 3)) { b.binTried++; b.goal = G('bin', tent); return; }
      if (tent === undefined && b.gearTried < (w.rules.kit ? 1 : 6) && (cFree >= 2 || tFree >= 2)) {
        const kb = kitBay(w, s, k => k.kind === 'tent', 48);
        if (kb) { b.gearTried++; b.goal = G('gear', kb.id, 1); return; }
      }
    }
    // a half wall across the approach keeps dashing carts off the bin
    if (mineBin && b.wallTried < 2 && w.pieceCount(s.id) < 3 && Math.hypot(mineBin.x - s.x, mineBin.y - s.y) < 9 && onFoot) {
      const tub = [...s.tote, ...(Math.hypot(c.x - s.x, c.y - s.y) < 2 ? c.items : [])].find(id => w.items[id].kind === 'bricks');
      if (tub !== undefined) { b.wallTried++; b.goal = G('wall', tub, mineBin.id); return; }
    }
  }
  // the ones who like to fly: a track kit, a stretch of open floor, and a run at it
  if ((b.rampy || (w.rules.kit && !b.rampTried)) && b.skill > 0.25 && left > 60 && time > 25 && b.rampTried < 4 && s.flown.length < T.flyerStamps && w.pieceCount(s.id) < T.maxPieces - 1 && !(w.pieces.some(p => p.alive && p.kind === 'ramp' && p.owner === s.id && !s.flown.includes(p.id)))) {
    const near = Math.hypot(c.x - s.x, c.y - s.y) < 6;
    const kit = [...s.tote, ...(near ? c.items : [])].find(id => w.items[id].kind === 'track');
    if (kit !== undefined && near) {
      const q = rampSpot(w, s.x, s.y, 24);
      b.rampTried++;
      if (q) { b.goal = G('ramp', kit, q.x, q.y); b.goal.step = 0; b.rampRot = q.rot; return; }
    } else if (kit === undefined && b.gearTried < 8 && (cFree >= 2 || tFree >= 2)) {
      const kb = kitBay(w, s, k => k.kind === 'track', b.persona === 'builder' ? 40 : 22);
      if (kb) { b.gearTried++; b.goal = G('gear', kb.id, 1); return; }
    }
  }
  const myBin = w.binOf(s.id);
  if (myBin && s.tote.length >= 2 && binTakes(w, s, myBin) && Math.hypot(myBin.x - s.x, myBin.y - s.y) < 40) { b.goal = G('stock', myBin.id); return; }

  // --- upgrade: once the cart is full, a small box is worth the same as a bulky one in half the space ---
  if (b.skill > 0.42 && left > 25) {
    if (cFree < 1) b.upgrading = true;
    if (b.upgrading && cFree < 2 && tFree < 4 + 0 && time > b.cartBan) {
      const reach = s.state === 'cart' || Math.hypot(c.x - s.x, c.y - s.y) < 2.1;
      const keep = (id: number) => { const k = w.items[id].kind; return (k === 'tent' && !w.binOf(s.id) && b.binTried < 3) || (!!ITEMS[k].gadget && b.wantGear && !s.gadget) || ITEMS[k].bulk < 2 || w.red.has(id); };
      let big = -1, bb = 1, inCart = false;
      for (const id of s.tote) { const k = ITEMS[w.items[id].kind].bulk; if (!keep(id) && k > bb) { bb = k; big = id; } }
      if (big < 0) for (const id of c.items) { const k = ITEMS[w.items[id].kind].bulk; if (!keep(id) && k > bb && k <= tFree) { bb = k; big = id; inCart = true; } }
      // only worth it while small boxes are still on a shelf within a sensible trip
      if (big >= 0 && bestBay(w, s, b, true, lerp(28, 60, b.skill), 4)) {
        if (inCart && !reach) { b.goal = G('toCart'); return; }
        b.goal = G('dump', big); return;
      }
    }
  }

  // shopping: through the cart while it has room, then top up the tote
  if (cFree > 0) {
    if (s.state !== 'cart' && time > b.cartBan && (s.tote.length >= 3 || tFree <= 0 || Math.hypot(c.x - s.x, c.y - s.y) < 12)) { b.goal = G('toCart'); return; }
    const bay = (b.upgrading ? bestBay(w, s, b, true) : null) ?? bestBay(w, s, b, false);
    if (bay) { b.goal = G('shop', bay.id); return; }
  }
  if (tFree > 0) {
    // a full cart is a target: the sharper the shopper, the shorter the leash
    const leash = cFree <= 0 ? lerp(46, 20, b.skill) : 999;
    const bay = (b.upgrading ? bestBay(w, s, b, true, leash) : null) ?? bestBay(w, s, b, cFree <= 0 && tFree < 2, leash);
    if (bay) { b.goal = G('shop', bay.id); return; }
  }
  // full up: troublemakers go joyriding or hunting, everyone else guards
  if (thief && time > b.rideAt && onFoot && left > 40) {
    for (const r of w.rides) {
      if (r.driver >= 0 || Math.hypot(r.x - s.x, r.y - s.y) > 30 || w.closed[deptAt(r.x, r.y)]) continue;
      b.rideAt = time + w.rng.range(80, 160); b.goal = G('ride', r.id); return;
    }
    b.rideAt = time + 10;
  }
  if (thief && b.skill > 0.4 && w.rng.chance(0.5)) {
    // the scoreboard is public: drift towards one of the front-runners and see what turns up
    const tops = w.shoppers.filter(o => o !== s && alive(o) && o.score >= s.score - 2 && o.cartId >= 0 && !w.closed[o.dept]).sort((p, q) => q.score - p.score).slice(0, 4);
    if (tops.length) {
      const o = tops[w.rng.int(tops.length)], oc = w.carts[o.cartId];
      const a = w.rng.range(0, 6.283);
      if (w.nav.nearestFree(oc.x + Math.cos(a) * 6, oc.y + Math.sin(a) * 6, s.state === 'cart', hp)) { b.goal = G('roam', -1, hp.x, hp.y); return; }
    }
    const p = w.map.recovery[w.rng.int(9)];
    b.goal = G('roam', -1, p.x + w.rng.range(-3, 3), p.y + w.rng.range(-3, 3));
    return;
  }
  if (s.state !== 'cart') {
    if (time > b.cartBan) { b.goal = G('toCart'); return; }
    // the cart is out of reach for now: keep watch over it on foot
    const a = w.rng.range(0, 6.283);
    if (w.nav.nearestFree(c.x + Math.cos(a) * 5, c.y + Math.sin(a) * 5, false, hp)) b.goal = G('roam', -1, hp.x, hp.y); else b.goal = G('wait', -1, 2);
    return;
  }
  b.goal = G('guard');
}

// ---------- fighting ----------
/**
 * Nobody swings at a player out of nowhere: a rival going for one squares up first, long enough to be read (longer on
 * the easier levels), and only one of them does it at a time (two when ruthless), so a crowd comes at you as a queue
 * rather than a pile. Rivals fighting each other skip all this. True: go.
 */
function telegraph(w: World, s: Shopper, b: Brain, o: Shopper, k: TellKind, wind: number): boolean {
  if (o.bot) return true;
  if (s.tellK && s.tellOn === o.id) { s.tellK = k; return s.tellT <= 0; }
  let busy = 0;
  for (const x of w.shoppers) {
    if (x === s || !x.brain || !alive(x)) continue;
    const g = (x.brain as Brain).goal;
    if ((x.tellK && x.tellOn === o.id) || ((g.k === 'fight' && g.id === o.id) && (x.atkT > 0 || x.charge > 0 || x.tackleT > 0 || (x.combo > 0 && x.comboT > 0) || x.fireCd > 0))) busy++;
  }
  if (busy >= (b.skill > 0.85 ? 2 : 1)) return false;
  s.tellK = k; s.tellOn = o.id;
  s.tellT = s.tellD = Math.max(T.tellMin, lerp(T.tellEasy, T.tellHard, b.skill) - wind);
  w.emit('tell', { a: s.id, b: o.id, k, n: Math.round((s.tellT + wind) * 1000) });
  return false;
}
export const dropTell = (s: Shopper) => { s.tellK = ''; s.tellOn = -1; s.tellT = 0; };

export function fight(w: World, s: Shopper, b: Brain, o: Shopper) {
  const cmd = s.cmd;
  const lss = w.mode === 'lss';
  if (s.state === 'cart') {
    // ram them if they are on foot and we are feeling it, otherwise let go and scrap
    const c = w.carts[s.cartId];
    const cd = Math.hypot(o.x - c.x, o.y - c.y);
    if (b.aggr > 0.65 && o.state === 'foot' && cd > 3.2) {
      b.ram = true; goTo(w, s, b, o.x + o.vx * 0.25, o.y + o.vy * 0.25, 0.5);
      // lined up on a clear run: kick off for the extra speed
      if (s.boostCd <= 0 && b.skill > 0.35 && c.speed > 3 && cd > 2.5 && cd < 9 && Math.abs(angleDiff(Math.atan2(o.y - c.y, o.x - c.x), c.yaw)) < 0.22 && w.los(c.x, c.y, o.x, o.y)) cmd.attack = !s.prevAttack;
      return;
    }
    cmd.release = true; return;
  }
  if (s.state === 'ride') { b.ram = true; goTo(w, s, b, o.x + o.vx * 0.4, o.y + o.vy * 0.4, 0.4); return; }
  const dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy);
  const los = d < 3 || w.los(s.x, s.y, o.x, o.y);
  const ux = dx / (d || 1), uy = dy / (d || 1);
  if (lss && s.gadget && s.gadget.kind !== 'marbles') {
    // nobody gets shot out of the show by accident: a beaten shopper is worth a shove, not a clip of foam
    const bare = b.fists || (o.comp < SPARE + 10 && !finishing(w, o));
    if (s.hands !== bare) { cmd.actions.push({ a: 'hands', v: bare }); return; }
  }
  let g = s.gadget && !s.hands && !s.gold ? s.gadget : null;
  // marbles are a trap, not a weapon: tip them out with someone bearing down, back off, then use fists
  if (s.gadget && s.gadget.kind === 'marbles') {
    const closing = -(o.vx * ux + o.vy * uy);
    if (b.baitT <= 0 && d > 2.4 && d < 6.5 && closing > 2.5 && los && o.state === 'foot' && !w.hazardAt(s.x, s.y, 'marbles') && b.skill > 0.25) b.baitT = 1.3;
    if (b.baitT > 0) {
      b.baitT -= dt;
      if (s.hands) cmd.actions.push({ a: 'hands', v: false });
      const away = Math.atan2(-uy, -ux);
      cmd.mx = -ux; cmd.my = -uy; cmd.sprint = b.baitT < 0.9; cmd.aimYaw = away;
      // the bag empties behind the heels: turn tail first
      if (!s.hands && b.baitT > 0.5 && Math.abs(angleDiff(s.yaw, away)) < 0.7 && s.atkT <= 0 && s.atkCd <= 0) cmd.attack = !s.prevAttack;
      return;
    }
    if (!s.hands) cmd.actions.push({ a: 'hands', v: true });
    g = null;
  } else b.baitT = 0;
  const ranged = !!g && (g.kind === 'blaster' || g.kind === 'balls' || g.kind === 'gunk');
  // aim with human sloppiness: tracking lag plus a wandering error that shrinks with skill
  const lead = g && g.kind === 'balls' ? d / T.ballSpeed : g && g.kind === 'blaster' ? d / T.dartSpeed : g && g.kind === 'gunk' ? 0.32 + d * 0.05 : 0;
  const k = Math.min(1, (3 + b.skill * 13) * dt);
  b.aimX += ((o.x + o.vx * lead * b.skill) - b.aimX) * k;
  b.aimY += ((o.y + o.vy * lead * b.skill) - b.aimY) * k;
  b.aimErrT -= dt;
  if (b.aimErrT <= 0) { b.aimErrT = 0.25 + w.rng.next() * 0.4; b.aimErr = (w.rng.next() - 0.5) * 2 * (1 - b.skill) * 0.3; }
  const aim = Math.atan2(b.aimY - s.y, b.aimX - s.x) + (ranged ? b.aimErr : 0);
  b.strafeT -= dt;
  if (b.strafeT <= 0) {
    b.strafeT = 0.6 + w.rng.next() * 1.2; b.strafe = -b.strafe;
    b.tackleOk = b.skill > 0.2 && s.comp > 30 && w.rng.chance(0.2 + 0.5 * b.aggr);
  }
  const weave = 0.3 + b.skill * 0.6;
  if (g && g.kind === 'blaster') {
    const want = 8;
    if (!los || d > 17) { goTo(w, s, b, o.x, o.y, 1); return; }
    cmd.mx = ux * clamp((d - want) * 0.5, -1, 1) - uy * b.strafe * weave; cmd.my = uy * clamp((d - want) * 0.5, -1, 1) + ux * b.strafe * weave;
    cmd.aimYaw = aim; cmd.brace = d > 5;
    cmd.attack = g.reload <= 0 && ((d < 5 && b.skill > 0.8) || Math.abs(angleDiff(aim, s.yaw)) < 0.25);
    // at a player: level it, let them see it, then empty the clip
    if (cmd.attack && !o.bot && w.time >= b.burstAt) { if (telegraph(w, s, b, o, 'blaster', d / T.dartSpeed)) { b.burstAt = w.time + 1.3; dropTell(s); } else cmd.attack = false; }
    return;
  }
  if (g && g.kind === 'balls') {
    if (!los || d > 13) { goTo(w, s, b, o.x, o.y, 1); return; }
    cmd.mx = ux * clamp((d - 6.5) * 0.5, -1, 1) - uy * b.strafe * weave; cmd.my = uy * clamp((d - 6.5) * 0.5, -1, 1) + ux * b.strafe * weave;
    cmd.aimYaw = aim;
    cmd.attack = (d < 5 && b.skill > 0.8) || Math.abs(angleDiff(aim, s.yaw)) < 0.2;
    return;
  }
  if (g && g.kind === 'gunk') {
    // lobbed: land it on their feet (or just ahead of a driver's wheels)
    if (!los || d > 12) { goTo(w, s, b, o.x, o.y, 1); return; }
    cmd.mx = ux * clamp((d - 6) * 0.5, -1, 1) - uy * b.strafe * weave; cmd.my = uy * clamp((d - 6) * 0.5, -1, 1) + ux * b.strafe * weave;
    cmd.aimYaw = aim;
    b.throwD = Math.hypot(b.aimX - s.x, b.aimY - s.y) * (1 + b.aimErr);
    // no sense soaking someone who is already dripping unless they are about to get away
    cmd.attack = ((d < 5 && b.skill > 0.5) || Math.abs(angleDiff(aim, s.yaw)) < 0.2) && d > 2.5 && (o.gunkT < 1 || o.state !== 'foot');
    return;
  }
  const bat = !!g && g.kind === 'bat', noodle = !!g && g.kind === 'noodle';
  // sure of the distance when sharp; clumsier shoppers swing early and hit air
  const range = (bat ? T.batRange + 0.3 : noodle ? T.noodleRange + 0.3 : T.jabRange + 0.05) - 0.25 + Math.max(0, 0.55 - b.skill) * 1.2;
  // against a driver, come at the flank: a front shove will not shake the handle loose
  let tx = o.x, ty = o.y;
  if (o.state === 'cart' && !g) {
    const cy = w.carts[o.cartId].yaw;
    const side = (s.x - o.x) * -Math.sin(cy) + (s.y - o.y) * Math.cos(cy) > 0 ? 1 : -1;
    tx = o.x - Math.sin(cy) * side * 0.9 - Math.cos(cy) * 0.3; ty = o.y + Math.cos(cy) * side * 0.9 - Math.sin(cy) * 0.3;
  }
  // unarmed against a blaster: use cover on the way in if we carry a wall
  if (lss && !g && d > 5 && o.gadget && (o.gadget.kind === 'blaster' || o.gadget.kind === 'balls') && los && !s.act && !s.preview && w.pieceCount(s.id) < T.maxPieces) {
    const tub = s.tote.find(id => ITEMS[w.items[id].kind].build === 'wall');
    if (tub !== undefined) { b.goal = G('cover', tub, o.id); return; }
  }
  const oFacing = o.state === 'foot' && Math.cos(o.yaw) * -ux + Math.sin(o.yaw) * -uy > 0.5;
  const oGuard = o.brace && oFacing;
  if (b.chargeHold > 0) {
    // winding up a charge or a home-run swing: keep it held, keep them in front
    b.chargeHold -= dt;
    cmd.attack = b.chargeHold > 0 && d < range + 2.5;
    cmd.aimYaw = Math.atan2(dy, dx);
    if (d > range - 0.3) { cmd.mx = ux; cmd.my = uy; } else { cmd.mx = -uy * b.strafe * 0.3; cmd.my = ux * b.strafe * 0.3; }
  } else if (d > range) {
    if (los && d < 5) { const m = Math.hypot(tx - s.x, ty - s.y) || 1; cmd.mx = (tx - s.x) / m; cmd.my = (ty - s.y) / m; cmd.sprint = true; }
    else goTo(w, s, b, tx, ty, 0.8);
    cmd.aimYaw = Math.atan2(dy, dx);
    // a running start, a clear line and nobody braced for it: leave the ground
    if (!g && b.tackleOk && los && s.state === 'foot' && s.tackleCd <= 0 && s.shoveCd <= 0 && s.atkCd <= 0 && s.speed >= T.tackleMinSpeed && d > 1.7 && d < (o.bot ? 3.3 : 5.2) && !oGuard && o.downT <= 0 && o.downImm <= 0 && o.dodgeT <= 0 &&
      Math.abs(angleDiff(Math.atan2(s.vy, s.vx), Math.atan2(dy, dx))) < 0.22) { cmd.sprint = true; if (telegraph(w, s, b, o, 'tackle', 0.16) && d < 3.3) { cmd.attack = !s.prevAttack; b.tackleOk = false; dropTell(s); } }
  } else {
    cmd.mx = -uy * b.strafe * 0.5; cmd.my = ux * b.strafe * 0.5;
    // a long weapon is wasted nose to nose: keep them at the end of it
    if ((bat || noodle) && b.skill > 0.35 && d < range - 0.45) { cmd.mx -= ux * 0.8; cmd.my -= uy * 0.8; }
    cmd.aimYaw = Math.atan2(dy, dx);
    const ready = s.atkCd <= 0 && s.atkT <= 0 && (!!g || s.shoveCd <= 0);
    if (ready) {
      const chain = !g && s.combo > 0 && s.comboT > 0;
      // a beat of hesitation before each swing, shorter the sharper the shopper; a chain flows unless they fumble it
      if (!b.hesOn) { b.hesOn = true; b.hesT = chain ? lerp(0.9, 0, b.skill) * w.rng.range(0.3, 1.3) : (noodle ? lerp(0.3, 0, b.skill) : lerp(0.75, 0.02, b.skill)) * w.rng.range(0.5, 1.5);
        // (at a player the beat is spent squaring up, where it can be seen)
        if (!o.bot && !chain) b.hesT = Math.max(0, b.hesT - lerp(T.tellEasy, T.tellHard, b.skill)); }
      b.hesT -= dt;
      if (b.hesT <= 0) { // the swing goes where they are looking, wherever their feet are pointed
        const flow = chain || (noodle && s.combo > 0 && s.comboT > 0);
        cmd.attack = (flow || telegraph(w, s, b, o, bat ? 'bat' : noodle ? 'noodle' : 'jab', bat ? T.batWind : noodle ? T.noodleWind : T.jabWind)) && !s.prevAttack;
        if (cmd.attack) dropTell(s);
        // a guard in the way calls for the slow, heavy answer
        if (cmd.attack && b.skill > 0.4) {
          if (!g && !chain && (oGuard ? w.rng.chance(0.3 + b.skill * 0.6) : (!!o.act || o.tauntT > 0.4 || (!!o.gadget && o.gadget.reload > 0.6)) ? w.rng.chance(0.6) : w.rng.chance(0.06))) b.chargeHold = T.chargeMin + 0.14 + w.rng.next() * 0.2;
          else if (bat && (oGuard || o.downT > 0.4 || o.charge > 0 || o.tauntT > 0.5 || w.rng.chance(0.12 * b.skill))) b.chargeHold = T.batWind + 0.12 + w.rng.next() * 0.25;
        }
      }
    } else b.hesOn = false;
  }
  // reactions: read the wind-up and answer it. One roll per incoming move decides whether it is answered at all.
  const cue = o.tellK && o.tellOn === s.id && o.tellK !== 'blaster' ? o.tellK : ''; // (only ever at a player's seat)
  const threat = o.atkT > 0 || o.tackleT > 0 || o.charge > 0 || cue !== '';
  if (threat && d < (o.tackleT > 0 || cue === 'tackle' ? 4.2 : o.atkKind === 'bat' || o.atkKind === 'homer' || o.atkKind === 'noodle' || cue === 'bat' || cue === 'noodle' ? 2.9 : 2.3) && s.state === 'foot' && b.chargeHold <= 0) {
    if (b.reactT === 0) b.reactRoll = w.rng.next();
    b.reactT += dt;
    if (b.reactT > 0.34 - b.skill * 0.26 && oFacing) {
      const ok = o.atkKind || cue, r = b.reactRoll, sk = b.skill;
      const face = () => { cmd.brace = true; cmd.attack = false; cmd.mx = cmd.my = 0; cmd.sprint = false; cmd.aimYaw = Math.atan2(dy, dx); };
      const back = () => { cmd.dodge = true; cmd.mx = -ux; cmd.my = -uy; };
      const side = () => { cmd.dodge = true; cmd.mx = -uy * b.strafe; cmd.my = ux * b.strafe; };
      const canDodge = s.dodgeCd <= 0;
      if (o.tackleT > 0 || cue === 'tackle') { if (r < sk * 0.5 && !ranged) face(); else if (r < sk * 0.9 && canDodge) side(); }
      else if (o.charge > 0) { /* a slow wind-up: in reach, keep hitting (a hit knocks it out of their hands); out of reach, stay there */ if (d > range && sk > 0.5) { cmd.mx = -ux; cmd.my = -uy; cmd.attack = false; } }
      else if (ok === 'charge' || ok === 'homer') { if (r < sk * 0.7 && canDodge) back(); }
      else if (ok === 'bat') { if (r < sk * 0.55 && canDodge) back(); else if (r < sk * 0.8 && !ranged && s.atkT <= 0) face(); }
      else if (ok === 'haymaker') { if (r < sk * 0.45 && !ranged && s.atkT <= 0) face(); else if (r < sk * 0.7 && canDodge) side(); }
      else if ((ok === 'jab' || ok === 'noodle' || ok === 'shove') && r < sk * 0.3 && !ranged && s.combo === 0 && s.atkT <= 0) face();
    }
  } else b.reactT = 0;
}

// Slide a build preview around until it is legal, then hold E. Returns 'done' | 'fail' | 'busy'.
export function buildAt(w: World, s: Shopper, b: Brain, item: number, cx: number, cy: number, rot: number, spread: number, close = false): 'done' | 'fail' | 'busy' {
  const g = b.goal, cmd = s.cmd;
  const it = w.items[item];
  if (!it || it.loc === Loc.Gone) return 'done';
  if (g.t > 11 && !close) { if (s.preview) cmd.actions.push({ a: 'cancel' }); return 'fail'; }
  if (!s.preview) { if ((close ? g.n : g.step) > 60) return 'fail'; cmd.actions.push({ a: 'build', item }); if (close) g.n++; else g.step++; return 'busy'; }
  if (s.act && s.act.kind === 'build') { cmd.buildX = s.preview.x; cmd.buildY = s.preview.y; cmd.aimYaw = Math.atan2(s.preview.y - s.y, s.preview.x - s.x); cmd.interact = true; return 'busy'; }
  if (rot >= 0 && s.preview.rot !== rot) { cmd.actions.push({ a: 'rot' }); cmd.buildX = cx; cmd.buildY = cy; return 'busy'; }
  const mine = myCart(w, s);
  // never fence the cart in with our own kit (unless that is the idea)
  if (!s.preview.ok || (mine && !close && Math.hypot(s.preview.x - mine.x, s.preview.y - mine.y) < 2.5)) {
    const n = close ? g.n++ : g.step++;
    const a = n * 2.4, r = Math.min(spread, 0.5 * Math.floor(n / 3));
    cmd.buildX = cx + Math.cos(a) * r; cmd.buildY = cy + Math.sin(a) * r;
    if (rot < 0 && n % 5 === 4) cmd.actions.push({ a: 'rot' });
    if (n > 60) { cmd.actions.push({ a: 'cancel' }); return 'fail'; }
    return 'busy';
  }
  cmd.buildX = s.preview.x; cmd.buildY = s.preview.y;
  cmd.aimYaw = Math.atan2(s.preview.y - s.y, s.preview.x - s.x);
  cmd.interact = true;
  return 'busy';
}

// ---------- acting ----------
function execute(w: World, s: Shopper, b: Brain) {
  const cmd = s.cmd;
  const g = b.goal;
  g.t += dt;
  const c = myCart(w, s);
  const lss = w.mode === 'lss';
  switch (g.k) {
    case 'none': return;
    case 'move': doMove(w, s, b); return;
    case 'wait': {
      // idle with the brake on
      if (s.state === 'cart') { cmd.throttle = 0; cmd.dodge = s.speed > 0.5; }
      return;
    }
    case 'evac': {
      // bring the cart only if already holding it
      if (goTo(w, s, b, g.x, g.y, 2.2)) { b.goal = G('none'); b.flee = false; }
      else if (!b.pathOk && g.t > 1.5) { const p = w.map.recovery[4]; g.x = p.x + ((s.id % 5) - 2); g.y = p.y + 8; }
      return;
    }
    case 'roam': {
      if (lss && !b.flee) {
        // prowling: walk, do not jog into trouble (unless trouble is the idea)
        if (goTo(w, s, b, g.x, g.y, 2, s.comp > 70 || g.step === 1) || g.t > 22 || (!b.pathOk && g.t > 2)) b.goal = G('none');
        return;
      }
      if (goTo(w, s, b, g.x, g.y, 2.5, s.state !== 'cart' || b.flee) || g.t > 25 || (!b.pathOk && g.t > 2)) { b.goal = G('none'); b.flee = false; }
      return;
    }
    case 'guard': {
      if (s.state !== 'cart') { b.goal = G('toCart'); return; }
      // last seconds with the cart tucked in somewhere tight: just hold the handle
      if (!lss && w.ms.duration - w.time < 40 && w.nav.blocked(c!.x, c!.y, true)) { cmd.throttle = 0; b.watchT = 0; b.stuckT = 0; return; }
      // keep rolling so nobody gets a clean side shove
      if (g.step === 0) {
        // a long, slow beat along clear floor: near the bin if there is one, never where other carts are milling
        const bin = w.binOf(s.id);
        const hx = bin && bin.items.length ? bin.x : c!.x, hy = bin && bin.items.length ? bin.y : c!.y;
        let bs = -1e9;
        for (let k = 0; k < 10; k++) {
          const a = w.rng.range(0, 6.283), r = bin && bin.items.length ? w.rng.range(3, 7) : w.rng.range(7, 16);
          const x = hx + Math.cos(a) * r, y = hy + Math.sin(a) * r;
          if (x < 2 || y < 2 || x > 82 || y > 82 || w.nav.blocked(x, y, true) || inDoorway(w, x, y, 2.5)) continue;
          let near = 12;
          for (const o of w.carts) { if (o === c) continue; const d = Math.hypot(o.x - x, o.y - y); if (d < near) near = d; }
          const sc = near + w.rng.next() * 3 - (deptAt(x, y) !== s.dept ? 3 : 0);
          if (sc > bs) { bs = sc; g.x = x; g.y = y; }
        }
        g.step = bs > -1e8 ? 1 : 0;
        if (!g.step) return;
      }
      if (goTo(w, s, b, g.x, g.y, 2.5, false, 2) || (!b.pathOk && w.time - b.planAt > 0.5)) g.step = 0;
      cmd.sprint = false;
      return;
    }
    case 'shop': case 'gear': {
      const bay = w.map.bays[g.id];
      const f: Focus = { kind: 'bay', id: bay.id };
      const def = ITEMS[bay.kind];
      if (g.k === 'gear' && g.step >= 1) {
        // open the box we just took
        if (s.state === 'cart') { park(w, s, b); return; }
        if (s.gadget) { b.goal = G('none'); return; }
        const id = [...s.tote, ...(c && Math.hypot(c.x - s.x, c.y - s.y) < 2 ? c.items : [])].find(i => ITEMS[w.items[i].kind].gadget);
        if (id === undefined || g.t > 40) { b.goal = G('none'); return; }
        if (!s.act) cmd.actions.push({ a: 'open', item: id });
        return;
      }
      if (!bay.items.length) { b.goal = G('none'); return; }
      const viaCart = s.state === 'cart';
      // cart is full but the tote has room: let go and carry it by hand
      if (viaCart && cartFree(w, c!) < def.bulk && toteFree(w, s) >= def.bulk && Math.hypot(bay.x - s.x, bay.y - s.y) < 36) { park(w, s, b); return; }
      // a cart with room should come along; go fetch it first
      if (!viaCart && c && w.time > b.cartBan && cartFree(w, c) >= def.bulk && g.k === 'shop' && Math.hypot(c.x - s.x, c.y - s.y) < 30 && s.state === 'foot' && toteFree(w, s) < T.toteCap) {
        b.goal = G('toCart'); return;
      }
      const free = viaCart ? cartFree(w, c!) : toteFree(w, s);
      if (free < def.bulk) {
        if (g.k === 'gear' && !viaCart && s.tote.length) { cmd.actions.push({ a: 'drop', item: s.tote[0] }); return; }
        b.goal = G('none'); return;
      }
      if (inReach(w, s, f)) {
        if (viaCart) { cmd.throttle = 0; cmd.dodge = s.speed > 0.6; cmd.aimYaw = w.carts[s.cartId].yaw; }
        else cmd.aimYaw = Math.atan2(bay.y - s.y, bay.x - s.x);
        if (g.k === 'gear') {
          tap(s, b, f);
          const got = [...s.tote, ...(viaCart ? c!.items : [])].some(i => w.items[i].kind === bay.kind);
          if (got) { b.tapT = 0; if (g.x === 1) b.goal = G('none'); else g.step = 1; }
        } else if (b.skill < 0.5 && g.y < (0.5 - b.skill) * 3) g.y += dt; // fumbling for a grip
        else hold(s, f);
        return;
      }
      if (viaCart) {
        // park where a cart fits; if the shelf is out of reach from there, go the last steps on foot
        if (goTo(w, s, b, bay.px, bay.py, bay.cartOk ? 0.3 : 0.9) || (!bay.cartOk && Math.hypot(bay.px - c!.x, bay.py - c!.y) < 1.6 && s.speed < 1)) {
          if (toteFree(w, s) >= def.bulk) cmd.release = true; else { b.avoid = bay.id; b.goal = G('none'); }
        }
      } else goTo(w, s, b, bay.ax, bay.ay, 0.3);
      if ((!b.pathOk && g.t > 1.5) || g.t > 32) { b.avoid = bay.id; b.goal = G('none'); }
      return;
    }
    case 'toCart': {
      if (!c) { b.goal = G('none'); return; }
      if (s.state === 'cart') { b.goal = G('none'); return; }
      if (s.state === 'ride') { cmd.release = true; return; }
      handlePos(c, hp);
      const fH: Focus = { kind: 'handle', id: c.id };
      if (inReach(w, s, fH)) {
        cmd.aimYaw = Math.atan2(c.y - s.y, c.x - s.x);
        const sx = c.x + Math.cos(c.yaw) * CART_DRIVER, sy = c.y + Math.sin(c.yaw) * CART_DRIVER;
        w.collide(sx, sy, T.shopperR, c.z, true);
        if (!(w.hit && Math.hypot(w.cx - sx, w.cy - sy) > 0.25) && w.rayHit(sx, sy, c.x, c.y, c.z + 0.35) < 1) {
          // the handle side is across a partition from the cart itself: knock it clear rather than take hold
          cmd.aimYaw = c.yaw; cmd.aimX = s.x + Math.cos(c.yaw) * 3; cmd.aimY = s.y + Math.sin(c.yaw) * 3;
          if (Math.abs(angleDiff(s.aimYaw, c.yaw)) < 0.5) cmd.attack = (g.step++ % 80) < 4;
          if (g.t > 9) { b.cartBan = w.time + 40; b.goal = G('none'); }
          return;
        }
        if (s.tote.length && cartFree(w, c) > 0 && g.step === 0) { hold(s, { kind: 'side', id: c.id }); if (!s.act && g.t > 0.5 && s.pressed) g.step = 1; return; }
        if (s.noGrip <= 0) gripCart(w, s, c);
        return;
      }
      // the handle is behind the cart; approach from there
      toHandle(w, s, b, c);
      if (g.t > 30 || (!b.pathOk && g.t > 3 && Math.hypot(c.x - s.x, c.y - s.y) > 3)) {
        // cannot get to it right now (boxed in or wedged): work from the tote for a while
        b.cartBan = w.time + 20; b.goal = G('none');
      }
      return;
    }
    case 'getCart': {
      if (s.cartId >= 0) { b.goal = G('toCart'); return; }
      if (s.state === 'ride') { cmd.release = true; return; }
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
      if (g.t > 40) b.goal = G('none');
      return;
    }
    case 'steal': case 'snatch': {
      const t = w.carts[g.id];
      if (s.state === 'cart') { park(w, s, b); return; }
      if (s.state === 'ride') { cmd.release = true; return; }
      if (t.owner === s.id) { b.stole = true; b.goal = G('none'); return; }
      if (t.driver >= 0) { b.goal = G('none'); return; }
      if (g.k === 'snatch' && (!t.items.length || toteFree(w, s) < ITEMS[w.items[t.items[t.items.length - 1]].kind].bulk || g.step >= 2)) { b.goal = G('none'); return; }
      const f: Focus = { kind: g.k === 'steal' ? 'handle' : 'side', id: t.id };
      // hands on it already: hang on, whatever the cart does (the rules say when it has got away)
      if (g.k === 'steal' && s.act && s.act.kind === 'retag' && s.act.a === t.id) { cmd.aimYaw = Math.atan2(t.y - s.y, t.x - s.x); hold(s, f); return; }
      if (inReach(w, s, f)) {
        cmd.aimYaw = Math.atan2(t.y - s.y, t.x - s.x);
        // deal with the owner first if they are right on top of us
        if (t.owner >= 0) { const o = w.shoppers[t.owner]; if (o.state === 'foot' && o.downT <= 0 && o.protect <= 0 && o.noGrip <= 0.3 && Math.hypot(o.x - s.x, o.y - s.y) < 1.6 && s.shoveCd <= 0 && !s.act) { cmd.aimYaw = Math.atan2(o.y - s.y, o.x - s.x); cmd.attack = (s.combo > 0 && s.comboT > 0) || telegraph(w, s, b, o, 'jab', T.jabWind); if (cmd.attack) dropTell(s); return; } }
        if (g.k === 'snatch') { const had = g.x; g.x = s.tote.length + 1; if (g.x > had && had > 0) g.step++; }
        // a rolling cart shakes the hold off: let it settle (an attempt already running keeps going)
        if (g.k === 'steal' && !s.act && Math.hypot(t.vx, t.vy) > (isLoose(w, t) ? 2 : 0.9)) return;
        hold(s, f);
        return;
      }
      const there = g.k === 'steal' ? toHandle(w, s, b, t) : goTo(w, s, b, t.x, t.y, 1.3);
      // as near as it gets and still out of reach (the far side of a shelf): forget that one for a while
      if ((!b.pathOk && g.t > 2) || (there && g.t > 3)) { b.shunId = t.id; b.shunT = w.time + 45; b.goal = G('none'); }
      return;
    }
    case 'raid': {
      const p = w.pieces[g.id];
      if (s.state === 'cart') { park(w, s, b); return; }
      if (!p || !p.alive || !p.items.length || g.t > 16 || g.step >= 2 || toteFree(w, s) < ITEMS[w.items[p.items[p.items.length - 1]].kind].bulk) { b.goal = G('none'); return; }
      const f: Focus = { kind: 'bin', id: p.id };
      if (inReach(w, s, f)) {
        cmd.aimYaw = Math.atan2(p.y - s.y, p.x - s.x);
        const had = g.x; g.x = s.tote.length + 1; if (g.x > had && had > 0) g.step++;
        hold(s, f); return;
      }
      const half = (p.rot % 2 ? p.x1 - p.x0 : p.y1 - p.y0) / 2;
      goTo(w, s, b, p.x + p.ox * (half + 0.9), p.y + p.oy * (half + 0.9), 0.45);
      if (!b.pathOk && g.t > 2) b.goal = G('none');
      return;
    }
    case 'defend': {
      if (!c) { b.goal = G('getCart'); return; }
      if (s.state === 'cart') { b.goal = G('none'); return; }
      const th = c.thief >= 0 ? w.shoppers[c.thief] : null;
      // knock the thief off the handle (any hit cancels a retag), then take it back
      if (th && Math.hypot(th.x - s.x, th.y - s.y) < 9) { fight(w, s, b, th); return; }
      handlePos(c, hp);
      if (inReach(w, s, { kind: 'handle', id: c.id })) { if (s.noGrip <= 0) gripCart(w, s, c); return; }
      toHandle(w, s, b, c);
      return;
    }
    case 'fight': {
      const o = w.shoppers[g.id];
      if (!o || !alive(o)) {
        // put them on the floor ourselves? a moment for the cameras
        if (o && o.lastAttacker === s.id && s.state === 'foot' && w.rng.chance(b.persona === 'brawler' ? 0.6 : b.persona === 'raider' ? 0.35 : 0.15)) b.tauntAt = w.time + 0.25;
        b.goal = G('none'); b.chargeHold = 0; return;
      }
      if (lss) {
        if (!finishing(w, o) && ((o.downT > 0 && o.lastAttacker === s.id) || o.comp < SPARE)) {
          // point made: take a bow, leave them there, and find something else to do for a bit
          if (o.downT > 0 && w.rng.chance(0.35 + b.aggr * 0.4)) b.tauntAt = w.time + 0.9;
          const p = quietPoint(w, s, o, false);
          b.goal = G('roam', -1, p.x, p.y); b.flee = false; b.chargeHold = 0; b.scrapAt = w.time + w.rng.range(12, 24); return;
        }
      }
      // a shaken-off driver leaves a cart for the taking
      if (!lss && o.state === 'foot' && o.cartId >= 0 && s.state === 'foot' && (g.step === 1 || o.noGrip > 0.4 || isLoose(w, w.carts[o.cartId]))) {
        const oc = w.carts[o.cartId];
        if (oc.driver < 0 && oc.items.length > (c ? c.items.length : -1) + (s.lostCart === oc.id ? 1 : 3) && Math.hypot(oc.x - s.x, oc.y - s.y) < 6 && !spared(w, s, oc)) { b.goal = G('steal', oc.id); return; }
        if (g.step === 1 && g.t > 1) { b.goal = G('none'); return; }
      }
      fight(w, s, b, o);
      return;
    }
    case 'show': doShow(w, s, b, g); return;
    case 'cover': {
      // throw up a half wall between us and a shooter, then duck behind it
      const o = w.shoppers[g.x];
      if (!o || !alive(o)) { if (s.preview) cmd.actions.push({ a: 'cancel' }); b.goal = G('none'); return; }
      const dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy) || 1;
      const r = buildAt(w, s, b, g.id, s.x + (dx / d) * 1.5, s.y + (dy / d) * 1.5, Math.abs(dx) > Math.abs(dy) ? 1 : 0, 1.5);
      if (r === 'busy') { if (!s.act) { cmd.brace = true; cmd.aimYaw = Math.atan2(dy, dx); } return; }
      b.goal = G('fight', o.id); b.goal.step = 2;
      return;
    }
    case 'dump': {
      // throw out something bulky to make room for small boxes: out of the cart into the tote, then onto the floor
      const it = w.items[g.id];
      if (s.state === 'cart') { park(w, s, b); return; }
      if (!c || g.t > 5) { b.goal = G('none'); return; }
      if (it.loc === Loc.Cart && it.ref === c.id) { if (toteFree(w, s) < ITEMS[it.kind].bulk) b.goal = G('none'); else if (g.step++ % 6 === 0) cmd.actions.push({ a: 'toTote', item: it.id }); return; }
      if (it.loc === Loc.Tote && it.ref === s.id) {
        cmd.aimYaw = Math.atan2(s.y - c.y, s.x - c.x); // away from the cart
        if (Math.abs(angleDiff(cmd.aimYaw, s.yaw)) > 0.6 && g.t < 1.5) return;
        cmd.actions.push({ a: 'drop', item: it.id }); b.ignore.push(it.id); if (b.ignore.length > 10) b.ignore.shift();
      }
      b.goal = G('none');
      return;
    }
    case 'clear': {
      const t = w.carts[g.id];
      const d = w.map.doors.find(k => t.x > k.x0 - 0.6 && t.x < k.x1 + 0.6 && t.y > k.y0 - 0.6 && t.y < k.y1 + 0.6);
      if (s.state !== 'foot' || t.driver >= 0 || !d || g.t > 9) { b.goal = G('none'); return; }
      // from our side of the door, straight through to the other
      const sg = d.axis === 0 ? (s.x <= t.x ? 1 : -1) : (s.y <= t.y ? 1 : -1);
      const nx = d.axis === 0 ? sg : 0, ny = d.axis === 0 ? 0 : sg;
      if (!goTo(w, s, b, t.x - nx * 1.2, t.y - ny * 1.2, 0.45)) return;
      cmd.aimYaw = Math.atan2(ny, nx); cmd.aimX = s.x + nx * 3; cmd.aimY = s.y + ny * 3;
      if (Math.abs(angleDiff(s.aimYaw, cmd.aimYaw)) < 0.4) cmd.attack = (g.step++ % 75) < 4;
      return;
    }
    case 'pickup': {
      const it = w.items[g.id];
      // (standing over it for a while with nothing to show for it: it has fallen where hands do not go)
      if (it.loc !== Loc.Ground || g.t > 10) { if (it.loc === Loc.Ground) b.ignore.push(it.id); b.goal = G('none'); return; }
      const f: Focus = { kind: 'item', id: it.id };
      if (inReach(w, s, f) && it.z < 0.7) { tap(s, b, f); cmd.dodge = s.state === 'cart' && s.speed > 1; return; }
      goTo(w, s, b, it.x, it.y, 0.9);
      if (!b.pathOk && g.t > 2) b.goal = G('none');
      return;
    }
    case 'bin': {
      // park, unfold the tent kit beside the cart, then stash the tote in it
      if (s.state === 'cart') { park(w, s, b); return; }
      if (w.binOf(s.id)) { b.goal = G('stock', w.binOf(s.id)!.id); return; }
      if (g.x === 0 && g.y === 0) { g.x = s.x; g.y = s.y; }
      const r = buildAt(w, s, b, g.id, g.x, g.y, -1, 3.5);
      if (r !== 'busy') b.goal = G('none');
      return;
    }
    case 'wall': {
      if (s.state === 'cart') { park(w, s, b); return; }
      const p = w.pieces[g.x];
      if (!p || !p.alive) { if (s.preview) cmd.actions.push({ a: 'cancel' }); b.goal = G('none'); return; }
      // parallel to the opening, far enough out to leave working room
      const half = (p.rot % 2 ? p.x1 - p.x0 : p.y1 - p.y0) / 2;
      const r = buildAt(w, s, b, g.id, p.x + p.ox * (half + 2.6), p.y + p.oy * (half + 2.6), p.rot % 2 ? 1 : 0, 2);
      if (r !== 'busy') b.goal = G('none');
      return;
    }
    case 'ramp': {
      // leave the cart at the start of the run-up, step forward and unfold the kit
      const d = (b.rampRot + 1) % 4, ux = [1, 0, -1, 0][d], uy = [0, 1, 0, -1][d];
      if (s.state === 'cart') {
        if (Math.hypot(g.x - ux * 5.5 - c!.x, g.y - uy * 5.5 - c!.y) < 1.2 || goTo(w, s, b, g.x - ux * 5.5, g.y - uy * 5.5, 1.1)) { park(w, s, b); return; }
        if ((!b.pathOk && g.t > 2) || g.t > 20) b.goal = G('none');
        return;
      }
      if (g.step === 0) {
        if (Math.hypot(g.x - s.x, g.y - s.y) > 9) { b.goal = G('none'); return; }
        const it = w.items[g.id]; // the kit rides in the cart as far as here
        if (it.loc === Loc.Cart) { if (toteFree(w, s) < 2) cmd.actions.push({ a: 'toCart', item: s.tote.find(id => ITEMS[w.items[id].kind].bulk <= cartFree(w, c!)) ?? s.tote[0] }); else cmd.actions.push({ a: 'toTote', item: g.id }); if (g.t > 26) b.goal = G('none'); return; }
        if (g.t < 24 && !goTo(w, s, b, g.x - ux * 3.9 - uy * 1.2, g.y - uy * 3.9 + ux * 1.2, 0.5)) { if (!b.pathOk && g.t > 3) b.goal = G('none'); return; }
        if (Math.hypot(g.x - ux * 3.9 - uy * 1.2 - s.x, g.y - uy * 3.9 + ux * 1.2 - s.y) > 1.6) { b.rampTried++; b.goal = G('none'); return; } // (no getting there)
        g.step = 1; g.t = 0;
      }
      const r = buildAt(w, s, b, g.id, g.x, g.y, b.rampRot, 0);
      if (r === 'busy') return;
      b.goal = r === 'done' ? G('toCart') : G('none'); if (r === 'done') b.jumpAt = w.time;
      return;
    }
    case 'jump': {
      const p = w.pieces[g.id];
      if (s.state !== 'cart' || !p || !p.alive || g.t > 16) { b.goal = G('none'); return; }
      const k = c!, u = uphill(p), run = runUp(p);
      cmd.aimYaw = k.yaw;
      if (k.fly > 0) {
        if (g.step < 3) { g.step = 3; b.trickAt = w.rng.chance(b.skill * 0.55) ? w.rng.range(0.03, 0.34 + (1 - b.skill) * 0.5) : 9; }
        cmd.throttle = 1;
        if (k.fly > b.trickAt && k.tricks === 0) cmd.taunt = !s.prevTaunt;
        return;
      }
      if (g.step === 3) { b.goal = G('none'); return; } // down again, one way or the other
      const along = (k.x - p.x) * u.x + (k.y - p.y) * u.y, side = (k.x - p.x) * -u.y + (k.y - p.y) * u.x;
      if (g.step === 0) {
        if (!(along < 1.4 - run && along > -2.1 - run && Math.abs(side) < 0.8) && !goTo(w, s, b, p.x - u.x * run, p.y - u.y * run, 0.8)) { if (!b.pathOk && g.t > 2) b.goal = G('none'); return; }
        g.step = 1; g.t = 0;
      }
      // nose on the middle of the strip, then floor it
      const ax = p.x + u.x * (along + 2.4), ay = p.y + u.y * (along + 2.4), diff = angleDiff(Math.atan2(ay - k.y, ax - k.x), k.yaw);
      if (along > -1.7 && k.ramp < 0 && (Math.abs(side) > 1.05 || Math.abs(diff) > 0.7)) { b.goal = G('none'); return; }
      b.ram = true;
      cmd.steer = clamp(diff * 3, -1, 1); cmd.throttle = Math.abs(diff) > 1.2 ? 0.12 : Math.abs(diff) > 0.5 ? 0.35 : 1;
      cmd.sprint = Math.abs(diff) < 0.2;
      if (g.t > 7) b.goal = G('none');
      return;
    }
    case 'stock': {
      const p = w.pieces[g.id];
      if (!p.alive || !binTakes(w, s, p) || g.t > 25) { b.goal = G('none'); return; }
      if (s.state === 'cart') {
        // drive up close, then let go
        // leave the cart well short: the pocket between the bin and its wall is no place for it
        if (Math.hypot(p.x - s.x, p.y - s.y) < 7.5 || goTo(w, s, b, p.x + p.ox * 6, p.y + p.oy * 6, 1.5) || (!b.pathOk && g.t > 2)) park(w, s, b);
        return;
      }
      const f: Focus = { kind: 'bin', id: p.id };
      if (inReach(w, s, f)) { cmd.aimYaw = Math.atan2(p.y - s.y, p.x - s.x); hold(s, f); return; }
      const half = (p.rot % 2 ? p.x1 - p.x0 : p.y1 - p.y0) / 2;
      if (goTo(w, s, b, p.x + p.ox * (half + 0.9), p.y + p.oy * (half + 0.9), 0.45) || !b.pathOk) { if (g.t > 6) b.goal = G('none'); }
      return;
    }
    case 'stand': {
      const st = w.stands[g.id];
      if (!st || st.drop < 0 || (s.gadget && (g.step !== 7 || s.gadget.ammo > 2)) || s.state === 'ride') { b.goal = G('none'); return; }
      const f: Focus = { kind: 'drop', id: st.drop };
      if (inReach(w, s, f)) { if (s.state !== 'cart') cmd.aimYaw = Math.atan2(st.y - s.y, st.x - s.x); tap(s, b, f); if (s.state === 'cart') cmd.throttle = 0.4; return; }
      goTo(w, s, b, st.x, st.y, 0.8);
      if (!b.pathOk && g.t > 1.5) { b.goal = G('none'); b.standAt = w.time + 12; }
      return;
    }
    case 'run': {
      // the ram run: nose round, build speed, kick off for the last few metres
      const o = w.shoppers[g.id];
      if (s.state !== 'cart' || !alive(o) || o.state === 'ride' || o.downT > 0 || g.t > 4) { b.goal = G('none'); return; }
      // aim where they will be by the time the cart gets there
      const lead = clamp(Math.hypot(o.x - c!.x, o.y - c!.y) / Math.max(5, s.speed), 0, 0.9) * (0.4 + b.skill * 0.6);
      const dx = o.x + o.vx * lead - c!.x, dy = o.y + o.vy * lead - c!.y, d = Math.hypot(dx, dy), diff = angleDiff(Math.atan2(dy, dx), c!.yaw);
      if ((g.t > 0.5 && Math.abs(diff) > 1.3) || d < 0.6) { b.goal = G('none'); return; }
      b.ram = true; cmd.aimYaw = c!.yaw;
      cmd.steer = clamp(diff * 3, -1, 1); cmd.throttle = Math.abs(diff) > 0.7 ? 0.5 : 1; cmd.sprint = Math.abs(diff) < 0.3;
      const look = 0.9 + s.speed * 0.2;
      if (d > look + 0.6 && w.nav.blocked(c!.x + Math.cos(c!.yaw) * look, c!.y + Math.sin(c!.yaw) * look, false) && g.t > 0.6) { b.goal = G('none'); return; }
      if (s.boostCd <= 0 && Math.abs(diff) < 0.2 && d < 6.5 && s.speed > 4.5) cmd.attack = !s.prevAttack;
      return;
    }
    case 'ride': {
      // joyride: hop in a ride-on, broadside the fullest cart in sight, hop out for the spill
      const r = w.rides[g.id];
      if (s.state === 'cart') { park(w, s, b); return; }
      if (s.state === 'foot') {
        if (g.step > 0 || r.driver >= 0 || g.t > 25) { b.goal = G('none'); return; }
        const f: Focus = { kind: 'ride', id: r.id };
        if (inReach(w, s, f)) { tap(s, b, f); return; }
        goTo(w, s, b, r.x, r.y, 1.2);
        if (!b.pathOk && g.t > 2) b.goal = G('none');
        return;
      }
      if (g.step === 0) { g.step = 1; g.t = 0; g.y = -1; g.x = -1; }
      if (s.speed < 1.2) g.step++; else g.step = 1;
      if (g.t > 24 || s.comp < 40 || g.step > 200) { cmd.release = true; return; }
      // somebody on foot dead ahead is too good to steer round
      const ry = w.rides[s.rideId].yaw;
      for (const o of w.shoppers) {
        if (o === s || (o.state !== 'foot' && o.state !== 'cart') || o.protect > 0 || o.downT > 0 || o.impactImm > 0 || w.time - o.bump < 4) continue;
        const od = Math.hypot(o.x - s.x, o.y - s.y);
        if (od > 10 || od < 1 || Math.abs(angleDiff(Math.atan2(o.y - s.y, o.x - s.x), ry)) > 0.4 || !w.los(s.x, s.y, o.x, o.y)) continue;
        b.ram = true; goTo(w, s, b, o.x + o.vx * 0.25, o.y + o.vy * 0.25, 0.3); return;
      }
      let tc: Cart | null = g.y >= 0 ? w.carts[g.y] : null;
      if (!tc || !tc.items.length || tc.owner === s.id || tc.spillProt > 0) {
        tc = null; let bs = 0;
        for (const o of w.carts) {
          if (o.owner === s.id || o.items.length < 3 || o.spillProt > 0 || w.closed[deptAt(o.x, o.y)]) continue;
          const d = Math.hypot(o.x - s.x, o.y - s.y);
          if (d > 40) continue;
          const sc = o.items.length / (d + 10);
          if (sc > bs) { bs = sc; tc = o; }
        }
        g.y = tc ? tc.id : -1;
      }
      if (!tc) {
        // nothing worth hitting: do a lap of the pads
        if (g.x < 0) g.x = w.rng.int(9);
        const p = w.map.recovery[g.x];
        if (goTo(w, s, b, p.x, p.y, 3) || !b.pathOk) g.x = w.rng.int(9);
        return;
      }
      // line up on the flank: a broadside needs a side-on hit at speed
      const side = (s.x - tc.x) * -Math.sin(tc.yaw) + (s.y - tc.y) * Math.cos(tc.yaw) > 0 ? 1 : -1;
      const d = Math.hypot(tc.x - s.x, tc.y - s.y);
      b.ram = true;
      if (d > 7) goTo(w, s, b, tc.x - Math.sin(tc.yaw) * side * 5, tc.y + Math.cos(tc.yaw) * side * 5, 2.5);
      else goTo(w, s, b, tc.x + tc.vx * 0.3, tc.y + tc.vy * 0.3, 0.3);
      if (d < 2.2 && s.speed < 3) cmd.release = true;
      return;
    }
  }
}

function resetCmd(c: Cmd) {
  c.mx = c.my = 0; c.throttle = c.steer = 0;
  c.sprint = c.interact = c.attack = c.brace = c.dodge = c.release = c.dismantle = c.taunt = false;
  c.target = null;
}

function dummy(w: World, s: Shopper, b: Brain) {
  // the practice shopper: wheels the player's cart a short way off once the lesson calls for it, then dawdles
  const tut = w.ms.tut;
  const me = w.shoppers[0];
  if (!tut || tut.step !== 2) { if (s.state === 'cart' && tut && tut.step > 2) s.cmd.release = true; return; }
  if (!b.stole) {
    const c = me.cartId >= 0 ? w.carts[me.cartId] : null;
    if (!c) { b.stole = true; return; }
    // walk up to the handle like anyone else; take it once there (or after a few seconds, so the lesson never stalls)
    handlePos(c, hp);
    const near = Math.hypot(hp.x - s.x, hp.y - s.y) < 1.5;
    if (!near && tut.t < 7) { goTo(w, s, b, c.x + Math.cos(c.yaw) * (CART_HANDLE - 0.35), c.y + Math.sin(c.yaw) * (CART_HANDLE - 0.35), 0.4); return; }
    if (tut.t < 0.6) return;
    if (c.driver >= 0) releaseHandle(w, me, true);
    if (s.cartId >= 0) { w.carts[s.cartId].owner = -1; w.carts[s.cartId].thief = -1; }
    me.cartId = -1; c.owner = s.id; s.cartId = c.id; c.thief = -1;
    if (!near) { s.x = c.x + Math.cos(c.yaw) * -1; s.y = c.y + Math.sin(c.yaw) * -1; }
    gripCart(w, s, c);
    w.emit('retagDone', { a: s.id, b: c.id, n: c.items.length, k: '0' });
    b.stole = true; b.gearTried = 0; b.lastSeen = w.time - 1.5;
    return;
  }
  if (s.state === 'cart') {
    // amble around the near corner of Games: never far from the bays, slow enough to catch on foot
    const laps = [[17, 6], [9, 6], [6, 10], [9, 6]];
    const p = laps[b.gearTried % laps.length];
    const pause = w.time - b.lastSeen < 2.5; // stand still between legs: an easy side shove
    if (pause) { s.cmd.throttle = 0; s.cmd.dodge = s.speed > 0.3; return; }
    if (goTo(w, s, b, p[0], p[1], 1.6, false)) { b.gearTried++; b.lastSeen = w.time; }
    s.cmd.throttle = Math.min(s.cmd.throttle, 0.42); s.cmd.sprint = false;
  }
  // shaken off: stand there looking sheepish and let the player retag
}

// Something fast is about to arrive: most people jump out of the way of a cart, and the sharp ones catch a ball.
function incoming(w: World, s: Shopper, b: Brain): boolean {
  const cmd = s.cmd;
  if (w.time > b.diveT) b.diveBy = -1;
  const eta = (x: number, y: number, vx: number, vy: number, r: number) => {
    const sp = Math.hypot(vx, vy), dx = s.x - x, dy = s.y - y, f = (dx * vx + dy * vy) / (sp || 1);
    return f > 0 && Math.abs(dx * -vy + dy * vx) / (sp || 1) < r ? f / sp : 9;
  };
  if (s.dodgeCd <= 0 && s.dodgeT <= 0) for (const h of [...w.carts, ...w.rides]) {
    if (h.driver === s.id || h.speed < T.impactSpeed || Math.abs(h.x - s.x) > 6 || Math.abs(h.y - s.y) > 6) continue;
    const key = 'steer' in h && 'owner' in h ? h.id : 1000 + h.id;
    if (b.diveBy === key) continue;
    let t = eta(h.x, h.y, h.vx, h.vy, 0.85);
    if (h.fly > 0) { // one coming down out of the air: it is where it lands that matters
      t = (h.vz + Math.sqrt(Math.max(0, h.vz * h.vz + 2 * T.launchGravity * h.z))) / T.launchGravity;
      if (Math.hypot(h.x + h.vx * t - s.x, h.y + h.vy * t - s.y) > T.slamR + 0.4) continue;
    }
    if (t > 0.34) continue;
    // one roll per cart: the slow, the distracted and the unlucky just stand there
    b.diveBy = key; b.diveT = w.time + 1.6;
    if (!w.rng.chance((0.2 + b.skill * 0.4) * (b.goal.k === 'fight' || s.act ? 0.5 : 1))) continue;
    const sp = h.speed || 1, side = (s.x - h.x) * -h.vy + (s.y - h.y) * h.vx > 0 ? 1 : -1;
    cmd.dodge = !s.prevDodge; cmd.mx = -h.vy / sp * side; cmd.my = h.vx / sp * side; cmd.interact = false; cmd.attack = false; cmd.brace = false;
    return true;
  }
  if (!s.gadget) for (const p of w.projs) {
    if (p.dead || p.kind !== 'ball' || p.owner < 0 || p.owner === s.id) continue;
    const t = eta(p.x, p.y, p.vx, p.vy, 0.7);
    if (t > 0.28) continue;
    if (b.diveBy !== 2000 + p.id) { b.diveBy = 2000 + p.id; b.diveT = w.time + 1; b.reactRoll = w.rng.next(); }
    if (b.reactRoll > (temper(s.id).move === 'return' ? 0.85 : b.skill * 0.45)) return false; // (Nell gets nearly all of them)
    cmd.brace = true; cmd.attack = false; cmd.interact = false; cmd.sprint = false; cmd.aimYaw = Math.atan2(-p.vy, -p.vx);
    return true;
  }
  return false;
}
// Empty hands going past a TRY ME stand: who could resist.
function passing(w: World, s: Shopper, b: Brain) {
  if (s.gadget || s.act || s.preview || s.gold || s.cmd.interact || s.cmd.attack || b.goal.k === 'stand' || w.mode === 'practice') return;
  for (const st of w.stands) {
    if (st.drop < 0 || Math.abs(st.x - s.x) > 1.5 || Math.abs(st.y - s.y) > 1.5) continue;
    tap(s, b, { kind: 'drop', id: st.drop }); return;
  }
}

export function botThink(w: World, s: Shopper) {
  const b = s.brain as Brain;
  const cmd = s.cmd;
  const keepAim = cmd.aimYaw;
  resetCmd(cmd);
  cmd.aimYaw = keepAim;
  b.ram = false;
  if ((s.downT > 0 || s.state === 'ko') && s.lastAttacker >= 0 && w.time - s.lastHurt < 0.5) { b.mine.floorBy = s.lastAttacker; b.mine.floorAt = w.time; }
  if (s.state === 'ko' || s.state === 'out' || w.ms.phase !== 'play') { b.goal = G('none'); b.flee = false; if (s.preview) cmd.actions.push({ a: 'cancel' }); return; }
  // hits land after this shopper has thought (later shoppers' swings, every projectile), so compare against the last one noticed;
  // the closed-floor drain also stamps lastHurt and is nobody's doing
  if (s.lastHurt > b.hurtSeen) {
    b.hurtSeen = s.lastHurt;
    const drained = w.closed[deptAt(s.x, s.y)] || (w.carpetR !== Infinity && Math.hypot(s.x - 42, s.y - 42) > Math.max(0, w.carpetR));
    // the dimmer the shopper, the likelier a hit from out of sight goes unplaced
    const o = w.shoppers[s.lastAttacker];
    if (s.lastAttacker >= 0 && !drained && (b.skill > 0.5 || Math.hypot(o.x - s.x, o.y - s.y) < 3 || w.rng.chance(0.25 + b.skill))) { b.hurtBy = s.lastAttacker; b.hurtT = w.time; }
  }
  if (b.persona === 'dummy') {
    dummy(w, s, b);
    cmd.aimX = s.x + Math.cos(cmd.aimYaw) * 2; cmd.aimY = s.y + Math.sin(cmd.aimYaw) * 2;
    return;
  }
  b.throwD = 2;
  // showboating: after flooring someone, or to win the crowd back when it is quiet
  if (s.state === 'foot') {
    let near = 1e9;
    for (const o of w.shoppers) { if (o === s || !alive(o) || o.downT > 0.5) continue; const d = Math.hypot(o.x - s.x, o.y - s.y); if (d < near) near = d; }
    if (s.tauntT > 0) {
      // hold the pose unless trouble walks up
      if (near > 4.5 || T.tauntTime - s.tauntT < 0.5) { cmd.aimX = s.x + Math.cos(cmd.aimYaw) * 2; cmd.aimY = s.y + Math.sin(cmd.aimYaw) * 2; return; }
    } else if (!s.act && !s.preview && s.stun <= 0 && s.downT <= 0) {
      if (b.tauntAt >= 0 && w.time >= b.tauntAt) { if (near > 5.5 && w.time < b.tauntAt + 1.5) cmd.taunt = true; b.tauntAt = -1; }
      else if (s.tauntCd <= 0 && b.skill > 0.5 && s.comp < (w.mode === 'lss' ? 60 : 45) && near > 11 && w.time - s.lastHurt > 3 && b.goal.k !== 'fight' && b.goal.k !== 'defend' && b.goal.k !== 'evac' && w.rng.chance(0.004)) cmd.taunt = true;
    }
  } else b.tauntAt = -1;
  b.thinkT -= dt;
  if (b.thinkT <= 0 || b.goal.k === 'none') { b.thinkT = lerp(0.7, 0.2, b.skill) + w.rng.next() * 0.2; decide(w, s, b); }
  // a preview left over from an abandoned build would block the reticle
  if (s.preview && b.goal.k !== 'move' && b.goal.k !== 'bin' && b.goal.k !== 'wall' && b.goal.k !== 'cover' && b.goal.k !== 'ramp') cmd.actions.push({ a: 'cancel' });
  execute(w, s, b);
  // carrying marbles with someone bearing down (on foot or behind a cart): turn tail and tip them out
  if (s.state === 'foot' && s.gadget && s.gadget.kind === 'marbles' && b.goal.k !== 'fight' && b.skill > 0.25) {
    if (b.baitT <= 0 && !w.hazardAt(s.x, s.y, 'marbles')) for (const o of w.shoppers) {
      if (o === s || !alive(o) || o.state === 'ride') continue;
      const ox = o.x - s.x, oy = o.y - s.y, od = Math.hypot(ox, oy);
      if (od < 2.4 || od > 7.5) continue;
      const closing = -(o.vx * ox + o.vy * oy) / od;
      if (closing < (o.state === 'cart' ? 4.5 : 3.4) || !w.los(s.x, s.y, o.x, o.y)) continue;
      const og = o.brain ? (o.brain as Brain).goal : null;
      if (og && og.k !== 'fight' && og.k !== 'steal' && og.k !== 'snatch' && !(o.brain as Brain).ram && o.state !== 'cart') continue;
      b.baitT = 0.9; b.jx = -ox / od; b.jy = -oy / od; break;
    }
    if (b.baitT > 0) {
      b.baitT -= dt;
      if (s.hands) cmd.actions.push({ a: 'hands', v: false });
      const away = Math.atan2(b.jy, b.jx);
      cmd.mx = b.jx; cmd.my = b.jy; cmd.sprint = true; cmd.interact = false; cmd.brace = false; cmd.aimYaw = away;
      if (!s.hands && Math.abs(angleDiff(s.yaw, away)) < 0.7 && s.atkT <= 0 && s.atkCd <= 0) cmd.attack = !s.prevAttack;
    }
  }
  if (s.state === 'foot' && s.downT <= 0 && s.stun <= 0 && b.goal.k !== 'evac') { if (!incoming(w, s, b)) passing(w, s, b); }
  // watchdog: five seconds of pushing a cart that will not budge is enough; leave it and come back later
  if (s.state === 'cart') {
    const k = w.carts[s.cartId];
    if (Math.hypot(k.x - b.watchX, k.y - b.watchY) > 1) { b.watchX = k.x; b.watchY = k.y; b.watchT = 0; }
    else if (Math.abs(cmd.throttle) > 0.1 && (b.watchT += dt) > 5) { b.watchT = 0; cmd.release = true; b.cartBan = w.time + 25; if (b.goal.k !== 'evac') b.goal = G('none'); }
  } else b.watchT = 0;
  // snap decisions that cannot wait for the next think
  if (s.state === 'foot' && b.goal.k !== 'fight' && b.goal.k !== 'defend' && b.goal.k !== 'evac' && w.time - b.hurtT < 0.1 && b.hurtBy >= 0 && b.skill > 0.4) b.thinkT = Math.min(b.thinkT, 0.3 - b.skill * 0.25);
  cmd.aimX = s.x + Math.cos(cmd.aimYaw) * b.throwD; cmd.aimY = s.y + Math.sin(cmd.aimYaw) * b.throwD;
}
export { PIECES, placeCheck, DEPT };

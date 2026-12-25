// Shopping carts and the getaway cars: push, dash, skid, broadside, spill.
import { T, TICK, ITEMS, STORE } from './defs';
import type { World } from './world';
import { Shopper, Cart, Ride } from './state';
import { clamp, lerp } from './util';
import { tickTimers, evade, inLine, dodging, releaseHandle, hurt, exitRide, knockdown, launch, ranOver, shakeTote } from './shopper';
import { deptAt } from './map';
import { flight, leaves, onWheels, skim, splat, wantTrick } from './ramps';

const dt = TICK;
export const CART_FRONT = 0.33, CART_REAR = -0.22, CART_HANDLE = -0.78, CART_DRIVER = -1.0;

export function cartLoad(w: World, c: Cart) { return Math.min(1, w.bulkOf(c.items) / T.cartCap); }

function height(w: World, o: Cart | Ride, isCart: Cart | null) {
  if (o.fly > 0) { flight(w, o); return; }
  const g = w.groundAt(o.x, o.y, o.z, true);
  if (o.z <= g + 0.02) {
    const climb = (g - o.z) / dt;
    o.z = g; o.vz = clamp(climb, 0, 7);
    onWheels(w, o);
    if (isCart && isCart.air) { isCart.air = false; w.emit('cartLand', { a: isCart.id, x: o.x, y: o.y }); }
  } else {
    if (o.ramp >= 0 && leaves(w, o)) return;
    if (isCart && !isCart.air) { isCart.air = true; if (o.vz > 1.2) w.emit('cartJump', { a: isCart.id, x: o.x, y: o.y }); }
    o.vz -= T.gravity * dt; o.z += o.vz * dt;
    if (o.z <= g) { o.z = g; o.vz = 0; if (isCart) { isCart.air = false; w.emit('cartLand', { a: isCart.id, x: o.x, y: o.y }); } }
  }
}

const BODY = [CART_FRONT, CART_REAR, CART_DRIVER], BODY_FREE = [CART_FRONT, CART_REAR], BODY_R = [T.cartR, T.cartR, T.shopperR];
const RIDE_BODY = [0], RIDE_R = [T.rideR];
// Move a cart as a rigid body made of circles; returns the hardest wall impact speed.
function moveBody(w: World, c: Cart, withDriver: boolean): number {
  let nx = c.x + c.vx * dt, ny = c.y + c.vy * dt;
  let worst = 0;
  const offs = withDriver ? BODY : BODY_FREE;
  if (c.fly > 0 && skim(w, c, nx, ny, offs, BODY_R)) return 0;
  let wx = 0, wy = 0;
  for (let k = 0; k < offs.length; k++) {
    const off = offs[k], r = k === 2 ? T.shopperR : T.cartR;
    const fx = Math.cos(c.yaw), fy = Math.sin(c.yaw);
    const px = nx + fx * off, py = ny + fy * off;
    w.collide(px, py, r, c.z, true);
    if (!w.hit) continue;
    const dx = w.cx - px, dy = w.cy - py;
    nx += dx; ny += dy;
    const torque = fx * off * dy - fy * off * dx;
    c.yaw += clamp(torque * 1.6, -0.06, 0.06);
    const vn = c.vx * w.hnx + c.vy * w.hny;
    if (vn < 0) {
      c.vx -= 1.25 * vn * w.hnx; c.vy -= 1.25 * vn * w.hny;
      if (-vn > worst) { worst = -vn; wx = w.hnx; wy = w.hny; }
      if (w.hitPiece >= 0 && -vn >= T.impactSpeed) w.damagePiece(w.pieces[w.hitPiece], T.impactDmg, c.driver);
    }
  }
  c.x = nx; c.y = ny;
  if (c.fly > 0 && worst > 0) splat(w, c, worst, wx, wy);
  if (worst > 2.2 && w.time - c.lastHit > 0.25) { c.lastHit = w.time; w.emit('cartCrash', { a: c.id, n: worst, x: c.x, y: c.y }); }
  return worst;
}

// A dash-speed hit deals 15 and pushes the target clear; at most once per 2 seconds per target. At full speed they are
// launched: boxes in the air, anybody close by thrown off balance, anybody in the way taken down with them.
// Somebody pushing a cart is no safer than somebody walking: hit from behind or the side they come off the handle.
function strikeShoppers(w: World, x: number, y: number, vx: number, vy: number, r: number, z: number, by: number, skip: number, air = false): number {
  const speed = Math.hypot(vx, vy);
  let slow = 1;
  if (speed < 0.5) return slow;
  const ux = vx / speed, uy = vy / speed;
  for (const t of w.shoppers) {
    const driving = t.state === 'cart';
    if (t.id === skip || (t.state !== 'foot' && !driving)) continue;
    if (Math.abs(t.z - z) > 0.9) continue;
    const dx = t.x - x, dy = t.y - y, d = Math.hypot(dx, dy);
    if (d > r + T.shopperR + 0.05) { if (by >= 0 && !driving && speed >= T.impactSpeed && d < r + T.shopperR + 1.1 && dodging(t)) evade(w, t, by, 'cart'); continue; }
    if (dx * ux + dy * uy < -0.05) continue;
    const pace = driving ? speed - (t.vx * ux + t.vy * uy) : speed; // running down a cart that is already moving takes more
    const said = pace >= T.impactSpeed && !driving ? inLine(w, t, ux, uy) : 'none', out = t.dodgeT > 0 || said === 'dodge';
    if (pace >= T.impactSpeed && out && by >= 0) evade(w, t, by, 'cart');
    if (pace >= T.impactSpeed && t.downT <= 0 && t.impactImm <= 0 && t.protect <= 0 && !out) {
      const side = dx * -uy + dy * ux >= 0 ? 1 : -1;
      t.impactImm = T.impactImmune;
      // the faster the wheels, the harder the hit; a shopper braced square-on takes half and keeps their feet
      const braced = (t.brace && t.downT <= 0 && Math.cos(t.yaw) * -ux + Math.sin(t.yaw) * -uy > 0.5) || said === 'guard';
      const dmg = Math.min(T.ramDmgMax, T.impactDmg + (pace - T.impactSpeed) * T.ramDmgPerSpeed);
      const cause = air ? 'slam' : by >= 0 && w.shoppers[by].state === 'ride' ? 'ride-on' : 'cart';
      hurt(w, t, braced ? dmg * 0.5 : dmg, by, cause, ux, uy);
      const big = air || pace >= T.ramBig, sw = big ? 0.45 : 0.8, fw = big ? 0.9 : 0.6;
      const px = -uy * side * sw + ux * fw, py = ux * side * sw + uy * fw;
      if (braced) { t.kx = px * T.impactPush * 0.5; t.ky = py * T.impactPush * 0.5; w.emit('braceBlock', { a: by, b: t.id }); }
      else {
        const theirs = driving ? w.carts[t.cartId] : null;
        if ((t.state as string) === 'foot' || (t.state as string) === 'cart') {
          // sent flying
          if (knockdown(w, t, by, air ? 'slam' : 'ram', big ? T.ramBigDown : T.ramDown, true, px, py)) {
            if (big) { shakeTote(w, t, T.ramBigSpill - 1, ux, uy); launch(w, t, by, px, py, T.ramBigPush, T.ramBigVz); }
            else launch(w, t, by, px, py, T.impactPush, 3.2 + Math.min(2.5, (pace - T.impactSpeed) * 0.6));
            if (theirs && big) spillCart(w, theirs, ux, uy, by, pace);
            ranOver(w, by, t.x, t.y);
          } else if (t.state === 'foot') { t.kx = px * T.impactPush; t.ky = py * T.impactPush; }
        }
        if (big) for (const o of w.shoppers) {
          if (o === t || o.id === by || o.state !== 'foot' || o.brace || o.downT > 0 || o.protect > 0 || o.dodgeT > 0) continue;
          const ex = o.x - t.x, ey = o.y - t.y, e = Math.hypot(ex, ey);
          if (e > T.ramScatter || e < 0.01 || Math.abs(o.z - t.z) > 1) continue;
          o.kx += ex / e * 5; o.ky += ey / e * 5; o.stun = Math.max(o.stun, 0.35);
          w.emit('stagger', { a: o.id, b: by });
        }
      }
      if (by >= 0) { const d = w.shoppers[by]; d.protect = 0; d.stat.rams++; w.emit(air ? 'slam' : 'ram', { a: by, b: t.id, n: Math.round(pace * 10), x: t.x, y: t.y }); }
      w.emit('impact', { a: by, b: t.id, x: t.x, y: t.y, n: speed });
      slow = braced ? 0.6 : 0.82;
    } else if (speed > 1) slow = Math.min(slow, 0.985);
  }
  return slow;
}

export function spillCart(w: World, c: Cart, nx: number, ny: number, by: number, speed = T.broadsideSpeed) {
  if (c.spillProt > 0) return 0;
  c.spillProt = T.spillProtect;
  // two sealed boxes for a knock, more the harder it is, largest first
  const n = clamp(T.spillMax + Math.floor((speed - T.broadsideSpeed) / 1.2), T.spillMax, T.crashSpill);
  const ids = c.items.slice().sort((a, b) => ITEMS[w.items[b].kind].bulk - ITEMS[w.items[a].kind].bulk).slice(0, n);
  for (const id of ids) {
    const a = Math.atan2(ny, nx) + w.rng.range(-0.7, 0.7), sp = w.rng.range(2.5, 5);
    w.toGround(w.items[id], c.x, c.y, c.z + 0.8, Math.cos(a) * sp, Math.sin(a) * sp, w.rng.range(3.5, 5.5));
  }
  if (c.owner >= 0 && ids.length) w.shoppers[c.owner].stat.lost += ids.length;
  w.emit('spill', { a: c.id, b: by, n: ids.length, x: c.x, y: c.y });
  return ids.length;
}

export function stepCart(w: World, s: Shopper) {
  tickTimers(w, s);
  const cmd = s.cmd;
  const c = w.carts[s.cartId];
  s.aimYaw = cmd.aimYaw;
  if (cmd.release && !s.prevRelease) { s.prevRelease = true; releaseHandle(w, s, false); return; }
  if (cmd.taunt && !s.prevTaunt) wantTrick(w, c);
  s.prevRelease = cmd.release; s.prevDodge = cmd.dodge; s.prevTaunt = cmd.taunt;
  s.brace = false; s.aiming = false;
  const boostPress = cmd.attack && !s.prevAttack;
  s.prevAttack = cmd.attack;

  const load = cartLoad(w, c);
  let fx = Math.cos(c.yaw), fy = Math.sin(c.yaw);
  let vf = c.vx * fx + c.vy * fy;
  const sp = Math.abs(vf);
  const steer = clamp(cmd.steer, -1, 1), throttle = clamp(cmd.throttle, -1, 1);
  const stunned = s.stun > 0 ? 0.4 : 1;

  // --- steering: a full cart turns wider ---
  const flying = c.fly > 0, bouncing = flying && c.hops > 1; // (tumbling off a shelf top: no say in it until the floor)
  const maxRate = flying ? T.airTurn : lerp(T.cartTurn, T.cartTurnFull, load);
  // wheels in gunk have next to no bite
  const grip = flying ? (bouncing ? 1e-6 : T.airGrip) : lerp(T.cartGrip, T.cartGripFull, load) * (w.hazards.length && w.hazardAt(c.x, c.y, 'gunk') ? T.gunkCartGrip : 1);
  const want = bouncing ? 0 : steer * maxRate * (0.5 + 0.5 * clamp(sp / 3, 0, 1)) * (vf < -0.3 ? -1 : 1) * stunned;
  c.yawRate += clamp(want - c.yawRate, -14 * dt, 14 * dt);
  const demand = (sp * Math.abs(c.yawRate)) / grip;
  // the front casters rattle before a high-speed turn starts to skid
  c.rattle = flying ? 0 : clamp((demand - 0.55) / 0.45, 0, 1) * clamp(sp / 5, 0, 1);
  c.steer += (steer * 0.6 - c.steer) * Math.min(1, 12 * dt);
  c.yaw += c.yawRate * dt;
  fx = Math.cos(c.yaw); fy = Math.sin(c.yaw);
  const lx = -fy, ly = fx;
  vf = c.vx * fx + c.vy * fy;
  let vl = c.vx * lx + c.vy * ly;
  const cancel = grip * dt;
  if (Math.abs(vl) <= cancel) vl = 0; else vl -= Math.sign(vl) * cancel;
  c.skid = clamp(Math.abs(vl) / 2.5, 0, 1);
  if (Math.abs(vl) > 0.4 && !bouncing) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 2.2 * dt * Math.abs(vl));

  // --- drive ---
  const brake = lerp(T.cartBrake, T.cartBrakeFull, load);
  // kick-off: one big shove off the back foot, enough to turn a jog into a ram
  if (boostPress && s.boostCd <= 0 && !c.air && s.stun <= 0 && vf > 0.5 && !cmd.dodge) {
    // (a kick on the show's own ramp is the whole trick to it: nothing holds that one back)
    vf = Math.min(c.ramp >= 0 && w.pieces[c.ramp].show ? T.showTop : T.cartDash + 1.5, vf + T.boostSpeed * (1 - 0.3 * load));
    s.boostCd = T.boostCd; s.protect = 0;
    w.emit('boost', { a: s.id, b: c.id });
  }
  if (flying) { if (!bouncing && (cmd.dodge || throttle < -0.05)) vf = Math.max(Math.min(vf, 3), vf - T.airBrake * dt); } // a foot out behind: come down short
  else if (c.air) { /* no traction in the air */ }
  else if (cmd.dodge) vf -= Math.sign(vf) * Math.min(Math.abs(vf), brake * dt);
  else if (vf > T.cartDash + 0.05) vf = Math.max(T.cartDash, vf - 2.6 * dt); // a kick-off bleeds back to dash speed
  else if (throttle > 0.05) {
    const top = T.cartPush * throttle * stunned;
    if (vf < top) vf = Math.min(top, vf + T.cartAccel * (1 - 0.35 * load) * dt);
    else if (cmd.sprint && Math.abs(steer) < 0.45 && vf < T.cartDash) vf += T.cartDashAccel * (1 - 0.3 * load) * dt;
    else if (vf > top && (!cmd.sprint || Math.abs(steer) >= 0.45)) vf = Math.max(top, vf - 3.2 * dt);
  } else if (throttle < -0.05) {
    if (vf > 0.3) vf -= brake * 0.7 * dt; else vf = Math.max(-T.cartReverse, vf - 6 * dt);
  } else vf -= Math.sign(vf) * Math.min(Math.abs(vf), T.cartCoast * dt);
  c.vx = fx * vf + lx * vl; c.vy = fy * vf + ly * vl;

  moveBody(w, c, true);
  height(w, c, c);
  if (c.driver !== s.id) return; // thrown off by a landing or a wall
  const slow = strikeShoppers(w, c.x + Math.cos(c.yaw) * CART_FRONT, c.y + Math.sin(c.yaw) * CART_FRONT, c.vx, c.vy, T.cartR, c.z, s.id, s.id, flying);
  c.vx *= slow; c.vy *= slow;
  c.speed = Math.hypot(c.vx, c.vy);

  // the driver walks behind the handle
  s.x = c.x + Math.cos(c.yaw) * CART_DRIVER; s.y = c.y + Math.sin(c.yaw) * CART_DRIVER; s.z = c.z;
  s.vx = c.vx; s.vy = c.vy; s.yaw = c.yaw; s.speed = c.speed; s.moveYaw = c.yaw;
  s.kx = s.ky = 0;
}

/** One cart: rolling, if nobody has the handle. */
export function rollCart(w: World, c: Cart) {
  if (c.spillProt > 0) c.spillProt -= dt;
  if (c.driver < 0) {
    const sp = Math.hypot(c.vx, c.vy);
    c.rattle = 0; c.steer *= 0.9; c.yawRate *= 0.9;
    if (sp > 0.01 || c.z > 0.01 || c.air) {
      const fx = Math.cos(c.yaw), fy = Math.sin(c.yaw), lx = -fy, ly = fx;
      let vf = c.vx * fx + c.vy * fy, vl = c.vx * lx + c.vy * ly;
      // letting go leaves the tag attached and the cart coasts to a stop
      if (c.fly <= 0) {
        vf -= Math.sign(vf) * Math.min(Math.abs(vf), T.cartCoast * dt);
        vl -= Math.sign(vl) * Math.min(Math.abs(vl), 7 * dt);
        c.yaw += clamp(vl * 0.5, -2, 2) * dt;
      }
      c.skid = clamp(Math.abs(vl) / 3, 0, 1);
      c.vx = fx * vf + lx * vl; c.vy = fy * vf + ly * vl;
      moveBody(w, c, false);
      height(w, c, c);
      if (sp >= T.impactSpeed) {
        const slow = strikeShoppers(w, c.x + fx * CART_FRONT, c.y + fy * CART_FRONT, c.vx, c.vy, T.cartR, c.z, -1, -1, c.fly > 0);
        c.vx *= slow; c.vy *= slow;
      }
    } else c.skid = 0;
    c.speed = Math.hypot(c.vx, c.vy);
  }
  // a cart left standing in a doorway rolls itself clear after a few seconds: doors are for everyone
  if (c.driver < 0 && c.speed < 0.3 && w.ms.phase === 'play') {
    let door = null as (typeof w.map.doors)[number] | null;
    for (const d of w.map.doors) if (c.x > d.x0 - 0.7 && c.x < d.x1 + 0.7 && c.y > d.y0 - 0.7 && c.y < d.y1 + 0.7) { door = d; break; }
    if (!door) c.doorT = 0;
    else if ((c.doorT += dt) > 6) {
      c.doorT = 3;
      // out along the passage, to whichever side it is already nearer
      const ax = door.axis === 0 ? (c.x >= door.cx ? 1 : -1) : 0, ay = door.axis === 0 ? 0 : (c.y >= door.cy ? 1 : -1);
      c.vx += ax * 3.4; c.vy += ay * 3.4; c.yaw = Math.atan2(ay, ax);
    }
  } else c.doorT = 0;
  // carts stranded outside the playable floor return to a recovery pad with tag and cargo intact
  if (!(c.x > -6.8 && c.x < STORE + 6.8 && c.y > -6.8 && c.y < STORE + 6.8) || Number.isNaN(c.x + c.y)) recoverCart(w, c);
}
export function stepFreeCarts(w: World) {
  for (const c of w.carts) rollCart(w, c);
  cartPairs(w);
}

export function recoverCart(w: World, c: Cart) {
  const cx = clamp(Number.isNaN(c.x) ? 42 : c.x, 0, STORE - 0.01), cy = clamp(Number.isNaN(c.y) ? 42 : c.y, 0, STORE - 0.01);
  let best = 4, bd = 1e9;
  for (let d = 0; d < 9; d++) {
    if (w.closed[d]) continue;
    const p = w.map.recovery[d], dist = Math.hypot(p.x - cx, p.y - cy);
    if (dist < bd) { bd = dist; best = d; }
  }
  const p = w.map.recovery[best];
  if (c.driver >= 0) releaseHandle(w, w.shoppers[c.driver], false);
  c.x = p.x; c.y = p.y; c.z = 0; c.vx = c.vy = c.vz = 0;
}

function cartPairs(w: World) {
  const cs = w.carts;
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) bumpCarts(w, cs[i], cs[j]);
}
const R2 = (2 * T.cartR) * (2 * T.cartR);
/** Two carts that may be touching: `a` is the one that comes first in the list. */
export function bumpCarts(w: World, a: Cart, b: Cart) {
  if (Math.abs(a.x - b.x) > 2 || Math.abs(a.y - b.y) > 2 || Math.abs(a.z - b.z) > 0.8) return;
  const afx = Math.cos(a.yaw), afy = Math.sin(a.yaw), bfx = Math.cos(b.yaw), bfy = Math.sin(b.yaw);
  for (let ka = 0; ka < 2; ka++) for (let kb = 0; kb < 2; kb++) {
    const ax = a.x + afx * (ka ? CART_FRONT : CART_REAR), ay = a.y + afy * (ka ? CART_FRONT : CART_REAR);
    const bx = b.x + bfx * (kb ? CART_FRONT : CART_REAR), by = b.y + bfy * (kb ? CART_FRONT : CART_REAR);
    const dx = bx - ax, dy = by - ay, d2 = dx * dx + dy * dy;
    if (d2 >= R2 || d2 < 1e-8) continue;
    const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, pen = 2 * T.cartR - d;
    const wa = a.driver >= 0 && b.driver < 0 ? 0.2 : b.driver >= 0 && a.driver < 0 ? 0.8 : 0.5;
    a.x -= nx * pen * wa; a.y -= ny * pen * wa; b.x += nx * pen * (1 - wa); b.y += ny * pen * (1 - wa);
    const va = a.vx * nx + a.vy * ny, vb = b.vx * nx + b.vy * ny;
    const rel = va - vb;
    if (rel <= 0) continue;
    // who is striking whom
    const striker = va > -vb ? a : b, struck = striker === a ? b : a;
    const sfx = struck === a ? afx : bfx, sfy = struck === a ? afy : bfy;
    const side = Math.abs(nx * sfx + ny * sfy) < 0.72;
    const sn = striker === a ? 1 : -1;
    if (rel >= (side ? T.broadsideSpeed : T.crashSpeed) && struck.spillProt <= 0) {
      // a high-speed broadside drops boxes and forces a release; so does any crash that is fast enough, and a
      // really fast one takes the driver off their feet
      spillCart(w, struck, nx * sn, ny * sn, striker.driver, rel);
      if (struck.driver >= 0) {
        const dr = w.shoppers[struck.driver], ux = nx * sn, uy = ny * sn;
        if (rel >= T.crashThrow && dr.protect <= 0) hurt(w, dr, T.impactDmg * 0.6, striker.driver, 'cart', ux, uy);
        if (rel >= T.crashThrow && knockdown(w, dr, striker.driver, 'crash', T.downTime, true, ux, uy)) {
          launch(w, dr, striker.driver, ux, uy, T.batFloorPush, 3.6); ranOver(w, striker.driver, dr.x, dr.y);
          if (striker.driver >= 0) w.shoppers[striker.driver].stat.rams++;
        } else { releaseHandle(w, dr, true); if (dr.state === 'foot') { dr.kx = ux * 6; dr.ky = uy * 6; } }
      }
      if (striker.driver >= 0) w.shoppers[striker.driver].protect = 0;
      w.emit('broadside', { a: striker.id, b: struck.id, x: struck.x, y: struck.y, n: rel });
    } else if (rel > 1.5 && w.time - a.lastHit > 0.2) w.emit('cartCrash', { a: a.id, n: rel, x: (ax + bx) / 2, y: (ay + by) / 2 });
    a.lastHit = b.lastHit = w.time;
    // a scrape or slow bump only deflects
    const jA = rel * 0.55, jB = rel * 0.6;
    a.vx -= nx * jA; a.vy -= ny * jA; b.vx += nx * jB; b.vy += ny * jB;
  }
}

/** One of the little cars, whoever is in it. */
export function stepRide(w: World, r: Ride) {
  const fx0 = Math.cos(r.yaw), fy0 = Math.sin(r.yaw);
  let vf = r.vx * fx0 + r.vy * fy0;
  if (r.driver >= 0) {
    const s = w.shoppers[r.driver];
    const cmd = s.cmd;
    const steer = clamp(cmd.steer, -1, 1), throttle = r.fly > 0 ? 0 : clamp(cmd.throttle, -1, 1);
    const sp = Math.abs(vf);
    const rate = steer * (r.fly > 0 ? T.airTurn : T.rideTurn) * clamp(sp / 2.5, 0, 1) * (vf < 0 ? -1 : 1);
    r.steer += (steer * 0.5 - r.steer) * Math.min(1, 10 * dt);
    r.yaw += rate * dt;
    const fx = Math.cos(r.yaw), fy = Math.sin(r.yaw), lx = -fy, ly = fx;
    vf = r.vx * fx + r.vy * fy;
    let vl = r.vx * lx + r.vy * ly;
    vl -= Math.sign(vl) * Math.min(Math.abs(vl), (r.fly > 0 ? (r.hops > 1 ? 0 : T.airGrip) : 18) * dt);
    if (r.fly > 0) { if (cmd.dodge && r.hops < 2) vf = Math.max(Math.min(vf, 3), vf - T.airBrake * dt); }
    else if (cmd.dodge) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 20 * dt);
    else if (throttle > 0.05) vf = Math.min(T.rideMax * throttle, vf + T.rideAccel * dt);
    else if (throttle < -0.05) vf = vf > 0.3 ? vf - 16 * dt : Math.max(-3.5, vf - 6 * dt);
    else vf -= Math.sign(vf) * Math.min(Math.abs(vf), 4 * dt);
    r.vx = fx * vf + lx * vl; r.vy = fy * vf + ly * vl;
  } else {
    const sp = Math.hypot(r.vx, r.vy);
    if (sp > 0.01 && r.fly <= 0) { const k = Math.max(0, sp - 6 * dt) / sp; r.vx *= k; r.vy *= k; }
    r.steer *= 0.9;
  }
  const nx = r.x + r.vx * dt, ny = r.y + r.vy * dt;
  if (r.fly > 0 && skim(w, r, nx, ny, RIDE_BODY, RIDE_R)) { height(w, r, null); return; }
  w.collide(nx, ny, T.rideR, r.z, true);
  if (w.hit) {
    const vn = r.vx * w.hnx + r.vy * w.hny;
    if (vn < 0) {
      r.vx -= 1.3 * vn * w.hnx; r.vy -= 1.3 * vn * w.hny;
      if (-vn > 2.5) w.emit('cartCrash', { a: -1, n: -vn, x: r.x, y: r.y });
      if (r.fly > 0) splat(w, r, -vn, w.hnx, w.hny);
      if (w.hitPiece >= 0 && -vn >= T.impactSpeed) w.damagePiece(w.pieces[w.hitPiece], T.impactDmg, r.driver);
    }
  }
  r.x = w.cx; r.y = w.cy;
  height(w, r, null);
  r.speed = Math.hypot(r.vx, r.vy);
  if (r.driver >= 0) {
    const slow = strikeShoppers(w, r.x, r.y, r.vx, r.vy, T.rideR, r.z, r.driver, r.driver, r.fly > 0);
    r.vx *= slow; r.vy *= slow;
    // ramming a cart
    for (const c of w.carts) {
      const dx = c.x - r.x, dy = c.y - r.y, d = Math.hypot(dx, dy);
      if (d > T.rideR + T.cartR + 0.25 || d < 1e-4) continue;
      const nxn = dx / d, nyn = dy / d, rel = (r.vx - c.vx) * nxn + (r.vy - c.vy) * nyn;
      if (rel <= 0) continue;
      const side = Math.abs(nxn * Math.cos(c.yaw) + nyn * Math.sin(c.yaw)) < 0.72;
      if (rel >= T.broadsideSpeed && side && c.spillProt <= 0) {
        spillCart(w, c, nxn, nyn, r.driver, rel);
        if (c.driver >= 0) releaseHandle(w, w.shoppers[c.driver], true);
        w.emit('broadside', { a: -1, b: c.id, x: c.x, y: c.y, n: rel });
      }
      c.vx += nxn * rel * 0.7; c.vy += nyn * rel * 0.7; r.vx -= nxn * rel * 0.6; r.vy -= nyn * rel * 0.6;
    }
    const s = w.shoppers[r.driver];
    s.x = r.x; s.y = r.y; s.z = r.z; s.yaw = r.yaw; s.vx = r.vx; s.vy = r.vy; s.speed = r.speed; s.moveYaw = r.yaw;
    if (w.closed[deptAt(r.x, r.y)] && false) exitRide(w, s, false);
  }
  if (!(r.x > -6.8 && r.x < STORE + 6.8 && r.y > -6.8 && r.y < STORE + 6.8)) { r.x = 66; r.y = 12.6; r.vx = r.vy = 0; }
}
export function stepRides(w: World) { for (const r of w.rides) stepRide(w, r); }
export type { Ride };

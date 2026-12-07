// Shoppers on foot: movement, vaulting, the five ways to hit someone, knockouts and returns.
import { T, TICK } from './defs';
import type { World } from './world';
import { Shopper, Cart, Loc } from './state';
import { angleDiff, turnToward, segCircle, clamp } from './util';
import { cancelAct } from './interact';
import { deptAt } from './map';

const dt = TICK;

export function tickTimers(w: World, s: Shopper) {
  if (s.shoveCd > 0) s.shoveCd -= dt;
  if (s.dodgeCd > 0) s.dodgeCd -= dt;
  if (s.atkCd > 0) s.atkCd -= dt;
  if (s.fireCd > 0) s.fireCd -= dt;
  if (s.stun > 0) s.stun -= dt;
  if (s.noGrip > 0) s.noGrip -= dt;
  if (s.impactImm > 0) s.impactImm -= dt;
  if (s.protect > 0) s.protect -= dt;
  const g = s.gadget;
  if (g && g.reload > 0) { g.reload -= dt; if (g.reload <= 0) { g.ammo = T.dartClip; w.emit('reloaded', { a: s.id }); } }
  // After 8 seconds without damage, Composure recovers at 5 per second up to 60.
  if (s.comp < T.regenCap && w.time - s.lastHurt > T.regenDelay && !w.closed[s.dept] && !outsideCarpet(w, s)) s.comp = Math.min(T.regenCap, s.comp + T.regenRate * dt);
}

export function outsideCarpet(w: World, s: Shopper) {
  if (w.carpetR === Infinity) return false;
  return Math.hypot(s.x - 42, s.y - 42) > w.carpetR;
}

export function releaseHandle(w: World, s: Shopper, forced: boolean) {
  if (s.state !== 'cart') return;
  const c = w.carts[s.cartId];
  c.driver = -1;
  s.state = 'foot';
  s.vx = c.vx * 0.5; s.vy = c.vy * 0.5;
  if (forced && s.noGrip <= 0) s.noGrip = T.forcedRelease; // repeated shoves cannot extend the recovery
  w.emit('release', { a: s.id, b: c.id, n: forced ? 1 : 0 });
}

export function exitRide(w: World, s: Shopper, eject: boolean) {
  if (s.state !== 'ride') return;
  const r = w.rides[s.rideId];
  r.driver = -1; s.rideId = -1; s.state = 'foot';
  const lx = -Math.sin(r.yaw), ly = Math.cos(r.yaw);
  // step out on whichever side is free
  for (const side of [1, -1]) {
    w.collide(r.x + lx * side * 1.0, r.y + ly * side * 1.0, T.shopperR, s.z, false);
    if (!w.hit) { s.x = w.cx; s.y = w.cy; break; }
    s.x = w.cx; s.y = w.cy;
  }
  s.vx = r.vx * 0.4; s.vy = r.vy * 0.4;
  w.emit(eject ? 'eject' : 'rideExit', { a: s.id, b: r.id });
}

export function hurt(w: World, v: Shopper, dmg: number, by: number, cause: string, dx: number, dy: number): boolean {
  if (v.state === 'ko' || v.state === 'out' || v.protect > 0 || w.ms.phase !== 'play') return false;
  v.comp -= dmg;
  v.lastHurt = w.time;
  if (by >= 0 && by !== v.id) { v.lastAttacker = by; w.shoppers[by].stat.dmg += dmg; }
  cancelAct(w, v, 'hit');
  v.stun = Math.max(v.stun, 0.28);
  v.bump = w.time;
  w.emit('hurt', { a: by, b: v.id, n: dmg, x: dx, y: dy, k: cause });
  if (v.comp <= 0) knockout(w, v, by, cause);
  return true;
}

export function knockout(w: World, v: Shopper, by: number, cause: string) {
  if (v.state === 'ko' || v.state === 'out') return;
  v.comp = 0;
  cancelAct(w, v, 'hit');
  v.preview = null;
  if (v.state === 'cart') {
    const c = w.carts[v.cartId];
    releaseHandle(w, v, true);
    c.vx = c.vy = 0; // their cart stops, stays tagged and can be stolen
  } else if (v.state === 'ride') exitRide(w, v, true);
  // the tote and equipped gadget drop where the shopper falls
  for (const id of v.tote.slice()) {
    const a = w.rng.range(0, 6.28), sp = w.rng.range(1.2, 3.2);
    w.toGround(w.items[id], v.x, v.y, v.z + 0.9, Math.cos(a) * sp, Math.sin(a) * sp, w.rng.range(2.5, 5));
  }
  w.dropGadget(v);
  v.stat.falls++;
  v.cause = cause;
  if (by >= 0 && by !== v.id) w.shoppers[by].stat.kos++;
  v.kx = v.ky = 0; v.vx = v.vy = 0;
  w.emit('ko', { a: by, b: v.id, k: cause, x: v.x, y: v.y });
  if (w.mode === 'lss') {
    v.state = 'out';
    v.outAt = w.tick;
    // the cart becomes neutral and the bin spills; cover stays where it was built
    if (v.cartId >= 0) { w.carts[v.cartId].owner = -1; w.carts[v.cartId].thief = -1; v.cartId = -1; }
    const bin = w.binOf(v.id);
    if (bin) for (const id of bin.items.slice()) {
      const a = w.rng.range(0, 6.28), sp = w.rng.range(1.5, 3.5);
      w.toGround(w.items[id], bin.x, bin.y, 0.6, Math.cos(a) * sp, Math.sin(a) * sp, w.rng.range(3, 5));
    }
  } else {
    v.state = 'ko';
    v.koT = T.respawnTime;
  }
}

export function respawnTick(w: World, s: Shopper) {
  tickTimers(w, s);
  s.speed = 0;
  s.koT -= dt;
  if (s.koT > 0) return;
  // return at an unoccupied bay with the nearest rival as far away as possible
  let best = -1, bestD = -1;
  for (const sp of w.map.spawns) {
    let occupied = false, near = 1e9;
    for (const o of w.shoppers) {
      if (o === s || o.state === 'out' || o.state === 'ko') continue;
      const d = Math.hypot(o.x - sp.x, o.y - sp.y);
      if (d < 2.2) occupied = true;
      if (d < near) near = d;
    }
    for (const c of w.carts) if (Math.hypot(c.x - sp.x, c.y - sp.y) < 0.9) occupied = true;
    if (!occupied && near > bestD) { bestD = near; best = sp.id; }
  }
  const sp = w.map.spawns[best < 0 ? w.rng.int(w.map.spawns.length) : best];
  s.x = sp.x; s.y = sp.y; s.z = 0; s.vx = s.vy = s.vz = 0; s.kx = s.ky = 0;
  s.yaw = s.aimYaw = sp.yaw; s.cmd.aimYaw = sp.yaw;
  s.comp = T.composure; s.state = 'foot'; s.protect = T.respawnProtect; s.stun = 0; s.noGrip = 0;
  s.lastHurt = -99; s.dept = deptAt(s.x, s.y);
  w.emit('respawn', { a: s.id, x: s.x, y: s.y });
}

function frontal(t: Shopper, dx: number, dy: number, facing: number) {
  // dx,dy: unit vector from attacker to target
  return Math.cos(facing) * -dx + Math.sin(facing) * -dy > 0.5;
}

function shoveLands(w: World, a: Shopper, t: Shopper, dx: number, dy: number) {
  if (t.dodgeT > 0) return;
  if (t.protect > 0) return;
  a.protect = 0;
  if (t.state === 'cart') {
    const c = w.carts[t.cartId];
    const front = frontal(t, dx, dy, c.yaw);
    hurt(w, t, T.shoveDmg, a.id, 'shove', dx, dy);
    if (!front && t.state === 'cart') {
      // a side or rear hit releases a driver's handle
      releaseHandle(w, t, true);
      t.kx = dx * T.shovePush; t.ky = dy * T.shovePush;
      w.emit('shoveHit', { a: a.id, b: t.id, n: 2 });
    } else w.emit('braceBlock', { a: a.id, b: t.id });
    return;
  }
  if (t.state === 'ride') {
    const r = w.rides[t.rideId];
    const front = frontal(t, dx, dy, r.yaw);
    hurt(w, t, T.shoveDmg, a.id, 'shove', dx, dy);
    if (!front && t.state === 'ride') { exitRide(w, t, true); t.kx = dx * T.shovePush; t.ky = dy * T.shovePush; }
    return;
  }
  const front = frontal(t, dx, dy, t.yaw);
  hurt(w, t, T.shoveDmg, a.id, 'shove', dx, dy);
  if (t.brace && front) { w.emit('braceBlock', { a: a.id, b: t.id }); return; }
  t.kx = dx * T.shovePush; t.ky = dy * T.shovePush;
  w.emit('shoveHit', { a: a.id, b: t.id, n: 1 });
}

function meleeSweep(w: World, s: Shopper, range: number, arc: number, kind: 'shove' | 'bat') {
  const ax = Math.cos(s.aimYaw), ay = Math.sin(s.aimYaw);
  let hitAny = false;
  let nearest: Shopper | null = null, nd = 1e9;
  for (const t of w.shoppers) {
    if (t === s || t.state === 'ko' || t.state === 'out') continue;
    if (Math.abs(t.z - s.z) > 1.3) continue;
    const dx = t.x - s.x, dy = t.y - s.y;
    const d = Math.hypot(dx, dy);
    if (d > range + T.shopperR) continue;
    if (d > 0.5 && Math.abs(angleDiff(Math.atan2(dy, dx), s.aimYaw)) > arc) continue;
    if (d > 0.9 && !w.los(s.x, s.y, t.x, t.y)) continue;
    if (kind === 'bat') {
      if (t.dodgeT > 0 || t.protect > 0) continue;
      const ux = d > 0.01 ? dx / d : ax, uy = d > 0.01 ? dy / d : ay;
      const facing = t.state === 'cart' ? w.carts[t.cartId].yaw : t.yaw;
      const blocked = t.brace && frontal(t, ux, uy, facing);
      // brace halves frontal damage
      hurt(w, t, blocked ? T.batDmg / 2 : T.batDmg, s.id, 'bat', ux, uy);
      if (blocked) w.emit('braceBlock', { a: s.id, b: t.id });
      else if (t.state === 'foot') { t.kx += ux * 5; t.ky += uy * 5; }
      w.emit('batHit', { a: s.id, b: t.id, x: t.x, y: t.y });
      hitAny = true;
    } else if (d < nd) { nd = d; nearest = t; }
  }
  if (kind === 'shove' && nearest) {
    const dx = nearest.x - s.x, dy = nearest.y - s.y, d = Math.hypot(dx, dy);
    shoveLands(w, s, nearest, d > 0.01 ? dx / d : ax, d > 0.01 ? dy / d : ay);
    hitAny = true;
  }
  // free carts roll when struck
  for (const c of w.carts) {
    if (c.driver >= 0) continue;
    const dx = c.x - s.x, dy = c.y - s.y, d = Math.hypot(dx, dy);
    if (d > range + 0.5 || Math.abs(angleDiff(Math.atan2(dy, dx), s.aimYaw)) > arc) continue;
    if (kind === 'shove' && hitAny) continue;
    const p = kind === 'bat' ? 4.5 : 3.2;
    c.vx += ax * p; c.vy += ay * p; hitAny = true;
    w.emit('cartCrash', { a: c.id, n: 3, x: c.x, y: c.y });
  }
  // pieces take the listed hit damage
  let bp = -1, bd = 1e9;
  for (const p of w.pieces) {
    if (!p.alive) continue;
    const qx = clamp(s.x, p.x0, p.x1), qy = clamp(s.y, p.y0, p.y1);
    const d = Math.hypot(qx - s.x, qy - s.y);
    if (d > range) continue;
    if (d > 0.3 && Math.abs(angleDiff(Math.atan2(qy - s.y, qx - s.x), s.aimYaw)) > arc + 0.3) continue;
    if (d < bd) { bd = d; bp = p.id; }
  }
  if (bp >= 0 && !(kind === 'shove' && nearest)) {
    const p = w.pieces[bp];
    if (p.owner !== s.id || kind === 'bat') { w.damagePiece(p, kind === 'bat' ? T.batDmg : T.shoveDmg, s.id); hitAny = true; }
  }
  return hitAny;
}

function fireDart(w: World, s: Shopper) {
  const g = s.gadget!;
  g.ammo--;
  s.fireCd = T.dartInterval;
  s.protect = 0;
  const spread = s.aiming ? 0.012 : 0.045;
  const err = s.bot ? (1 - w.opts.skill) * 0.09 : 0;
  const a = s.aimYaw + (w.rng.next() - 0.5) * 2 * (spread + err);
  const p = w.spawnProj('dart', s.id, s.x + Math.cos(a) * 0.45, s.y + Math.sin(a) * 0.45, s.z + 1.22, Math.cos(a) * T.dartSpeed, Math.sin(a) * T.dartSpeed, 0);
  w.emit('dart', { a: s.id, b: p.id, x: p.x, y: p.y, n: g.ammo });
  if (g.ammo <= 0) { g.reload = T.dartReload; w.emit('reload', { a: s.id }); }
}

export function startReload(w: World, s: Shopper) {
  const g = s.gadget;
  if (!g || g.kind !== 'blaster' || g.reload > 0 || g.ammo >= T.dartClip) return;
  g.reload = T.dartReload; g.ammo = 0;
  w.emit('reload', { a: s.id });
}

function attacks(w: World, s: Shopper) {
  const cmd = s.cmd;
  const armed = !!s.gadget && !s.hands;
  if (s.atkT > 0) {
    s.atkT -= dt;
    if (s.atkT <= 0) {
      if (s.atkKind === 'shove') meleeSweep(w, s, T.shoveRange, T.shoveArc, 'shove');
      else if (s.atkKind === 'bat') meleeSweep(w, s, T.batRange, T.batArc, 'bat');
      else if (s.atkKind === 'balls' && s.gadget && s.gadget.kind === 'balls') {
        const a = s.aimYaw + (s.bot ? (w.rng.next() - 0.5) * (1 - w.opts.skill) * 0.2 : 0);
        const p = w.spawnProj('ball', s.id, s.x + Math.cos(a) * 0.5, s.y + Math.sin(a) * 0.5, s.z + 1.5, Math.cos(a) * T.ballSpeed, Math.sin(a) * T.ballSpeed, 1.6);
        s.gadget.ammo--;
        w.emit('throw', { a: s.id, b: p.id, n: s.gadget.ammo });
        if (s.gadget.ammo <= 0) s.gadget = null; // the pack disappears after the third throw
      }
      s.atkKind = '';
    }
    return;
  }
  if (!cmd.attack || s.stun > 0 || s.vaultT > 0 || s.dodgeT > 0) return;
  if (armed) {
    const g = s.gadget!;
    if (g.kind === 'bat') {
      if (s.atkCd > 0) return;
      s.atkT = T.batWind; s.atkKind = 'bat'; s.atkCd = T.batCd; s.protect = 0;
      cancelAct(w, s, 'attack');
      w.emit('swing', { a: s.id, k: 'bat' });
    } else if (g.kind === 'blaster') {
      if (g.reload > 0 || s.fireCd > 0) return;
      if (g.ammo > 0) { cancelAct(w, s, 'attack'); fireDart(w, s); }
    } else {
      if (s.atkCd > 0) return;
      s.atkT = T.ballWind; s.atkKind = 'balls'; s.atkCd = T.ballCd; s.protect = 0;
      cancelAct(w, s, 'attack');
      w.emit('swing', { a: s.id, k: 'balls' });
    }
  } else {
    if (s.shoveCd > 0) return;
    s.atkT = T.shoveWind; s.atkKind = 'shove'; s.shoveCd = T.shoveCd; s.protect = 0;
    cancelAct(w, s, 'attack');
    w.emit('shove', { a: s.id });
  }
}

export function stepShopper(w: World, s: Shopper) {
  tickTimers(w, s);
  const cmd = s.cmd;
  s.aimYaw = cmd.aimYaw;
  if (s.state === 'ride') {
    if (cmd.release && !s.prevRelease) exitRide(w, s, false);
    s.prevRelease = cmd.release; s.prevDodge = cmd.dodge;
    return;
  }
  const armed = !!s.gadget && !s.hands;
  s.aiming = cmd.brace && armed && s.gadget!.kind !== 'bat';
  s.brace = cmd.brace && !armed && s.dodgeT <= 0 && s.atkT <= 0 && s.vaultT <= 0;

  // --- dodge ---
  let mx = cmd.mx, my = cmd.my;
  let mag = Math.hypot(mx, my);
  if (mag > 1) { mx /= mag; my /= mag; mag = 1; }
  if (cmd.dodge && !s.prevDodge && s.dodgeCd <= 0 && s.stun <= 0 && s.vaultT <= 0 && s.z - w.groundAt(s.x, s.y, s.z, false) < 0.1) {
    s.dodgeT = T.dodgeTime; s.dodgeCd = T.dodgeCd;
    if (mag > 0.2) { s.ddx = mx / mag; s.ddy = my / mag; } else { s.ddx = -Math.cos(s.yaw); s.ddy = -Math.sin(s.yaw); }
    cancelAct(w, s, 'move');
    w.emit('dodge', { a: s.id });
  }
  s.prevDodge = cmd.dodge;
  s.prevRelease = cmd.release;

  // --- velocity ---
  let speed = s.brace ? T.braceSpeed : s.aiming ? T.aimSpeed : cmd.sprint && !s.act ? T.sprint : T.walk;
  if (s.atkT > 0) speed *= 0.55;
  if (s.stun > 0) speed *= 0.4;
  if (s.vaultT > 0) speed *= 0.8;
  if (s.act && (s.act.kind === 'sweep' || s.act.kind === 'load' || s.act.kind === 'binload')) speed = Math.min(speed, 3.2);
  if (s.dodgeT > 0) {
    s.dodgeT -= dt;
    s.vx = s.ddx * T.dodgeSpeed; s.vy = s.ddy * T.dodgeSpeed;
  } else {
    const tx = mx * speed, ty = my * speed;
    const dvx = tx - s.vx, dvy = ty - s.vy;
    const dv = Math.hypot(dvx, dvy), maxDv = T.accel * dt;
    if (dv <= maxDv) { s.vx = tx; s.vy = ty; } else { s.vx += (dvx / dv) * maxDv; s.vy += (dvy / dv) * maxDv; }
  }
  const kd = Math.exp(-8 * dt);
  s.kx *= kd; s.ky *= kd;
  if (Math.abs(s.kx) + Math.abs(s.ky) < 0.05) s.kx = s.ky = 0;

  let nx = s.x + (s.vx + s.kx) * dt, ny = s.y + (s.vy + s.ky) * dt;

  // --- other bodies ---
  const R = T.shopperR;
  for (const o of w.shoppers) {
    if (o === s || o.state === 'ko' || o.state === 'out' || o.state === 'ride') continue;
    if (Math.abs(o.z - s.z) > 1.2) continue;
    const dx = nx - o.x, dy = ny - o.y, d2 = dx * dx + dy * dy;
    if (d2 < 4 * R * R && d2 > 1e-8) {
      const d = Math.sqrt(d2), push = (2 * R - d) * (o.state === 'cart' ? 1 : 0.5);
      nx += (dx / d) * push; ny += (dy / d) * push;
    }
  }
  for (const c of w.carts) {
    if (Math.abs(c.x - nx) > 2 || Math.abs(c.y - ny) > 2 || Math.abs(c.z - s.z) > 0.9) continue;
    const fx = Math.cos(c.yaw), fy = Math.sin(c.yaw);
    for (let k = 0; k < 2; k++) {
      const ox = c.x + fx * (k ? 0.33 : -0.22), oy = c.y + fy * (k ? 0.33 : -0.22);
      const dx = nx - ox, dy = ny - oy, d2 = dx * dx + dy * dy, rr = R + T.cartR;
      if (d2 < rr * rr && d2 > 1e-8) {
        const d = Math.sqrt(d2), push = rr - d;
        nx += (dx / d) * push; ny += (dy / d) * push;
        if (c.driver < 0) { c.vx -= (dx / d) * push * 4; c.vy -= (dy / d) * push * 4; }
      }
    }
  }
  for (const r of w.rides) {
    const dx = nx - r.x, dy = ny - r.y, d2 = dx * dx + dy * dy, rr = R + T.rideR;
    if (d2 < rr * rr && d2 > 1e-8) { const d = Math.sqrt(d2); nx += (dx / d) * (rr - d); ny += (dy / d) * (rr - d); }
  }

  // --- fixtures, vaulting ---
  w.collide(nx, ny, R, s.z, false);
  if (w.hit) {
    const into = mag > 0.3 ? -(mx * w.hnx + my * w.hny) / mag : 0;
    if (w.hitVault && into > 0.45 && s.vaultT <= 0 && w.hitTop - s.z <= T.vaultMax && w.hitTop - s.z > T.step && s.dodgeT <= 0 && s.stun <= 0) {
      s.pushT += dt;
      if (s.pushT > 0.09) { s.vaultT = T.vaultTime; s.airT = w.hitTop; s.pushT = 0; cancelAct(w, s, 'move'); w.emit('vault', { a: s.id }); }
    } else s.pushT = 0;
    // knockback dies against walls
    const kdot = s.kx * w.hnx + s.ky * w.hny;
    if (kdot < 0) { s.kx -= kdot * w.hnx; s.ky -= kdot * w.hny; }
  } else s.pushT = 0;
  nx = w.cx; ny = w.cy;
  s.x = clamp(nx, -6.6, 90.6); s.y = clamp(ny, -6.6, 90.6);

  // --- height ---
  if (s.vaultT > 0) {
    s.vaultT -= dt;
    const target = s.airT + 0.04;
    if (s.z < target) s.z = Math.min(target, s.z + (T.vaultMax / 0.16) * dt);
    s.vz = 0;
  }
  const g = w.groundAt(s.x, s.y, s.z, false);
  if (s.z > g + 0.001) {
    if (s.vaultT <= 0) { s.vz -= T.gravity * dt; s.z += s.vz * dt; }
    if (s.z <= g) { if (s.vz < -5) w.emit('land', { a: s.id, n: -s.vz }); s.z = g; s.vz = 0; }
  } else { s.z = g; s.vz = 0; }

  // --- facing ---
  s.speed = Math.hypot(s.vx, s.vy);
  if (s.speed > 0.4) s.moveYaw = Math.atan2(s.vy, s.vx);
  const faceAim = s.brace || s.aiming || s.atkT > 0 || !!s.act || !!s.preview || (armed && cmd.attack) || s.fireCd > 0 || s.atkCd > 0.4;
  const targetYaw = faceAim ? s.aimYaw : s.speed > 0.4 ? s.moveYaw : s.yaw;
  s.yaw = turnToward(s.yaw, targetYaw, 14 * dt);

  attacks(w, s);
}

export function stepProjectiles(w: World) {
  const ps = w.projs;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    if (p.dead) continue;
    p.life -= dt;
    const x1 = p.x + p.vx * dt, y1 = p.y + p.vy * dt;
    if (p.kind === 'ball') {
      p.vz -= 9 * dt; p.z += p.vz * dt;
      if (p.z < 0.12) {
        if (p.owner < 0) { p.dead = true; continue; }
        p.z = 0.12; p.vz = -p.vz * 0.5; p.vx *= 0.6; p.vy *= 0.6; p.owner = -1 - 0; // spent after the first floor bounce
        w.emit('ballBounce', { x: p.x, y: p.y });
      }
    }
    let tWall = w.rayHit(p.x, p.y, x1, y1, p.z);
    const wallPiece = w.rayPiece;
    let victim: Shopper | null = null, tv = 2;
    if (p.owner >= 0) for (const s of w.shoppers) {
      if (s.id === p.owner || s.state === 'ko' || s.state === 'out') continue;
      if (Math.abs(s.x - p.x) > 3 || Math.abs(s.y - p.y) > 3) continue;
      const zc = s.z + (s.brace ? 0.7 : 1.0);
      if (Math.abs(p.z - zc) > 1.0) continue;
      const t = segCircle(p.x, p.y, x1, y1, s.x, s.y, T.shopperR + 0.1);
      if (t >= 0 && t < tv) { tv = t; victim = s; }
    }
    if (victim && tv <= tWall) {
      const v = victim;
      const sp = Math.hypot(p.vx, p.vy) || 1, dx = p.vx / sp, dy = p.vy / sp;
      // a braced shopper tucked behind low cover is safe from darts and throws
      let covered = false;
      if (v.brace) covered = w.rayHit(v.x - dx * 1.7, v.y - dy * 1.7, v.x, v.y, 0.72) <= 1;
      p.dead = true;
      if (covered || v.protect > 0) { w.emit('dartHit', { b: -1, x: v.x - dx * 0.5, y: v.y - dy * 0.5, z: p.z }); continue; }
      if (p.kind === 'dart') {
        hurt(w, v, T.dartDmg, p.owner, 'blaster', dx, dy);
        w.emit('dartHit', { a: p.owner, b: v.id, x: v.x, y: v.y, z: p.z });
      } else {
        hurt(w, v, T.ballDmg, p.owner, 'dodgeball', dx, dy);
        // a hit nudges a shopper sideways
        const side = (v.x - p.x) * -dy + (v.y - p.y) * dx >= 0 ? 1 : -1;
        if (v.state === 'foot') { v.kx += -dy * side * T.ballNudge; v.ky += dx * side * T.ballNudge; }
        w.emit('ballHit', { a: p.owner, b: v.id, x: v.x, y: v.y, z: p.z });
      }
      continue;
    }
    if (tWall <= 1) {
      p.x += (x1 - p.x) * tWall; p.y += (y1 - p.y) * tWall;
      p.dead = true;
      if (wallPiece >= 0 && p.owner >= 0) w.damagePiece(w.pieces[wallPiece], p.kind === 'dart' ? T.dartDmg : T.ballDmg, p.owner);
      w.emit(p.kind === 'dart' ? 'dartHit' : 'ballBounce', { b: -1, x: p.x, y: p.y, z: p.z });
      continue;
    }
    p.x = x1; p.y = y1;
    if (p.life <= 0) p.dead = true;
  }
  // compact
  let n = 0;
  for (let i = 0; i < ps.length; i++) if (!ps[i].dead) ps[n++] = ps[i];
  ps.length = n;
}

export function nearestItemOnGround(w: World, x: number, y: number, r: number): number {
  let best = -1, bd = r * r;
  for (const it of w.items) {
    if (it.loc !== Loc.Ground) continue;
    const d = (it.x - x) * (it.x - x) + (it.y - y) * (it.y - y);
    if (d < bd) { bd = d; best = it.id; }
  }
  return best;
}
export type { Cart };

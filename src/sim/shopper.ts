// Shoppers on foot: movement, vaulting, brawling (jabs, haymakers, charges, tackles, gadgets), pratfalls, knockouts and returns.
import { T, TICK } from './defs';
import type { World } from './world';
import { Shopper, Cart, Loc, Proj, AtkKind } from './state';
import { angleDiff, turnToward, segCircle, clamp } from './util';
import { cancelAct } from './interact';
import { deptAt } from './map';
import { wantTrick } from './ramps';
import { award, onFloored, remember } from './segments';
import { LATE, type Answer, type Blow, type Owed } from './distance';

const dt = TICK;
const meleeArmed = (s: Shopper) => !!s.gadget && !s.hands && !s.gold;
const alive = (s: Shopper) => (s.state as string) !== 'ko' && (s.state as string) !== 'out';

export function tickTimers(w: World, s: Shopper) {
  if (s.shoveCd > 0) s.shoveCd -= dt;
  if (s.dodgeCd > 0) s.dodgeCd -= dt;
  if (s.atkCd > 0) s.atkCd -= dt;
  if (s.fireCd > 0) s.fireCd -= dt;
  if (s.stun > 0) s.stun -= dt;
  if (s.noGrip > 0) s.noGrip -= dt;
  if (s.impactImm > 0) s.impactImm -= dt;
  if (s.protect > 0) s.protect -= dt;
  if (s.tackleCd > 0) s.tackleCd -= dt;
  if (s.downImm > 0) s.downImm -= dt;
  if (s.gunkT > 0) s.gunkT -= dt;
  if (s.slipImm > 0) s.slipImm -= dt;
  if (s.tauntCd > 0) s.tauntCd -= dt;
  if (s.boostCd > 0) s.boostCd -= dt;
  if (s.rattle > 0) s.rattle -= dt;
  if (s.dartT > 0 && (s.dartT -= dt) <= 0) s.darts = 0;
  if (s.atkBuf > 0) s.atkBuf -= dt;
  // squaring up: a hit knocks it out of them, and it does not keep for long
  if (s.tellK) { s.tellT -= dt; if (s.tellT < -T.tellHold || s.stun > 0.05 || s.downT > 0 || s.state !== 'foot') { s.tellK = ''; s.tellOn = -1; s.tellT = 0; } }
  if (s.comboT > 0) {
    s.comboT -= dt;
    // a chain left hanging ends, and bare hands need a breath before the next one
    if (s.comboT <= 0 && s.combo > 0 && s.atkT <= 0) { s.combo = 0; if (!meleeArmed(s)) s.shoveCd = Math.max(s.shoveCd, T.comboCd); }
  }
  if (s.downT > 0) {
    s.downT -= dt;
    if (s.downT <= 0) {
      // back on their feet: a moment where nothing can floor them again, and the dodge is ready
      s.downT = 0; s.downImm = T.downImmune; s.dodgeCd = Math.min(s.dodgeCd, 0.15); s.stun = Math.min(s.stun, 0.05);
      w.emit('getUp', { a: s.id });
    }
  }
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
  if (forced) c.loose = w.time + T.looseWindow; // and for a moment it is anybody's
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

export function clearMoves(v: Shopper) {
  v.atkT = 0; v.atkKind = ''; v.charge = 0; v.holdT = v.cmd.attack ? -1 : 0; v.atkBuf = 0;
  v.combo = 0; v.comboT = 0; v.tauntT = 0; v.tackleT = 0;
}

// ---------- rattled, launched, bowled over ----------
/** A solid weapon hit that does not floor them leaves them seeing stars: the next one will. */
export function rattle(w: World, v: Shopper, by: number) {
  if (v.state === 'ko' || v.state === 'out' || v.protect > 0 || v.downT > 0 || v.downImm > 0) return;
  if (v.rattle <= 0) w.emit('rattled', { a: v.id, b: by });
  v.rattle = T.rattleTime;
}
/** Off their feet and through the air. Whoever they land on goes down as well (see bowl). */
export function launch(w: World, v: Shopper, by: number, ux: number, uy: number, push: number, vz: number) {
  // the pins line up: with somebody standing roughly where they are headed, that is where they go
  let bs = 0.75, bx = ux, by2 = uy;
  for (const o of w.shoppers) {
    if (o === v || o.id === by || (o.state !== 'foot' && o.state !== 'cart') || o.downT > 0 || o.downImm > 0 || o.protect > 0 || Math.abs(o.z - v.z) > 0.6) continue;
    const dx = o.x - v.x, dy = o.y - v.y, d = Math.hypot(dx, dy);
    if (d < 0.5 || d > T.bowlAim) continue;
    const off = Math.abs(angleDiff(Math.atan2(dy, dx), Math.atan2(uy, ux)));
    if (off < bs && w.los(v.x, v.y, o.x, o.y)) { bs = off; bx = dx / d; by2 = dy / d; }
  }
  ux = bx; uy = by2;
  v.z += 0.03; v.vz = vz; v.kx = ux * push; v.ky = uy * push;
  v.flyT = T.flyTime; v.flyBy = by;
}
/** One more on the floor from the same run: two or more is a strike, and the crowd pays for it. */
export function ranOver(w: World, by: number, x: number, y: number) {
  if (by < 0) return;
  const d = w.shoppers[by];
  d.runN = w.time < d.runT ? d.runN + 1 : 1;
  d.runT = w.time + T.strikeWindow;
  if (d.runN < 2) return;
  w.emit('strike', { a: by, n: d.runN, x, y });
  if (d.runN === 2) d.stat.strikes++;
  if (d.runN === 2 && w.mode === 'toyrun') award(w, d, T.strikePrize, 'strike');
}
/** Boxes out of the tote and into the air. */
export function shakeTote(w: World, v: Shopper, n: number, ux: number, uy: number) {
  for (let i = 0; i < n && v.tote.length; i++) {
    const it = w.items[v.tote[v.tote.length - 1]];
    const a = Math.atan2(uy, ux) + w.rng.range(-1, 1), sp = w.rng.range(3, 6);
    w.toGround(it, v.x, v.y, v.z + 1, Math.cos(a) * sp, Math.sin(a) * sp, w.rng.range(4.5, 7));
    w.emit('dropItem', { a: v.id, b: it.id, x: v.x, y: v.y });
  }
}
function bowl(w: World, s: Shopper) {
  const sp = Math.hypot(s.kx, s.ky);
  if (sp < T.bowlSpeed) return;
  const ux = s.kx / sp, uy = s.ky / sp;
  for (const o of w.shoppers) {
    if (o === s || o.id === s.flyBy || (o.state !== 'foot' && o.state !== 'cart') || o.downT > 0 || o.downImm > 0 || o.protect > 0 || o.dodgeT > 0) continue;
    const dx = o.x - s.x, dy = o.y - s.y;
    if (Math.abs(o.z - s.z) > 1.4 || Math.hypot(dx, dy) > 2 * T.shopperR + 0.5 || dx * ux + dy * uy < -0.1) continue;
    if (o.brace && frontal(o, ux, uy, o.yaw)) { o.kx += ux * 4; o.ky += uy * 4; w.emit('braceBlock', { a: s.flyBy, b: o.id }); continue; }
    hurt(w, o, T.bowlDmg, s.flyBy, 'bowl', ux, uy);
    if (alive(o) && knockdown(w, o, s.flyBy, 'bowl', T.downTime, true, ux, uy)) {
      launch(w, o, s.flyBy, ux, uy, T.bowlPush, 2.8);
      w.emit('bowl', { a: s.flyBy, b: o.id, x: o.x, y: o.y });
      ranOver(w, s.flyBy, o.x, o.y);
    }
    s.kx *= 0.7; s.ky *= 0.7;
  }
}

// With one life each, nobody goes home in the first minute: they can be floored, not knocked out.
export const warmUp = (w: World) => w.mode === 'lss' && w.time < T.warmUp;

export function hurt(w: World, v: Shopper, dmg: number, by: number, cause: string, dx: number, dy: number, stun = 0.28): boolean {
  if (v.state === 'ko' || v.state === 'out' || v.protect > 0 || w.ms.phase !== 'play') return false;
  if (v.downT > 0) dmg *= T.downDmgScale; // already on the floor
  if (v.tauntT > 0) { dmg *= T.tauntVuln; v.tauntT = 0; } // caught showboating
  v.comp -= dmg;
  v.lastHurt = w.time;
  if (by >= 0 && by !== v.id) { v.lastAttacker = by; w.shoppers[by].stat.dmg += dmg; remember(w, v, by, dmg / 22); }
  cancelAct(w, v, 'hit');
  // a hit knocks a wound-up charge out of their hands
  if (v.charge > 0 || v.holdT > 0) { v.charge = 0; v.holdT = v.cmd.attack ? -1 : 0; if (v.atkKind === 'homer' || v.atkKind === 'charge') { v.atkKind = ''; v.atkT = 0; } }
  if (stun > 0) v.stun = Math.max(v.stun, stun);
  if (stun >= 0.28) { v.combo = 0; v.comboT = 0; } // a solid hit breaks their rhythm
  v.bump = w.time;
  w.emit('hurt', { a: by, b: v.id, n: dmg, x: dx, y: dy, k: cause });
  if (v.comp <= 0) {
    if (warmUp(w)) { v.comp = 1; knockdown(w, v, by, cause, T.downTime, true, dx, dy); }
    else knockout(w, v, by, cause);
  }
  return true;
}

// Flat on the floor for `time` seconds. A hard knockdown (spill) shakes one box out of the tote.
export function knockdown(w: World, v: Shopper, by: number, cause: string, time: number, spill = false, dx = 0, dy = 0): boolean {
  if (v.state === 'ko' || v.state === 'out' || v.downT > 0 || v.downImm > 0 || v.protect > 0 || w.ms.phase !== 'play') return false;
  if (v.state === 'cart') releaseHandle(w, v, true);
  else if (v.state === 'ride') exitRide(w, v, true);
  cancelAct(w, v, 'hit');
  clearMoves(v);
  v.downT = time; v.stun = Math.max(v.stun, time); v.dodgeT = 0; v.vaultT = 0;
  v.rattle = 0; v.darts = 0; v.flyT = 0;
  v.stat.falls++;
  if (by >= 0 && by !== v.id) w.shoppers[by].stat.downs++;
  if (spill && v.tote.length) {
    const it = w.items[v.tote[v.tote.length - 1]];
    const a = Math.atan2(dy, dx) + w.rng.range(-0.6, 0.6), sp = w.rng.range(2.2, 4);
    w.toGround(it, v.x, v.y, v.z + 0.9, Math.cos(a) * sp, Math.sin(a) * sp, w.rng.range(2.5, 4.5));
    w.emit('dropItem', { a: v.id, b: it.id, x: v.x, y: v.y });
  }
  w.emit('knockdown', { a: v.id, b: by, k: cause, x: v.x, y: v.y });
  onFloored(w, v, by, false);
  return true;
}

export function knockout(w: World, v: Shopper, by: number, cause: string) {
  if (v.state === 'ko' || v.state === 'out') return;
  v.comp = 0;
  cancelAct(w, v, 'hit');
  v.preview = null;
  clearMoves(v); v.downT = 0; v.gunkT = 0; v.rattle = 0; v.darts = 0; v.flyT = 0;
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
  onFloored(w, v, by, true);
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
  clearMoves(s); s.holdT = 0; s.downT = 0; s.downImm = 0; s.gunkT = 0; s.slipImm = 0; s.prevAttack = true;
  w.emit('respawn', { a: s.id, x: s.x, y: s.y });
}

export function frontal(t: Shopper, dx: number, dy: number, facing: number) {
  // dx,dy: unit vector from attacker to target
  return Math.cos(facing) * -dx + Math.sin(facing) * -dy > 0.5;
}

type MeleeKind = 'jab' | 'haymaker' | 'charge' | 'bat' | 'homer' | 'noodle';
interface MeleeSpec { range: number; arc: number; multi: boolean; cart: number; piece: number; own: boolean; }
const MELEE: Record<MeleeKind, MeleeSpec> = {
  jab: { range: T.jabRange, arc: T.jabArc, multi: false, cart: 2.2, piece: T.jabDmg, own: false },
  haymaker: { range: T.jabRange + 0.1, arc: T.jabArc, multi: false, cart: 3.6, piece: T.haymakerDmg, own: false },
  charge: { range: T.chargeRange, arc: T.jabArc, multi: false, cart: 4.5, piece: T.chargeDmg, own: false },
  bat: { range: T.batRange, arc: T.batArc, multi: true, cart: 4.5, piece: T.batDmg, own: true },
  homer: { range: T.batRange + 0.1, arc: T.batArc, multi: true, cart: 6, piece: T.homerDmg, own: true },
  noodle: { range: T.noodleRange, arc: T.noodleArc, multi: true, cart: 1.5, piece: 2, own: false },
};

/** In a dodge, or only just out of one: a miss now is their doing. */
export const dodging = (t: Shopper) => t.dodgeT > 0 || (t.dodgeCd > 0 && T.dodgeCd - t.dodgeCd < 0.38);
/** They were not there when it landed: said once per dodge. */
export function evade(w: World, t: Shopper, by: number, kind: string) {
  if (w.time < t.evadeT) return;
  t.evadeT = w.time + 0.6;
  w.emit('evade', { a: t.id, b: by, k: kind });
}

// One melee contact. ux,uy: unit vector from attacker to target. Returns true when it connected (blocked counts).
function strike(w: World, a: Shopper, t: Shopper, kind: MeleeKind, ux: number, uy: number): boolean {
  const dodge = t.dodgeT > 0 || w.dodged(a, t);
  if (dodge) evade(w, t, a.id, kind);
  if (dodge || t.protect > 0) return false;
  a.protect = 0;
  const facing = t.state === 'cart' ? w.carts[t.cartId].yaw : t.state === 'ride' ? w.rides[t.rideId].yaw : t.yaw;
  const front = frontal(t, ux, uy, facing);
  const blocked = t.state === 'foot' && t.brace && front && t.downT <= 0;
  if (!blocked && owe(w, kind, a, t, ux, uy, front)) return true;
  land(w, a, t, kind, ux, uy, a.combo, front, blocked);
  return true;
}
/** Somebody a long way off may have had a guard up already: what comes of this waits to hear (distance.ts). */
function owe(w: World, k: Blow, a: Shopper, t: Shopper, ux: number, uy: number, front: boolean): boolean {
  if (!w.far[t.id]) return false;
  w.owed.push({ k, a: a.id, b: t.id, tick: w.tick, ux, uy, step: a.combo, front });
  w.emit('contact', { a: a.id, b: t.id, x: ux, y: uy, k, n: a.combo });
  return true;
}
/** What somebody a long way off has asked for that has come in, and is only in line to be used: a guard or a dodge is as
 *  good as done, whatever it is that is coming at them. `before`: and was asked for before that step was on their screen */
export function inLine(w: World, t: Shopper, ux: number, uy: number, before = w.tick): Answer {
  const f = w.far[t.id];
  if (!f || t.state !== 'foot') return 'none';
  let held = t.prevDodge, soon = 0;
  for (const { c, seen } of f.coming) {
    if (seen >= before) break;
    soon += TICK;
    if (c.dodge && !held && mayDodge(w, t, soon)) return 'dodge';
    if (c.brace && mayGuard(t, soon) && !shoots(t) && frontal(t, ux, uy, c.aimYaw)) return 'guard';
    held = c.dodge;
  }
  return 'none';
}
/** What they had done about it, on their own screen, before it got there. Null: it may yet turn up. */
function answer(w: World, o: Owed): Answer | null {
  const t = w.shoppers[o.b], f = w.far[o.b];
  if (!f || f.seen >= o.tick) return 'none';
  if (t.dodgeT > 0) return 'dodge';
  // (at a handle, on the floor or reeling there is nothing they can do about it, so there is nothing to wait for)
  if (t.state !== 'foot' || Math.max(t.downT, t.stun) > LATE * TICK) return 'none';
  if (t.brace && frontal(t, o.ux, o.uy, t.yaw)) return 'guard';
  const said = inLine(w, t, o.ux, o.uy, o.tick), last = f.coming[f.coming.length - 1];
  return said !== 'none' || (last && last.seen >= o.tick) || w.tick - o.tick >= LATE ? said : null;
}
/** Every blow that is waiting, and whose time has come. */
export function settle(w: World) {
  let n = 0;
  for (const o of w.owed) {
    const t = w.shoppers[o.b], a = w.shoppers[o.a];
    if (!alive(t)) continue;
    const said = answer(w, o);
    if (!said) { w.owed[n++] = o; continue; }
    if (o.k === 'tackle') { tackled(w, a, t, o.ux, o.uy, said); continue; }
    if (said === 'dodge') evade(w, t, o.a, o.k); else land(w, a, t, o.k, o.ux, o.uy, o.step, o.front, said === 'guard');
  }
  w.owed.length = n;
}

/** What comes of it. */
function land(w: World, a: Shopper, t: Shopper, kind: MeleeKind, ux: number, uy: number, step: number, front: boolean, blocked: boolean) {
  const push = (p: number) => { if (t.state === 'foot') { t.kx += ux * p; t.ky += uy * p; } };
  const live = () => t.state !== 'ko' && t.state !== 'out';
  switch (kind) {
    case 'jab': {
      if (blocked) { hurt(w, t, 1, a.id, 'jab', ux, uy, 0); w.emit('braceBlock', { a: a.id, b: t.id }); return; }
      hurt(w, t, step >= 2 ? T.jab2Dmg : T.jabDmg, a.id, 'jab', ux, uy, 0.18);
      if (live()) {
        // a side or rear hit shakes a driver off the handle
        if (t.state === 'cart' && !front) { releaseHandle(w, t, true); push(T.shovePush); }
        else if (t.state === 'ride' && !front) { exitRide(w, t, true); push(T.shovePush); }
        else push(T.jabPush);
      }
      w.emit('jabHit', { a: a.id, b: t.id, n: step });
      return;
    }
    case 'haymaker': {
      if (blocked) { hurt(w, t, 3, a.id, 'haymaker', ux, uy, 0); push(T.haymakerPush * 0.6); w.emit('braceBlock', { a: a.id, b: t.id }); return; }
      hurt(w, t, T.haymakerDmg, a.id, 'haymaker', ux, uy);
      if (live()) { knockdown(w, t, a.id, 'haymaker', T.downTime, true, ux, uy); t.kx = ux * T.haymakerPush; t.ky = uy * T.haymakerPush; }
      a.stat.combos++;
      w.emit('jabHit', { a: a.id, b: t.id, n: 3 });
      return;
    }
    case 'charge': {
      if (blocked) {
        hurt(w, t, T.chargeDmg * 0.5, a.id, 'charge', ux, uy, T.guardBreakStun);
        push(T.chargePush * 0.5);
        w.emit('guardBreak', { a: a.id, b: t.id });
        w.emit('chargeHit', { a: a.id, b: t.id, n: 1 });
        return;
      }
      hurt(w, t, T.chargeDmg, a.id, 'charge', ux, uy);
      if (live()) { knockdown(w, t, a.id, 'charge', T.downTime, true, ux, uy); t.kx = ux * T.chargePush; t.ky = uy * T.chargePush; }
      w.emit('chargeHit', { a: a.id, b: t.id, n: 0 });
      return;
    }
    case 'bat': {
      // brace halves frontal damage
      hurt(w, t, blocked ? T.batDmg / 2 : T.batDmg, a.id, 'bat', ux, uy, blocked ? 0.2 : 0.3);
      if (blocked) w.emit('braceBlock', { a: a.id, b: t.id });
      else if (live()) {
        // one to ring the bell, two to put them on the floor; a driver caught from the side loses the handle
        if (t.rattle > 0 && knockdown(w, t, a.id, 'bat', T.downTime, true, ux, uy)) { t.kx = ux * T.batFloorPush; t.ky = uy * T.batFloorPush; }
        else { if (t.state === 'cart' && !front) releaseHandle(w, t, true); push(T.batPush); rattle(w, t, a.id); }
      }
      w.emit('batHit', { a: a.id, b: t.id, x: t.x, y: t.y, n: 0 });
      return;
    }
    case 'homer': {
      hurt(w, t, blocked ? T.homerDmg / 2 : T.homerDmg, a.id, 'homer', ux, uy, blocked ? 0.5 : 0.28);
      if (blocked) { push(T.homerPush * 0.4); w.emit('braceBlock', { a: a.id, b: t.id }); }
      else if (live()) {
        // out of the park: whoever is behind them goes too
        if (knockdown(w, t, a.id, 'homer', T.downTime + 0.2, true, ux, uy)) { launch(w, t, a.id, ux, uy, T.homerPush, T.homerVz); ranOver(w, a.id, t.x, t.y); }
        else push(T.homerPush);
      }
      w.emit('batHit', { a: a.id, b: t.id, x: t.x, y: t.y, n: 1 });
      return;
    }
    case 'noodle': {
      if (blocked) { hurt(w, t, 1, a.id, 'noodle', ux, uy, 0); w.emit('braceBlock', { a: a.id, b: t.id }); return; }
      hurt(w, t, T.noodleDmg, a.id, 'noodle', ux, uy, 0.1);
      if (live()) {
        push(0.8);
        if (t.state === 'cart' && !front) releaseHandle(w, t, true);
        // every fourth lick in a row sweeps the legs, and so does any lick on somebody seeing stars
        if (step + 1 >= T.noodleTrip || t.rattle > 0) knockdown(w, t, a.id, 'noodle', T.noodleTripDown, false, ux, uy);
      }
      w.emit('noodleHit', { a: a.id, b: t.id, x: t.x, y: t.y });
      return;
    }
  }
}

// Foam wears out: every swing that lands on a shopper uses up the bat or noodle, and the last one snaps it.
function wear(w: World, s: Shopper, n: number) {
  const g = s.gadget;
  if (!g || (g.kind !== 'bat' && g.kind !== 'noodle')) return;
  g.ammo -= n;
  if (g.ammo <= 0) { s.gadget = null; s.holdT = 0; w.emit('gadgetBreak', { a: s.id, k: g.kind, x: s.x, y: s.y }); }
}

function melee(w: World, s: Shopper, kind: MeleeKind): boolean {
  const m = MELEE[kind];
  const ax = Math.cos(s.aimYaw), ay = Math.sin(s.aimYaw);
  let hitShopper = false, hitAny = false;
  let nearest: Shopper | null = null, nd = 1e9;
  for (const t of w.shoppers) {
    if (t === s || t.state === 'ko' || t.state === 'out') continue;
    const p = w.saw(s, t);
    if (Math.abs(p.z - s.z) > 1.3) continue;
    const dx = p.x - s.x, dy = p.y - s.y;
    const d = Math.hypot(dx, dy);
    if (d > m.range + T.shopperR) {
      if (dodging(t) && d < m.range + T.shopperR + 1.5 && Math.abs(angleDiff(Math.atan2(dy, dx), s.aimYaw)) < 0.9) evade(w, t, s.id, kind);
      continue;
    }
    if (d > 0.5 && Math.abs(angleDiff(Math.atan2(dy, dx), s.aimYaw)) > m.arc) continue;
    if (d > 0.9 && !w.los(s.x, s.y, p.x, p.y)) continue;
    if (m.multi) { if (strike(w, s, t, kind, d > 0.01 ? dx / d : ax, d > 0.01 ? dy / d : ay)) hitShopper = true; }
    else if (d < nd) { nd = d; nearest = t; }
  }
  if (!m.multi && nearest) {
    const p = w.saw(s, nearest), dx = p.x - s.x, dy = p.y - s.y, d = Math.hypot(dx, dy);
    if (strike(w, s, nearest, kind, d > 0.01 ? dx / d : ax, d > 0.01 ? dy / d : ay)) hitShopper = true;
  }
  hitAny = hitShopper;
  // free carts roll when struck
  for (const c of w.carts) {
    if (c.driver >= 0) continue;
    const dx = c.x - s.x, dy = c.y - s.y, d = Math.hypot(dx, dy);
    if (d > m.range + 0.5 || Math.abs(angleDiff(Math.atan2(dy, dx), s.aimYaw)) > m.arc) continue;
    if (!m.multi && hitAny) continue;
    c.vx += ax * m.cart; c.vy += ay * m.cart; hitAny = true;
    w.emit('cartCrash', { a: c.id, n: 3, x: c.x, y: c.y });
  }
  // pieces take the listed hit damage
  let bp = -1, bd = 1e9;
  for (const p of w.pieces) {
    if (!p.alive) continue;
    const qx = clamp(s.x, p.x0, p.x1), qy = clamp(s.y, p.y0, p.y1);
    const d = Math.hypot(qx - s.x, qy - s.y);
    if (d > m.range) continue;
    if (d > 0.3 && Math.abs(angleDiff(Math.atan2(qy - s.y, qx - s.x), s.aimYaw)) > m.arc + 0.3) continue;
    if (d < bd) { bd = d; bp = p.id; }
  }
  if (bp >= 0 && !(!m.multi && hitShopper)) {
    const p = w.pieces[bp];
    if (p.owner !== s.id || m.own) { w.damagePiece(p, m.piece, s.id); hitAny = true; }
  }
  return hitShopper;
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

export const GUNK_G = 14;
// Lob a balloon so it comes down on the aim point (clamped to a sensible throw).
function throwGunk(w: World, s: Shopper) {
  const g = s.gadget!;
  const a = s.aimYaw + (s.bot ? (w.rng.next() - 0.5) * (1 - w.opts.skill) * 0.2 : 0);
  let d = Math.hypot(s.cmd.aimX - s.x, s.cmd.aimY - s.y);
  if (!(d > 0)) d = 8;
  d = clamp(d, 2.5, 15) - 0.5;
  const t = clamp(0.32 + d * 0.05, 0.4, 1.05);
  const z0 = s.z + 1.5, gz = w.groundAt(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, s.z + 0.5, false);
  const vz = (gz - z0 + 0.5 * GUNK_G * t * t) / t, vh = d / t;
  const p = w.spawnProj('gunk', s.id, s.x + Math.cos(a) * 0.5, s.y + Math.sin(a) * 0.5, z0, Math.cos(a) * vh, Math.sin(a) * vh, vz);
  g.ammo--;
  w.emit('throw', { a: s.id, b: p.id, n: g.ammo, k: 'gunk' });
  if (g.ammo <= 0) s.gadget = null;
}

function scatterMarbles(w: World, s: Shopper) {
  const g = s.gadget!;
  // tipped out just behind the heels
  let x = s.x - Math.cos(s.yaw) * 0.7, y = s.y - Math.sin(s.yaw) * 0.7;
  w.collide(x, y, 0.3, s.z, false);
  x = w.cx; y = w.cy;
  const h = w.addHazard('marbles', s.id, x, y);
  g.ammo--;
  w.emit('marbles', { a: s.id, b: h.id, x, y, n: g.ammo });
  if (g.ammo <= 0) s.gadget = null;
}

// The wind-up is over: the move lands.
function resolve(w: World, s: Shopper) {
  const k = s.atkKind;
  s.atkKind = '';
  switch (k) {
    case 'jab': melee(w, s, 'jab'); s.atkCd = T.jabRecover; s.comboT = T.jabRecover + T.comboWindow; break;
    case 'haymaker': melee(w, s, 'haymaker'); s.atkCd = T.haymakerRecover; s.shoveCd = T.haymakerRecover + T.comboCd; s.combo = 0; s.comboT = 0; break;
    case 'charge': melee(w, s, 'charge'); s.atkCd = 0.45; s.shoveCd = 0.45 + T.comboCd; s.combo = 0; s.comboT = 0; break;
    case 'bat': if (melee(w, s, 'bat')) wear(w, s, 1); break;
    case 'homer': if (melee(w, s, 'homer')) wear(w, s, 2); s.atkCd = Math.max(s.atkCd, 0.7); break;
    case 'noodle':
      if (melee(w, s, 'noodle')) { wear(w, s, 1); s.combo = s.combo + 1 >= T.noodleTrip ? 0 : s.combo + 1; s.comboT = 1.0; } else { s.combo = 0; s.comboT = 0; }
      break;
    case 'balls':
      if (s.gadget && s.gadget.kind === 'balls') {
        const a = s.aimYaw + (s.bot ? (w.rng.next() - 0.5) * (1 - w.opts.skill) * 0.2 : 0);
        const p = w.spawnProj('ball', s.id, s.x + Math.cos(a) * 0.5, s.y + Math.sin(a) * 0.5, s.z + 1.5, Math.cos(a) * T.ballSpeed, Math.sin(a) * T.ballSpeed, 1.6);
        s.gadget.ammo--;
        w.emit('throw', { a: s.id, b: p.id, n: s.gadget.ammo });
        if (s.gadget.ammo <= 0) s.gadget = null; // the pack disappears after the third throw
      }
      break;
    case 'gunk': if (s.gadget && s.gadget.kind === 'gunk') throwGunk(w, s); break;
    case 'marbles': if (s.gadget && s.gadget.kind === 'marbles') scatterMarbles(w, s); break;
  }
}

function begin(w: World, s: Shopper, kind: AtkKind, wind: number, cd: number) {
  s.atkT = wind; s.atkKind = kind; if (cd > 0) s.atkCd = cd; s.protect = 0;
  cancelAct(w, s, 'attack');
}

function startTackle(w: World, s: Shopper) {
  const m = Math.hypot(s.vx, s.vy) || 1;
  s.tackleT = T.tackleTime; s.tackleCd = T.tackleCd; s.ddx = s.vx / m; s.ddy = s.vy / m;
  s.atkKind = 'tackle'; s.protect = 0; s.combo = 0; s.comboT = 0; s.holdT = s.cmd.attack ? -1 : 0;
  cancelAct(w, s, 'attack');
  w.emit('tackle', { a: s.id });
}

function attacks(w: World, s: Shopper) {
  const cmd = s.cmd;
  const press = cmd.attack && !s.prevAttack;
  s.prevAttack = cmd.attack;
  if (press) s.atkBuf = 0.22;
  else if (cmd.attack && s.atkBuf > 0) s.atkBuf = Math.max(s.atkBuf, 2 * dt); // a press that is still held waits out the recovery
  if (!cmd.attack && (s.holdT < 0 || s.charge <= 0)) s.holdT = 0;
  if (cmd.attack && s.holdT > 0) s.holdT += dt;
  if (s.tackleT > 0) return;
  // the opening half-second of a taunt is a commitment
  if (s.tauntT > 0) { if (T.tauntTime - s.tauntT < 0.5) { s.atkBuf = 0; return; } if (press) s.tauntT = 0; else return; }
  const armed = meleeArmed(s);
  if (s.atkT > 0) {
    s.atkT -= dt;
    if (s.atkT <= 0) {
      s.atkT = 0;
      // a bat swing held through its wind-up keeps winding into a home-run swing
      if (s.atkKind === 'bat' && cmd.attack && s.holdT >= T.homerMin && s.stun <= 0) { s.atkKind = 'homer'; s.charge = s.holdT; w.emit('chargeStart', { a: s.id }); }
      else resolve(w, s);
    }
    return;
  }
  // winding up: fists into a charge, a bat into a home run
  if (s.charge > 0) {
    s.charge = Math.max(s.charge, s.holdT);
    const homer = s.atkKind === 'homer';
    if (s.stun > 0 || s.dodgeT > 0 || s.vaultT > 0 || (homer ? !armed || s.gadget!.kind !== 'bat' : armed)) { s.charge = 0; s.atkKind = ''; s.holdT = cmd.attack ? -1 : 0; return; }
    if (!cmd.attack || s.holdT >= (homer ? T.chargeMax + 0.4 : T.chargeMax)) {
      s.charge = 0; s.holdT = cmd.attack ? -1 : 0; s.combo = 0; s.comboT = 0;
      if (homer) { begin(w, s, 'homer', 0.1, T.batCd); w.emit('swing', { a: s.id, k: 'homer' }); }
      else { begin(w, s, 'charge', 0.12, 0); w.emit('swing', { a: s.id, k: 'charge' }); }
    }
    return;
  }
  if (s.stun > 0 || s.vaultT > 0 || s.dodgeT > 0 || s.downT > 0) { if (s.holdT > 0) s.holdT = -1; return; }
  if (armed) {
    const g = s.gadget!;
    switch (g.kind) {
      case 'bat':
        if (s.atkBuf <= 0 || s.atkCd > 0) return;
        s.atkBuf = 0; s.holdT = cmd.attack ? dt : 0;
        begin(w, s, 'bat', T.batWind, T.batCd);
        w.emit('swing', { a: s.id, k: 'bat' });
        return;
      case 'noodle':
        // held down, the noodle keeps flailing
        if (!cmd.attack && s.atkBuf <= 0 || s.atkCd > 0) return;
        s.atkBuf = 0;
        begin(w, s, 'noodle', T.noodleWind, T.noodleCd);
        w.emit('swing', { a: s.id, k: 'noodle' });
        return;
      case 'blaster':
        if (!cmd.attack || g.reload > 0 || s.fireCd > 0) return;
        if (g.ammo > 0) { cancelAct(w, s, 'attack'); fireDart(w, s); }
        return;
      case 'balls':
        if (!cmd.attack || s.atkCd > 0) return;
        begin(w, s, 'balls', T.ballWind, T.ballCd);
        w.emit('swing', { a: s.id, k: 'balls' });
        return;
      case 'gunk':
        if (!cmd.attack || s.atkCd > 0) return;
        begin(w, s, 'gunk', T.gunkWind, T.gunkCd);
        w.emit('swing', { a: s.id, k: 'gunk' });
        return;
      case 'marbles':
        if (s.atkBuf <= 0 || s.atkCd > 0) return;
        s.atkBuf = 0;
        begin(w, s, 'marbles', T.marblesWind, T.marblesCd);
        w.emit('swing', { a: s.id, k: 'marbles' });
        return;
    }
    return;
  }
  // arms full of golden box: every press is one big two-handed wallop with it
  if (s.gold) {
    if (s.atkBuf <= 0 || s.atkCd > 0 || s.shoveCd > 0) return;
    s.atkBuf = 0; s.combo = 3; s.comboT = 5; s.holdT = cmd.attack ? -1 : 0;
    begin(w, s, 'haymaker', T.haymakerWind + 0.06, 0);
    w.emit('jab', { a: s.id, n: 3 });
    return;
  }
  // bare hands: a held press winds up the charge
  if (cmd.attack && s.holdT >= T.chargeMin) { s.charge = s.holdT; cancelAct(w, s, 'attack'); w.emit('chargeStart', { a: s.id }); return; }
  if (s.atkBuf <= 0 || s.atkCd > 0 || s.shoveCd > 0) return;
  s.atkBuf = 0;
  // at a full sprint the press is a flying tackle
  if (cmd.sprint && s.state === 'foot' && s.speed >= T.tackleMinSpeed && s.tackleCd <= 0 && s.z - w.groundAt(s.x, s.y, s.z, false) < 0.1) { startTackle(w, s); return; }
  const step = s.combo > 0 && s.combo < 3 && s.comboT > 0 ? s.combo + 1 : 1;
  s.combo = step; s.comboT = 5;
  s.holdT = cmd.attack ? dt : 0;
  begin(w, s, step === 3 ? 'haymaker' : 'jab', step === 3 ? T.haymakerWind : T.jabWind, 0);
  w.emit('jab', { a: s.id, n: step });
}

// A flying tackle in the air: first rival touched goes down with the tackler on top.
function tackleContact(w: World, s: Shopper): boolean {
  const R = T.shopperR;
  for (const o of w.shoppers) {
    if (o === s || o.state === 'ko' || o.state === 'out') continue;
    const p = w.saw(s, o);
    if (Math.abs(p.z - s.z) > 1.2) continue;
    const dx = p.x - s.x, dy = p.y - s.y, d = Math.hypot(dx, dy);
    if (d > (o.state === 'ride' ? R + T.rideR + 0.3 : 2 * R + 0.4)) continue;
    if (dx * s.ddx + dy * s.ddy < 0) continue;
    const dodge = o.dodgeT > 0 || w.dodged(s, o);
    if (dodge) evade(w, o, s.id, 'tackle');
    if (dodge || o.protect > 0) continue;
    const ux = s.ddx, uy = s.ddy;
    s.protect = 0;
    const blocked = o.state === 'foot' && o.brace && o.downT <= 0 && frontal(o, ux, uy, o.yaw);
    s.tackleT = 0; s.atkKind = '';
    if (!blocked && owe(w, 'tackle', s, o, ux, uy, false)) { prone(s, T.tackleHitProne); s.vx = ux * 3; s.vy = uy * 3; }
    else tackled(w, s, o, ux, uy, blocked ? 'guard' : 'none');
    return true;
  }
  return false;
}
const prone = (s: Shopper, t: number) => { s.downT = t; s.stun = Math.max(s.stun, s.downT); };
/** What comes of it. */
function tackled(w: World, s: Shopper, o: Shopper, ux: number, uy: number, said: Answer) {
  // (they were out of the way already, by their own screen)
  if (said === 'dodge') { evade(w, o, s.id, 'tackle'); if (s.downT > 0) prone(s, Math.max(s.downT, T.tackleMissProne)); w.emit('tackleMiss', { a: s.id }); return; }
  if (said === 'guard') {
    // bounced off a braced shopper: the tackler eats the floor
    hurt(w, o, T.tackleDmg * 0.5, s.id, 'tackle', ux, uy, 0);
    o.kx += ux * 4; o.ky += uy * 4;
    w.emit('braceBlock', { a: s.id, b: o.id });
    w.emit('tackleMiss', { a: s.id });
    prone(s, T.tackleMissProne); s.vx = s.vy = 0; s.kx = -ux * 3; s.ky = -uy * 3;
    return;
  }
  hurt(w, o, T.tackleDmg, s.id, 'tackle', ux, uy);
  if (alive(o)) { knockdown(w, o, s.id, 'tackle', T.downTime + 0.2, true, ux, uy); if (o.state === 'foot') { o.kx = ux * 9; o.ky = uy * 9; } }
  w.emit('tackleHit', { a: s.id, b: o.id, x: o.x, y: o.y });
  if (s.downT <= 0) { prone(s, T.tackleHitProne); s.vx = ux * 3; s.vy = uy * 3; }
}
function tackleMiss(w: World, s: Shopper) {
  s.tackleT = 0; s.atkKind = '';
  s.downT = T.tackleMissProne; s.stun = Math.max(s.stun, s.downT);
  s.kx = s.ddx * 5; s.ky = s.ddy * 5; s.vx = s.vy = 0;
  for (const o of w.shoppers) if (o !== s && o.state === 'foot' && dodging(o) && Math.hypot(o.x - s.x, o.y - s.y) < 2.2) evade(w, o, s.id, 'tackle');
  w.emit('tackleMiss', { a: s.id });
}

/** with these in hand, the guard button aims */
const shoots = (s: Shopper) => meleeArmed(s) && (s.gadget!.kind === 'blaster' || s.gadget!.kind === 'balls' || s.gadget!.kind === 'gunk');
/** they can put up a guard, or throw themselves out of the way: now, or `soon`, seconds */
const mayGuard = (s: Shopper, soon = 0) => s.downT <= soon && s.stun <= soon && s.dodgeT <= soon && s.atkT <= soon && s.vaultT <= soon && s.tackleT <= 0 && s.charge <= 0 && s.tauntT <= 0 && !s.gold;
const mayDodge = (w: World, s: Shopper, soon = 0) => s.dodgeCd <= soon && s.stun <= soon && s.vaultT <= soon && s.tackleT <= 0 && s.tauntT <= 0 && s.z - w.groundAt(s.x, s.y, s.z, false) < 0.1;

export function stepShopper(w: World, s: Shopper) {
  tickTimers(w, s);
  const cmd = s.cmd;
  s.aimYaw = cmd.aimYaw;
  if (s.state === 'ride') {
    if (cmd.release && !s.prevRelease) exitRide(w, s, false);
    else if (cmd.taunt && !s.prevTaunt) wantTrick(w, w.rides[s.rideId]);
    s.prevRelease = cmd.release; s.prevDodge = cmd.dodge; s.prevAttack = cmd.attack; s.prevTaunt = cmd.taunt;
    return;
  }
  s.braceT = cmd.brace ? (s.braceT < 0 ? 9 : s.braceT + dt) : s.braceT > 0 ? -0.5 : Math.min(0, s.braceT + dt);
  const armed = meleeArmed(s);
  const ranged = armed && shoots(s);
  const down = s.downT > 0;
  const grounded = s.z - w.groundAt(s.x, s.y, s.z, false) < 0.1;
  s.aiming = cmd.brace && ranged && !down;
  // a guard needs both feet planted and a clear head: no bracing while reeling from a broken guard or flat on the floor
  s.brace = cmd.brace && !ranged && mayGuard(s);

  let mx = cmd.mx, my = cmd.my;
  let mag = Math.hypot(mx, my);
  if (mag > 1) { mx /= mag; my /= mag; mag = 1; }
  if (down) { mx = my = 0; mag = 0; }

  // --- taunt ---
  const tauntPress = cmd.taunt && !s.prevTaunt;
  s.prevTaunt = cmd.taunt;
  if (s.tauntT > 0) {
    const el = T.tauntTime - s.tauntT;
    // committed for the first half second; after that any other intent drops it without the crowd's reward
    if (el >= 0.5 && (mag > 0.3 || cmd.dodge || cmd.interact || cmd.brace)) s.tauntT = 0;
    else {
      mx = my = 0; mag = 0;
      s.tauntT -= dt;
      if (s.tauntT <= 0) {
        s.tauntT = 0; s.stat.taunts++;
        if (s.tauntCd <= 0) { s.tauntCd = T.tauntCd; s.comp = Math.min(T.composure, s.comp + T.tauntHeal); w.emit('tauntDone', { a: s.id }); }
      }
    }
  } else if (tauntPress && !down && grounded && s.stun <= 0 && s.atkT <= 0 && s.charge <= 0 && s.tackleT <= 0 && s.dodgeT <= 0 && s.vaultT <= 0 && !s.act && !s.preview && !s.gold) {
    s.tauntT = T.tauntTime; s.tauntN = (s.tauntN + 1) & 3;
    mx = my = 0; mag = 0;
    w.emit('taunt', { a: s.id, n: s.tauntN });
  }

  // --- dodge ---
  if (cmd.dodge && !s.prevDodge && mayDodge(w, s)) {
    s.dodgeT = T.dodgeTime; s.dodgeCd = T.dodgeCd;
    if (mag > 0.2) { s.ddx = mx / mag; s.ddy = my / mag; } else { s.ddx = -Math.cos(s.yaw); s.ddy = -Math.sin(s.yaw); }
    cancelAct(w, s, 'move');
    w.emit('dodge', { a: s.id });
  }
  s.prevDodge = cmd.dodge;
  s.prevRelease = cmd.release;

  // --- velocity ---
  const gunked = s.gunkT > 0;
  let speed = s.brace ? T.braceSpeed : s.aiming ? T.aimSpeed : cmd.sprint && !s.act && !gunked ? T.sprint : T.walk;
  if (s.atkT > 0) speed *= 0.55;
  if (s.charge > 0) speed *= 0.5;
  if (s.stun > 0) speed *= 0.4;
  if (s.vaultT > 0) speed *= 0.8;
  if (gunked) speed *= T.gunkSlow;
  if (s.gold) speed *= T.goldSpeed;
  if (s.act && (s.act.kind === 'sweep' || s.act.kind === 'load' || s.act.kind === 'binload')) speed = Math.min(speed, 3.2);
  if (s.tackleT > 0) {
    s.tackleT -= dt;
    s.vx = s.ddx * T.tackleSpeed; s.vy = s.ddy * T.tackleSpeed;
    if (!tackleContact(w, s) && s.tackleT <= 0) tackleMiss(w, s);
  } else if (s.dodgeT > 0) {
    s.dodgeT -= dt;
    s.vx = s.ddx * T.dodgeSpeed; s.vy = s.ddy * T.dodgeSpeed;
  } else {
    const tx = mx * speed, ty = my * speed;
    const dvx = tx - s.vx, dvy = ty - s.vy;
    const dv = Math.hypot(dvx, dvy), maxDv = T.accel * dt;
    if (dv <= maxDv) { s.vx = tx; s.vy = ty; } else { s.vx += (dvx / dv) * maxDv; s.vy += (dvy / dv) * maxDv; }
  }
  const flying = s.flyT > 0 && (!grounded || s.vz > 0); // (the first tick of a launch is still on the floor)
  const kd = Math.exp(-(flying ? T.flyDrag : 8) * dt);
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
    if (d2 < rr * rr && d2 > 1e-8) { const d = Math.sqrt(d2), push = rr - d;
      nx += (dx / d) * push; ny += (dy / d) * push;
      // heavier than a cart, but a parked one gives way: nobody is penned in against a wall by one
      if (r.driver < 0) { r.vx -= (dx / d) * push * 3; r.vy -= (dy / d) * push * 3; } }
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
    // a tackle that meets shelving ends face first
    if (s.tackleT > 0 && s.ddx * w.hnx + s.ddy * w.hny < -0.5) { nx = w.cx; ny = w.cy; tackleMiss(w, s); }
  } else s.pushT = 0;
  nx = w.cx; ny = w.cy;
  s.x = clamp(nx, -6.6, 90.6); s.y = clamp(ny, -6.6, 90.6);

  if (mag > 0.3 && !down && !s.act && s.vaultT <= 0 && Math.hypot(s.x - s.penX, s.y - s.penY) < 0.5) { if ((s.penT += dt) > 1.2) { s.penT = 0.6; hopOut(w, s); } }
  else { s.penT = 0; s.penX = s.x; s.penY = s.y; }

  if (s.flyT > 0) { s.flyT -= dt; if (!flying) s.flyT = Math.min(s.flyT, 0.12); bowl(w, s); }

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
  const faceAim = !down && s.tackleT <= 0 && (s.brace || s.aiming || s.atkT > 0 || s.charge > 0 || !!s.act || !!s.preview || (armed && cmd.attack) || s.fireCd > 0 || s.atkCd > 0.4 || s.comboT > 0);
  const targetYaw = faceAim ? s.aimYaw : s.speed > 0.4 ? s.moveYaw : s.yaw;
  if (!down && s.tauntT <= 0) s.yaw = turnToward(s.yaw, targetYaw, 14 * dt);

  attacks(w, s);
}

/**
 * Knocked into a gap between fixtures with no way out (the corner where two wall shelves meet): over the top, to the nearest
 * open floor. Leaning on a shelf is not that: there is somewhere to go.
 */
function hopOut(w: World, s: Shopper) {
  const R = T.shopperR;
  const clear = (x: number, y: number) => { w.collide(x, y, R, 0, false); return !w.hit; };
  for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2, c = Math.cos(a), n = Math.sin(a); if (clear(s.x + c * 0.3, s.y + n * 0.3) && clear(s.x + c * 0.6, s.y + n * 0.6)) return; }
  for (let r = 0.8; r < 3.6; r += 0.2) for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, x = s.x + Math.cos(a) * r, y = s.y + Math.sin(a) * r;
    if (w.nav.blocked(x, y, false) || !clear(x, y) || w.carts.some(c => Math.hypot(c.x - x, c.y - y) < 0.85)) continue;
    s.x = x; s.y = y; s.z = 0.8; s.vz = 0; s.kx = s.ky = 0; s.penT = 0;
    w.emit('vault', { a: s.id });
    return;
  }
}

export function gunkOn(w: World, v: Shopper, by: number, time: number) {
  if (v.state === 'ko' || v.state === 'out' || v.protect > 0) return;
  v.gunkT = Math.max(v.gunkT, time);
  w.emit('gunked', { a: v.id, b: by });
}

// A balloon bursts: a slippery puddle where it lands, gunk on whoever it hit and a splash on anyone beside it.
function burstGunk(w: World, p: Proj, x: number, y: number, direct: Shopper | null) {
  p.dead = true;
  w.collide(x, y, 0.25, 0, false);
  x = w.cx; y = w.cy;
  const h = w.addHazard('gunk', p.owner, x, y);
  w.emit('gunkSplat', { a: p.owner, b: h.id, x, y, z: Math.max(0, p.z) });
  const sp = Math.hypot(p.vx, p.vy) || 1, dx = p.vx / sp, dy = p.vy / sp;
  if (direct) {
    hurt(w, direct, T.gunkDmg, p.owner, 'gunk', dx, dy, 0.2);
    gunkOn(w, direct, p.owner, T.gunkTime);
    // a faceful at the wheel: the cart goes one way and, at speed, the driver goes the other
    if (direct.state === 'cart' && direct.protect <= 0) {
      const c = w.carts[direct.cartId], fast = c.speed >= T.gunkShake;
      c.yawRate += (w.rng.chance(0.5) ? 1 : -1) * T.gunkSpin; c.vx *= 0.65; c.vy *= 0.65;
      w.emit('cartCrash', { a: c.id, n: 4, x: c.x, y: c.y });
      if (fast) releaseHandle(w, direct, true);
    }
  }
  for (const o of w.shoppers) {
    if (o === direct || o.state === 'ko' || o.state === 'out') continue;
    if (Math.abs(o.z - p.z) > 1.8 || Math.hypot(o.x - x, o.y - y) > 1.4) continue;
    gunkOn(w, o, p.owner, T.gunkTime * 0.6);
  }
}

function stepGunk(w: World, p: Proj) {
  p.life -= dt;
  const x1 = p.x + p.vx * dt, y1 = p.y + p.vy * dt;
  p.vz -= GUNK_G * dt;
  const z1 = p.z + p.vz * dt;
  const tWall = w.rayHit(p.x, p.y, x1, y1, p.z);
  let victim: Shopper | null = null, tv = 2;
  for (const s of w.shoppers) {
    if (s.id === p.owner || s.state === 'ko' || s.state === 'out' || s.protect > 0 || s.dodgeT > 0) continue;
    if (Math.abs(s.x - p.x) > 3 || Math.abs(s.y - p.y) > 3) continue;
    if (p.z < s.z - 0.1 || p.z > s.z + (s.downT > 0 ? 0.7 : 1.9)) continue;
    const t = segCircle(p.x, p.y, x1, y1, s.x, s.y, T.shopperR + 0.15);
    if (t >= 0 && t < tv) { tv = t; victim = s; }
  }
  let tc = 2;
  for (const c of w.carts) {
    if (Math.abs(c.x - p.x) > 3 || Math.abs(c.y - p.y) > 3 || p.z > c.z + 1.15 || p.z < c.z) continue;
    const t = segCircle(p.x, p.y, x1, y1, c.x, c.y, 0.55);
    if (t >= 0 && t < tc) tc = t;
  }
  if (victim && tv <= tWall && tv <= tc) { burstGunk(w, p, victim.x, victim.y, victim); return; }
  const tb = Math.min(tWall, tc);
  if (tb <= 1) {
    const sp = Math.hypot(p.vx, p.vy) || 1, back = 0.35 / (sp * dt);
    const t = Math.max(0, tb - back);
    burstGunk(w, p, p.x + (x1 - p.x) * t, p.y + (y1 - p.y) * t, null);
    return;
  }
  p.x = x1; p.y = y1; p.z = z1;
  if (p.z <= w.groundAt(p.x, p.y, p.z + 0.3, false) + 0.06 || p.life <= 0) burstGunk(w, p, p.x, p.y, null);
}

export function stepProjectiles(w: World) {
  const ps = w.projs;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    if (p.dead) continue;
    if (p.kind === 'gunk') { stepGunk(w, p); continue; }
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
      const guarded = () => v.state === 'foot' && ((v.brace && frontal(v, dx, dy, v.yaw)) || inLine(w, v, dx, dy) === 'guard');
      if (v.brace) covered = w.rayHit(v.x - dx * 1.7, v.y - dy * 1.7, v.x, v.y, 0.72) <= 1;
      p.dead = true;
      if (covered || v.protect > 0) { w.emit('dartHit', { b: -1, x: v.x - dx * 0.5, y: v.y - dy * 0.5, z: p.z }); continue; }
      // a guard thrown up at the last moment takes the ball out of the air, and it is theirs now
      if (p.kind === 'ball' && v.state === 'foot' && (v.brace || v.aiming) && v.braceT > 0 && v.braceT <= T.catchWindow && frontal(v, dx, dy, v.aimYaw) && (!v.gadget || v.gadget.kind === 'balls')) {
        if (v.gadget) v.gadget.ammo = Math.min(T.ballCount, v.gadget.ammo + 1); else { v.gadget = { kind: 'balls', ammo: 1, reload: 0 }; v.hands = false; }
        w.emit('ballCatch', { a: v.id, b: p.owner, x: v.x, y: v.y, z: p.z });
        continue;
      }
      if (p.kind === 'dart') {
        hurt(w, v, T.dartDmg, p.owner, 'blaster', dx, dy);
        // three in a row rattle, three more take the legs away
        if (!guarded()) { v.darts++; v.dartT = T.dartWindow; }
        if (v.darts >= T.dartRattle && alive(v)) {
          v.darts = 0;
          if (v.rattle > 0) { if (knockdown(w, v, p.owner, 'blaster', T.dartDown, true, dx, dy)) { v.kx = dx * 4; v.ky = dy * 4; } }
          else rattle(w, v, p.owner);
        }
        w.emit('dartHit', { a: p.owner, b: v.id, x: v.x, y: v.y, z: p.z });
      } else {
        const guard = guarded(), running = v.state === 'foot' && (v.speed >= T.beanSpeed || v.tackleT > 0 || v.tauntT > 0);
        hurt(w, v, guard ? T.ballDmg / 2 : T.ballDmg, p.owner, 'dodgeball', dx, dy);
        // beaned: a ball takes a runner clean off their feet, and anyone already seeing stars
        if (!guard && alive(v)) {
          if ((running || v.rattle > 0) && knockdown(w, v, p.owner, 'dodgeball', T.downTime, true, dx, dy)) { v.kx = dx * T.ballFloorPush; v.ky = dy * T.ballFloorPush; w.emit('ballHit', { a: p.owner, b: v.id, x: v.x, y: v.y, z: p.z }); continue; }
          if (v.state === 'cart') releaseHandle(w, v, true);
          rattle(w, v, p.owner);
        }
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

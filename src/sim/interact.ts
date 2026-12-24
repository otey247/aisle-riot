// Grabbing, sweeping, loading, cart theft, the gear wheel and construction.
// Range and ownership are validated when an action completes, in server acceptance order.
import { T, TICK, ITEMS, PIECES, PieceKind, STORE, freshGadget } from './defs';
import type { World } from './world';
import { Shopper, Cart, Focus, Verb, Loc, Act, ActKind, WheelAction, Item, Piece } from './state';
import { Bay, deptAt, type StoreMap } from './map';
import { clamp, angleDiff } from './util';
import { CART_HANDLE, CART_DRIVER } from './cart';
import { freshFlight } from './ramps';
import { startReload } from './shopper';
import { standTaken } from './stands';
import { cordLive, pullCord, putDownGold, remember, CORD_X, CORD_Y } from './segments';

const dt = TICK;
const TAP = 0.2;

export const toteFree = (w: World, s: Shopper) => T.toteCap - w.bulkOf(s.tote);
export const cartFree = (w: World, c: Cart) => T.cartCap - w.bulkOf(c.items);
export const binFree = (w: World, p: Piece) => T.binCap - w.bulkOf(p.items);

export function cancelAct(w: World, s: Shopper, why: string) {
  const a = s.act;
  if (!a) return;
  if (a.kind === 'open' && why === 'move') return;
  s.act = null;
  s.consumed = true;
  if (a.kind === 'retag') { const c = w.carts[a.a]; if (c.thief === s.id) c.thief = -1; w.emit('retagCancel', { a: s.id, b: c.id, k: why }); }
  else if (a.kind === 'build') w.emit('buildCancel', { a: s.id, k: why });
}

function startAct(w: World, s: Shopper, kind: ActKind, a: number, dur: number, t0 = 0): Act {
  const act: Act = { kind, t: t0, dur, a, seq: w.seq++, x: 0, y: 0, rot: 0, sx: s.x, sy: s.y };
  s.act = act;
  s.protect = 0; // respawn protection ends early when they interact
  return act;
}

// ---------- reach ----------
function distSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}
function bayDist(w: World, b: Bay, px: number, py: number) {
  if (b.nx === 0 && b.ny === 0) {
    const s = w.map.solids[b.solid];
    return Math.hypot(px - clamp(px, s.x0, s.x1), py - clamp(py, s.y0, s.y1)) + 0.4;
  }
  const tx = -b.ny * b.len / 2, ty = b.nx * b.len / 2;
  return distSeg(px, py, b.x - tx, b.y - ty, b.x + tx, b.y + ty);
}
export function handlePos(c: Cart, out: { x: number; y: number }) { out.x = c.x + Math.cos(c.yaw) * CART_HANDLE; out.y = c.y + Math.sin(c.yaw) * CART_HANDLE; return out; }
const hp = { x: 0, y: 0 };
/** Shoved back to a wall, handle first: nobody can get round behind it, so it is taken hold of from any side (and swings round). */
export function handleWalled(w: World, c: Cart) {
  const x = c.x + Math.cos(c.yaw) * CART_HANDLE, y = c.y + Math.sin(c.yaw) * CART_HANDLE;
  if (w.rayHit(c.x, c.y, x, y, c.z + 0.35) < 1) return true;
  w.collide(x, y, T.shopperR, c.z, true);
  return w.hit && Math.hypot(w.cx - x, w.cy - y) > 0.25;
}

/** Its driver was knocked off a moment ago and nobody has the handle: half the time to take. */
export const isLoose = (w: World, c: Cart) => c.owner >= 0 && c.driver < 0 && w.time < c.loose;
const retagHeld = (w: World, s: Shopper, c: Cart) => { handlePos(c, hp); return Math.abs(c.z - s.z) <= 0.7 && (Math.hypot(hp.x - s.x, hp.y - s.y) <= 1.7 || (Math.hypot(c.x - s.x, c.y - s.y) <= 1.7 && handleWalled(w, c))) && w.rayHit(s.x, s.y, c.x, c.y, s.z + 1.25) >= 1; };

export function inReach(w: World, s: Shopper, f: Focus): boolean {
  const px = s.x, py = s.y;
  switch (f.kind) {
    case 'bay': {
      const b = w.map.bays[f.id];
      if (!b) return false;
      const dz = b.z - s.z;
      if (dz < -0.6 || dz > 2.1) return false;
      if ((b.nx !== 0 || b.ny !== 0) && (px - b.x) * b.nx + (py - b.y) * b.ny < -0.15) return false;
      let d = bayDist(w, b, px, py);
      if (s.state === 'cart') { const c = w.carts[s.cartId]; d = Math.min(d, bayDist(w, b, c.x, c.y)); }
      return d <= T.reach;
    }
    case 'item': {
      const it = w.items[f.id];
      if (!it || it.loc !== Loc.Ground || it.z - s.z > 1.2) return false;
      let d = Math.hypot(it.x - px, it.y - py);
      if (s.state === 'cart') { const c = w.carts[s.cartId]; d = Math.min(d, Math.hypot(it.x - c.x, it.y - c.y)); }
      return d <= T.reach;
    }
    case 'drop': { const d = w.drops.find(o => o.id === f.id && o.alive); if (!d) return false; let r = Math.hypot(d.x - px, d.y - py); if (s.state === 'cart') { const c = w.carts[s.cartId]; r = Math.min(r, Math.hypot(d.x - c.x, d.y - c.y)) - 0.3; } return r <= 1.7; }
    // reach never passes through a wall or a tall fixture
    case 'handle': { const c = w.carts[f.id]; if (!c || Math.abs(c.z - s.z) > 0.7) return false; handlePos(c, hp); return (Math.hypot(hp.x - px, hp.y - py) <= 1.3 || (Math.hypot(c.x - px, c.y - py) <= 1.45 && handleWalled(w, c))) && w.rayHit(px, py, c.x, c.y, s.z + 1.25) >= 1; }
    case 'side': { const c = w.carts[f.id]; return !!c && Math.abs(c.z - s.z) <= 0.7 && Math.hypot(c.x - px, c.y - py) <= 1.75 && w.rayHit(px, py, c.x, c.y, s.z + 1.25) >= 1; }
    case 'bin': {
      const p = w.pieces[f.id];
      if (!p || !p.alive || p.kind !== 'bin') return false;
      const half = (p.rot % 2 ? p.x1 - p.x0 : p.y1 - p.y0) / 2;
      const ox = p.x + p.ox * half, oy = p.y + p.oy * half;
      return Math.hypot(ox - px, oy - py) <= 1.6 && (px - p.x) * p.ox + (py - p.y) * p.oy > 0.2;
    }
    case 'piece': { const p = w.pieces[f.id]; return !!p && p.alive && Math.hypot(px - clamp(px, p.x0, p.x1), py - clamp(py, p.y0, p.y1)) <= 1.6; }
    case 'rack': { const sp = w.map.spawns[f.id]; return !!sp && Math.hypot(sp.rackX - px, sp.rackY - py) <= 1.9; }
    case 'ride': { const r = w.rides[f.id]; return !!r && Math.hypot(r.x - px, r.y - py) <= 1.8; }
    case 'cord': return cordLive(w) && s.state === 'foot' && Math.hypot(CORD_X - px, CORD_Y - py) <= 1.5;
    case 'gold': return s.gold;
  }
  return false;
}

// ---------- reticle ----------
export function computeFocus(w: World, s: Shopper): Focus | null {
  const cmd = s.cmd;
  if (s.gold) return { kind: 'gold', id: 0 }; // both arms full: the only thing to do with it is let go
  if (cmd.target) return inReach(w, s, cmd.target) ? cmd.target : null;
  if (s.state === 'ride' || s.preview) return null;
  const ax = cmd.aimX, ay = cmd.aimY;
  const px = s.x, py = s.y;
  let best: Focus | null = null, bs = 1.25;
  const consider = (kind: Focus['kind'], id: number, cx: number, cy: number, aimD: number, bias = 0) => {
    const ang = Math.abs(angleDiff(Math.atan2(cy - py, cx - px), cmd.aimYaw));
    const d = Math.hypot(cx - px, cy - py);
    const sc = Math.min(aimD, d < 0.5 ? 0.4 : ang * 1.6 + 0.35) + bias;
    if (sc < bs) { bs = sc; best = { kind, id }; }
  };
  const driving = s.state === 'cart';
  if (!driving && cordLive(w) && inReach(w, s, { kind: 'cord', id: 0 })) return { kind: 'cord', id: 0 };
  for (const b of w.map.bays) {
    if (Math.abs(b.x - px) > 4.5 || Math.abs(b.y - py) > 4.5 || !b.items.length) continue;
    const f: Focus = { kind: 'bay', id: b.id };
    if (!inReach(w, s, f)) continue;
    consider('bay', b.id, b.x, b.y, bayDist(w, b, ax, ay) - (b.nx === 0 && b.ny === 0 ? 0.4 : 0));
  }
  for (const it of w.items) {
    if (it.loc !== Loc.Ground || Math.abs(it.x - px) > 3 || Math.abs(it.y - py) > 3) continue;
    if (!inReach(w, s, { kind: 'item', id: it.id })) continue;
    consider('item', it.id, it.x, it.y, Math.hypot(it.x - ax, it.y - ay), 0.05);
  }
  // a loose weapon can be snatched on the roll as well as on foot
  for (const d of w.drops) {
    if (!d.alive || Math.abs(d.x - px) > 3 || Math.abs(d.y - py) > 3 || !inReach(w, s, { kind: 'drop', id: d.id })) continue;
    // (rolling past, there is no time to look at it: being in reach is enough)
    consider('drop', d.id, d.x, d.y, driving ? 0.55 : Math.hypot(d.x - ax, d.y - ay), d.stand !== undefined ? -0.1 : 0.05);
  }
  if (!driving) {
    for (const c of w.carts) {
      if (Math.abs(c.x - px) > 3 || Math.abs(c.y - py) > 3) continue;
      handlePos(c, hp);
      const far = Math.hypot(hp.x - px, hp.y - py) > 1.3; // (within reach only because its handle is against a wall)
      if (inReach(w, s, { kind: 'handle', id: c.id })) { if (far) { hp.x = c.x; hp.y = c.y; } consider('handle', c.id, hp.x, hp.y, Math.hypot(hp.x - ax, hp.y - ay) - 0.25, c.owner === s.id ? -0.15 : 0); }
      if (inReach(w, s, { kind: 'side', id: c.id })) consider('side', c.id, c.x, c.y, Math.hypot(c.x - ax, c.y - ay), c.owner === s.id ? 0.1 : 0.12);
    }
    for (const p of w.pieces) {
      if (!p.alive || Math.abs(p.x - px) > 4 || Math.abs(p.y - py) > 4) continue;
      const aimD = Math.hypot(ax - clamp(ax, p.x0, p.x1), ay - clamp(ay, p.y0, p.y1));
      if (p.kind === 'bin' && inReach(w, s, { kind: 'bin', id: p.id })) consider('bin', p.id, p.x, p.y, aimD);
      else if (p.owner === s.id && inReach(w, s, { kind: 'piece', id: p.id })) consider('piece', p.id, p.x, p.y, aimD, 0.2);
    }
    if (s.cartId < 0) for (const sp of w.map.spawns) {
      if (Math.hypot(sp.rackX - px, sp.rackY - py) > 1.9) continue;
      consider('rack', sp.id, sp.rackX, sp.rackY, Math.hypot(sp.rackX - ax, sp.rackY - ay));
    }
    for (const r of w.rides) {
      if (r.driver >= 0 || Math.hypot(r.x - px, r.y - py) > 1.8) continue;
      consider('ride', r.id, r.x, r.y, Math.hypot(r.x - ax, r.y - ay) - 0.2);
    }
  }
  return best;
}

export function verbFor(w: World, s: Shopper, f: Focus | null): Verb | null {
  if (!f) return null;
  const driving = s.state === 'cart';
  switch (f.kind) {
    case 'bay': {
      const b = w.map.bays[f.id];
      const def = ITEMS[b.kind];
      const free = driving ? cartFree(w, w.carts[s.cartId]) : toteFree(w, s);
      const name = `${def.name} · ${def.bulk} bulk`;
      if (free < def.bulk) return { label: '', name, blocked: driving ? 'Cart full' : 'Tote full' };
      return { tap: 'grab', hold: 'sweep', label: driving ? 'Grab to cart · hold to sweep' : 'Grab · hold to sweep', name };
    }
    case 'item': {
      const def = ITEMS[w.items[f.id].kind];
      const free = driving ? cartFree(w, w.carts[s.cartId]) : toteFree(w, s);
      if (free < def.bulk) return { label: '', name: def.name, blocked: driving ? 'Cart full' : 'Tote full' };
      return { tap: 'pickup', label: 'Pick up', name: `${def.name} · ${def.bulk} bulk` };
    }
    case 'drop': {
      const d = w.drops.find(o => o.id === f.id)!;
      const nm = d.g.kind === 'balls' ? 'Dodgeballs' : ITEMS[d.g.kind].name;
      if (d.stand !== undefined) return { tap: 'equip', label: s.gadget ? 'Swap for it' : 'Grab it', name: `${nm} · TRY ME stand` };
      return { tap: 'equip', label: s.gadget ? 'Swap gadget' : 'Equip', name: nm };
    }
    case 'handle': {
      const c = w.carts[f.id];
      if (c.owner === s.id) {
        if (s.noGrip > 0) return { label: '', name: 'Your cart', blocked: 'Shaken off' };
        const canLoad = s.tote.length > 0 && cartFree(w, c) > 0;
        return { tap: 'grip', hold: canLoad ? 'load' : undefined, label: canLoad ? 'Grip handle · hold to load' : 'Grip handle', name: `Your cart · ${c.items.length} boxes` };
      }
      if (c.driver >= 0) return { label: '', name: `${w.shoppers[c.owner]?.name ?? 'Rival'}'s cart`, blocked: 'Tag locked — hit them from the side' };
      if (c.thief >= 0 && c.thief !== s.id) return { label: '', name: 'Cart', blocked: 'Handle reserved' };
      if (c.owner < 0) return { hold: 'retag', dur: T.neutralTagTime, label: 'Tag cart', name: `Neutral cart · ${c.items.length} boxes` };
      if (isLoose(w, c)) return { hold: 'retag', dur: T.looseTime, label: 'Take it', name: `${w.shoppers[c.owner].name}'s cart · ${c.items.length} boxes · loose` };
      return { hold: 'retag', dur: T.retagTime, label: 'Retag', name: `${w.shoppers[c.owner].name}'s cart · ${c.items.length} boxes` };
    }
    case 'side': {
      const c = w.carts[f.id];
      if (c.owner === s.id) {
        const canLoad = s.tote.length > 0 && cartFree(w, c) > 0;
        if (!canLoad) return { label: '', name: `Your cart · ${c.items.length} boxes`, alt: 'Q to pick a box' };
        return { hold: 'load', label: 'Load tote', name: `Your cart · ${c.items.length} boxes` };
      }
      if (c.driver >= 0 || Math.hypot(c.vx, c.vy) > 0.6) return { label: '', name: 'Cart', blocked: 'Moving' };
      if (!c.items.length) return { label: '', name: 'Cart', blocked: 'Empty' };
      const top = ITEMS[w.items[c.items[c.items.length - 1]].kind];
      if (toteFree(w, s) < top.bulk) return { label: '', name: top.name, blocked: 'Tote full' };
      return { hold: 'snatch', dur: T.snatchTime, label: 'Snatch', name: top.name };
    }
    case 'bin': {
      const p = w.pieces[f.id];
      const own = p.owner === s.id;
      if (own && s.tote.length && binFree(w, p) > 0) return { hold: 'binload', label: 'Stock bin', name: `Your bin · ${p.items.length} boxes` };
      if (!p.items.length) return { label: '', name: own ? 'Your bin' : `${w.shoppers[p.owner].name}'s bin`, blocked: 'Empty' };
      const top = ITEMS[w.items[p.items[p.items.length - 1]].kind];
      if (toteFree(w, s) < top.bulk) return { label: '', name: top.name, blocked: 'Tote full' };
      return { hold: 'bintake', dur: T.binTakeTime, label: own ? 'Take back' : 'Raid bin', name: `${top.name} · ${own ? 'your' : w.shoppers[p.owner].name + "'s"} bin` };
    }
    case 'piece': return { label: '', name: `Your ${PIECES[w.pieces[f.id].kind].name.toLowerCase()}`, alt: 'Hold X to dismantle' };
    case 'rack': return s.cartId < 0 ? { hold: 'rack', dur: T.rackTime, label: 'Pull a cart', name: 'Return rack' } : null;
    case 'ride': return { tap: 'ride', label: 'Climb in', name: 'Ride-on car' };
    case 'cord': {
      const on = w.shoppers.find(o => o !== s && o.act && o.act.kind === 'cord');
      if (on) return { label: '', name: 'Gunk tank', blocked: `${on.name} has it · knock them off` };
      return { hold: 'cord', dur: T.cordHold, label: 'Pull the cord', name: 'Gunk tank' };
    }
    case 'gold': return { tap: 'putdown', label: 'Put it down', name: 'Golden box' };
  }
  return null;
}

// ---------- item transfers ----------
function grabFromBay(w: World, s: Shopper, b: Bay): boolean {
  if (!b.items.length) return false;
  const it = w.items[b.items[b.items.length - 1]];
  const bulk = ITEMS[it.kind].bulk;
  if (s.state === 'cart') {
    const c = w.carts[s.cartId];
    if (cartFree(w, c) < bulk) return false;
    w.moveItem(it, Loc.Cart, c.id);
  } else {
    if (toteFree(w, s) < bulk) return false; // a full destination leaves the box where it was
    w.moveItem(it, Loc.Tote, s.id);
  }
  s.stat.swept++;
  s.protect = 0;
  w.emit('grab', { a: s.id, b: it.id, x: it.fx, y: it.fy, z: it.fz });
  return true;
}
function pickup(w: World, s: Shopper, it: Item): boolean {
  if (it.loc !== Loc.Ground) return false;
  const bulk = ITEMS[it.kind].bulk;
  if (s.state === 'cart') {
    const c = w.carts[s.cartId];
    if (cartFree(w, c) < bulk) return false;
    w.moveItem(it, Loc.Cart, c.id);
  } else {
    if (toteFree(w, s) < bulk) return false;
    w.moveItem(it, Loc.Tote, s.id);
  }
  s.protect = 0;
  w.emit('pickup', { a: s.id, b: it.id, x: it.fx, y: it.fy, z: it.fz });
  return true;
}

export function gripCart(w: World, s: Shopper, c: Cart): boolean {
  if (s.state !== 'foot' || c.owner !== s.id || c.driver >= 0 || s.noGrip > 0 || s.gold) return false;
  // the tagged owner can always reclaim the handle from a thief
  if (c.thief >= 0) { const th = w.shoppers[c.thief]; if (th.act && th.act.kind === 'retag' && th.act.a === c.id) cancelAct(w, th, 'regrip'); c.thief = -1; }
  c.loose = -1;
  takeHandle(w, s, c);
  w.emit('grip', { a: s.id, b: c.id });
  return true;
}
function takeHandle(w: World, s: Shopper, c: Cart) {
  // stand behind the handle; if a wall is in the way, swing the cart around
  let dx = c.x + Math.cos(c.yaw) * CART_DRIVER, dy = c.y + Math.sin(c.yaw) * CART_DRIVER;
  w.collide(dx, dy, T.shopperR, c.z, true);
  let tight = w.hit && Math.hypot(w.cx - dx, w.cy - dy) > 0.25;
  // nor somewhere a shopper could not have walked to: a gap behind the cart in a corner has no way out again
  for (let k = 0.45; k < 1 && !tight; k += 0.15) { const mx = c.x + (dx - c.x) * k, my = c.y + (dy - c.y) * k; w.collide(mx, my, T.shopperR, c.z, true); tight = w.hit && Math.hypot(w.cx - mx, w.cy - my) > 0.12; }
  if (tight) {
    const a = Math.atan2(c.y - s.y, c.x - s.x);
    c.yaw = a;
    dx = c.x + Math.cos(c.yaw) * CART_DRIVER; dy = c.y + Math.sin(c.yaw) * CART_DRIVER;
  }
  c.driver = s.id; c.vx *= 0.3; c.vy *= 0.3;
  s.state = 'cart'; s.x = dx; s.y = dy; s.yaw = c.yaw; s.kx = s.ky = 0;
  s.preview = null;
}

function doTap(w: World, s: Shopper, f: Focus, v: Verb) {
  switch (v.tap) {
    case 'grab': grabFromBay(w, s, w.map.bays[f.id]); break;
    case 'pickup': pickup(w, s, w.items[f.id]); break;
    case 'equip': {
      const d = w.drops.find(o => o.id === f.id && o.alive);
      if (!d) break;
      d.alive = false;
      w.dropGadget(s); // swapping drops the old gadget in usable condition
      s.gadget = d.g; s.hands = false; s.protect = 0;
      if (d.stand !== undefined) standTaken(w, d.stand, s);
      w.emit('equip', { a: s.id, k: d.g.kind });
      break;
    }
    case 'grip': gripCart(w, s, w.carts[f.id]); break;
    case 'putdown': putDownGold(w, s); break;
    case 'ride': {
      const r = w.rides[f.id];
      if (r.driver >= 0 || s.state !== 'foot') break;
      r.driver = s.id; s.rideId = r.id; s.state = 'ride'; s.preview = null; s.protect = 0;
      cancelAct(w, s, 'move');
      w.emit('rideEnter', { a: s.id, b: r.id });
      break;
    }
  }
}

function startHold(w: World, s: Shopper, f: Focus, v: Verb, t0 = 0) {
  switch (v.hold) {
    case 'sweep': startAct(w, s, 'sweep', f.id, T.sweepInterval, t0); break;
    case 'load': startAct(w, s, 'load', f.id, T.loadInterval, T.loadInterval * 0.6); break;
    case 'binload': startAct(w, s, 'binload', f.id, T.loadInterval, T.loadInterval * 0.6); break;
    case 'retag': {
      const c = w.carts[f.id];
      if (c.driver >= 0 || (c.thief >= 0 && c.thief !== s.id)) break;
      c.thief = s.id; // the first accepted attempt reserves the handle
      startAct(w, s, 'retag', c.id, v.dur!);
      w.emit('retagStart', { a: s.id, b: c.id, n: c.owner });
      break;
    }
    case 'snatch': startAct(w, s, 'snatch', f.id, v.dur!); break;
    case 'bintake': startAct(w, s, 'bintake', f.id, v.dur!); break;
    case 'rack': startAct(w, s, 'rack', f.id, v.dur!); break;
    case 'cord': startAct(w, s, 'cord', 0, v.dur!, w.ms.seg!.pull); break;
  }
}

// ---------- gear wheel ----------
export function canUse(w: World, s: Shopper, it: Item): boolean {
  if (it.loc === Loc.Tote) return it.ref === s.id;
  if (it.loc === Loc.Cart) { const c = w.carts[it.ref]; return c.owner === s.id && Math.hypot(c.x - s.x, c.y - s.y) <= 2.1; }
  if (it.loc === Loc.Bin) { const p = w.pieces[it.ref]; return p.owner === s.id && Math.hypot(p.x - s.x, p.y - s.y) <= 2.4; }
  return false;
}
export function usableItems(w: World, s: Shopper): number[] {
  const out = s.tote.slice();
  if (s.state === 'foot') {
    if (s.cartId >= 0) { const c = w.carts[s.cartId]; if (Math.hypot(c.x - s.x, c.y - s.y) <= 2.1) out.push(...c.items); }
    const b = w.binOf(s.id);
    if (b && Math.hypot(b.x - s.x, b.y - s.y) <= 2.4) out.push(...b.items);
  }
  return out;
}

function doAction(w: World, s: Shopper, a: WheelAction) {
  switch (a.a) {
    case 'hands': if (s.gadget) s.hands = a.v ?? !s.hands; return;
    case 'dropGadget': if (s.state === 'foot') w.dropGadget(s); return;
    case 'reload': startReload(w, s); return;
    case 'rot': if (s.preview && !(s.act && s.act.kind === 'build')) s.preview.rot = (s.preview.rot + 1) % 4; return;
    case 'cancel': if (s.act && s.act.kind === 'build') cancelAct(w, s, 'cancel'); s.preview = null; return;
  }
  const it = w.items[a.item];
  if (!it || s.state !== 'foot' || s.gold || !canUse(w, s, it)) return;
  const def = ITEMS[it.kind];
  switch (a.a) {
    case 'open':
      if (!def.gadget || s.act) return;
      startAct(w, s, 'open', it.id, T.openTime);
      break;
    case 'build':
      if (!def.build) return;
      if (s.act) cancelAct(w, s, 'cancel');
      s.preview = { item: it.id, rot: 0, x: s.x, y: s.y, ok: false, reason: '' };
      break;
    case 'drop':
      if (it.loc !== Loc.Tote) return;
      w.toGround(it, s.x + Math.cos(s.yaw) * 0.6, s.y + Math.sin(s.yaw) * 0.6, s.z + 0.8, Math.cos(s.yaw) * 2, Math.sin(s.yaw) * 2, 2);
      w.emit('dropItem', { a: s.id, b: it.id });
      break;
    case 'toCart': {
      if (it.loc !== Loc.Tote || s.cartId < 0) return;
      const c = w.carts[s.cartId];
      if (Math.hypot(c.x - s.x, c.y - s.y) > 2.1 || cartFree(w, c) < def.bulk) return;
      w.moveItem(it, Loc.Cart, c.id);
      w.emit('load', { a: s.id, b: it.id });
      break;
    }
    case 'toTote':
      if (it.loc === Loc.Tote || toteFree(w, s) < def.bulk) return;
      w.moveItem(it, Loc.Tote, s.id);
      w.emit('unload', { a: s.id, b: it.id });
      break;
  }
}

// ---------- construction ----------
const overlap = (ax0: number, ay0: number, ax1: number, ay1: number, bx0: number, by0: number, bx1: number, by1: number) => ax0 < bx1 && ax1 > bx0 && ay0 < by1 && ay1 > by0;

export function footprint(kind: PieceKind, x: number, y: number, rot: number, out: { x0: number; y0: number; x1: number; y1: number }) {
  const def = PIECES[kind];
  const odd = rot % 2 === 1;
  const hw = (odd ? def.d : def.w) / 2, hd = (odd ? def.w : def.d) / 2;
  out.x0 = x - hw; out.y0 = y - hd; out.x1 = x + hw; out.y1 = y + hd;
  return out;
}
const fp = { x0: 0, y0: 0, x1: 0, y1: 0 };

/** The part of the answer that never changes: fixtures, doors and the marked aisles. */
export function siteCheck(map: StoreMap, kind: PieceKind, x: number, y: number, rot: number): string {
  const { x0, y0, x1, y1 } = footprint(kind, x, y, rot, fp);
  if (x0 < 0.05 || y0 < 0.05 || x1 > STORE - 0.05 || y1 > STORE - 0.05) return 'Off the sales floor';
  for (const r of map.pads) if (overlap(x0, y0, x1, y1, r.x0, r.y0, r.x1, r.y1)) return 'Contestant bay';
  for (const r of map.doorZones) if (overlap(x0, y0, x1, y1, r.x0, r.y0, r.x1, r.y1)) return 'Doorway';
  for (const r of map.lanes) if (overlap(x0, y0, x1, y1, r.x0, r.y0, r.x1, r.y1)) return 'Main aisle — keep clear';
  if (Math.hypot(x - 42, y - 42) < 3.2) return 'Main aisle — keep clear';
  const e = 0.02;
  for (const so of map.solids) {
    if (!overlap(x0 + e, y0 + e, x1 - e, y1 - e, so.x0, so.y0, so.x1, so.y1)) continue;
    return so.walk ? 'No stacking on displays' : 'Occupied';
  }
  for (const sl of map.slopes) if (overlap(x0 + e, y0 + e, x1 - e, y1 - e, sl.x0, sl.y0, sl.x1, sl.y1)) return 'Occupied';
  return '';
}

// '' when the footprint is legal, otherwise the reason shown on the preview.
export function placeCheck(w: World, s: Shopper, kind: PieceKind, x: number, y: number, rot: number): string {
  if (Math.hypot(x - s.x, y - s.y) > 5.2) return 'Too far';
  const site = siteCheck(w.map, kind, x, y, rot);
  const { x0, y0, x1, y1 } = fp;
  if (site === 'Off the sales floor') return site;
  if (w.closed[deptAt(x, y)]) return 'Department closed';
  if (w.pieceCount(s.id) >= T.maxPieces) return 'Four pieces in play — dismantle one';
  if (kind === 'bin' && w.binOf(s.id)) return 'One bin per shopper';
  if (site) return site;
  const e = 0.02;
  for (const p of w.pieces) if (p.alive && overlap(x0 + e, y0 + e, x1 - e, y1 - e, p.x0, p.y0, p.x1, p.y1)) return 'Occupied';
  for (const o of w.shoppers) {
    if (o.state === 'out' || o.state === 'ko') continue;
    if (o.x > x0 - T.shopperR && o.x < x1 + T.shopperR && o.y > y0 - T.shopperR && o.y < y1 + T.shopperR) return o === s ? 'Step back' : 'Obstructed';
  }
  for (const c of w.carts) if (c.x > x0 - 0.5 && c.x < x1 + 0.5 && c.y > y0 - 0.5 && c.y < y1 + 0.5) return 'Obstructed';
  for (const r of w.rides) if (r.x > x0 - 0.6 && r.x < x1 + 0.6 && r.y > y0 - 0.6 && r.y < y1 + 0.6) return 'Obstructed';
  if (kind === 'bin') {
    // leave a clear interaction space at the bin opening
    const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];
    const ox = DX[rot], oy = DY[rot];
    const cx = x + ox * (rot % 2 ? (x1 - x0) / 2 + 0.6 : 0), cy = y + oy * (rot % 2 ? 0 : (y1 - y0) / 2 + 0.6);
    const ax0 = cx - 0.6, ay0 = cy - 0.6, ax1 = cx + 0.6, ay1 = cy + 0.6;
    for (const so of w.map.solids) if (overlap(ax0, ay0, ax1, ay1, so.x0, so.y0, so.x1, so.y1)) return 'Bin opening blocked';
    for (const p of w.pieces) if (p.alive && overlap(ax0, ay0, ax1, ay1, p.x0, p.y0, p.x1, p.y1)) return 'Bin opening blocked';
  }
  return '';
}

// ---------- completion ----------
function complete(w: World, s: Shopper, act: Act) {
  switch (act.kind) {
    case 'retag': {
      const c = w.carts[act.a];
      if (c.driver >= 0 || c.owner === s.id || !retagHeld(w, s, c)) { cancelAct(w, s, 'invalid'); return; }
      const prev = c.owner, n = c.items.length;
      // handle, basket and tag change hands in one transaction; the thief's old cart goes neutral
      if (s.cartId >= 0) { const old = w.carts[s.cartId]; old.owner = -1; old.thief = -1; }
      // taken off somebody who was just knocked off it, or taken back from whoever has it now: both worth a mention
      const how = prev < 0 ? '' : s.lostCart === c.id && w.time - s.lostT < T.robbedTime ? 'back' : isLoose(w, c) || act.dur < T.retagTime ? 'loose' : '';
      if (s.lostCart === c.id) s.lostCart = -1;
      if (prev >= 0) { const o = w.shoppers[prev]; o.lostCart = c.id; o.lostT = w.time; s.boostCd = 0; /* the getaway kick-off is ready */ o.cartId = -1; o.stat.lost += n; s.stat.stolen += n; remember(w, o, s.id, 2 + Math.min(2, n * 0.25)); }
      c.owner = s.id; c.thief = -1; c.loose = -1; s.cartId = c.id; s.act = null; s.consumed = true;
      takeHandle(w, s, c);
      w.emit('retagDone', { a: s.id, b: c.id, n, k: String(prev), s: how });
      if (prev >= 0 && n > 0) w.log.push(`${w.time.toFixed(2)} retag cart ${c.id}: ${w.shoppers[prev].name} -> ${s.name}, ${n} boxes`);
      return;
    }
    case 'snatch': {
      const c = w.carts[act.a];
      s.act = null; s.consumed = true;
      if (c.driver >= 0 || !c.items.length || !inReach(w, s, { kind: 'side', id: c.id })) return;
      const it = w.items[c.items[c.items.length - 1]];
      if (toteFree(w, s) < ITEMS[it.kind].bulk) return;
      w.moveItem(it, Loc.Tote, s.id);
      if (c.owner >= 0 && c.owner !== s.id) { w.shoppers[c.owner].stat.lost++; s.stat.stolen++; remember(w, w.shoppers[c.owner], s.id, 0.8); }
      w.emit('snatch', { a: s.id, b: c.id, n: it.id, k: String(c.owner) });
      return;
    }
    case 'bintake': {
      const p = w.pieces[act.a];
      s.act = null; s.consumed = true;
      if (!p.alive || !p.items.length || !inReach(w, s, { kind: 'bin', id: p.id })) return;
      const it = w.items[p.items[p.items.length - 1]];
      if (toteFree(w, s) < ITEMS[it.kind].bulk) return;
      w.moveItem(it, Loc.Tote, s.id);
      if (p.owner !== s.id) { w.shoppers[p.owner].stat.lost++; s.stat.stolen++; remember(w, w.shoppers[p.owner], s.id, 0.8); }
      w.emit('binTake', { a: s.id, b: p.id, n: it.id, k: String(p.owner) });
      return;
    }
    case 'rack': {
      s.act = null; s.consumed = true;
      if (s.cartId >= 0) return; // the rack checks ownership on completion
      const sp = w.map.spawns[act.a];
      const c: Cart = { id: w.carts.length, x: sp.cartX, y: sp.cartY, z: 0, vz: 0, vx: 0, vy: 0, yaw: sp.yaw, yawRate: 0, owner: s.id, driver: -1, items: [], spillProt: 0, thief: -1, loose: -1, steer: 0, rattle: 0, skid: 0, speed: 0, doorT: 0, home: sp.id, air: false, lastHit: -9, ...freshFlight() };
      // nudge clear of anything already parked in the bay
      for (const o of w.carts) if (Math.hypot(o.x - c.x, o.y - c.y) < 1) { c.x += Math.cos(sp.yaw) * 1.3; c.y += Math.sin(sp.yaw) * 1.3; }
      w.carts.push(c);
      s.cartId = c.id;
      w.emit('rackCart', { a: s.id, b: c.id });
      return;
    }
    case 'open': {
      const it = w.items[act.a];
      s.act = null;
      if (!canUse(w, s, it)) return;
      const def = ITEMS[it.kind];
      w.dropGadget(s);
      w.moveItem(it, Loc.Gone, -1); // opening consumes the sealed item
      s.gadget = freshGadget(def.gadget!);
      s.hands = false;
      w.emit('open', { a: s.id, k: def.gadget, b: it.id });
      return;
    }
    case 'build': {
      const it = w.items[act.a];
      s.act = null; s.consumed = true;
      const kind = ITEMS[it.kind].build!;
      if (!canUse(w, s, it) || placeCheck(w, s, kind, act.x, act.y, act.rot)) { w.emit('buildCancel', { a: s.id, k: 'invalid' }); s.preview = null; return; }
      w.moveItem(it, Loc.Gone, -1);
      const p = w.addPiece(kind, s.id, act.x, act.y, act.rot);
      s.stat.built++;
      s.preview = null;
      w.emit('buildDone', { a: s.id, b: p.id, x: p.x, y: p.y, k: kind });
      return;
    }
    case 'cord': s.act = null; s.consumed = true; pullCord(w, s); return;
    case 'dismantle': {
      const p = w.pieces[act.a];
      s.act = null;
      if (p.alive && p.owner === s.id) w.removePiece(p, 'dismantle');
      return;
    }
  }
}

function moveSmallest(w: World, s: Shopper, toCart: Cart | null, toBin: Piece | null): boolean {
  // smallest first
  let best = -1, bb = 99;
  for (const id of s.tote) { const b = ITEMS[w.items[id].kind].bulk; if (b < bb) { bb = b; best = id; } }
  if (best < 0) return false;
  if (toCart) { if (cartFree(w, toCart) < bb) return false; w.moveItem(w.items[best], Loc.Cart, toCart.id); w.emit('load', { a: s.id, b: best }); }
  else if (toBin) { if (binFree(w, toBin) < bb) return false; w.moveItem(w.items[best], Loc.Bin, toBin.id); w.emit('binLoad', { a: s.id, b: best }); }
  return true;
}

const ready: { s: Shopper; act: Act }[] = [];

export function stepInteractions(w: World) {
  ready.length = 0;
  for (const s of w.shoppers) {
    if (s.state === 'ko' || s.state === 'out') { s.focus = null; s.verb = null; s.cmd.actions.length = 0; s.pressed = false; continue; }
    const cmd = s.cmd;
    if (cmd.actions.length) { for (const a of cmd.actions) doAction(w, s, a); cmd.actions.length = 0; }
    if (s.state !== 'foot') s.preview = null;

    // build preview follows the reticle on a half-metre grid
    const pv = s.preview;
    if (pv) {
      const it = w.items[pv.item];
      if (!canUse(w, s, it)) s.preview = null;
      else if (!(s.act && s.act.kind === 'build')) {
        let bx = cmd.buildX, by = cmd.buildY;
        const d = Math.hypot(bx - s.x, by - s.y);
        if (d > 4.6) { bx = s.x + (bx - s.x) / d * 4.6; by = s.y + (by - s.y) / d * 4.6; }
        pv.x = Math.round(bx * 2) / 2; pv.y = Math.round(by * 2) / 2;
        pv.reason = placeCheck(w, s, ITEMS[it.kind].build!, pv.x, pv.y, pv.rot);
        pv.ok = pv.reason === '';
      }
    }

    s.focus = computeFocus(w, s);
    s.verb = verbFor(w, s, s.focus);
    const f = s.focus, v = s.verb;
    const stunned = s.stun > 0;

    // --- dismantle (dedicated hold) ---
    if (cmd.dismantle && !s.act && !stunned && s.state === 'foot') {
      let target = f && (f.kind === 'piece' || f.kind === 'bin') && w.pieces[f.id].owner === s.id ? f.id : -1;
      if (target < 0) { let bd = 2.2; for (const p of w.pieces) { if (!p.alive || p.owner !== s.id) continue; const d = Math.hypot(s.x - clamp(s.x, p.x0, p.x1), s.y - clamp(s.y, p.y0, p.y1)); if (d < bd) { bd = d; target = p.id; } } }
      if (target >= 0) startAct(w, s, 'dismantle', target, T.dismantleTime);
    }

    // --- E ---
    if (!cmd.interact) {
      if (s.pressed && !s.consumed && s.pressT < TAP && s.pressFocus && !stunned) {
        const pf = s.pressFocus;
        if (inReach(w, s, pf)) { const pvb = verbFor(w, s, pf); if (pvb && pvb.tap && pvb.hold && pvb.tap !== 'grab') doTap(w, s, pf, pvb); }
      }
      s.pressed = false; s.pressT = 0; s.consumed = false; s.pressFocus = null;
      const a = s.act;
      if (a && a.kind !== 'open' && a.kind !== 'dismantle') cancelAct(w, s, 'release');
    } else if (!s.pressed) {
      s.pressed = true; s.pressT = 0; s.consumed = false; s.pressFocus = f;
      if (stunned) s.consumed = true;
      else if (s.preview) {
        const pv2 = s.preview;
        if (pv2.ok && !s.act) {
          const kind = ITEMS[w.items[pv2.item].kind].build!;
          const act = startAct(w, s, 'build', pv2.item, PIECES[kind].time);
          act.x = pv2.x; act.y = pv2.y; act.rot = pv2.rot;
          w.emit('buildStart', { a: s.id, x: pv2.x, y: pv2.y, k: kind, n: pv2.rot });
        }
        s.consumed = true;
      } else if (f && v && !v.blocked && !(s.act && s.act.kind !== 'open')) {
        if (s.act) cancelAct(w, s, 'cancel');
        if (v.tap && !v.hold) { doTap(w, s, f, v); s.consumed = true; }
        else if (v.tap === 'grab') { if (grabFromBay(w, s, w.map.bays[f.id])) startHold(w, s, f, v); }
        else if (v.hold && !v.tap) startHold(w, s, f, v);
      }
    } else {
      s.pressT += dt;
      // running at a weapon with the button already down: a press a moment early still counts
      if (!s.consumed && !s.act && !s.pressFocus && !stunned && !s.preview && s.pressT < 0.35 && f && v && f.kind === 'drop' && v.tap && !v.blocked) { doTap(w, s, f, v); s.consumed = true; }
      // and running at somebody's cart with it held down: the hold starts when the hands get there
      else if (!s.consumed && !s.act && !s.pressFocus && !stunned && !s.preview && f && v && v.hold === 'retag' && !v.blocked) { s.pressFocus = f; startHold(w, s, f, v); }
      if (!s.consumed && !s.act && s.pressT >= TAP && s.pressFocus && !stunned) {
        const pf = s.pressFocus;
        const pvb = inReach(w, s, pf) ? verbFor(w, s, pf) : null;
        if (pvb && pvb.hold && pvb.tap && pvb.tap !== 'grab' && !pvb.blocked) startHold(w, s, pf, pvb, 0);
        else if (pvb && pvb.tap && !pvb.hold) { /* tap already handled */ }
        s.consumed = !s.act;
      }
    }
    if (cmd.dismantle === false && s.act && s.act.kind === 'dismantle') cancelAct(w, s, 'release');

    // --- progress ---
    const act = s.act;
    if (!act) continue;
    switch (act.kind) {
      case 'sweep': {
        const b = w.map.bays[act.a];
        // turn away, move out of reach, or fill the destination to stop
        const still = cmd.target ? true : !!f && f.kind === 'bay' && f.id === act.a;
        if (!still || !inReach(w, s, { kind: 'bay', id: b.id })) { cancelAct(w, s, 'away'); break; }
        act.t += dt;
        if (act.t >= act.dur) { act.t -= act.dur; if (!grabFromBay(w, s, b)) cancelAct(w, s, 'done'); }
        break;
      }
      case 'load': {
        const c = w.carts[act.a];
        if (c.owner !== s.id || !inReach(w, s, { kind: 'side', id: c.id })) { cancelAct(w, s, 'away'); break; }
        act.t += dt;
        if (act.t >= act.dur) { act.t -= act.dur; if (!moveSmallest(w, s, c, null)) cancelAct(w, s, 'done'); }
        break;
      }
      case 'binload': {
        const p = w.pieces[act.a];
        if (!p.alive || p.owner !== s.id || !inReach(w, s, { kind: 'bin', id: p.id })) { cancelAct(w, s, 'away'); break; }
        act.t += dt;
        if (act.t >= act.dur) { act.t -= act.dur; if (!moveSmallest(w, s, null, p)) cancelAct(w, s, 'done'); }
        break;
      }
      case 'retag': {
        const c = w.carts[act.a];
        // damage, moving away or the owner regripping first cancels the attempt
        // (a hold that has started tolerates a little drift, so a cart still settling does not shake the thief off)
        if (c.driver >= 0 || !retagHeld(w, s, c)) { cancelAct(w, s, 'away'); break; }
        act.t += dt;
        if (act.t >= act.dur) ready.push({ s, act });
        break;
      }
      case 'snatch': {
        const c = w.carts[act.a];
        if (c.driver >= 0 || Math.hypot(c.vx, c.vy) > 0.8 || !inReach(w, s, { kind: 'side', id: c.id })) { cancelAct(w, s, 'away'); break; }
        act.t += dt;
        if (act.t >= act.dur) ready.push({ s, act });
        break;
      }
      case 'bintake': {
        const p = w.pieces[act.a];
        if (!p.alive || !inReach(w, s, { kind: 'bin', id: p.id })) { cancelAct(w, s, 'away'); break; }
        act.t += dt;
        if (act.t >= act.dur) ready.push({ s, act });
        break;
      }
      case 'rack': {
        if (s.cartId >= 0 || !inReach(w, s, { kind: 'rack', id: act.a })) { cancelAct(w, s, 'away'); break; }
        act.t += dt;
        if (act.t >= act.dur) ready.push({ s, act });
        break;
      }
      case 'cord': {
        // everybody hauls on the same cord: it stays where the last pair of hands left it, and whoever finishes it wins.
        // One at a time: the first on it blocks the rest until they let go or are knocked off
        const seg = w.ms.seg!;
        if (!inReach(w, s, { kind: 'cord', id: 0 }) || w.shoppers.some(o => o !== s && o.act && o.act.kind === 'cord' && o.act.seq < act.seq)) { cancelAct(w, s, 'away'); break; }
        act.t = seg.pull = seg.pull + dt;
        if (act.t >= act.dur) ready.push({ s, act });
        break;
      }
      case 'open': {
        if (s.state !== 'foot' || !canUse(w, s, w.items[act.a])) { s.act = null; break; }
        act.t += dt;
        if (act.t >= act.dur) ready.push({ s, act });
        break;
      }
      case 'build': {
        // movement, damage, loss of ownership or an obstructed footprint cancels the build
        const it = w.items[act.a];
        if (Math.hypot(s.x - act.sx, s.y - act.sy) > 0.4 || !canUse(w, s, it)) { cancelAct(w, s, 'move'); break; }
        const why = placeCheck(w, s, ITEMS[it.kind].build!, act.x, act.y, act.rot);
        if (why) { cancelAct(w, s, 'blocked'); if (s.preview) { s.preview.ok = false; s.preview.reason = why; } break; }
        act.t += dt;
        if (act.t >= act.dur) ready.push({ s, act });
        break;
      }
      case 'dismantle': {
        const p = w.pieces[act.a];
        if (!p.alive || Math.hypot(s.x - act.sx, s.y - act.sy) > 0.6) { s.act = null; break; }
        act.t += dt;
        if (act.t >= act.dur) ready.push({ s, act });
        break;
      }
    }
  }
  // completed interactions resolve in server acceptance order
  ready.sort((a, b) => a.act.seq - b.act.seq);
  for (const r of ready) if (r.s.act === r.act) complete(w, r.s, r.act);
}

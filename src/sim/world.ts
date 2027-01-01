// Authoritative match state. The same World runs offline with bots or behind a network server:
// it owns the clock, item locations, hits, cart tags, build pieces and finish order (GDD p.11).
import { T, TICK, ITEMS, ItemKind, GadgetKind, Mode, CONTESTANTS, PIECES, SHOW_RAMP, DeptId, STORE } from './defs';
import { buildMap, StoreMap, Slope, slopeHeight, deptAt, HASH_CELL, HASH_N, HASH_ORG, baySlot, Door } from './map';
import { Rng, segAabb } from './util';
import { Item, Loc, Shopper, Cart, Ride, Piece, Proj, Hazard, Drop, Stand, SimEvent, emptyCmd, EvType } from './state';
import { stepShopper, stepProjectiles, respawnTick, settle } from './shopper';
import { Past, type Distant, type Owed, type Spot } from './distance';
import { stepHazards } from './hazards';
import { stepCart, stepFreeCarts, stepRides } from './cart';
import { freshFlight, rampSites } from './ramps';
import { stepInteractions } from './interact';
import { ModeState, initMode, stepModePre, stepModePost } from './modes';
import { stepSegments } from './segments';
import { initStands, stepStands } from './stands';
import { Nav } from './nav';
import { botThink, initBot } from './bots';
import type { Announcement } from './announce';
import { stepLeaving, type Parting } from './leaving';
import { NONE, redTags, setUp, worth, type Rules } from './rules';

/** `a` comes in with something against `b`. heat: how much, as in Shopper.heat. keep: it does not cool down, and once
 *  they have got even they work themselves up again */
export interface Grudge { a: number; b: number; heat: number; keep?: boolean }

export interface MatchOpts {
  mode: Mode;
  seed: number;
  duration: number; // Toy Run clock, seconds
  shoppers: number;
  humans: number[]; // shopper ids played by people: any number of them, in any place (their commands come in through commands.ts)
  skill: number; // 0..1 bot skill
  names?: string[];
  skipIntro?: boolean;
  /** whoever goes leaves a bot in their place, and whoever comes late can have a bot's (leaving.ts) */
  cover?: boolean;
  /** what was not settled last time (client/rivals.ts) */
  grudges?: Grudge[];
  /** prize boxes each of them starts with (a season's finale: client/season.ts) */
  start?: number[];
  /** which floor, of all the ways to put the departments (floor.ts). 0, or none: the usual one */
  floor?: number;
  /** what is different about tonight (rules.ts) */
  rules?: Rules;
}

export class World {
  map: StoreMap;
  nav: Nav;
  rng: Rng;
  opts: MatchOpts;
  rules: Rules;
  /** boxes that count as two */
  red: Set<number> = new Set();
  mode: Mode;
  ms!: ModeState;
  tick = 0;
  time = 0; // seconds of live play
  seq = 0;
  items: Item[] = [];
  shoppers: Shopper[] = [];
  carts: Cart[] = [];
  rides: Ride[] = [];
  pieces: Piece[] = [];
  projs: Proj[] = [];
  hazards: Hazard[] = [];
  drops: Drop[] = [];
  stands: Stand[] = [];
  standBag: GadgetKind[] = [];
  dynSlopes: Slope[] = [];
  closed: boolean[] = new Array(9).fill(false);
  warn: number[] = new Array(9).fill(-1);
  carpetR = Infinity;
  events: SimEvent[] = [];
  partings: { id: number; how: Parting }[] = []; // connections lost, found and given up since the last step (leaving.ts)
  log: string[] = [];
  transfers: number[] = []; // every box that changed hands in this step, in order (what a player elsewhere is told: src/net)
  private projId = 0;
  private hazardId = 0;
  /** who plays this over a connection, by number (distance.ts). Nobody does, in a match on one machine */
  readonly far: (Distant | null)[] = [];
  /** blows that have touched one of them and are waiting to hear what they did about it */
  readonly owed: Owed[] = [];
  private readonly past = new Past();
  dropId = 0;

  // collision scratch
  cx = 0; cy = 0; hit = false; hnx = 0; hny = 0; hitSolid = -1; hitPiece = -1; hitTop = 0; hitVault = false;

  constructor(opts: MatchOpts) {
    this.opts = opts; this.rules = opts.rules ?? NONE;
    this.mode = opts.mode;
    this.rng = new Rng(opts.seed);
    this.map = buildMap(opts.mode === 'practice' ? 0 : opts.floor); // (the lesson is about the usual store)
    if (this.map.shut >= 0) this.closed[this.map.shut] = true;
    this.nav = new Nav(this.map);
    // per-bay access: where a shopper stands, where a cart parks, and whether the cart can sweep from there
    const pt = { x: 0, y: 0 };
    for (const b of this.map.bays) {
      const omni = b.nx === 0 && b.ny === 0;
      if (this.nav.nearestFree(omni ? b.x : b.x + b.nx * 0.8, omni ? b.y + 0.01 : b.y + b.ny * 0.8, false, pt)) { b.ax = pt.x; b.ay = pt.y; }
      if (this.nav.parkPoint(b.ax, b.ay, pt)) {
        b.px = pt.x; b.py = pt.y;
        const so = this.map.solids[b.solid];
        const d = omni ? Math.hypot(pt.x - Math.max(so.x0, Math.min(so.x1, pt.x)), pt.y - Math.max(so.y0, Math.min(so.y1, pt.y))) + 0.4 : Math.hypot(pt.x - b.x, pt.y - b.y);
        b.cartOk = d <= T.reach - 0.25 && b.z - 0 <= 1.5;
      } else { b.px = b.ax; b.py = b.ay; b.cartOk = false; }
    }
    for (const st of this.map.startStock) this.spawnItemInBay(st.kind, st.bay);
    if (this.rules.red) this.red = redTags(this, this.rules.red);
    this.map.rideSpots.forEach((r, i) => this.rides.push({ id: i, x: r.x, y: r.y, z: 0, vz: 0, vx: 0, vy: 0, yaw: r.yaw, driver: -1, steer: 0, speed: 0, air: false, ...freshFlight() }));
    const n = opts.shoppers;
    // contestants spread across doors: pick bays so each door fills before any doubles up only when needed
    const order = this.rng.shuffle([0, 1, 2, 3, 4, 5, 6, 7]);
    const bays: number[] = [];
    for (let k = 0; k < 2 && bays.length < n; k++) for (const d of order) { if (bays.length < n) bays.push(d * 2 + k); }
    this.rng.shuffle(bays);
    if (opts.mode === 'practice') { bays.length = 0; bays.push(0, 1); }
    for (let i = 0; i < n; i++) {
      const sp = this.map.spawns[bays[i]];
      this.addCart(sp, i);
      const s: Shopper = {
        id: i, name: opts.names?.[i] ?? CONTESTANTS[i % CONTESTANTS.length].name, bot: !opts.humans.includes(i),
        x: sp.x, y: sp.y, z: 0, vx: 0, vy: 0, vz: 0, kx: 0, ky: 0, yaw: sp.yaw, aimYaw: sp.yaw,
        comp: T.composure, lastHurt: -99, state: 'foot', cartId: i, rideId: -1, tote: [], gadget: null, hands: false,
        shoveCd: 0, dodgeCd: 0, dodgeT: 0, ddx: 0, ddy: 0, atkT: 0, atkKind: '', atkCd: 0, fireCd: 0,
        combo: 0, comboT: 0, charge: 0, tackleT: 0, downT: 0, downImm: 0, gunkT: 0, slipImm: 0, tauntT: 0, tauntN: i & 3, tauntCd: 0, boostCd: 0, tackleCd: 0, rattle: 0, darts: 0, dartT: 0, braceT: 0, flyT: 0, flyBy: -1, runN: 0, runT: -9, holdT: 0, atkBuf: 0, prevTaunt: false,
        tellK: '', tellT: 0, tellD: 0, tellOn: -1, evadeT: 0, lostCart: -1, lostT: -99, stun: 0, noGrip: 0, impactImm: 0, protect: 0, koT: 0, brace: false, aiming: false,
        vaultT: 0, vaultSolid: -1, vaultPiece: -1, pushT: 0, airT: 0, penT: 0, penX: 0, penY: 0,
        act: null, focus: null, verb: null, preview: null, pressT: 0, pressed: false, pressFocus: null, consumed: false,
        prevDodge: false, prevRelease: false, prevAttack: false,
        cmd: emptyCmd(), dept: sp.dept, away: 0, gone: false, score: 0, sTote: 0, sCart: 0, sBin: 0, prize: 0, flown: [], gold: false, glow: 0, heat: new Array(n).fill(0), rival: -1, place: 0, cause: '', outAt: -1,
        stat: { swept: 0, stolen: 0, lost: 0, kos: 0, falls: 0, built: 0, dmg: 0, rams: 0, combos: 0, taunts: 0, slips: 0, downs: 0, strikes: 0, jumps: 0, air: 0 }, lastAttacker: -1, speed: 0, moveYaw: sp.yaw, bump: -9, brain: null,
      };
      s.cmd.aimYaw = sp.yaw;
      this.shoppers.push(s);
      if (s.bot) initBot(this, s);
    }
    if (opts.start) for (const s of this.shoppers) s.prize = opts.start[s.id] ?? 0;
    for (const g of opts.grudges ?? []) { const s = this.shoppers[g.a]; s.heat[g.b] = g.heat; if (s.rival < 0 || s.heat[s.rival] < g.heat) s.rival = g.b; }
    initStands(this);
    initMode(this);
    rampSites(this.map, this.nav); // (worked out on the first match only, while nothing is moving)
  }

  emit(type: EvType, e: Omit<SimEvent, 'type'> = {}) { this.events.push({ type, ...e }); }
  /** over the store's speakers. A line about somebody comes with their own wording of it (announce.ts). */
  pa(line: string | Announcement, kind = 'host') { this.events.push(typeof line === 'string' ? { type: 'pa', s: line, k: kind } : { type: 'pa', s: line.s, you: line.you, k: kind }); }

  // ---------- distance (distance.ts) ----------
  /** where `t` was when `a` swung at them, on the screen of whoever plays `a` */
  saw(a: Shopper, t: Shopper): Spot { return this.far[a.id] ? this.past.spot(this, a, t) : t; }
  /** `t` has been in a dodge that `a` had not seen yet */
  dodged(a: Shopper, t: Shopper): boolean { return !!this.far[a.id] && this.past.dodged(this, a, t); }

  // ---------- items ----------
  spawnItemInBay(kind: ItemKind, bayId: number): Item {
    const b = this.map.bays[bayId];
    const it: Item = { id: this.items.length, kind, loc: Loc.Bay, ref: bayId, x: b.x, y: b.y, z: b.z, vx: 0, vy: 0, vz: 0, yaw: 0, rest: true, moved: -9, fx: b.x, fy: b.y, fz: b.z };
    this.items.push(it);
    b.items.push(it.id);
    return it;
  }
  private slot = { x: 0, y: 0, z: 0, yaw: 0 };
  itemPos(it: Item, out: { x: number; y: number; z: number }) {
    switch (it.loc) {
      case Loc.Bay: { const b = this.map.bays[it.ref]; baySlot(b, b.items.indexOf(it.id), this.slot); out.x = this.slot.x; out.y = this.slot.y; out.z = this.slot.z; break; }
      case Loc.Ground: out.x = it.x; out.y = it.y; out.z = it.z; break;
      case Loc.Tote: { const s = this.shoppers[it.ref]; out.x = s.x; out.y = s.y; out.z = s.z + 1.0; break; }
      case Loc.Cart: { const c = this.carts[it.ref]; out.x = c.x; out.y = c.y; out.z = c.z + 0.6; break; }
      case Loc.Bin: { const p = this.pieces[it.ref]; out.x = p.x; out.y = p.y; out.z = 0.5; break; }
      default: out.x = it.x; out.y = it.y; out.z = it.z;
    }
    return out;
  }
  /** what is in a place, in the order it was put there */
  container(loc: Loc, ref: number): number[] | null {
    switch (loc) {
      case Loc.Bay: return this.map.bays[ref].items;
      case Loc.Tote: return this.shoppers[ref].tote;
      case Loc.Cart: return this.carts[ref].items;
      case Loc.Bin: return this.pieces[ref].items;
      default: return null;
    }
  }
  private tmp = { x: 0, y: 0, z: 0 };
  // One sealed package occupies one location at a time: every transfer goes through here.
  moveItem(it: Item, loc: Loc, ref: number) {
    this.itemPos(it, this.tmp);
    it.fx = this.tmp.x; it.fy = this.tmp.y; it.fz = this.tmp.z;
    const from = this.container(it.loc, it.ref);
    if (from) { const i = from.indexOf(it.id); if (i >= 0) from.splice(i, 1); }
    it.loc = loc; it.ref = ref; it.moved = this.time; it.rest = true;
    it.vx = it.vy = it.vz = 0;
    const to = this.container(loc, ref);
    if (to) to.push(it.id);
    this.transfers.push(it.id);
  }
  toGround(it: Item, x: number, y: number, z: number, vx: number, vy: number, vz: number) {
    this.moveItem(it, Loc.Ground, -1);
    it.x = x; it.y = y; it.z = z; it.vx = vx; it.vy = vy; it.vz = vz; it.rest = false;
    it.yaw = this.rng.range(0, 6.28);
  }
  bulkOf(ids: number[]) { let b = 0; for (const id of ids) b += ITEMS[this.items[id].kind].bulk; return b; }
  dropGadget(s: Shopper) {
    if (!s.gadget) return;
    this.drops.push({ id: this.dropId++, g: s.gadget, x: s.x + Math.cos(s.yaw) * 0.5, y: s.y + Math.sin(s.yaw) * 0.5, alive: true });
    s.gadget = null; s.hands = false;
  }
  spawnProj(kind: Proj['kind'], owner: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): Proj {
    const p: Proj = { id: this.projId++, kind, x, y, z, vx, vy, vz, owner, life: kind === 'dart' ? T.dartRange / T.dartSpeed : kind === 'gunk' ? 2.6 : 2.2, dead: false };
    this.projs.push(p);
    return p;
  }
  // ---------- floor hazards ----------
  addHazard(kind: Hazard['kind'], owner: number, x: number, y: number): Hazard {
    const live = this.hazards.filter(h => !h.dead);
    // the floor only holds so much mess: the oldest patch goes first
    if (live.length >= 18) this.endHazard(live[0]);
    const life = kind === 'gunk' ? T.gunkLife : T.marblesLife;
    const h: Hazard = { id: this.hazardId++, kind, x, y, r: kind === 'gunk' ? T.gunkRadius : T.marblesRadius, life, max: life, owner, uses: kind === 'gunk' ? 99 : T.marblesUses, dead: false };
    this.hazards.push(h);
    return h;
  }
  endHazard(h: Hazard) { if (h.dead) return; h.dead = true; this.emit('hazardEnd', { b: h.id, x: h.x, y: h.y, k: h.kind }); }
  // the hazard of this kind under a point, if any (ownMarbles: skip this shopper's own marbles)
  hazardAt(x: number, y: number, kind: Hazard['kind'], notOwner = -1): Hazard | null {
    const hs = this.hazards;
    for (let i = 0; i < hs.length; i++) {
      const h = hs[i];
      if (h.dead || h.kind !== kind || h.owner === notOwner) continue;
      const dx = x - h.x, dy = y - h.y;
      if (dx * dx + dy * dy <= h.r * h.r) return h;
    }
    return null;
  }

  // ---------- geometry queries ----------
  groundAt(x: number, y: number, z: number, cart: boolean): number {
    let g = 0;
    const step = T.step;
    const c = Math.floor((x - HASH_ORG) / HASH_CELL), r = Math.floor((y - HASH_ORG) / HASH_CELL);
    if (c >= 0 && r >= 0 && c < HASH_N && r < HASH_N) {
      const list = this.map.hash[r * HASH_N + c];
      for (let i = 0; i < list.length; i++) {
        const s = this.map.solids[list[i]];
        if ((s.walk || (!cart && s.vault)) && x >= s.x0 && x <= s.x1 && y >= s.y0 && y <= s.y1 && s.top <= z + step && s.top > g) g = s.top;
      }
    }
    const sl = this.map.slopes;
    for (let i = 0; i < sl.length; i++) {
      const s = sl[i];
      if (x < s.x0 || x > s.x1 || y < s.y0 || y > s.y1 || (cart && !s.cart)) continue;
      const h = slopeHeight(s, x, y);
      if (h <= z + step && h > g) g = h;
    }
    const ds = this.dynSlopes;
    for (let i = 0; i < ds.length; i++) {
      const s = ds[i];
      if (x < s.x0 || x > s.x1 || y < s.y0 || y > s.y1) continue;
      const h = slopeHeight(s, x, y);
      if (h <= z + step + 0.05 && h > g) g = h;
    }
    if (!cart) for (const p of this.pieces) {
      // shoppers can stand on a half wall they scrambled onto
      if (p.alive && p.kind === 'wall' && x >= p.x0 && x <= p.x1 && y >= p.y0 && y <= p.y1 && p.top <= z + step && p.top > g) g = p.top;
    }
    return g;
  }

  private pushBox(x0: number, y0: number, x1: number, y1: number, r: number): boolean {
    const px = this.cx, py = this.cy;
    const qx = px < x0 ? x0 : px > x1 ? x1 : px;
    const qy = py < y0 ? y0 : py > y1 ? y1 : py;
    let dx = px - qx, dy = py - qy;
    const d2 = dx * dx + dy * dy;
    if (d2 >= r * r) return false;
    if (d2 > 1e-10) {
      const d = Math.sqrt(d2); dx /= d; dy /= d;
      this.cx = qx + dx * r; this.cy = qy + dy * r; this.hnx = dx; this.hny = dy;
    } else {
      const l = px - x0, rr = x1 - px, t = py - y0, b = y1 - py;
      const m = Math.min(l, rr, t, b);
      if (m === l) { this.cx = x0 - r; this.hnx = -1; this.hny = 0; }
      else if (m === rr) { this.cx = x1 + r; this.hnx = 1; this.hny = 0; }
      else if (m === t) { this.cy = y0 - r; this.hnx = 0; this.hny = -1; }
      else { this.cy = y1 + r; this.hnx = 0; this.hny = 1; }
    }
    this.hit = true;
    return true;
  }

  shutterActive(d: Door): boolean { return this.closed[d.a] !== this.closed[d.b]; }

  // Resolve a circle at height z against everything fixed. Result in cx, cy, hit*, plus vault info.
  collide(px: number, py: number, r: number, z: number, cart: boolean, skipSolid = -1, skipPiece = -1) {
    this.cx = px; this.cy = py; this.hit = false; this.hitSolid = -1; this.hitPiece = -1; this.hitVault = false; this.hitTop = 0;
    const step = T.step;
    const c0 = Math.max(0, Math.floor((px - r - HASH_ORG) / HASH_CELL)), c1 = Math.min(HASH_N - 1, Math.floor((px + r - HASH_ORG) / HASH_CELL));
    const r0 = Math.max(0, Math.floor((py - r - HASH_ORG) / HASH_CELL)), r1 = Math.min(HASH_N - 1, Math.floor((py + r - HASH_ORG) / HASH_CELL));
    for (let rr = r0; rr <= r1; rr++) for (let cc = c0; cc <= c1; cc++) {
      const list = this.map.hash[rr * HASH_N + cc];
      for (let i = 0; i < list.length; i++) {
        const s = this.map.solids[list[i]];
        if (s.id === skipSolid) continue;
        if (z >= s.top - 0.06) continue;
        if ((s.walk || (!cart && s.vault)) && s.top - z <= step) continue;
        if (this.pushBox(s.x0, s.y0, s.x1, s.y1, r)) { this.hitSolid = s.id; this.hitTop = s.top; this.hitVault = s.vault; }
      }
    }
    const sl = this.map.slopes;
    for (let i = 0; i < sl.length; i++) {
      const s = sl[i];
      if (px + r < s.x0 || px - r > s.x1 || py + r < s.y0 || py - r > s.y1) continue;
      if (cart) { if (z >= s.h1 - 0.06) continue; }
      else { const h = slopeHeight(s, px, py); if (h - z <= step || z >= h - 0.06) continue; }
      if (this.pushBox(s.x0, s.y0, s.x1, s.y1, r)) { this.hitSolid = -1; this.hitTop = s.h1; this.hitVault = !cart; }
    }
    const ps = this.pieces;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (!p.alive || p.id === skipPiece) continue;
      if (px + r < p.x0 || px - r > p.x1 || py + r < p.y0 || py - r > p.y1) continue;
      if (p.kind === 'ramp') {
        const s = this.dynSlopes[p.slope];
        const h = slopeHeight(s, px, py);
        if (h - z <= step + 0.05 || z >= h - 0.06) continue;
        if (this.pushBox(p.x0, p.y0, p.x1, p.y1, r)) { this.hitPiece = p.id; this.hitTop = h; this.hitVault = !cart; }
      } else {
        if (z >= p.top - 0.06) continue;
        if (!cart && p.kind === 'wall' && p.top - z <= step) continue;
        if (this.pushBox(p.x0, p.y0, p.x1, p.y1, r)) { this.hitPiece = p.id; this.hitTop = p.top; this.hitVault = p.kind === 'wall' && !cart; }
      }
    }
    // One-way shutters: closed to entry, open to exit.
    const ds = this.map.doors;
    for (let i = 0; i < ds.length; i++) {
      const d = ds[i];
      if (this.closed[d.a] === this.closed[d.b]) continue;
      if (this.cx + r < d.x0 || this.cx - r > d.x1 || this.cy + r < d.y0 || this.cy - r > d.y1) continue;
      if (d.axis === 0) {
        const onClosed = this.closed[d.a] ? this.cx < d.cx : this.cx > d.cx;
        if (onClosed) continue;
        this.cx = this.closed[d.a] ? d.x1 + r : d.x0 - r; this.hnx = this.closed[d.a] ? 1 : -1; this.hny = 0;
      } else {
        const onClosed = this.closed[d.a] ? this.cy < d.cy : this.cy > d.cy;
        if (onClosed) continue;
        this.cy = this.closed[d.a] ? d.y1 + r : d.y0 - r; this.hny = this.closed[d.a] ? 1 : -1; this.hnx = 0;
      }
      this.hit = true; this.hitVault = false;
    }
  }

  // First blocker along a segment for anything flying at height zc. Returns t in [0,1] or 2 if clear.
  rayHit(x0: number, y0: number, x1: number, y1: number, zc: number): number {
    let best = 2;
    this.rayPiece = -1;
    const so = this.map.solids;
    const minx = Math.min(x0, x1), maxx = Math.max(x0, x1), miny = Math.min(y0, y1), maxy = Math.max(y0, y1);
    for (let i = 0; i < so.length; i++) {
      const s = so[i];
      if (s.top <= zc || s.x1 < minx || s.x0 > maxx || s.y1 < miny || s.y0 > maxy) continue;
      const t = segAabb(x0, y0, x1, y1, s.x0, s.y0, s.x1, s.y1);
      if (t >= 0 && t < best) best = t;
    }
    for (const p of this.pieces) {
      if (!p.alive || p.x1 < minx || p.x0 > maxx || p.y1 < miny || p.y0 > maxy) continue;
      const top = p.kind === 'ramp' ? p.top * 0.6 : p.kind === 'bin' ? 2.2 : p.top;
      if (top <= zc) continue;
      const t = segAabb(x0, y0, x1, y1, p.x0, p.y0, p.x1, p.y1);
      if (t >= 0 && t < best) { best = t; this.rayPiece = p.id; }
    }
    for (const d of this.map.doors) {
      if (this.closed[d.a] === this.closed[d.b]) continue;
      const t = segAabb(x0, y0, x1, y1, d.x0, d.y0, d.x1, d.y1);
      if (t >= 0 && t < best) { best = t; this.rayPiece = -1; }
    }
    return best;
  }
  rayPiece = -1;
  los(x0: number, y0: number, x1: number, y1: number): boolean { return this.rayHit(x0, y0, x1, y1, 1.39) > 1; }

  // ---------- scoring ----------
  binOf(id: number): Piece | null {
    for (const p of this.pieces) if (p.alive && p.kind === 'bin' && p.owner === id) return p;
    return null;
  }
  snapshotScores() {
    for (const s of this.shoppers) {
      s.sTote = worth(this, s.tote);
      s.sCart = s.cartId >= 0 ? worth(this, this.carts[s.cartId].items) : 0;
      const b = this.binOf(s.id);
      s.sBin = b ? worth(this, b.items) : 0;
      const total = s.sTote + s.sCart + s.sBin + s.prize;
      if (total !== s.score) { this.emit('score', { a: s.id, n: total, b: total - s.score }); s.score = total; }
    }
  }
  inPlay(s: Shopper) { return s.state !== 'out'; }
  alive(s: Shopper) { return s.state !== 'out' && s.state !== 'ko'; }
  aliveCount() { let n = 0; for (const s of this.shoppers) if (s.state !== 'out') n++; return n; }

  // ---------- step ----------
  step() {
    this.events.length = 0; this.transfers.length = 0;
    if (!this.tick++) setUp(this);
    stepModePre(this);
    const live = this.ms.phase === 'play';
    if (live) this.time += TICK;
    stepLeaving(this, live);
    // alternate the update order each tick so no slot carries a first-mover bias
    const n = this.shoppers.length, rev = (this.tick & 1) === 1;
    for (let i = 0; i < n; i++) {
      const s = this.shoppers[rev ? n - 1 - i : i];
      s.dept = deptAt(s.x, s.y);
      if (s.bot && this.ms.phase !== 'ended') botThink(this, s);
      if (!live) { this.idleShopper(s); continue; }
      // knockouts and forced releases resolve inside stepShopper/stepCart before any interaction completes
      if (s.state === 'ko') respawnTick(this, s);
      else if (s.state === 'cart') stepCart(this, s);
      else if (s.state !== 'out') stepShopper(this, s);
    }
    if (live) {
      if (this.owed.length) settle(this);
      stepProjectiles(this);
      stepFreeCarts(this);
      stepRides(this);
      stepHazards(this);
      stepStands(this);
      stepInteractions(this);
      this.stepItems();
      stepSegments(this);
    }
    stepModePost(this);
    this.snapshotScores();
    if (this.far.length) this.past.keep(this);
  }

  private idleShopper(s: Shopper) {
    // before the horn: carts locked, shoppers may only look around
    s.aimYaw = s.cmd.aimYaw;
    s.cmd.actions.length = 0;
    s.speed = 0;
  }

  private stepItems() {
    const g = T.gravity;
    for (const it of this.items) {
      if (it.loc !== Loc.Ground || it.rest) continue;
      it.vz -= g * TICK;
      let nx = it.x + it.vx * TICK, ny = it.y + it.vy * TICK;
      it.z += it.vz * TICK;
      this.collide(nx, ny, 0.16, it.z, false);
      if (this.hit) {
        const dot = it.vx * this.hnx + it.vy * this.hny;
        if (dot < 0) { it.vx -= 1.5 * dot * this.hnx; it.vy -= 1.5 * dot * this.hny; }
        nx = this.cx; ny = this.cy;
      }
      it.x = nx; it.y = ny;
      const gr = this.groundAt(it.x, it.y, it.z + 0.3, false);
      if (it.z <= gr) {
        it.z = gr;
        if (Math.abs(it.vz) > 2.5) { it.vz = -it.vz * 0.32; it.vx *= 0.6; it.vy *= 0.6; }
        else { it.vz = 0; it.vx *= 0.8; it.vy *= 0.8; if (it.vx * it.vx + it.vy * it.vy < 0.05) { it.rest = true; it.vx = it.vy = 0; } }
      }
      if (it.x < -6.5 || it.x > STORE + 6.5 || it.y < -6.5 || it.y > STORE + 6.5) { it.x = Math.max(1, Math.min(STORE - 1, it.x)); it.y = Math.max(1, Math.min(STORE - 1, it.y)); }
    }
  }

  // ---------- pieces ----------
  addPiece(kind: Piece['kind'], owner: number, x: number, y: number, rot: number, show = false, id = this.pieces.length): Piece {
    const def = show ? { ...PIECES[kind], ...SHOW_RAMP } : PIECES[kind];
    const odd = rot % 2 === 1;
    const hw = (odd ? def.d : def.w) / 2, hd = (odd ? def.w : def.d) / 2;
    const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0]; // opening direction for rot 0..3 (rot 0 opens toward -y)
    const p: Piece = {
      id, kind, owner, x, y, rot, x0: x - hw, y0: y - hd, x1: x + hw, y1: y + hd, top: def.top,
      hp: def.hp, max: def.hp, items: [], alive: true, born: this.time, dept: deptAt(x, y), ox: DX[rot], oy: DY[rot], slope: -1,
    };
    if (show) p.show = true;
    if (kind === 'ramp') {
      // rot 0 rises toward +y, then clockwise
      const dir = ((rot + 1) % 4) as 0 | 1 | 2 | 3;
      p.slope = this.dynSlopes.length;
      this.dynSlopes.push({ x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, dir, h0: 0, h1: def.top, cart: true, piece: p.id });
    }
    this.pieces[id] = p;
    this.nav.setPiece(p, true);
    return p;
  }
  /** a new cart, parked where a starting bay has room for one */
  addCart(sp: World['map']['spawns'][number], owner: number): Cart {
    const c: Cart = { id: this.carts.length, x: sp.cartX, y: sp.cartY, z: 0, vz: 0, vx: 0, vy: 0, yaw: sp.yaw, yawRate: 0, owner, driver: -1, items: [], spillProt: 0, thief: -1, loose: -1, steer: 0, rattle: 0, skid: 0, speed: 0, doorT: 0, home: sp.id, air: false, lastHit: -9, ...freshFlight() };
    this.carts.push(c);
    return c;
  }
  /** it no longer stands in anybody's way */
  takeDown(p: Piece) {
    p.alive = false;
    if (p.slope >= 0) { const s = this.dynSlopes[p.slope]; s.x0 = s.x1 = 1e9; s.y0 = s.y1 = 1e9; }
    this.nav.setPiece(p, false);
  }
  removePiece(p: Piece, how: 'break' | 'dismantle' | 'closed') {
    if (!p.alive) return;
    this.takeDown(p);
    // a destroyed or dismantled bin immediately drops all contents as loose boxes
    for (const id of p.items.slice()) {
      const it = this.items[id];
      const a = this.rng.range(0, 6.28), sp = this.rng.range(1.5, 4);
      this.toGround(it, p.x + Math.cos(a) * 0.3, p.y + Math.sin(a) * 0.3, 0.6, Math.cos(a) * sp, Math.sin(a) * sp, this.rng.range(3, 5.5));
    }
    this.emit('pieceBreak', { b: p.id, a: p.owner, x: p.x, y: p.y, k: p.kind, s: how });
  }
  pieceCount(owner: number) { let n = 0; for (const p of this.pieces) if (p.alive && p.owner === owner) n++; return n; }
  damagePiece(p: Piece, dmg: number, by: number) {
    if (!p.alive || p.show) return;
    p.hp -= dmg;
    this.emit('pieceHit', { b: p.id, a: by, x: p.x, y: p.y, n: dmg });
    if (p.hp <= 0) {
      this.removePiece(p, 'break');
      if (p.kind === 'bin') this.pa(`Cleanup in ${this.deptName(p.dept)}. One display bin, slightly used. Gary, we are sorry.`);
      else if (p.kind === 'screen') this.pa(`Cleanup in ${this.deptName(p.dept)}. One dollhouse, slightly used. No refunds.`);
    }
  }
  deptName(d: DeptId) { return ['Games', 'Plush', 'Wheels', 'Building', 'the Court', 'Sports', 'Dolls', 'Checkouts', 'Party'][this.map.plan[d]]; }
}

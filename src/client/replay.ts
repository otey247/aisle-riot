// The hit of the night. While a match is played the recorder keeps the last few seconds of the floor in a ring of
// pooled copies and scores every knock it sees; when a better one comes along its stretch of tape is lifted out and
// kept. At the buzzer the player runs that stretch back, in slow motion and from as many angles as the director wants.
//
// Nothing here touches the simulation: the recorder reads the World after each step and the player fills a stand-in
// (tapeWorld) that has the World's prototype and its map but its own copies of everybody on it, which the renderer
// draws exactly as it draws the live floor.
import type { World } from '../sim/world';
import { Loc } from '../sim/state';
import type { Shopper, Cart, Ride, Proj, Hazard, Piece, Item, SimEvent } from '../sim/state';
import { TICK } from '../sim/defs';
import { wrapAngle } from '../sim/util';
import { OUTSIDE } from '../net/table';

/** seconds of tape kept before and after the blow */
export const LEAD = 2.0, TAIL = 1.4;
const SEEN = 0.9; // seconds of it before the blow that there have to be at least
const RING = Math.ceil((LEAD + TAIL + 0.7) / TICK);
/** a hit this good is worth stopping the show for */
export const WORTH = 34;

export type BlowKind = 'ram' | 'ride' | 'homer' | 'bat' | 'haymaker' | 'charge' | 'tackle' | 'noodle' | 'ball' | 'strike' | 'dump' | 'crash' | 'marbles' | 'gunk' | 'slam';
/** what the picture calls it */
export const BLOW: Record<BlowKind, string> = {
  ram: 'FULL-SPEED RAM', ride: 'RIDE-ON RAM', homer: 'HOME RUN SWING', bat: 'FOAM BAT', haymaker: 'HAYMAKER', charge: 'SHOULDER CHARGE',
  tackle: 'FLYING TACKLE', noodle: 'MEGA NOODLE', ball: 'DODGEBALL', strike: 'STRIKE', dump: 'GUNK DUMP', crash: 'CART CRASH',
  marbles: 'MARBLES', gunk: 'GUNK SLICK', slam: 'CRASH LANDING',
};
/** how good a television hit each one is, before anything else about it is known */
const BASE: Record<BlowKind, number> = {
  ram: 34, ride: 38, homer: 58, bat: 20, haymaker: 28, charge: 32, tackle: 38, noodle: 24, ball: 22, strike: 60, dump: 52, crash: 30, marbles: 22, gunk: 20, slam: 66,
};

export interface Blow {
  kind: BlowKind;
  /** who did it (-1: the floor did) and who took it */
  a: number; b: number;
  tick: number; time: number;
  /** unit direction it went in, and where it landed */
  ux: number; uy: number; x: number; y: number;
  /** everybody it put down, and whether it knocked anybody out */
  victims: number[]; ko: boolean;
  score: number;
  /** the store as it was: departments closed by then, and what was left of the red carpet */
  closed: boolean[]; carpetR: number;
}
interface Cand extends Blow { top: number; until: number }

interface Frame {
  tick: number; time: number;
  shoppers: Shopper[]; carts: Cart[]; rides: Ride[]; projs: Proj[]; hazards: Hazard[];
  nProj: number; nHaz: number;
  /** pieces standing, by id */
  pieces: number[];
  /** per item: loc, then x y z yaw vx vy vz, rest */
  loc: Uint8Array; rest: Uint8Array; pos: Float32Array;
  events: SimEvent[];
}
export interface Clip { blow: Blow; frames: Frame[] }

const IP = 7;
const mkFrame = (): Frame => ({
  tick: -1, time: 0, shoppers: [], carts: [], rides: [], projs: [], hazards: [], nProj: 0, nHaz: 0, pieces: [],
  loc: new Uint8Array(0), rest: new Uint8Array(0), pos: new Float32Array(0), events: [],
});
function list(dst: number[], src: number[]) { dst.length = src.length; for (let i = 0; i < src.length; i++) dst[i] = src[i]; }

/** Copy a shopper into a pooled one: the plain fields, and own copies of the few nested ones the renderer reads. */
function copyShopper(d: Shopper, s: Shopper) {
  const cmd = d.cmd, tote = d.tote, act = d.act, gadget = d.gadget, preview = d.preview;
  Object.assign(d, s);
  d.cmd = Object.assign(cmd, s.cmd); d.tote = tote; list(tote, s.tote);
  d.act = s.act ? Object.assign(act ?? ({} as typeof s.act), s.act) : null;
  d.gadget = s.gadget ? Object.assign(gadget ?? ({} as typeof s.gadget), s.gadget) : null;
  d.preview = null; void preview;
  d.focus = null; d.verb = null; d.pressFocus = null;
}
export function cloneShopper(s: Shopper): Shopper {
  const d = { ...s, cmd: { ...s.cmd }, tote: s.tote.slice(), act: s.act ? { ...s.act } : null, gadget: s.gadget ? { ...s.gadget } : null };
  d.preview = null; d.focus = null; d.verb = null; d.pressFocus = null;
  return d;
}
function copyCart(d: Cart, c: Cart) { const items = d.items; Object.assign(d, c); d.items = items; list(items, c.items); }

export class Recorder {
  private ring: Frame[] = [];
  private free: Frame[] = [];
  private cands: Cand[] = [];
  private me = -1;
  best: Clip | null = null;

  reset(me: number) {
    for (const f of this.ring) this.free.push(f);
    if (this.best) for (const f of this.best.frames) this.free.push(f);
    this.ring.length = 0; this.cands.length = 0; this.best = null; this.me = me;
  }

  /** Call after every World.step() of a match. */
  tick(w: World) {
    const f = this.ring.length >= RING ? this.ring.shift()! : this.free.pop() ?? mkFrame();
    this.copy(f, w);
    this.ring.push(f);
    if (w.ms.phase === 'play' || w.ms.t < TICK * 1.5) for (const ev of w.events) this.score(ev, w);
    for (let i = this.cands.length - 1; i >= 0; i--) if (w.tick >= this.cands[i].until) { const c = this.cands[i]; this.cands.splice(i, 1); this.judge(c, w); }
  }
  /** The show is over: judge what is still in the air. */
  seal(w: World) { for (const c of this.cands) this.judge(c, w); this.cands.length = 0; }

  private copy(f: Frame, w: World) {
    f.tick = w.tick; f.time = w.time;
    for (let i = 0; i < w.shoppers.length; i++) { const d = f.shoppers[i]; if (d) copyShopper(d, w.shoppers[i]); else f.shoppers[i] = cloneShopper(w.shoppers[i]); }
    f.shoppers.length = w.shoppers.length;
    for (let i = 0; i < w.carts.length; i++) { const d = f.carts[i]; if (d) copyCart(d, w.carts[i]); else f.carts[i] = { ...w.carts[i], items: w.carts[i].items.slice() }; }
    f.carts.length = w.carts.length;
    for (let i = 0; i < w.rides.length; i++) { const d = f.rides[i]; if (d) Object.assign(d, w.rides[i]); else f.rides[i] = { ...w.rides[i] }; }
    f.rides.length = w.rides.length;
    f.nProj = 0; for (const p of w.projs) { if (p.dead) continue; const d = f.projs[f.nProj]; if (d) Object.assign(d, p); else f.projs[f.nProj] = { ...p }; f.nProj++; }
    f.nHaz = 0; for (const p of w.hazards) { if (p.dead) continue; const d = f.hazards[f.nHaz]; if (d) Object.assign(d, p); else f.hazards[f.nHaz] = { ...p }; f.nHaz++; }
    f.pieces.length = 0; for (const p of w.pieces) if (p.alive) f.pieces.push(p.id);
    const n = w.items.length;
    if (f.loc.length !== n) { f.loc = new Uint8Array(n); f.rest = new Uint8Array(n); f.pos = new Float32Array(n * IP); }
    for (let i = 0, o = 0; i < n; i++, o += IP) {
      const it = w.items[i];
      f.loc[i] = it.loc;
      if (it.loc !== Loc.Ground) continue; // everything else hangs off a shelf, a back, a cart or a bin
      f.rest[i] = it.rest ? 1 : 0;
      f.pos[o] = it.x; f.pos[o + 1] = it.y; f.pos[o + 2] = it.z; f.pos[o + 3] = it.yaw; f.pos[o + 4] = it.vx; f.pos[o + 5] = it.vy; f.pos[o + 6] = it.vz;
    }
    f.events.length = 0; for (const ev of w.events) f.events.push({ ...ev });
  }

  // ---------- judging ----------
  private score(ev: SimEvent, w: World) {
    if (ev.x !== undefined && ev.x < OUTSIDE) return; // (it was out of sight, and there is nothing of it on the tape)
    const S = w.shoppers;
    let kind: BlowKind | null = null, a = ev.a ?? -1, b = ev.b ?? -1, add = 0;
    switch (ev.type) {
      case 'ram': kind = S[a]?.state === 'ride' ? 'ride' : 'ram'; add = Math.max(0, (ev.n ?? 0) / 10 - 6) * 7; break;
      case 'slam': kind = 'slam'; break;
      case 'batHit': kind = ev.n === 1 ? 'homer' : 'bat'; break;
      case 'jabHit': if ((ev.n ?? 1) < 3) return; kind = 'haymaker'; break;
      case 'chargeHit': kind = 'charge'; add = ev.n === 1 ? 8 : 0; break;
      case 'tackleHit': kind = 'tackle'; break;
      case 'noodleHit': kind = 'noodle'; break;
      case 'ballHit': kind = 'ball'; break;
      case 'dumpHit': kind = 'dump'; break;
      case 'slip': kind = ev.k === 'marbles' ? 'marbles' : 'gunk'; a = ev.b ?? -1; b = ev.a ?? -1; break; // (reported victim first)
      case 'strike': { const c = this.near(a, w.tick); if (c) { if (c.kind !== 'slam') c.kind = 'strike'; c.score += 26 + 9 * (ev.n ?? 2); } return; }
      case 'bowl': { const c = this.near(a, w.tick); if (c && b >= 0 && b !== c.a && !c.victims.includes(b)) { c.victims.push(b); c.score += 16; } return; }
      case 'payback': case 'goldDrop': case 'bountyHit': { const c = this.on(b >= 0 && ev.type !== 'goldDrop' ? b : a, w.tick); if (c) c.score += 14; return; }
      case 'knockdown': {
        // (reported victim first) a fall somebody caused: part of the blow it came from, or a crash in its own right
        const v = ev.a ?? -1, by = ev.b ?? -1, c = this.on(v, w.tick) ?? this.near(by, w.tick);
        if (c) { c.score += 9; if (!c.victims.includes(v) && v !== c.a) { c.victims.push(v); c.score += 14; } return; }
        if (ev.k !== 'crash' || v < 0) return;
        kind = 'crash'; a = by; b = v; break;
      }
      case 'ko': case 'eliminated': {
        const c = this.on(b, w.tick);
        if (!c) return;
        c.ko = true; c.score += ev.type === 'ko' ? 26 : 10;
        // the blow that ended a Last Shopper is the one everybody wants to see again
        if (w.ms.phase === 'ended') c.score += 40;
        return;
      }
      default: return;
    }
    if (!kind || b < 0 || a === b || !S[b]) return;
    const pts = BASE[kind] + add, had = this.near(a, w.tick);
    if (had && a >= 0) {
      // the same kid still at it: one play, told by its best moment
      if (!had.victims.includes(b)) { had.victims.push(b); had.score += 14; }
      if (pts > had.top) { had.score += pts - had.top; had.top = pts; this.place(had, kind, a, b, w); }
      return;
    }
    const c: Cand = { kind, a, b, tick: w.tick, time: w.time, ux: 1, uy: 0, x: 0, y: 0, victims: [b], ko: false, score: pts, closed: [], carpetR: Infinity, top: pts, until: 0 };
    this.place(c, kind, a, b, w);
    this.cands.push(c);
  }
  private place(c: Cand, kind: BlowKind, a: number, b: number, w: World) {
    const v = w.shoppers[b], o = a >= 0 ? w.shoppers[a] : null;
    c.kind = kind; c.a = a; c.b = b; c.tick = w.tick; c.time = w.time; c.until = w.tick + Math.round(TAIL / TICK);
    c.x = v.x; c.y = v.y; c.closed = w.closed.slice(); c.carpetR = w.carpetR;
    let ux = v.kx || v.vx, uy = v.ky || v.vy;
    if (Math.hypot(ux, uy) < 0.5 && o) { ux = v.x - o.x; uy = v.y - o.y; }
    const d = Math.hypot(ux, uy);
    if (d > 0.05) { c.ux = ux / d; c.uy = uy / d; } else { c.ux = Math.cos(v.yaw); c.uy = Math.sin(v.yaw); }
  }
  /** the play this attacker (or this victim) is already part of */
  private near(a: number, tick: number): Cand | null { if (a >= 0) for (const c of this.cands) if (c.a === a && tick - c.tick < 1.1 / TICK) return c; return null; }
  private on(b: number, tick: number): Cand | null { for (const c of this.cands) if (c.victims.includes(b) && tick - c.tick < 1.1 / TICK) return c; return null; }

  private judge(c: Cand, w: World) {
    // how far it sent them, off the tape
    let far = 0, high = 0;
    for (const f of this.ring) if (f.tick > c.tick && f.tick <= c.until) {
      const v = f.shoppers[c.b];
      if (!v || v.state === 'foot' && f.tick - c.tick > 100) continue;
      const d = Math.hypot(v.x - c.x, v.y - c.y); if (d < 14) far = Math.max(far, d);
      high = Math.max(high, v.z);
    }
    let s = c.score + Math.min(36, Math.max(0, far - 1) * 7) + Math.min(10, high * 6);
    // it is the player's show: their own best is what they want to see again
    if (c.a === this.me) s = s * 1.5 + 12; else if (c.victims.includes(this.me)) s *= 1.08;
    s += Math.min(6, w.time / 100); // nothing between two: the fresher one
    if (s < WORTH || (this.best && s <= this.best.blow.score)) return;
    // (among strangers somebody may have come into sight only just before, or gone out of it)
    let from = c.tick - Math.round(LEAD / TICK); const gone = (f: Frame, id: number) => id >= 0 && !!f.shoppers[id] && f.shoppers[id].x < OUTSIDE;
    for (const f of this.ring) if (f.tick >= from && (gone(f, c.a) || gone(f, c.b))) { if (f.tick >= c.tick || c.tick - f.tick < SEEN / TICK) return; from = f.tick + 1; }
    const to = c.tick + Math.round(TAIL / TICK);
    const all = new Map<number, Frame>();
    if (this.best) for (const f of this.best.frames) all.set(f.tick, f);
    for (const f of this.ring) { const had = all.get(f.tick); if (had) this.free.push(had); all.set(f.tick, f); }
    const frames: Frame[] = [];
    this.ring.length = 0;
    const now = w.tick;
    for (const f of [...all.values()].sort((p, q) => p.tick - q.tick)) {
      if (f.tick >= from && f.tick <= to) frames.push(f);
      else if (now - f.tick < RING) this.ring.push(f);
      else this.free.push(f);
    }
    // (tape already lifted for this one is gone from the ring; a play that overlaps it borrows from the kept clip)
    if (frames.length < 20) { for (const f of frames) this.free.push(f); return; }
    const { top: _t, until: _u, ...blow } = c; void _t; void _u;
    blow.score = s;
    this.best = { blow, frames };
  }
}

// ---------- playback ----------
/** timers and speeds that run smoothly between two ticks (everything else holds the earlier tick's value) */
const SMOOTH = ['z', 'yaw', 'aimYaw', 'speed', 'atkT', 'charge', 'tackleT', 'downT', 'gunkT', 'tauntT', 'stun', 'koT', 'vaultT', 'airT', 'dodgeT', 'comboT', 'moveYaw', 'braceT', 'flyT'] as const;
const ANGLE = new Set<string>(['yaw', 'aimYaw', 'moveYaw']);

/** A World-shaped stand-in the renderer can draw: the real one's map, methods and prototype, its own cast. */
export function tapeWorld(w: World): World {
  const t = Object.create(w) as World;
  t.ms = Object.create(w.ms) as World['ms'];
  t.events = [];
  return t;
}

export class Tape {
  readonly w: World;
  /** seconds from the blow: where the tape starts and ends, and where the head is */
  readonly start: number; readonly end: number;
  t = 0;
  private sent = -1; // the last tick whose events have been handed out
  private items: Item[];
  private pieces: Piece[];

  constructor(real: World, readonly clip: Clip) {
    const F = clip.frames, w = this.w = tapeWorld(real);
    this.start = (F[0].tick - clip.blow.tick) * TICK; this.end = (F[F.length - 1].tick - clip.blow.tick) * TICK;
    w.ms.phase = 'play'; w.ms.seg = null; w.closed = clip.blow.closed; w.warn = w.warn.map(() => -1); w.carpetR = clip.blow.carpetR;
    w.shoppers = F[0].shoppers.map(cloneShopper);
    w.carts = F[0].carts.map(c => ({ ...c, items: c.items.slice() }));
    w.rides = F[0].rides.map(r => ({ ...r }));
    w.projs = []; w.hazards = []; w.drops = real.drops.map(d => ({ ...d, alive: d.alive && d.stand !== undefined }));
    // a box that was on a shelf then and is not there now has no place to be drawn: leave it out
    const shelved = new Set<number>(); for (const b of real.map.bays) for (const id of b.items) shelved.add(id);
    this.items = w.items = real.items.map(it => ({ ...it }));
    for (const it of this.items) if (F[0].loc[it.id] === Loc.Bay && !shelved.has(it.id)) it.loc = Loc.Gone;
    this.pieces = w.pieces = real.pieces.map(p => ({ ...p }));
    this.seek(0);
  }

  /** Put the head somewhere (a cut): events between are not replayed. */
  cue(t: number) { this.seek(t); this.sent = this.tickAt(this.t); }
  private tickAt(t: number) { return Math.floor(this.clip.blow.tick + t / TICK + 1e-6); }

  /** Move the head to t and pose the stand-in there. Returns the sim events passed on the way, in order. */
  seek(t: number): SimEvent[] {
    const F = this.clip.frames, w = this.w, n = F.length;
    t = this.t = Math.max(this.start, Math.min(this.end, t));
    const at = (t - this.start) / TICK, i = Math.min(n - 1, Math.floor(at)), A = F[i], B = F[Math.min(n - 1, i + 1)], u = at - i;
    w.tick = A.tick; w.time = A.time + u * TICK;
    for (let k = 0; k < w.shoppers.length; k++) {
      const d = w.shoppers[k], a = A.shoppers[k], b = B.shoppers[k];
      copyShopper(d, a);
      const hop = Math.abs(b.x - a.x) + Math.abs(b.y - a.y) > 1.5; // a respawn, not a stride
      if (hop) continue;
      d.x = a.x + (b.x - a.x) * u; d.y = a.y + (b.y - a.y) * u;
      const dn = d as unknown as Record<string, number>, an = a as unknown as Record<string, number>, bn = b as unknown as Record<string, number>;
      for (const f of SMOOTH) {
        const p = an[f], q = bn[f];
        if (typeof p !== 'number' || typeof q !== 'number') continue;
        const dv = ANGLE.has(f) ? wrapAngle(q - p) : q - p;
        if (Math.abs(dv) < 0.6) dn[f] = p + dv * u; // (a timer that was just set jumps with its tick)
      }
    }
    for (let k = 0; k < w.carts.length; k++) {
      const d = w.carts[k], a = A.carts[k], b = B.carts[k] ?? a;
      if (!a) continue;
      copyCart(d, a);
      if (Math.abs(b.x - a.x) + Math.abs(b.y - a.y) > 1.5) continue;
      d.x = a.x + (b.x - a.x) * u; d.y = a.y + (b.y - a.y) * u; d.z = a.z + (b.z - a.z) * u; d.yaw = a.yaw + wrapAngle(b.yaw - a.yaw) * u;
    }
    for (let k = 0; k < w.rides.length; k++) {
      const d = w.rides[k], a = A.rides[k], b = B.rides[k];
      Object.assign(d, a);
      if (Math.abs(b.x - a.x) + Math.abs(b.y - a.y) > 1.5) continue;
      d.x = a.x + (b.x - a.x) * u; d.y = a.y + (b.y - a.y) * u; d.z = a.z + (b.z - a.z) * u; d.yaw = a.yaw + wrapAngle(b.yaw - a.yaw) * u;
    }
    const s = u * TICK;
    w.projs.length = 0;
    for (let k = 0; k < A.nProj; k++) { const p = A.projs[k]; w.projs.push({ ...p, x: p.x + p.vx * s, y: p.y + p.vy * s, z: p.z + p.vz * s }); }
    w.hazards.length = 0; for (let k = 0; k < A.nHaz; k++) w.hazards.push(A.hazards[k]);
    for (const it of this.items) {
      if (it.loc === Loc.Gone && A.loc[it.id] === Loc.Bay) continue;
      it.loc = A.loc[it.id];
      if (it.loc !== Loc.Ground) continue;
      const o = it.id * IP, P = A.pos;
      it.rest = !!A.rest[it.id]; it.x = P[o] + P[o + 4] * s; it.y = P[o + 1] + P[o + 5] * s; it.z = Math.max(0, P[o + 2] + P[o + 6] * s); it.yaw = P[o + 3];
      it.vx = P[o + 4]; it.vy = P[o + 5]; it.vz = P[o + 6];
    }
    for (const p of this.pieces) p.alive = A.pieces.includes(p.id);
    // the events of every tick passed since the last call
    const out: SimEvent[] = w.events; out.length = 0;
    for (const f of F) if (f.tick > this.sent && f.tick <= A.tick) for (const ev of f.events) if (ev.type !== 'pa') out.push(ev);
    if (A.tick > this.sent) this.sent = A.tick;
    return out;
  }

  /** Where somebody is at time t, for the cameras. */
  pos(id: number, t: number, out: { x: number; y: number; z: number }) {
    const F = this.clip.frames, i = Math.max(0, Math.min(F.length - 1, Math.round((t - this.start) / TICK))), s = F[i].shoppers[id];
    out.x = s.x; out.y = s.y; out.z = s.z;
    return out;
  }
}

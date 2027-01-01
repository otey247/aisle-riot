// What both ends know about a match, held as whole numbers (table.ts), and the one function that moves it on a step. The
// server runs it with a Writer and the match as it stands, a browser runs it with a Reader and the message, and both are
// left with exactly the same sheet, which is what the next step's guesses are made from.
import { TICK } from '../sim/defs';
import { Loc, type EvType, type Item, type SimEvent } from '../sim/state';
import type { World } from '../sim/world';
import { As, BOX, CART, DROP, FRESH, Fields, HAZARD, HOP, LOOSE, MODE, NEVER, OWN, OWN_ROOM, PIECE, PROJ, PUBLIC_ROOM, RIDE, SEGMENT, SHOPPER, STAND, STEP, TOKEN, WORLD, type Col } from './table';
import { BadMessage, NUM, PLAIN, TEXT, num, pick, plain, same, some, text, type Bits, type Plain } from './bits';

// ---------- rows ----------
/** One thing's columns: what they are, what each last changed by, and whether the last two guesses were right. */
export class Row {
  readonly v: Float64Array; readonly trend: Float64Array; readonly miss: Uint8Array;
  constructor(f: Fields<any>) { const n = f.cols.length; this.v = new Float64Array(n); this.trend = new Float64Array(n); this.miss = new Uint8Array(n); }
}
type Thing = Record<string, any>;

/** the nearest whole number of units, keeping to the right side of nought where that matters */
function units(c: Col, x: number): number {
  if (x === Infinity) return NEVER;
  const r = Math.round(x * c.fine.unit);
  return !c.fine.sure ? r : x > 0 ? Math.max(1, r) : Math.min(0, r);
}
/** Read a thing in the match into a row. */
function take(f: Fields<any>, o: Thing, v: Float64Array): Float64Array {
  const cols = f.cols;
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i];
    if (c.when >= 0 && !v[c.when]) { v[i] = 0; continue; }
    const p = c.path, x = p.length === 1 ? o[p[0]] : o[p[0]][p[1]];
    if (c.as === As.Flag) v[i] = x ? 1 : 0;
    else if (c.as === As.One) { if ((v[i] = c.words ? c.words.indexOf(x) : x + 1) < 0) throw new Error(`${f.name}.${p.join('.')} is ${x}`); }
    else v[i] = x === undefined ? -1 : units(c, x);
  }
  return v;
}
/** Write a row into a thing in the mirror. */
function give(f: Fields<any>, v: Float64Array, o: Thing) {
  const cols = f.cols;
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i], p = c.path, n = v[i];
    if (c.when >= 0 && !v[c.when]) continue;
    let x: unknown;
    if (c.as === As.Flag) x = n !== 0; else if (c.as === As.One) x = c.words ? c.words[n] : n - 1; else x = n >= NEVER ? Infinity : n / c.fine.unit;
    if (p.length > 1) o[p[0]][p[1]] = x;
    // something that is there or is not: its own fields come after it
    else if (c.as === As.Flag && MADE.has(p[0])) { if (!n) o[p[0]] = null; else o[p[0]] ??= { reason: '' }; }
    else o[p[0]] = x;
  }
}
const MADE = new Set(['act', 'gadget', 'preview', 'tut']);

// ---------- contexts for everything that is not a row ----------
let room = PUBLIC_ROOM;
const area = (n: number) => { const at = room; room += n; return at; };
const STILL = area(64), C_LIVE = area(1), C_CART = area(1), C_SEG = area(1), C_GONE = area(16), C_MORE = area(16), C_BOX = area(4), C_LOC = area(8), C_REF = area(NUM * 6);
const C_EV = area(2), C_TYPE = area(256), C_HAS = area(256 * 8), C_INT = area(256), C_NEAR = area(256), C_ARGS = area(NUM * 10), C_WORD = area(TEXT), C_LINE = area(TEXT), C_PART = area(16), C_PLAIN = area(PLAIN);
/** contexts in the Memory for what everybody is told */
export const PUBLIC_SIZE = room;
room = OWN_ROOM;
const O_ACK = area(NUM), O_WHO = area(NUM), O_PART = area(4), O_PLAIN = area(PLAIN), O_HEARD = area(1), O_AT = area(NUM), O_LINE = area(TEXT);
/** and in the one for each player */
export const OWN_SIZE = room;
const TABLES = [MODE, WORLD, CART, RIDE, SHOPPER, PIECE, BOX, HOP, LOOSE, PROJ, HAZARD, STAND, DROP, SEGMENT, TOKEN, OWN] as Fields<any>[];
const still = new Map(TABLES.map((f, i) => [f, STILL + i * 4]));

// ---------- one row ----------
const most = Math.max(...TABLES.map(f => f.cols.length)), trial = new Float64Array(most);
const guessed = (c: Col, v: Float64Array, was: number, trend: number, sh: Sheet) => (c.guess ? Math.round(c.guess(v, was, trend, sh)) : was + trend);
/** in whole steps from nought, keeping to its own side of it */
const grid = (c: Col, x: number) => { const k = Math.round(x / c.fine.step); return x > 0 ? Math.max(1, k) : Math.min(0, k); };
const right = (c: Col, to: number, g: number) => (c.as !== As.Number ? to === g : c.fine.sure ? grid(c, to) === grid(c, g) : Math.abs(to - g) <= c.fine.near);

/** how many steps put it right: never none */
const steps = (c: Col, to: number, g: number) => (c.fine.sure ? grid(c, to) - grid(c, g) : Math.round((to - g) / c.fine.step) || (to > g ? 1 : -1));

/** So many steps on from a guess. A guess is not a whole number of steps from nought, and on the way back over it that could
 *  end up on the other side of it from where it should: then it is what the steps add up to. */
const moved = (c: Col, g: number, n: number) => { const x = g + c.fine.step * n, k = c.fine.sure ? grid(c, g) + n : 0; return c.fine.sure && grid(c, x) !== k ? k * c.fine.step : x; };

/** Move a row on. Writing, `to` is what it is now. `exact`: to the last unit, for somebody who has only just come in. */
function tell(b: Bits, f: Fields<any>, r: Row, to: Float64Array | null, sh: Sheet, fresh: boolean, exact: boolean) {
  const { v, trend, miss } = r, cols = f.cols, n = cols.length;
  if (f.quiet && !fresh) {
    // most things most of the time: exactly as guessed
    let ok = true;
    for (let i = 0; i < n; i++) trial[i] = v[i];
    for (let i = 0; i < n && ok; i++) {
      const c = cols[i];
      trial[i] = c.when >= 0 && !trial[c.when] ? 0 : guessed(c, trial, v[i], trend[i], sh);
      if (to && !(exact ? to[i] === trial[i] : right(c, to[i], trial[i]))) ok = false;
    }
    const at = still.get(f)! + (miss[0] & 3), as = b.bit(at, ok);
    miss[0] = ((miss[0] << 1) | (as ? 0 : 1)) & 3;
    if (as) {
      for (let i = 0; i < n; i++) { if (cols[i].trend) { const d = trial[i] - v[i]; trend[i] = Math.abs(d) <= cols[i].trend ? d : 0; } if (i) miss[i] = (miss[i] << 1) & 3; v[i] = trial[i]; }
      return;
    }
  }
  for (let i = 0; i < n; i++) {
    const c = cols[i];
    if (c.when >= 0 && !v[c.when]) { v[i] = 0; trend[i] = 0; miss[i] = 0; continue; }
    const was = v[i], g = guessed(c, v, was, trend[i], sh), at = c.ctx + (fresh ? FRESH : 0), h = i || !f.quiet ? miss[i] : 0;
    const t = to ? to[i] : 0, wrong = b.bit(at + h, exact ? t !== g : !right(c, t, g));
    let x = g;
    if (wrong) {
      if (c.as === As.Number) x = exact ? g + some(b, at + 4, t - g) : moved(c, g, some(b, at + 4, to ? steps(c, t, g) : 0));
      else if (c.as === As.Flag) x = g ? 0 : 1;
      else if (c.as === As.One) x = pick(b, at + 4, c.bits, t);
      else x = sh.now + num(b, at + 4, t - sh.now);
    }
    if (c.trend) { const d = x - was; trend[i] = Math.abs(d) <= c.trend ? d : 0; }
    if (i || !f.quiet) miss[i] = ((miss[i] << 1) | (wrong ? 1 : 0)) & 3;
    v[i] = x;
  }
}

/** Move a list on: who is no longer in it, how the rest are, and who is new. */
function roster(b: Bits, which: number, f: Fields<any>, list: Row[], to: Row[] | null, sh: Sheet, exact: boolean) {
  let k = 0, n = 0;
  for (const r of list) {
    if (b.bit(C_GONE + which, to !== null && to[k]?.v[0] !== r.v[0])) continue;
    tell(b, f, r, to && to[k].v, sh, false, exact); k++; list[n++] = r;
  }
  list.length = n;
  while (b.bit(C_MORE + which, to !== null && k < to.length)) {
    const r = new Row(f); r.v[0] = sh.next[which]; // (its number: they are given out in order)
    tell(b, f, r, to && to[k].v, sh, true, exact); k++; sh.next[which] = r.v[0] + 1; list.push(r);
  }
}
const enum Which { Pieces, Projs, Hazards, Drops, Tokens }

// ---------- parts told whole ----------
/** Lists and records that change a few times in a match: sent again, complete, when anything in them has. */
interface Part { name: string; take(w: World): Plain; give(w: World, v: any): void }
const copy = (o: any, ...keys: string[]) => Object.fromEntries(keys.map(k => [k, o[k]])) as { [k: string]: Plain };
export const PARTS: Part[] = [
  { name: 'winners', take: w => w.ms.winners.slice(), give: (w, v) => { w.ms.winners = v; } },
  { name: 'restocks', take: w => w.ms.restocks.map(r => copy(r, 'at', 'warned', 'done')), give: (w, v) => { w.ms.restocks = v; } },
  { name: 'closures', take: w => w.ms.closures.map(r => copy(r, 'at', 'depts', 'warned', 'done')), give: (w, v) => { w.ms.closures = v; } },
  { name: 'cause', take: w => w.shoppers.map(s => s.cause), give: (w, v) => { w.shoppers.forEach((s, i) => { s.cause = v[i]; }); } },
  { name: 'flown', take: w => w.shoppers.map(s => s.flown.slice()), give: (w, v) => { w.shoppers.forEach((s, i) => { s.flown = v[i]; }); } },
  // (given after the segment itself: see show)
  { name: 'jump', take: w => { const j = w.ms.seg?.jump; return j ? copy({ ...j, mine: j.mine.slice(), grid: j.grid.slice() }, 'dir', 'piece', 'best', 'bx', 'by', 'mine', 'grid') : null; }, give: (w, v) => { const s = w.ms.seg; if (s) { if (v) s.jump = Object.assign(s.jump ?? { bags: [] } as any, v); else delete s.jump; } } },
  { name: 'bags', take: w => (w.ms.seg?.jump ? w.ms.seg.jump.bags.map(g => copy(g, 'x', 'y', 't', 'ux', 'uy', 'n')) : null), give: (w, v) => { const j = w.ms.seg?.jump; if (j && v) j.bags = v; } },
];
export const OWN_PARTS: { name: string; take(w: World, id: number): Plain; give(w: World, id: number, v: any): void }[] = [
  { name: 'focus', take: (w, id) => { const f = w.shoppers[id].focus; return f && copy(f, 'kind', 'id'); }, give: (w, id, v) => { w.shoppers[id].focus = v; } },
  { name: 'verb', take: (w, id) => w.shoppers[id].verb as Plain, give: (w, id, v) => { w.shoppers[id].verb = v; } },
  { name: 'press', take: (w, id) => { const f = w.shoppers[id].pressFocus; return f && copy(f, 'kind', 'id'); }, give: (w, id, v) => { w.shoppers[id].pressFocus = v; } },
  { name: 'reason', take: (w, id) => w.shoppers[id].preview?.reason ?? '', give: (w, id, v) => { const p = w.shoppers[id].preview; if (p) p.reason = v; } },
];

// ---------- events ----------
const TYPES: Record<EvType, true> = {
  phase: true, horn: true, buzzer: true, count: true, grab: true, pickup: true, load: true, unload: true, dropItem: true, spill: true, shove: true, shoveHit: true, swing: true, batHit: true, dart: true, dartHit: true, reload: true, reloaded: true, throw: true, ballHit: true, ballBounce: true,
  hurt: true, ko: true, respawn: true, grip: true, release: true, retagStart: true, retagCancel: true, retagDone: true, snatch: true, rackCart: true, open: true, equip: true, buildStart: true, buildCancel: true, buildDone: true, pieceHit: true, pieceBreak: true, binLoad: true, binTake: true,
  vault: true, dodge: true, land: true, cartCrash: true, broadside: true, impact: true, rideEnter: true, rideExit: true, eject: true, braceBlock: true, move: true, tell: true, contact: true, evade: true, jab: true, jabHit: true, chargeStart: true, chargeHit: true, guardBreak: true, tackle: true, tackleHit: true, tackleMiss: true, knockdown: true, getUp: true,
  taunt: true, tauntDone: true, noodleHit: true, gunkSplat: true, gunked: true, marbles: true, slip: true, hazardEnd: true, ram: true, boost: true, gadgetBreak: true, rattled: true, stagger: true, bowl: true, strike: true, ballCatch: true, standGrab: true, standStock: true, standBump: true,
  segWarn: true, segStart: true, segOver: true, segEnd: true, goldGrab: true, goldDrop: true, glowGrab: true, glowSpill: true, bountyHit: true, cordPull: true, dump: true, dumpHit: true, prize: true, grudge: true, payback: true, crowdPay: true, warmUpOver: true, rampUp: true, cartDrop: true, jumpScore: true, bop: true,
  launch: true, trickGo: true, trick: true, slam: true, smash: true, wipeout: true, bigAir: true, away: true, back: true, left: true, restockWarn: true, restock: true, closeWarn: true, close: true, carpet: true, leader: true, pa: true, eliminated: true, end: true, score: true, cartJump: true, cartLand: true, tutorial: true, drain: true,
};
const TYPE = Object.keys(TYPES) as EvType[], TYPE_AT = new Map(TYPE.map((t, i) => [t, i]));
/** where something happened, and how hard: to 4 mm */
const SPOT = 256;
const S_X = SHOPPER.at('x'), S_Y = SHOPPER.at('y');

function event(b: Bits, sh: Sheet, e: SimEvent | null): SimEvent {
  const t = pick(b, C_TYPE, 8, e ? TYPE_AT.get(e.type)! : 0);
  if (t >= TYPE.length) throw new BadMessage('no such event');
  const out: SimEvent = { type: TYPE[t] };
  const has = (k: number, x: unknown) => b.bit(C_HAS + t * 8 + k, x !== undefined);
  if (has(0, e?.a)) out.a = num(b, C_ARGS, e ? e.a! : 0);
  if (has(1, e?.b)) out.b = num(b, C_ARGS + NUM, e ? e.b! : 0);
  if (has(2, e?.n)) {
    const n = e ? e.n! : 0;
    out.n = b.bit(C_INT + t, Number.isInteger(n)) ? num(b, C_ARGS + NUM * 2, n) : num(b, C_ARGS + NUM * 3, Math.round(n * SPOT)) / SPOT;
  }
  if (has(3, e?.x)) {
    // most things happen to somebody, right where they are
    const s = sh.shoppers[out.b ?? -1] ?? sh.shoppers[out.a ?? -1], gx = s ? Math.round(s.v[S_X] / 16) : 0, gy = s ? Math.round(s.v[S_Y] / 16) : 0;
    const x = e ? Math.round(e.x! * SPOT) : 0, y = e ? Math.round((e.y ?? 0) * SPOT) : 0, near = b.bit(C_NEAR + t, Math.abs(x - gx) + Math.abs(y - gy) < Math.abs(x) + Math.abs(y)), k = C_ARGS + NUM * (near ? 4 : 6);
    out.x = (num(b, k, near ? x - gx : x) + (near ? gx : 0)) / SPOT;
    if (has(4, e?.y)) out.y = (num(b, k + NUM, near ? y - gy : y) + (near ? gy : 0)) / SPOT;
  } else if (e && e.y !== undefined) throw new Error(`${e.type} has a y and no x`);
  if (has(5, e?.z)) out.z = num(b, C_ARGS + NUM * 8, e ? Math.round(e.z! * SPOT) : 0) / SPOT;
  if (has(6, e?.k)) out.k = text(b, C_WORD, e ? e.k! : '');
  if (has(7, e?.s)) out.s = text(b, out.type === 'pa' ? C_LINE : C_WORD, e ? e.s! : '');
  return out;
}

// ---------- the sheet ----------
/** a box: where it is, how it got there, and how it lies if it is on the floor */
export interface Box { kind: Float64Array; loc: Loc; ref: number; hop: Row | null; loose: Row | null }
export interface Move { id: number; loc: Loc; ref: number; hop: Float64Array; loose: Float64Array | null }

/** What a step is told from: the match as it is now, or (for somebody coming in) a sheet. */
export interface Source {
  ran: boolean;
  mode: Row; world: Row; carts: Row[]; rides: Row[]; shoppers: Row[]; stands: Row[]; pieces: Row[]; projs: Row[]; hazards: Row[]; drops: Row[];
  seg: Row | null; tokens: Row[];
  /** boxes put out on the shelves since the last step, then those that changed hands, in order */
  fresh: { kind: Float64Array; ref: number; hop: Float64Array }[]; moves: Move[];
  /** boxes still on the move, and how any box on the floor lies */
  awake: number[]; loose(id: number): Float64Array;
  parts: Plain[]; events: readonly SimEvent[];
}

const rows = (f: Fields<any>, n: number) => Array.from({ length: n }, () => new Row(f));
export class Sheet {
  /** steps told so far; steps the match clock has run for, in its own units; and whether it ran in this one */
  tick = 0; now = 0; live = false;
  readonly mode = new Row(MODE); readonly world = new Row(WORLD);
  readonly carts: Row[]; readonly rides: Row[]; readonly shoppers: Row[]; readonly stands: Row[];
  readonly pieces: Row[] = []; readonly projs: Row[] = []; readonly hazards: Row[] = []; readonly drops: Row[] = [];
  seg: Row | null = null; readonly tokens: Row[] = [];
  readonly boxes: Box[] = [];
  awake: number[] = [];
  /** the number the next new one of each kind will have */
  readonly next = [0, 0, 0, 0, 0];
  readonly parts: Plain[] = PARTS.map(() => null);
  // ---- what this step brought, for the mirror to act on ----
  moves: number[] = []; put: { id: number; bay: number }[] = []; news: number[] = []; events: SimEvent[] = [];

  constructor(size: Size, stock: { kind: string; bay: number }[]) {
    this.carts = rows(CART, size.shoppers); // (one each to start with)
    this.shoppers = rows(SHOPPER, size.shoppers); this.rides = rows(RIDE, size.rides); this.stands = rows(STAND, size.stands);
    // both ends know what was on the shelves when the doors opened
    for (const s of stock) this.boxes.push({ kind: take(BOX, s, new Float64Array(1)), loc: Loc.Bay, ref: s.bay, hop: null, loose: null });
  }
  /** Everybody starts guessing from scratch, so that somebody who has only just come in can guess along with them. */
  forget() {
    const all = (r: Row | null) => { if (r) { r.trend.fill(0); r.miss.fill(0); } };
    for (const l of [this.carts, this.rides, this.shoppers, this.stands, this.pieces, this.projs, this.hazards, this.drops, this.tokens]) l.forEach(all);
    all(this.mode); all(this.world); all(this.seg); for (const x of this.boxes) all(x.loose);
    [this.pieces, this.projs, this.hazards, this.drops, this.tokens].forEach((l, i) => { this.next[i] = l.length ? l[l.length - 1].v[0] + 1 : 0; });
  }
}
export interface Size { shoppers: number; rides: number; stands: number }

/** Move the sheet on a step (`exact`: from nothing to the whole of a match, for somebody coming in). */
export function step(b: Bits, sh: Sheet, src: Source | null, exact = false) {
  sh.moves.length = 0; sh.put.length = 0; sh.news.length = 0; sh.events = [];
  sh.live = b.bit(C_LIVE, src !== null && src.ran);
  if (exact) { sh.tick = num(b, C_REF, sh.tick); sh.now = num(b, C_REF, sh.now); } else { sh.tick++; if (sh.live) sh.now += STEP; }
  tell(b, MODE, sh.mode, src && src.mode.v, sh, false, exact);
  tell(b, WORLD, sh.world, src && src.world.v, sh, false, exact);
  const parked = sh.carts.length; // (somebody may have had a new one out of the racks)
  while (b.bit(C_CART, src !== null && sh.carts.length < src.carts.length)) { const r = new Row(CART); sh.carts.push(r); tell(b, CART, r, src && src.carts[sh.carts.length - 1].v, sh, true, exact); }
  // the wheels first: whoever is on them goes where they go
  for (const [f, k] of [[CART, 'carts'], [RIDE, 'rides'], [SHOPPER, 'shoppers'], [STAND, 'stands']] as [Fields<any>, 'carts' | 'rides' | 'shoppers' | 'stands'][]) for (let i = 0; i < (f === CART ? parked : sh[k].length); i++) tell(b, f, sh[k][i], src && src[k][i].v, sh, false, exact);
  roster(b, Which.Pieces, PIECE, sh.pieces, src && src.pieces, sh, exact);
  boxes(b, sh, src, exact);
  roster(b, Which.Projs, PROJ, sh.projs, src && src.projs, sh, exact);
  roster(b, Which.Hazards, HAZARD, sh.hazards, src && src.hazards, sh, exact);
  roster(b, Which.Drops, DROP, sh.drops, src && src.drops, sh, exact);
  if (b.bit(C_SEG, src !== null && src.seg !== null)) {
    const fresh = !sh.seg; sh.seg ??= new Row(SEGMENT);
    tell(b, SEGMENT, sh.seg, src && src.seg!.v, sh, fresh, exact);
    roster(b, Which.Tokens, TOKEN, sh.tokens, src && src.tokens, sh, exact);
  } else { sh.seg = null; sh.tokens.length = 0; }
  for (let i = 0; i < PARTS.length; i++) if (b.bit(C_PART + i, src !== null && !same(src.parts[i], sh.parts[i]))) { sh.parts[i] = plain(b, C_PLAIN, src ? src.parts[i] : null); sh.news.push(i); }
  for (let i = 0; b.bit(C_EV, src !== null && i < src.events.length); i++) sh.events.push(event(b, sh, src ? src.events[i] : null));
}

const EDGE = [C_REF, C_REF + NUM, C_REF + NUM * 2, C_REF + NUM * 3, C_REF + NUM * 4, C_REF + NUM * 5];
const ID = 12; // bits in a box's number
function boxes(b: Bits, sh: Sheet, src: Source | null, exact: boolean) {
  const hop = (x: Box, to: Float64Array | null, by: Row | undefined, f: Fields<any>) => {
    // (somewhere near whoever has it now)
    x.hop = new Row(HOP); const v = x.hop.v; v[0] = sh.now;
    v[1] = by ? Math.round(by.v[f.at('x')] / 64) : 42 * 64; v[2] = by ? Math.round(by.v[f.at('y')] / 64) : 42 * 64; v[3] = 64;
    tell(b, HOP, x.hop, to, sh, true, exact);
  };
  for (let i = 0; b.bit(C_BOX, src !== null && i < src.fresh.length); i++) {
    const kind = new Row(BOX), x: Box = { kind: kind.v, loc: Loc.Bay, ref: 0, hop: null, loose: null };
    tell(b, BOX, kind, src && src.fresh[i].kind, sh, true, exact); x.ref = num(b, EDGE[0], src ? src.fresh[i].ref : 0);
    hop(x, src && src.fresh[i].hop, undefined, CART); sh.put.push({ id: sh.boxes.length, bay: x.ref }); sh.boxes.push(x);
  }
  for (let i = 0; b.bit(C_BOX + 1, src !== null && i < src.moves.length); i++) {
    const m = src && src.moves[i], id = b.raw(ID, m ? m.id : 0), x = sh.boxes[id];
    if (!x) throw new BadMessage('no such box');
    x.loc = pick(b, C_LOC, 3, m ? m.loc : 0); x.ref = num(b, EDGE[x.loc] ?? EDGE[0], m ? m.ref : 0);
    const by = x.loc === Loc.Tote || x.loc === Loc.Gone ? sh.shoppers[x.ref] : x.loc === Loc.Cart ? sh.carts[x.ref] : undefined;
    hop(x, m && m.hop, by, x.loc === Loc.Cart ? CART : SHOPPER);
    if (x.loc === Loc.Ground) {
      x.loose = new Row(LOOSE);
      for (const [to, from] of [['x', 1], ['y', 2], ['z', 3]] as const) x.loose.v[LOOSE.at(to)] = x.hop!.v[from] * 64;
      tell(b, LOOSE, x.loose, m && m.loose, sh, true, exact);
    }
    sh.moves.push(id);
  }
  for (const id of sh.awake) if (!sh.moves.includes(id)) tell(b, LOOSE, sh.boxes[id].loose!, src && src.loose(id), sh, false, exact);
  // a box somebody has kicked
  const woken = src ? src.awake.filter(id => !sh.awake.includes(id) && !sh.moves.includes(id)) : [];
  for (let i = 0; b.bit(C_BOX + 2, i < woken.length); i++) {
    const id = b.raw(ID, src ? woken[i] : 0), x = sh.boxes[id];
    if (!x?.loose) throw new BadMessage('no such box on the floor');
    tell(b, LOOSE, x.loose, src && src.loose(id), sh, false, exact); if (!sh.awake.includes(id)) sh.awake.push(id);
  }
  const rolling = (id: number) => { const x = sh.boxes[id]; return x.loc === Loc.Ground && !x.loose!.v[0]; };
  sh.awake = [...new Set([...sh.awake, ...sh.moves])].filter(rolling).sort((p, q) => p - q);
}

// ---------- reading the match ----------
const grow = (f: Fields<any>, list: Row[], from: Thing[]) => { while (list.length < from.length) list.push(new Row(f)); list.length = from.length; for (let i = 0; i < from.length; i++) take(f, from[i], list[i].v); };
/** The match as it stands after a step. One is kept and read into again and again. */
export class FromWorld implements Source {
  ran = false; readonly mode = new Row(MODE); readonly world = new Row(WORLD);
  readonly carts: Row[] = []; readonly rides: Row[] = []; readonly shoppers: Row[] = []; readonly stands: Row[] = []; readonly pieces: Row[] = []; readonly projs: Row[] = []; readonly hazards: Row[] = []; readonly drops: Row[] = [];
  seg: Row | null = null; readonly tokens: Row[] = [];
  fresh: Source['fresh'] = []; moves: Move[] = []; awake: number[] = []; parts: Plain[] = []; events: readonly SimEvent[] = [];
  private time: number; private seen: number; private readonly show = new Row(SEGMENT);
  private readonly lies = new Float64Array(LOOSE.cols.length);
  constructor(readonly w: World) { this.time = w.time; this.seen = w.items.length; }
  loose(id: number) { return take(LOOSE, this.w.items[id], this.lies); }
  move(it: Item): Move { return { id: it.id, loc: it.loc, ref: it.ref, hop: take(HOP, it, new Float64Array(HOP.cols.length)), loose: it.loc === Loc.Ground ? take(LOOSE, it, new Float64Array(LOOSE.cols.length)) : null }; }

  read(): this {
    const w = this.w;
    this.ran = w.time !== this.time; this.time = w.time;
    take(MODE, w.ms, this.mode.v); take(WORLD, w, this.world.v);
    grow(CART, this.carts, w.carts); grow(RIDE, this.rides, w.rides); grow(SHOPPER, this.shoppers, w.shoppers); grow(STAND, this.stands, w.stands);
    grow(PIECE, this.pieces, w.pieces); grow(PROJ, this.projs, w.projs); grow(HAZARD, this.hazards, w.hazards); grow(DROP, this.drops, w.drops);
    const seg = w.ms.seg; this.seg = seg && this.show;
    if (seg) take(SEGMENT, seg, this.show.v);
    grow(TOKEN, this.tokens, seg ? seg.tokens : []);
    this.fresh = [];
    for (; this.seen < w.items.length; this.seen++) { const it = w.items[this.seen]; this.fresh.push({ kind: take(BOX, it, new Float64Array(1)), ref: it.loc === Loc.Bay ? it.ref : 0, hop: take(HOP, it, new Float64Array(HOP.cols.length)) }); }
    // (a box that changed hands twice in a step: only where it ended up, in the order they got there)
    this.moves = [];
    if (w.transfers.length) { const last = new Set<number>(); for (let i = w.transfers.length - 1; i >= 0; i--) last.add(w.transfers[i]); for (const id of [...last].reverse()) this.moves.push(this.move(w.items[id])); }
    this.awake.length = 0;
    for (const it of w.items) if (it.loc === Loc.Ground && !it.rest) this.awake.push(it.id);
    this.parts = PARTS.map(p => p.take(w));
    this.events = w.events;
    return this;
  }
  /** everything there is, rather than what has happened since the last step */
  start(stock: number): this {
    this.seen = stock; this.read(); this.events = [];
    this.moves = placed(this.w, stock).map(id => this.move(this.w.items[id]));
    return this;
  }
}

/** Every box that is not where the store opened with it, in an order that puts each cart, tote, bin and shelf right. */
function placed(w: World, stock: number): number[] {
  const out: number[] = [];
  // what is on a shelf from the start, and in the order it was put there, has not moved
  for (const b of w.map.bays) { let last = -1; for (const id of b.items) { if (id < stock && id > last && w.map.startStock[id].bay === b.id) last = id; else { last = Infinity; out.push(id); } } }
  for (const s of w.shoppers) out.push(...s.tote);
  for (const c of w.carts) out.push(...c.items);
  for (const p of w.pieces) out.push(...p.items);
  for (const it of w.items) if (it.loc === Loc.Ground || it.loc === Loc.Gone) out.push(it.id);
  return out;
}

/** Everything there is to know at this moment, from the sheet everybody else already has. (`w` says which order the boxes
 *  in each cart, tote, bin and shelf are in, which the sheet does not.) */
export function everything(sh: Sheet, w: World, stock: number): Source {
  const none = new Float64Array(HOP.cols.length); none[0] = -9 * 1200;
  return {
    ran: sh.live, mode: sh.mode, world: sh.world, carts: sh.carts, rides: sh.rides, shoppers: sh.shoppers, stands: sh.stands, pieces: sh.pieces, projs: sh.projs, hazards: sh.hazards, drops: sh.drops, seg: sh.seg, tokens: sh.tokens,
    fresh: sh.boxes.slice(stock).map(x => ({ kind: x.kind, ref: 0, hop: none })),
    // (how a box got where it is only matters for the moment it takes)
    moves: placed(w, stock).map(id => { const x = sh.boxes[id]; return { id, loc: x.loc, ref: x.ref, hop: x.hop && sh.now - x.hop.v[0] < 1200 ? x.hop.v : none, loose: x.loc === Loc.Ground ? x.loose!.v : null }; }),
    awake: sh.awake, loose: id => sh.boxes[id].loose!.v, parts: sh.parts, events: [],
  };
}

// ---------- the mirror ----------
const find = <X extends { id: number }>(list: X[], id: number) => list.find(o => o.id === id);
function lineUp<X extends { id: number }>(f: Fields<any>, list: X[], from: Row[], make: () => Partial<X>): X[] {
  if (!list.length && !from.length) return list;
  return from.map(r => { const o = find(list, r.v[0]) ?? ({ ...make(), id: r.v[0] } as X); give(f, r.v, o); return o; });
}
/** Make the mirror's match say what the sheet says. */
export function show(sh: Sheet, w: World) {
  w.tick = sh.tick;
  if (sh.live) w.time += TICK;
  give(MODE, sh.mode.v, w.ms); give(WORLD, sh.world.v, w);
  while (w.carts.length < sh.carts.length) w.addCart(w.map.spawns[0], 0);
  for (let i = 0; i < sh.carts.length; i++) give(CART, sh.carts[i].v, w.carts[i]);
  for (let i = 0; i < sh.rides.length; i++) give(RIDE, sh.rides[i].v, w.rides[i]);
  for (let i = 0; i < sh.shoppers.length; i++) give(SHOPPER, sh.shoppers[i].v, w.shoppers[i]);
  for (let i = 0; i < sh.stands.length; i++) give(STAND, sh.stands[i].v, w.stands[i]);
  for (let i = 0; i < sh.pieces.length; i++) {
    const v = sh.pieces[i].v, had = w.pieces[i] as World['pieces'][number] | undefined;
    if (had && had.alive === (v[P_ALIVE] !== 0)) continue;
    const o: Thing = {}; give(PIECE, v, o);
    // (one that is up now and was not: they have only just seen it, and it had no place until now)
    const p = had && !o.alive ? had : w.addPiece(o.kind, o.owner, o.x, o.y, o.rot, o.show, i);
    if (had) p.items = had.items;
    p.born = o.born; if (!o.alive) w.takeDown(p);
  }
  for (const { id, bay } of sh.put) { const x = sh.boxes[id], o: Thing = {}; if (!w.map.bays[bay]) throw new BadMessage('no such shelf'); give(BOX, x.kind, o); give(HOP, x.hop!.v, w.spawnItemInBay(o.kind, bay)); }
  for (const id of sh.moves) { const x = sh.boxes[id], it = w.items[id]; w.moveItem(it, x.loc, x.ref); give(HOP, x.hop!.v, it); if (x.loose && x.loc === Loc.Ground) give(LOOSE, x.loose.v, it); }
  for (const it of w.items) if (it.loc === Loc.Ground && !it.rest) give(LOOSE, sh.boxes[it.id].loose!.v, it);
  for (const id of sh.awake) give(LOOSE, sh.boxes[id].loose!.v, w.items[id]);
  w.projs = lineUp(PROJ, w.projs, sh.projs, () => ({ dead: false, life: 1 }));
  w.hazards = lineUp(HAZARD, w.hazards, sh.hazards, () => ({ dead: false }));
  w.drops = lineUp(DROP, w.drops, sh.drops, () => ({ g: { kind: 'bat', ammo: 0, reload: 0 } }));
  for (const d of w.drops) if (d.stand === -1) delete d.stand;
  if (!sh.seg) w.ms.seg = null;
  else {
    const s = w.ms.seg ??= { tokens: [], z: 0, quiet: false } as unknown as NonNullable<World['ms']['seg']>;
    give(SEGMENT, sh.seg.v, s); s.tokens = lineUp(TOKEN, s.tokens, sh.tokens, () => ({ alive: true }));
  }
  for (const i of sh.news) PARTS[i].give(w, structuredClone(sh.parts[i]));
  w.events = sh.events;
}
const P_ALIVE = PIECE.at('alive');

// ---------- what only one player is told ----------
export class OwnSheet {
  /** whose side of things this is: their own, or that of whoever they are watching */
  who = -1; /** and whose it was, when it has just changed */ left = -1; row = new Row(OWN); parts: Plain[] = OWN_PARTS.map(() => null);
  /** the last of their commands that the match has used */
  used = 0;
  /** announcements in this step that are about them, in the words said to them */
  heard: { at: number; s: string }[] = [];
  /** which of the parts are new in this step */
  news: number[] = [];
}
/** `events`: those of this step that they are told of, in the order they are told */
export interface OwnSource { me: number; who: number; used: number; w: World; events: readonly SimEvent[] }
const mine = new Float64Array(OWN.cols.length);
/** Move one player's sheet on a step. Comes after step(), and reads what it left. */
export function ownStep(b: Bits, own: OwnSheet, sh: Sheet, src: OwnSource | null) {
  own.used += 1 + num(b, O_ACK, src ? src.used - own.used - 1 : 0);
  const who = own.who + num(b, O_WHO, src ? src.who - own.who : 0);
  own.news = []; own.left = -1;
  if (who !== own.who) { own.left = own.who; own.who = who; own.row = new Row(OWN); own.parts = OWN_PARTS.map(() => null); own.news = OWN_PARTS.map((_, i) => i); }
  if (who >= 0) {
    if (who >= sh.shoppers.length) throw new BadMessage('no such contestant');
    tell(b, OWN, own.row, src && take(OWN, src.w.shoppers[who], mine), sh, false, false);
    for (let i = 0; i < OWN_PARTS.length; i++) {
      const now = src ? OWN_PARTS[i].take(src.w, who) : null;
      if (b.bit(O_PART + i, src !== null && !same(now, own.parts[i]))) { own.parts[i] = plain(b, O_PLAIN, src ? structuredClone(now) : null); if (!own.news.includes(i)) own.news.push(i); }
    }
  }
  own.heard = [];
  const said = src ? src.events.map((e, at) => ({ at, s: e.you?.[src.me] })).filter((h): h is { at: number; s: string } => h.s !== undefined) : [];
  for (let i = 0; b.bit(O_HEARD, i < said.length); i++) own.heard.push({ at: num(b, O_AT, said[i]?.at ?? 0), s: text(b, O_LINE, said[i]?.s ?? '') });
}
/** `all`: the parts as well, though they are no news (somebody has been writing over them) */
export function ownShow(own: OwnSheet, w: World, me: number, all = false) {
  // (nobody is told any more what the last one is pointing at, so they are not pointing at anything)
  if (own.left >= 0) { const s = w.shoppers[own.left]; s.focus = s.verb = s.preview = null; }
  if (own.who >= 0) { const s = w.shoppers[own.who]; give(OWN, own.row.v, s); OWN_PARTS.forEach((p, i) => { if (all || own.news.includes(i)) p.give(w, own.who, structuredClone(own.parts[i])); }); }
  for (const h of own.heard) { const e = w.events[h.at]; if (e) e.you = { [me]: h.s }; }
}

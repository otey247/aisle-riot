// What one player is told of a match between strangers: all of it, but for what their browser has no business knowing
// (sight.ts). It stands between the match and what is written to them, as a Source of its own, and to whoever reads the
// message nothing is different: a contestant who is out of sight stands in the car park (NOWHERE) with their hands in their
// pockets, their department and their score are what they are, and what they have done to the store is told when somebody
// is there to see it.
//
//   - contestants, carts and cars are nowhere while they are out of sight
//   - boxes, what has been built and what has been dropped are where this player last had reason to think they were
//   - what is on everybody's map is told to everybody: gunk and marbles, the stands, the show, what is closed
//   - what happens out of sight is told as the hosts would tell it: who did what to whom, and not where, nor with which box
import type { World } from '../sim/world';
import { Loc, type EvType, type SimEvent } from '../sim/state';
import { FromWorld, Row, type Move, type Sheet, type Source } from './sheet';
import { CART, DROP, HOP, LOOSE, NOWHERE, PIECE, PROJ, RIDE, SHOPPER, type Fields } from './table';
import { Sight } from './sight';
import type { Plain } from './bits';

// ---------- things that are nowhere ----------
const FAR = NOWHERE * 4096, col = (f: Fields<any>, names: readonly string[]) => names.map(n => f.at(n));
/** what everybody knows of everybody: it is on the scoreboard, or the hosts say so */
const KNOWN = col(SHOPPER, ['cartId', 'dept', 'gone', 'place', 'outAt', 'comp', 'gold', 'glow', 'score', 'sTote', 'sCart', 'sBin', 'prize', ...SHOPPER.cols.map(c => c.path.join('.')).filter(n => n.startsWith('stat.'))]);
const S_STATE = SHOPPER.at('state'), KO = 3, S_AT = col(SHOPPER, ['x', 'y']), C_AT = col(CART, ['x', 'y']), R_AT = col(RIDE, ['x', 'y']), C_OWNER = CART.at('owner');
const P_ID = PIECE.at('id'), P_KIND = PIECE.at('kind'), P_OWNER = PIECE.at('owner'), P_BORN = PIECE.at('born'), P_X = PIECE.at('x'), P_Y = PIECE.at('y'), L_X = LOOSE.at('x'), L_Y = LOOSE.at('y'), L_V = col(LOOSE, ['vx', 'vy', 'vz']);

/** Everybody as they are told to whoever does not see them: the same for all of those, so worked out once a step. */
export class Nowhere {
  readonly shoppers: Row[] = []; readonly carts: Row[] = []; readonly rides: Row[] = [];
  read(from: FromWorld): this {
    from.shoppers.forEach(({ v }, i) => { const o = (this.shoppers[i] ??= blank(SHOPPER, S_AT)).v; o[S_STATE] = v[S_STATE] >= KO ? v[S_STATE] : 0; for (const k of KNOWN) o[k] = v[k]; });
    from.carts.forEach(({ v }, i) => { (this.carts[i] ??= blank(CART, C_AT)).v[C_OWNER] = v[C_OWNER]; });
    from.rides.forEach((_, i) => { this.rides[i] ??= blank(RIDE, R_AT); });
    return this;
  }
}
const blank = (f: Fields<any>, at: number[]) => { const r = new Row(f); for (const i of at) r.v[i] = FAR; return r; };

// ---------- what happens ----------
/** What the hosts say of what nobody in earshot has seen: the parts of it that name nothing but contestants and numbers.
 *  What is not here is not said at all. */
const NEWS: Partial<Record<EvType, string>> = {
  ko: 'abk', eliminated: 'abnk', knockdown: 'abk', guardBreak: 'ab', tackleHit: 'ab', tackleMiss: 'a', jabHit: 'abn', batHit: 'abn', noodleHit: 'ab', chargeHit: 'abn', ram: 'abn', slam: 'abn', bowl: 'ab', strike: 'an', gunked: 'ab', slip: 'abk', ballCatch: 'ab',
  payback: 'abn', grudge: 'ab', taunt: 'an', gadgetBreak: 'ak', wipeout: 'ak', trick: 'a', broadside: '', spill: 'n', goldGrab: 'a', goldDrop: 'ab', glowGrab: 'an', glowSpill: 'abn', bountyHit: 'abn', dump: 'ab', dumpHit: 'ab', cordPull: 'ab', jumpScore: 'abnzk', bigAir: 'anzks',
  score: 'abn', respawn: 'a', retagDone: 'anks', snatch: 'ak', binTake: 'ak', prize: 'ank', buildDone: 'ak', rideEnter: 'a', standGrab: 'a', pieceBreak: 'ks', away: 'bn', back: 'b', left: 'b',
};
/** what is said to the whole store, or is on everybody's map */
const SAID = new Set<EvType>(['phase', 'horn', 'buzzer', 'count', 'pa', 'end', 'leader', 'warmUpOver', 'tutorial', 'restockWarn', 'restock', 'closeWarn', 'close', 'carpet', 'segWarn', 'segStart', 'segOver', 'segEnd', 'rampUp', 'hazardEnd', 'standStock']);
/** `b` is a contestant in these. (In the others it is a cart, a box, or how many) */
const WITH = new Set<EvType>(['move', 'ko', 'eliminated', 'knockdown', 'guardBreak', 'tackleHit', 'jabHit', 'batHit', 'noodleHit', 'chargeHit', 'shoveHit', 'ram', 'slam', 'bowl', 'gunked', 'slip', 'ballCatch', 'ballHit', 'dartHit', 'payback', 'grudge', 'goldDrop', 'glowSpill', 'bountyHit', 'dump', 'dumpHit', 'cordPull', 'hurt', 'contact', 'impact', 'braceBlock', 'stagger', 'evade', 'rattled', 'crowdPay', 'tell', 'away', 'back', 'left', 'drain']);
/** `a` is a cart in these */
const OF_CARTS = new Set<EvType>(['cartCrash', 'cartJump', 'cartLand', 'broadside', 'spill']);
/** `x` and `y` are which way, and not where */
const AIMED = new Set<EvType>(['hurt', 'contact']);

// ---------- one player's telling ----------
const ON_THE_WAY = 0.3; // seconds that a box is seen to be on its way for
const REACH = 6; // metres: as far as anybody's hands get
const none = () => { const v = new Float64Array(HOP.cols.length); v[0] = -9 * 1200; return v; };

export class Veil implements Source {
  readonly sight: Sight;
  shoppers: Row[] = []; carts: Row[] = []; rides: Row[] = []; pieces: Row[] = []; projs: Row[] = []; drops: Row[] = [];
  fresh: Source['fresh'] = []; moves: Move[] = []; awake: number[] = []; events: readonly SimEvent[] = [];
  private from!: FromWorld;
  /** boxes that have changed hands and this player does not know it */
  private readonly late = new Set<number>();
  /** what has been built that is in sight, as of the last look, and each shelf: 0 not asked, 1 yes, 2 no */
  private readonly built: boolean[] = []; private readonly bays: Uint8Array;

  /** `sheet`: what they have been told so far */
  constructor(private readonly w: World, private readonly sheet: Sheet, private readonly nowhere: Nowhere, /** the contestant they play, or -1 */ private readonly me: number) { this.sight = new Sight(w); this.bays = new Uint8Array(w.map.bays.length); }

  get ran() { return this.from.ran; }
  get mode() { return this.from.mode; }
  get world() { return this.from.world; }
  get stands() { return this.from.stands; }
  get hazards() { return this.from.hazards; }
  get seg() { return this.from.seg; }
  get tokens() { return this.from.tokens; }
  get parts(): Plain[] { return this.from.parts; }

  /** The step that has just been read, for somebody who sees it from where `who` is. */
  over(from: FromWorld, who: number): this {
    this.from = from; const { w, sight, nowhere, sheet } = this;
    const looked = sight.look(who); if (looked) this.bays.fill(0);
    this.events = sight.all ? w.events : this.tellable(who); sight.pair();
    this.shoppers = from.shoppers.map((r, i) => (sight.person(i) ? r : nowhere.shoppers[i]));
    this.carts = from.carts.map((r, i) => (sight.cart(i) ? r : nowhere.carts[i]));
    this.rides = from.rides.map((r, i) => (sight.ride(i) ? r : nowhere.rides[i]));
    this.build(who, looked); this.fresh = from.fresh; this.boxes(looked);
    // what is in the air is told from when it comes into sight to when it comes down, and what has been dropped from then on
    this.projs = follow(sheet.projs, from.projs, (_, i) => { const p = w.projs[i]; return p.owner === who || sight.place(p.x, p.y); }, false);
    this.drops = follow(sheet.drops, from.drops, (_, i) => { const d = w.drops[i]; return (d.stand ?? -1) >= 0 || sight.place(d.x, d.y, 0, 1); }, true, v => sight.place(v[DROP.at('x')] / 4096, v[DROP.at('y')] / 4096, 0, 1));
    return this;
  }
  /** Everything there is, for somebody who has only just come in. (`from` has been read from the start) */
  start(from: FromWorld, who: number): this {
    this.over(from, who);
    // (a box that was not here when the store opened, and is out of sight: it is told about when it is seen)
    for (const x of this.late) if (x >= this.w.map.startStock.length) this.moves.push({ id: x, loc: Loc.Gone, ref: -1, hop: none(), loose: null });
    this.events = [];
    return this;
  }

  // ---------- what has been built ----------
  private build(who: number, looked: boolean) {
    const { w, sight, sheet, from } = this;
    this.pieces = from.pieces.map((r, i) => {
      const p = w.pieces[i], told = sheet.pieces[i] as Row | undefined;
      if (looked || this.built[i] === undefined) this.built[i] = p.owner === who || p.owner === this.me || !!p.show || sight.place(p.x, p.y, 0, 1);
      if (this.built[i]) return r;
      if (told) return told;
      const o = new Row(PIECE); for (const k of [P_ID, P_KIND, P_OWNER, P_BORN]) o.v[k] = r.v[k]; o.v[P_X] = o.v[P_Y] = FAR;
      return o;
    });
  }

  // ---------- boxes ----------
  /** This player knows what is there. */
  private knows(loc: Loc, ref: number, x: number, y: number): boolean {
    const { w, sight } = this;
    if (sight.all) return true;
    if (loc === Loc.Bay) { if (!this.bays[ref]) { const b = w.map.bays[ref]; this.bays[ref] = sight.place(b.x, b.y, 0, 1) ? 1 : 2; } return this.bays[ref] === 1; }
    if (loc === Loc.Tote) return sight.person(ref);
    if (loc === Loc.Cart) return sight.cart(ref);
    if (loc === Loc.Bin) return this.built[ref];
    return loc === Loc.Ground && sight.place(x, y, 0, 1);
  }
  /** they can see where it is, or where they had thought it was */
  private noticed(id: number): boolean {
    const it = this.w.items[id], x = this.sheet.boxes[id];
    return this.knows(it.loc, it.ref, it.x, it.y) || (!!x && this.knows(x.loc, x.ref, x.loose ? x.loose.v[L_X] / 4096 : 0, x.loose ? x.loose.v[L_Y] / 4096 : 0));
  }
  private boxes(looked: boolean) {
    const { w, from, late } = this, now = new Map<number, Move | null>();
    for (const m of from.moves) if (this.noticed(m.id)) { now.set(m.id, m); late.delete(m.id); } else late.add(m.id);
    if (looked && late.size) for (const id of [...late]) if (this.noticed(id)) { now.set(id, null); late.delete(id); }
    // Whatever is in one place is told in the order it was put there, and what this player does not know of went in before
    // what they see go in now
    const done = new Set<number[]>(); this.moves = [];
    const tell = (id: number) => { const m = now.get(id) ?? from.move(w.items[id]); if (!now.get(id) || w.time - w.items[id].moved > ON_THE_WAY) m.hop = none(); this.moves.push(m); };
    for (const id of now.keys()) {
      const it = w.items[id], all = w.container(it.loc, it.ref);
      if (!all) { tell(id); continue; }
      if (done.has(all)) continue;
      done.add(all); for (const o of all) if (now.has(o) || late.has(o)) { late.delete(o); tell(o); }
    }
    this.awake = late.size ? from.awake.filter(id => !late.has(id)) : from.awake;
  }
  /** (one that is not where they think it is has come to rest there, as far as they know) */
  loose(id: number): Float64Array {
    if (!this.late.has(id)) return this.from.loose(id);
    const v = this.sheet.boxes[id].loose!.v.slice(); v[0] = 1; for (const k of L_V) v[k] = 0; return v;
  }

  // ---------- what happens ----------
  private tellable(who: number): SimEvent[] {
    const { sight, me, w } = this, out: SimEvent[] = [], ours = (id: number | undefined) => id !== undefined && id >= 0 && (id === me || id === who);
    for (const e of w.events) {
      const carts = OF_CARTS.has(e.type), a = carts ? w.carts[e.a ?? -1]?.driver : e.a, b = WITH.has(e.type) ? e.b : undefined;
      // (whose cart it was, or whose bin)
      const own = e.type === 'retagDone' || e.type === 'snatch' || e.type === 'binTake' ? Number(e.k) : carts ? w.carts[e.a ?? -1]?.owner : undefined;
      const there = (id: number | undefined) => id !== undefined && id >= 0 && sight.person(id);
      if (SAID.has(e.type) || ours(a) || ours(b) || ours(own) || there(a) || there(b) || (e.x !== undefined && !AIMED.has(e.type) && sight.place(e.x, e.y ?? 0))) { this.meet(e, who, a); this.meet(e, who, b); out.push(e); continue; }
      const say = NEWS[e.type]; if (say === undefined) continue;
      const o: SimEvent = { type: e.type }; for (const k of say) if (k !== ' ' && (e as any)[k] !== undefined) (o as any)[k] = (e as any)[k];
      if (e.x !== undefined) { o.x = NOWHERE; o.y = NOWHERE; }
      if (e.you) o.you = e.you;
      out.push(o);
    }
    return out;
  }
  /** Something this player is told of whole has happened to somebody: whoever has done it to them, wherever they are, and
   *  whoever is at the very place it happened, are told about too. */
  private meet(e: SimEvent, who: number, id: number | undefined) {
    if (id === undefined || id < 0 || id === who) return;
    const s = this.w.shoppers[id]; if (!s) return;
    if ((e.b === who && WITH.has(e.type)) || (e.x !== undefined && !AIMED.has(e.type) && Math.hypot(e.x - s.x, (e.y ?? 0) - s.y) < REACH)) this.sight.meet(id);
  }
}

/** The rows of a list of things that come and go, for somebody who does not see all of them: those they have been told of in
 *  the order they were, and then what is new to them. `keep`: something they have been told of stays where they last saw it
 *  when it is out of sight, until they can see that it is not there (`look`: at where it was). */
function follow(told: Row[], all: Row[], seen: (r: Row, i: number) => boolean, keep: boolean, look?: (v: Float64Array) => boolean): Row[] {
  if (!all.length && !told.length) return all;
  const out: Row[] = [], had = new Set<number>();
  for (const t of told) {
    const i = all.findIndex(r => r.v[0] === t.v[0]);
    if (i >= 0 && (!keep || seen(all[i], i))) out.push(all[i]); else if (i < 0 ? keep && !look!(t.v) : true) out.push(t); else continue;
    had.add(t.v[0]);
  }
  all.forEach((r, i) => { if (!had.has(r.v[0]) && seen(r, i)) out.push(r); });
  return out;
}

// The one list of what a player's browser is told about a match: every field, how finely, and who may know it. The
// server's end and the browser's end are both this table (sheet.ts), so neither can send or expect anything that is not in
// it. tools/net-fields.mjs takes everything that is not listed here out of the simulation's types and checks that the
// game's screen still compiles, so a field that is read but never sent fails the build.
//
// Both ends hold each number as a whole number of small units, and both guess what it will be next: a clock will have run
// down by a step, somebody running will have moved on by their speed. Only a wrong guess is put right in a message. The
// guess is part of the format, so it has to come out the same on every machine: plain arithmetic, and turn.ts for angles.
import { T, TICK, ITEM_KINDS, type GadgetKind, type ItemKind, type PieceKind } from '../sim/defs';
import type { ActKind, AtkKind, Cart, Drop, Hazard, Item, Piece, Proj, Ride, SegKind, Segment, Shopper, ShopperState, Stand, TellKind, Token } from '../sim/state';
import type { ModeState } from '../sim/modes';
import type { World } from '../sim/world';
import { GUNK_G } from '../sim/shopper';
import { deptAt } from '../sim/map';
import { CART_DRIVER } from '../sim/cart';
import { NUM } from './bits';
import { atan2, cos, sin, wrap } from './turn';
import type { Sheet } from './sheet';

// ---------- how a field is held ----------
export const enum As { Number, Flag, One, Stamp }
/** Whole numbers of 1/`unit`. Put right in steps of `step` of them, and left alone while no more than `near` of them out. */
export interface Fine { unit: number; step: number; near: number; /** more than nought never passes for nought, or the other way about */ sure?: boolean }
const fine = (unit: number, step: number, near = step / 2): Fine => ({ unit, step, near });

/** a place in the store, right to 2 mm */
const PLACE = fine(4096, 16);
/** where something is built: the ramps of the big jump are not on the half-metre grid */
const SPOT = fine(4096, 1, 0);
/** metres a second, right to 1.6 cm a second */
const SPEED = fine(4096, 128);
/** worked out from two speeds, so it cannot be any righter than they are together */
const PACE = fine(4096, 128, 128);
/** a push on somebody, right to 3 cm a second */
const PUSH = fine(4096, 256);
/** which way something points, right to a quarter of a degree */
const TURN = fine(8192, 64);
/** which way somebody looks or runs, right to half a degree */
const LOOK = fine(8192, 128);
/** seconds, in twentieths of a step: exact for every length in the tuning table */
const CLOCK: Fine = { ...fine(1200, 1, 0), sure: true };
/** composure, right to half a hundredth */
const POINTS: Fine = { ...fine(1200, 12), sure: true };
/** how much something shakes, skids or steers: only ever looked at */
const LEAN = fine(1024, 32);
/** where a box hopped from: a fifth of a second of picture */
const ROUGH = fine(64, 1);
const COUNT = fine(1, 1, 0);
/** a step of the match on a clock */
export const STEP = 20;
/** Where everything is that a player may not know the place of (veil.ts): out past the car park, metres. Anything west of
 *  the second is that far out */
export const NOWHERE = -200, OUTSIDE = -100;
/** how Infinity is held */
export const NEVER = 2 ** 28;

/** What a column will be next. `v` is its row, new as far as the column before this one; `was` and `trend` are this column
 *  a step ago and what it last changed by. */
type Guess = (v: Float64Array, was: number, trend: number, sh: Sheet) => number;
export interface Col {
  /** the field, by the names it goes by: ['act', 't'] is act.t */
  readonly path: readonly string[];
  readonly as: As; readonly fine: Fine;
  /** what one of these can be, and in how many bits */
  readonly words: readonly string[] | null; readonly bits: number;
  readonly guess: Guess | null;
  /** only told while this other column is not nought */
  readonly when: number;
  /** a change no bigger than this is guessed to happen again */
  readonly trend: number;
  /** where its odds are kept, in the Memory of whoever is writing */
  ctx: number;
}
/** Contexts for one column: whether it is as guessed (by whether it was, the last two times), then what it is. */
const COL = 4 + NUM;
/** a row that was not there a step ago has odds of its own: this far on */
export const FRESH = COL;

/** 'x', or 'act.t' for a field of something that is not always there */
type Path<X> = { [K in keyof X & string]: NonNullable<X[K]> extends readonly unknown[] ? K | `${K}.${number}` : NonNullable<X[K]> extends number | string | boolean ? K : K | `${K}.${keyof NonNullable<X[K]> & string}` }[keyof X & string];
type Opt = { guess?: Guess; when?: string; trend?: number };

const down: Guess = (_, was, __, sh) => (was > 0 && sh.live ? was - STEP : was);
const up: Guess = (_, was) => (was > 0 ? was + STEP : was);
const always: Guess = (_, was) => was + STEP;

export class Fields<X> {
  readonly cols: Col[] = [];
  /** `quiet`: most rows of it are exactly as guessed, so that is the first thing said about each */
  constructor(readonly name: string, readonly quiet = true) {}
  /** where a column is, for guesses to read it by */
  at(name: string): number { const i = this.cols.findIndex(c => c.path.join('.') === name); if (i < 0) throw new Error(`no ${this.name}.${name} before here`); return i; }
  private add(name: string, as: As, f: Fine, words: readonly string[] | null, bits: number, o: Opt): this {
    const path = name.split('.'), of = path.length > 1 && this.cols.some(c => c.path.length === 1 && c.path[0] === path[0]) ? path[0] : '', when = o.when ?? of;
    this.cols.push({ path, as, fine: f, words, bits, guess: o.guess ?? null, when: when ? this.at(when) : -1, trend: o.trend ?? 0, ctx: -1 });
    return this;
  }
  num(name: Path<X>, f: Fine, o: Opt = {}) { return this.add(name, As.Number, f, null, 0, o); }
  flag(name: Path<X>, o: Opt = {}) { return this.add(name, As.Flag, COUNT, null, 0, o); }
  /** one of a list of words */
  one(name: Path<X>, words: Record<string, true>, o: Opt = {}) { const w = Object.keys(words); return this.add(name, As.One, COUNT, w, Math.ceil(Math.log2(w.length)), o); }
  /** a contestant, a cart or a car by number, or -1 for nobody */
  who(name: Path<X>, o: Opt = {}) { return this.add(name, As.One, COUNT, null, 6, o); }
  /** a moment on the match clock: most of them are "just now" */
  stamp(name: Path<X>, o: Opt = {}) { return this.add(name, As.Stamp, fine(1200, 1, 0), null, 0, o); }
  /** seconds that run down to nothing while the match is on */
  down(...names: Path<X>[]) { for (const n of names) this.num(n, CLOCK, { guess: down }); return this; }
  /** the odds of every column, twice over: for rows that were there before, and for new ones */
  place(from: number): number { for (const c of this.cols) { c.ctx = from; from += COL * 2; } return from; }
}

// ---------- words ----------
// (as records, so that the compiler minds if one is missing)
const words = <W extends string>(w: Record<W, true>) => w;
const PHASE = words<ModeState['phase']>({ intro: true, countdown: true, play: true, ended: true });
const STATE = words<ShopperState>({ foot: true, cart: true, ride: true, ko: true, out: true });
const ATK = words<AtkKind>({ '': true, shove: true, jab: true, haymaker: true, charge: true, tackle: true, bat: true, homer: true, noodle: true, balls: true, gunk: true, marbles: true });
const TELL = words<TellKind | ''>({ '': true, jab: true, tackle: true, bat: true, noodle: true, blaster: true });
const GADGET = words<GadgetKind>({ bat: true, blaster: true, balls: true, noodle: true, gunk: true, marbles: true });
const ACT = words<ActKind>({ sweep: true, retag: true, snatch: true, load: true, binload: true, bintake: true, rack: true, open: true, build: true, dismantle: true, cord: true });
const PIECES = words<PieceKind>({ wall: true, ramp: true, screen: true, bin: true });
const PROJS = words<Proj['kind']>({ dart: true, ball: true, gunk: true });
const HAZARDS = words<Hazard['kind']>({ gunk: true, marbles: true });
const SEGS = words<SegKind>({ golden: true, bounty: true, lights: true, cord: true, jump: true });
const SEGPHASE = words<Segment['phase']>({ warn: true, live: true, done: true });
const ITEMS = Object.fromEntries(ITEM_KINDS.map(k => [k, true])) as Record<ItemKind, true>;

// ---------- the match ----------
export const MODE = new Fields<ModeState>('ModeState')
  .one('phase', PHASE)
  .num('t', CLOCK, { guess: (v, was) => (v[0] === PLAY ? was : was + STEP) })
  .num('duration', CLOCK).flag('leaderCalled').flag('carpetOn').down('restockIn', 'nextClose')
  .flag('tut').num('tut.step', COUNT).num('tut.t', CLOCK, { guess: always }).flag('tut.done').num('tut.n', COUNT).num('tut.base', COUNT);
export const PLAY = 2;

export const WORLD = new Fields<World>('World');
for (let d = 0; d < 9; d++) WORLD.flag(`closed.${d}`).down(`warn.${d}`);
// (until the carpet is rolled out there is no end to it: NEVER)
WORLD.num('carpetR', PLACE, { trend: 4096 });

// ---------- everything that moves ----------
type Mover = { vx: number; vy: number; vz: number; x: number; y: number; z: number; speed: number };
/** where it is, from where it was and how fast it is going */
const moved = (f: Fields<Mover>, by: 'vx' | 'vy' | 'vz'): Guess => { const i = f.at(by); return (v, was) => was + v[i] * TICK; };
const pace = (f: Fields<Mover>): Guess => { const x = f.at('vx'), y = f.at('vy'); return v => Math.sqrt(v[x] * v[x] + v[y] * v[y]); };
/** what goes up comes down */
const falls = (g: number): Guess => { const per = g * TICK * 4096; return (_, was) => (was ? was - per : was); };

function wheels<X extends Cart | Ride>(f: Fields<X>) {
  const p = f as unknown as Fields<Cart>, m = f as unknown as Fields<Mover>;
  p.num('vx', SPEED).num('vy', SPEED);
  p.num('vz', SPEED, { guess: (v, was) => (was ? was - (v[p.at('fly')] > 0 ? T.launchGravity : T.gravity) * TICK * 4096 : was) });
  p.num('x', PLACE, { guess: moved(m, 'vx') }).num('y', PLACE, { guess: moved(m, 'vy') }).num('z', PLACE, { guess: moved(m, 'vz') });
  p.num('speed', PACE, { guess: pace(m) });
}
export const CART: Fields<Cart> = new Fields<Cart>('Cart')
  .who('driver').num('ramp', COUNT).num('fly', CLOCK, { guess: up }).down('trick').num('tricks', COUNT)
  .who('owner').who('thief').stamp('loose').flag('air').num('jx', PLACE).num('jy', PLACE).num('hops', COUNT).stamp('want')
  .num('yawRate', TURN, { trend: 2048 }).num('yaw', TURN, { guess: (v, was) => was + v[YAWRATE] * TICK })
  .num('steer', LEAN, { trend: 1024 }).num('rattle', LEAN).num('skid', LEAN);
const YAWRATE = CART.at('yawRate');
wheels(CART);
export const RIDE = new Fields<Ride>('Ride')
  .who('driver').num('ramp', COUNT).num('fly', CLOCK, { guess: up }).down('trick').num('tricks', COUNT).num('jx', PLACE).num('jy', PLACE).num('hops', COUNT).stamp('want').num('yaw', TURN, { trend: 2048 });
wheels(RIDE);

/** what a shopper on wheels has in common with the wheels */
const drives = (name: 'vx' | 'vy' | 'vz' | 'x' | 'y' | 'z' | 'yaw', foot: Guess): Guess => {
  const c = CART.at(name), r = RIDE.at(name), cy = CART.at('yaw'), arm = CART_DRIVER * 4096;
  const off = (yaw: number) => (name === 'x' ? cos(yaw / 8192) * arm : name === 'y' ? sin(yaw / 8192) * arm : 0);
  return (v, was, trend, sh) => {
    if (v[S_STATE] === 1) { const o = sh.carts[v[S_CART] - 1]; if (o) return name === 'vz' ? was : o.v[c] + off(o.v[cy]); }
    else if (v[S_STATE] === 2) { const o = sh.rides[v[S_RIDE] - 1]; if (o) return name === 'vz' ? was : o.v[r]; }
    return foot(v, was, trend, sh);
  };
};
const hold: Guess = (_, was) => was;
const FADE = 0.8751733190429475; // e^(-8/60): how a push wears off from one step to the next (stepShopper)
/** as turnToward: round to where they are aiming or running, no more than so much a step */
const towards = (was: number, to: number) => { const d = wrap((to - was) / 8192) * 8192, most = 14 * TICK * 8192; return d > most ? was + most : d < -most ? was - most : to; };

export const SHOPPER: Fields<Shopper> = new Fields<Shopper>('Shopper', false)
  .one('state', STATE).who('cartId').who('rideId')
  // (the room they are in is worked out before they move: from where they were)
  .num('dept', COUNT, { guess: (v, was) => (v[S_X] < OUTSIDE * 4096 ? was : deptAt(v[S_X] / 4096, v[S_Y] / 4096)) })
  .flag('gone').num('place', COUNT).num('outAt', COUNT).num('comp', POINTS, { trend: 240 })
  .flag('brace').flag('aiming').flag('hands').flag('gold').num('glow', COUNT).flag('cmd.attack' as 'brace')
  .one('atkKind', ATK).num('atkT', CLOCK, { guess: down }).num('atkCd', CLOCK, { guess: down }).num('fireCd', CLOCK, { guess: down })
  .num('combo', COUNT).down('comboT').num('charge', CLOCK, { guess: up })
  .down('tackleT', 'dodgeT').num('ddx', LEAN).num('ddy', LEAN)
  .down('downT', 'stun', 'gunkT', 'rattle', 'protect', 'vaultT', 'tauntT').num('tauntN', COUNT)
  .one('tellK', TELL).num('tellT', CLOCK, { guess: (_, was, __, sh) => (was && sh.live ? was - STEP : was) }).num('tellD', CLOCK).who('tellOn')
  .flag('gadget').one('gadget.kind', GADGET).num('gadget.ammo', COUNT).down('gadget.reload')
  .flag('act').one('act.kind', ACT).num('act.t', CLOCK, { guess: always }).num('act.dur', CLOCK).num('act.a', COUNT).num('act.x', PLACE).num('act.y', PLACE).num('act.rot', COUNT)
  .num('score', COUNT).num('sTote', COUNT).num('sCart', COUNT).num('sBin', COUNT).num('prize', COUNT)
  .num('stat.kos' as 'score', COUNT).num('stat.stolen' as 'score', COUNT).num('stat.falls' as 'score', COUNT).num('stat.built' as 'score', COUNT).num('stat.swept' as 'score', COUNT)
  // (what the awards on the results are given for)
  .num('stat.lost' as 'score', COUNT).num('stat.downs' as 'score', COUNT).num('stat.rams' as 'score', COUNT).num('stat.slips' as 'score', COUNT).num('stat.strikes' as 'score', COUNT).num('stat.taunts' as 'score', COUNT).num('stat.air' as 'score', PLACE);
const S_STATE = SHOPPER.at('state'), S_CART = SHOPPER.at('cartId'), S_RIDE = SHOPPER.at('rideId'), S_BRACE = SHOPPER.at('brace'), S_AIMING = SHOPPER.at('aiming'), S_CHARGE = SHOPPER.at('charge'), S_ATK = SHOPPER.at('atkT'), S_ACT = SHOPPER.at('act'), S_COMBO = SHOPPER.at('comboT'), S_FIRE = SHOPPER.at('fireCd');
{
  const m = SHOPPER as unknown as Fields<Mover>;
  SHOPPER.num('aimYaw', LOOK).num('kx', PUSH, { guess: (_, was) => was * FADE }).num('ky', PUSH, { guess: (_, was) => was * FADE })
    .num('vx', SPEED, { guess: drives('vx', hold) }).num('vy', SPEED, { guess: drives('vy', hold) }).num('vz', SPEED, { guess: drives('vz', falls(T.gravity)) });
  const kx = SHOPPER.at('kx'), ky = SHOPPER.at('ky'), vx = SHOPPER.at('vx'), vy = SHOPPER.at('vy');
  SHOPPER.num('x', PLACE, { guess: drives('x', (v, was) => was + (v[vx] + v[kx]) * TICK) }).num('y', PLACE, { guess: drives('y', (v, was) => was + (v[vy] + v[ky]) * TICK) }).num('z', PLACE, { guess: drives('z', moved(m, 'vz')) })
    .num('speed', PACE, { guess: pace(m) });
}
const S_X = SHOPPER.at('x'), S_Y = SHOPPER.at('y'), S_VX = SHOPPER.at('vx'), S_VY = SHOPPER.at('vy'), S_SPEED = SHOPPER.at('speed'), S_AIM = SHOPPER.at('aimYaw');
SHOPPER.num('moveYaw', fine(8192, 128, 192), { guess: drives('yaw', (v, was) => (v[S_SPEED] > 0.4 * 4096 && v[S_STATE] === 0 ? atan2(v[S_VY], v[S_VX]) * 8192 : was)) });
const S_RUN = SHOPPER.at('moveYaw');
SHOPPER.num('yaw', TURN, { guess: drives('yaw', (v, was) => (v[S_STATE] !== 0 ? was : v[S_BRACE] || v[S_AIMING] || v[S_ATK] > 0 || v[S_CHARGE] > 0 || v[S_ACT] || v[S_COMBO] > 0 || v[S_FIRE] > 0 ? towards(was, v[S_AIM]) : v[S_SPEED] > 0.4 * 4096 ? towards(was, v[S_RUN]) : was)) });

/** What only the player concerned is told: what they are pointing at, and what they are waiting for. */
export const OWN = new Fields<Shopper>('Shopper', false)
  .down('shoveCd', 'dodgeCd', 'boostCd', 'tackleCd', 'tauntCd', 'koT')
  .stamp('lastHurt').num('lostCart', COUNT).stamp('lostT').who('rival').flag('cmd.sprint' as 'brace')
  // (and what their next step depends on, so that their own browser can take it before the match has: src/client/net/ahead.ts)
  .down('noGrip', 'downImm', 'atkBuf', 'flyT').num('holdT', CLOCK, { guess: up }).num('pushT', CLOCK, { guess: up }).num('airT', PLACE)
  .num('braceT', CLOCK, { guess: (_, was) => (was > 0 ? was + STEP : Math.min(0, was + STEP)) })
  .flag('prevAttack').flag('prevDodge').flag('prevRelease').flag('prevTaunt')
  .flag('pressed').flag('consumed').num('pressT', CLOCK, { guess: up })
  .flag('preview').num('preview.item', COUNT).num('preview.rot', COUNT).num('preview.x', PLACE).num('preview.y', PLACE).flag('preview.ok');

// ---------- what lies about ----------
export const PIECE = new Fields<Piece>('Piece').num('id', COUNT).one('kind', PIECES).who('owner').num('x', SPOT).num('y', SPOT).num('rot', COUNT).flag('show').stamp('born').flag('alive');

const owner = (f: Fields<Proj>, name: 'x' | 'y') => { const o = f.at('owner'), at = SHOPPER.at(name); return (v: Float64Array, was: number, sh: Sheet) => (was || !sh.shoppers[v[o] - 1] ? was : sh.shoppers[v[o] - 1].v[at]); };
export const PROJ = new Fields<Proj>('Proj').num('id', COUNT).one('kind', PROJS).who('owner').num('vx', SPEED).num('vy', SPEED)
  .num('vz', SPEED, { guess: (v, was) => (was && v[1] ? was - (v[1] === 1 ? 9 : GUNK_G) * TICK * 4096 : was) }); // (a ball falls at 9: stepProjectiles)
{
  const m = PROJ as unknown as Fields<Mover>, x = owner(PROJ, 'x'), y = owner(PROJ, 'y'), vx = PROJ.at('vx'), vy = PROJ.at('vy');
  PROJ.num('x', PLACE, { guess: (v, was, _, sh) => x(v, was, sh) + v[vx] * TICK }).num('y', PLACE, { guess: (v, was, _, sh) => y(v, was, sh) + v[vy] * TICK }).num('z', PLACE, { guess: moved(m, 'vz') });
}
export const HAZARD = new Fields<Hazard>('Hazard').num('id', COUNT).one('kind', HAZARDS).num('x', PLACE).num('y', PLACE).num('r', PLACE).num('max', CLOCK).num('uses', COUNT).num('life', CLOCK, { guess: down });
export const DROP = new Fields<Drop>('Drop').num('id', COUNT).one('g.kind' as 'id', GADGET).num('g.ammo' as 'id', COUNT).num('stand', COUNT).num('x', PLACE).num('y', PLACE).flag('alive');
export const STAND = new Fields<Stand>('Stand').one('kind', GADGET).num('drop', COUNT);
/** a box on its way from one place to another */
export const HOP = new Fields<Item>('Item').stamp('moved').num('fx', ROUGH).num('fy', ROUGH).num('fz', ROUGH);
/** a box on the floor, or on its way there */
export const LOOSE = new Fields<Item>('Item').flag('rest').num('vx', SPEED).num('vy', SPEED).num('vz', SPEED, { guess: (v, was) => (v[0] ? 0 : was - T.gravity * TICK * 4096) }).num('yaw', TURN);
{ const m = LOOSE as unknown as Fields<Mover>; LOOSE.num('x', PLACE, { guess: moved(m, 'vx') }).num('y', PLACE, { guess: moved(m, 'vy') }).num('z', PLACE, { guess: moved(m, 'vz') }); }
/** a box, once and for all */
export const BOX = new Fields<Item>('Item').one('kind', ITEMS);

// ---------- the show ----------
export const SEGMENT = new Fields<Segment>('Segment').flag('over')
  .one('kind', SEGS).num('n', COUNT).one('phase', SEGPHASE).num('t', CLOCK, { guess: always }).num('len', CLOCK)
  .num('dept', COUNT).who('holder').num('pool', COUNT).num('pull', CLOCK, { trend: 80 }).num('won', COUNT).num('wonN', COUNT);
{
  const h = SEGMENT.at('holder'), by = (f: 'x' | 'y'): Guess => { const i = SHOPPER.at(f); return (v, was, _, sh) => sh.shoppers[v[h] - 1]?.v[i] ?? was; };
  SEGMENT.num('x', PLACE, { guess: by('x') }).num('y', PLACE, { guess: by('y') });
}
export const TOKEN = new Fields<Token>('Token').num('id', COUNT).flag('rest').num('x', PLACE, { trend: 4096 }).num('y', PLACE, { trend: 4096 }).num('z', PLACE, { trend: 4096 });

/** Every table that a match is told in, in the order they are told. */
export const PUBLIC = [MODE, WORLD, CART, RIDE, SHOPPER, PIECE, BOX, HOP, LOOSE, PROJ, HAZARD, STAND, DROP, SEGMENT, TOKEN] as const;
let room = 0;
for (const f of PUBLIC) room = f.place(room);
/** where the contexts of the public tables end */
export const PUBLIC_ROOM = room;
export const OWN_ROOM = OWN.place(0);

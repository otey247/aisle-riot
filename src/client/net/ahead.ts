// This player's own contestant, ahead of the news. What the server says has happened is a moment old when it gets here,
// and a contestant who only did as they were told a tenth of a second ago is one that wades. So this page takes their
// steps itself, with the simulation's own code, the moment the controls ask for them; and every time the server says how
// things stood after one of those commands, it starts again from there and takes the ones since over again. Almost always
// that comes to the same thing. When it does not, somebody else had a hand in it, and the picture is eased across.
//
// Moving, driving, dodging, guarding, what is being pointed at, a swing and whether it touches somebody are taken as read.
// What comes of that, what happens to anybody else, what changes hands and what is broken is for the match to say: here it happens to copies, and is dropped.
import { TICK } from '../../sim/defs';
import { World } from '../../sim/world';
import type { Cart, Cmd, EvType, Ride, Shopper, SimEvent } from '../../sim/state';
import { cleanCommand } from '../../sim/commands';
import { stepShopper } from '../../sim/shopper';
import { BLOWS } from '../../sim/distance';
import { CART_DRIVER, bumpCarts, rollCart, stepCart, stepRide } from '../../sim/cart';
import { interact, type Done } from '../../sim/interact';
import { deptAt } from '../../sim/map';
import { Rng, wrapAngle } from '../../sim/util';
import type { Led } from '../session';
import { As, CART, OWN, RIDE, SHOPPER, type Fields } from '../../net/table';

/** this many commands that nothing has been heard about, and it waits: a line that is dead is not walked away from */
const FAR = 60;
/** how long a difference takes to ease away, seconds (to a third of what it was): when the match has put this page right,
 *  and when it goes on ahead again (off the start line, back on their feet), which nobody need notice */
const EASE = 0.05, SET_OFF = 0.25;
/** and no faster than this, metres a second: somebody who was thought to be in the way and was not can make it a long way.
 *  Hit, they are wanted where the blow is, and quickly: a dodge that the match never saw is three metres of it */
const RUSH = 5, HIT = 25;
/** and further than this it is not eased but gone to: they are somewhere else altogether. (As they are when one step takes
 *  them further than the other) */
const APART = 5, JUMP = 2.5;
/** steps after the match has had a command by which it has said what came of it */
const LATE = 30;
/** and commands sooner that it may have come of there: a step the match took when it had run out of them is one more */
const EARLY = 6;

/** what is written over the contestant on the screen. (All of it is told: the next step that comes in puts it back) */
const BODY = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'kx', 'ky', 'yaw', 'aimYaw', 'speed', 'moveYaw', 'state', 'rideId', 'dept', 'brace', 'aiming', 'atkT', 'atkKind', 'atkCd', 'fireCd', 'combo', 'comboT', 'charge', 'tackleT', 'dodgeT', 'ddx', 'ddy',
  'downT', 'stun', 'vaultT', 'tauntT', 'tauntN', 'shoveCd', 'dodgeCd', 'boostCd', 'tackleCd', 'tauntCd', 'hands'] as const satisfies readonly (keyof Shopper)[];
/** (and these are things in themselves) */
const HELD = ['act', 'focus', 'verb', 'preview'] as const satisfies readonly (keyof Shopper)[];
const WHEELS = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'yaw', 'speed', 'driver', 'ramp', 'fly', 'jx', 'jy', 'trick', 'tricks'] as const satisfies readonly (keyof Ride)[];
const TROLLEY = [...WHEELS, 'yawRate', 'steer', 'rattle', 'skid', 'air'] as const satisfies readonly (keyof Cart)[];

/** what they do that is seen and heard at once, and not again when the match says so */
const THEIRS = new Set<EvType>(['contact', 'dodge', 'vault', 'land', 'jab', 'swing', 'chargeStart', 'tackle', 'tackleMiss', 'taunt', 'boost', 'grip', 'release', 'launch', 'trickGo', 'dart', 'reload', 'rideEnter', 'rideExit']);
/** and what their wheels do, which is told by where it was */
const ROLLING = new Set<EvType>(['cartJump', 'cartLand', 'cartCrash']);

const BLOW = new Set<string>(BLOWS);

/** The numbers that are told a little rounded, and by how much at the most. (`sure`: never so that what is more than nought
 *  is not) */
const rounding = (f: Fields<any>) => f.cols.filter(c => c.path.length === 1 && c.as === As.Number && c.fine.unit > 1).map(c => ({ k: c.path[0], sure: !!c.fine.sure, by: ((c.fine.sure ? c.fine.step : c.fine.near) + 0.5) / c.fine.unit + 1e-9 }));
const ROUND = { shoppers: [...rounding(SHOPPER), ...rounding(OWN)], carts: rounding(CART), rides: rounding(RIDE) };
type Kind = keyof typeof ROUND;
/** how one of them was after a command, as it was worked out here: to the last place */
interface Was { of: Kind; id: number; v: number[] }
const was = (g: World, of: Kind, id: number): Was => ({ of, id, v: ROUND[of].map(r => (g[of][id] as any)[r.k]) });

/** A command that the match has not had yet, and what was made of it here: how they were after it, and whether that was on
 *  the floor. */
interface Asked { n: number; c: Cmd; made: Was[]; down: boolean }

interface Pose { x: number; y: number; z: number; yaw: number }
const pose = (o: Pose): Pose => ({ x: o.x, y: o.y, z: o.z, yaw: o.yaw });
const between = (a: Pose, b: Pose, k: number): Pose => (Math.abs(b.x - a.x) + Math.abs(b.y - a.y) > JUMP ? pose(b) : { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, yaw: a.yaw + wrapAngle(b.yaw - a.yaw) * k });
/** nothing they press matters to somebody on their back, in the air, or sent flying off a cart at more than this, metres a
 *  second (what is left of a slap or a shove is less, and they go on ahead through that) */
const HURLED = 5.5;
/** out by this much is worth a note, metres (net/talk.ts, Report) */
const APART_AT = 0.1;
const helpless = (s: Shopper) => s.downT > 0 || s.flyT > 0 || Math.hypot(s.kx, s.ky) > HURLED;
const playing = (s: Shopper) => s.state === 'foot' || s.state === 'cart' || s.state === 'ride';

/** One thing that is drawn from here: by this page's steps while it is ahead, by the match's when it is not. */
class Body {
  /** the last two steps of each */
  mine: [Pose, Pose]; told: [Pose, Pose]; ahead = false;
  /** how far from there it is drawn, which wears off */
  private readonly off: Pose = { x: 0, y: 0, z: 0, yaw: 0 }; private wear = EASE;
  constructor(readonly of: Kind, readonly id: number, o: Pose) { this.mine = [pose(o), pose(o)]; this.told = [pose(o), pose(o)]; }
  /** where it is, so far on the way to the next command and to the next step of the match */
  at(beat: number, part: number): Pose { return this.ahead ? between(...this.mine, beat) : between(...this.told, part); }
  /** it is worked out to be somewhere else than it was a moment ago: `from` is where that was */
  moved(from: Pose, to: Pose, wear = EASE, rush = RUSH) {
    const o = this.off, far = Math.hypot(o.x + from.x - to.x, o.y + from.y - to.y); if (Math.hypot(from.x - to.x, from.y - to.y) > 0.02) this.wear = Math.max(wear, Math.min(0.5, far / rush));
    o.x += from.x - to.x; o.y += from.y - to.y; o.z += from.z - to.z; o.yaw = wrapAngle(o.yaw + from.yaw - to.yaw);
    if (Math.hypot(o.x, o.y) > APART) o.x = o.y = o.z = o.yaw = 0;
  }
  ease(dt: number) { const k = Math.exp(-dt / this.wear), o = this.off; o.x *= k; o.y *= k; o.z *= k; o.yaw *= k; }
  /** as good as in place */
  get home() { const o = this.off; return Math.abs(o.x) + Math.abs(o.y) + Math.abs(o.z) + Math.abs(o.yaw) < 0.002; }
  drawn(beat: number, part: number): Led { const p = this.at(beat, part), o = this.off; return { of: this.of, id: this.id, x: p.x + o.x, y: p.y + o.y, z: p.z + o.z, yaw: p.yaw + o.yaw }; }
}

export class Ahead {
  /** the match as far as the next few steps of one contestant go: the one on the screen, with copies in it of everything
   *  they could run into */
  private readonly g: World;
  /** what the controls have asked for that the match had not had when last heard from, and what was made of it here */
  private readonly asked: Asked[] = [];
  /** what has been seen and heard of it already, and which command it came of */
  private readonly done: { type: EvType; n: number; b: number; x: number; y: number }[] = [];
  /** they were on the floor, or on their way there, at the last step heard of, as far as had been worked out */
  private down = false;
  /** For the record: times they turned out to be more than 10 cm from where they had been shown, by nobody else's doing,
   *  and the furthest, metres */
  jumps = 0; far = 0;
  private on = false; private readonly body: Body; private wheels: Body | null = null;
  private readonly ready: Done[] = [];
  private readonly spare: Pick<World, 'rng' | 'events' | 'transfers' | 'log' | 'stands'>;

  constructor(private readonly w: World, readonly me: number) {
    // (a World of its own that shares what it does not copy. Hung from the other as its prototype it would do as well, but
    // for the engine: it takes a prototype to be something that never changes, and starts over every time one does)
    const g = this.g = Object.assign(Object.create(World.prototype) as World, w), nothing = () => {};
    this.spare = { rng: new Rng(1), events: [], transfers: [], log: [], stands: [] };
    // nothing leaves a hand, a shelf or a cart here, and nothing is built or broken
    g.moveItem = g.toGround = g.dropGadget = g.removePiece = g.endHazard = nothing;
    // (but what is gone through is not in the way again)
    g.damagePiece = (p, n) => { if (n >= 999) { g.pieces = g.pieces.slice(); g.pieces[p.id] = { ...p, alive: false }; } };
    g.spawnProj = (kind, owner, x, y, z, vx, vy, vz) => ({ id: -1, kind, owner, x, y, z, vx, vy, vz, life: 0, dead: true });
    // (they are carried on to where they will be by then, to be run into; but a blow is thrown at where they are seen to be)
    g.saw = (_, t) => w.shoppers[t.id];
    g.addHazard = (kind, owner, x, y) => ({ id: -1, kind, owner, x, y, r: 0, life: 0, max: 0, uses: 0, dead: true });
    this.body = new Body('shoppers', me, w.shoppers[me]);
  }
  /** their contestant, as this page has them */
  get s(): Shopper { return this.on ? this.g.shoppers[this.me] : this.w.shoppers[this.me]; }
  /** they are being drawn ahead of the match */
  get ahead() { return this.body.ahead; }

  // ---------- a command ----------
  /** The controls have asked for something: command `n`. What comes of it that is to be seen and heard now. */
  ask(n: number, c: Cmd, part: number): SimEvent[] {
    this.asked.push({ n, c, made: [], down: false }); if (this.asked.length > FAR * 2) this.asked.shift();
    if (!this.on || this.asked.length > FAR) return [];
    this.take(this.asked[this.asked.length - 1]); this.drive(0, part);
    if (!this.ahead) return [];
    this.show();
    const said: SimEvent[] = [];
    for (const e of this.g.events) {
      // (they have hit somebody, or would have if it were theirs to say. By the rules of the match, where they are seen to be)
      if (e.type === 'hurt' && e.a === this.me && BLOW.has(e.k!)) said.push({ ...e, type: 'contact', n: this.s.combo });
      else if (THEIRS.has(e.type) ? e.a === this.me : ROLLING.has(e.type)) said.push(e);
    }
    for (const { type, b = -1, x = 0, y = 0 } of said) this.done.push({ type, n, b, x, y });
    return said;
  }

  // ---------- news ----------
  /**
   * The match has moved on a step, and the World on the screen says exactly what it said. `used` is the last command it had
   * had by then, and `beat` how far this page is on its way to the next. Writes this page's own contestant over the World,
   * and returns what is left to be seen and heard of the step.
   */
  hear(used: number, beat: number): SimEvent[] {
    const { w, me, body } = this, s = w.shoppers[me], events = this.fresh(w.events, used);
    let last: Asked | null = null; while (this.asked.length && this.asked[0].n <= used) { last = this.asked.shift()!; this.down = last.down; }
    const had = this.on ? this.s : null, from = this.bodies.map(b => ({ b, at: b.at(beat, 1) }));
    for (const b of this.bodies) { b.told = [b.told[1], pose(w[b.of][b.id])]; b.mine = b.told; }
    this.on = w.ms.phase === 'play' && playing(s) && !s.gone;
    if (this.on) { this.again(had, last); const n = Math.min(this.asked.length, FAR); for (let i = 0; i < n; i++) this.take(this.asked[i], i < n - 1); }
    // Somebody has put them on the floor: from here to when they are up again they are shown with everybody else, where and
    // when the match has them, or whoever did it would be seen to swing at nobody. (Going down by their own doing is not news)
    const were = body.ahead;
    if (!this.on) body.ahead = false;
    else if (were ? helpless(s) && !this.down : !helpless(this.s)) body.ahead = !were;
    this.down = helpless(s);
    if (were && body.ahead && !helpless(s) && s.impactImm <= 0 && Math.hypot(s.kx, s.ky) < 0.5) { const at = from[0].at, to = body.at(beat, 0), d = Math.hypot(at.x - to.x, at.y - to.y); if (d > APART_AT) { this.jumps++; this.far = Math.max(this.far, d); } }
    for (const { b, at } of from) { if (b !== body) b.ahead = body.ahead; b.moved(at, b.at(beat, 0), body.ahead && !were ? SET_OFF : EASE, body.ahead ? RUSH : HIT); }
    this.drive(beat, 0);
    if (body.ahead) this.show(); else this.done.length = 0;
    return events;
  }

  /** What the match says happened, but for what has been seen already. */
  private fresh(events: SimEvent[], used: number): SimEvent[] {
    const { done, me } = this;
    if (!done.length) return events;
    const left = events.filter(e => {
      const theirs = THEIRS.has(e.type) && e.a === me; if (!theirs && !ROLLING.has(e.type)) return true;
      const i = done.findIndex(d => d.type === e.type && d.n <= used + EARLY && (theirs ? e.type !== 'contact' || d.b === e.b : Math.hypot(d.x - e.x!, d.y - e.y!) < 3));
      if (i < 0) return true;
      done.splice(i, 1); return false;
    });
    while (done.length && done[0].n < used - LATE) done.shift();
    return left;
  }

  // ---------- the copy ----------
  /** Everything as it is on the screen now, copied so that it can be run into. */
  private again(had: Shopper | null, last: Asked | null) {
    const { g, w, me } = this, seg = w.ms.seg, carts = had ? g.carts : null;
    Object.assign(g, w, this.spare); g.events.length = g.transfers.length = g.log.length = 0;
    g.ms = { ...w.ms, seg: seg && { ...seg, tokens: [], jump: undefined } };
    g.shoppers = w.shoppers.map(o => ({ ...o, stat: { ...o.stat }, heat: o.heat.slice(), flown: o.flown.slice(), tote: o.tote.slice(), gadget: o.gadget && { ...o.gadget }, act: o.act && { ...o.act }, preview: o.preview && { ...o.preview } }));
    g.carts = w.carts.map(c => ({ ...c })); g.rides = w.rides.map(r => ({ ...r })); g.drops = w.drops.map(d => ({ ...d, g: { ...d.g } }));
    // what nobody is told, from how it was worked out here
    const s = g.shoppers[me]; s.cmd = { ...s.cmd, actions: [] };
    const a = s.act; if (a) { const b = had?.act, same = !!b && b.kind === a.kind && b.a === a.a; a.sx = same ? b.sx : s.x; a.sy = same ? b.sy : s.y; a.seq = same ? b.seq : 0; }
    if (carts) for (const c of g.carts) if (carts[c.id]) c.lastHit = carts[c.id].lastHit;
    // What is told is a little rounded, and a few steps on that is a centimetre, or a dodge that is over a step too soon.
    // Whatever is as it was worked out here, but for the rounding, goes on from what was worked out
    for (const { of, id, v } of last?.made ?? []) {
      const o = g[of][id] as any;
      if (o) ROUND[of].forEach((r, i) => { const x = o[r.k]; if (Math.abs(x - v[i]) <= r.by && (!r.sure || x > 0 === v[i] > 0)) o[r.k] = v[i]; });
    }
  }

  /** Take the step that a command asks for, and keep what came of it. */
  private take(a: Asked, passing = false) {
    const { g, bodies } = this;
    for (const b of bodies) b.mine = [b.mine[1], b.mine[1]];
    this.step(a.c, passing);
    for (const b of bodies) b.mine = [b.mine[0], pose(g[b.of][b.id])];
    const s = g.shoppers[this.me]; a.down = helpless(s); a.made = [was(g, 'shoppers', this.me)];
    if (s.state === 'cart') a.made.push(was(g, 'carts', s.cartId)); else if (s.state === 'ride') a.made.push(was(g, 'rides', s.rideId));
  }
  /** One step of theirs, in the order the match takes it. `passing`: it is on the way to another, and what they would be
   *  pointing at in it is nobody's business unless they are doing something about it. */
  private step(cmd: Cmd, passing: boolean) {
    const { g, ready } = this, s = g.shoppers[this.me];
    g.events = []; g.tick++; g.time += TICK;
    if (!playing(s)) return;
    this.others(0, this.me);
    cleanCommand(g, cmd, s.cmd);
    s.dept = deptAt(s.x, s.y);
    // being run down is not something to be worked out from where people were
    s.impactImm = 1;
    if (s.state === 'cart') { g.carts[s.cartId].spillProt = 1; stepCart(g, s); } else stepShopper(g, s);
    this.others(this.me + 1, g.shoppers.length);
    const said = g.events; g.events = [];
    const mine = s.state === 'cart' ? g.carts[s.cartId] : null, left = this.wheels?.of === 'carts' && !mine ? g.carts[this.wheels.id] : null;
    for (const c of g.carts) if (c !== left && c.driver < 0 && Math.abs(c.x - s.x) < 3 && Math.abs(c.y - s.y) < 3) rollCart(g, c);
    g.events = said;
    if (left && left.driver < 0) rollCart(g, left);
    if (mine) for (const c of g.carts) if (c !== mine) { if (c.id < mine.id) bumpCarts(g, c, mine); else bumpCarts(g, mine, c); }
    for (const r of g.rides) if (r.driver === this.me || (r.driver < 0 && this.wheels?.of === 'rides' && this.wheels.id === r.id)) stepRide(g, r);
    if (s.state === 'foot' && s.downT <= 0 && s.z <= 0.6 && s.protect <= 0 && g.hazards.length && g.hazardAt(s.x, s.y, 'gunk')) s.gunkT = Math.max(s.gunkT, 0.3);
    if (passing && !cmd.interact && !cmd.dismantle && !cmd.actions.length && !s.pressed && !s.act && !s.preview) return;
    ready.length = 0; interact(g, s, ready);
    // (finished as far as they know: the match says what came of it)
    if (ready.length && s.act) s.act.t = Math.min(s.act.t, s.act.dur);
  }

  /** Everybody else from one number to another goes on as they were going. By the time the match has this command they will
   *  not be where the screen has them, and it is where they are by then that they are run into. */
  private others(from: number, to: number) {
    const { g } = this;
    for (let i = from; i < to; i++) {
      const o = g.shoppers[i], c = o.state === 'cart' ? g.carts[o.cartId] : null;
      if (c) { c.yaw += c.yawRate * TICK; c.x += c.vx * TICK; c.y += c.vy * TICK; o.x = c.x + Math.cos(c.yaw) * CART_DRIVER; o.y = c.y + Math.sin(c.yaw) * CART_DRIVER; }
      else if (o.state === 'foot') { o.x += (o.vx + o.kx) * TICK; o.y += (o.vy + o.ky) * TICK; }
    }
  }

  // ---------- the picture ----------
  private get bodies(): Body[] { return this.wheels ? [this.body, this.wheels] : [this.body]; }
  /** Which wheels are theirs to draw: what they are on, or were until they let go of it, while it rolls. */
  private drive(beat: number, part: number) {
    const { g, w, s, body } = this, b = this.wheels, of = !this.on ? null : s.state === 'cart' ? 'carts' : s.state === 'ride' ? 'rides' : null, id = of === 'carts' ? s.cartId : s.rideId;
    if (of && (!b || b.of !== of || b.id !== id)) {
      const n = this.wheels = new Body(of, id, w[of][id]), at = n.at(beat, part);
      n.mine = [pose(g[of][id]), pose(g[of][id])]; n.ahead = body.ahead; n.moved(at, n.at(beat, part));
    } else if (b && !of) {
      const o = w[b.of as 'carts' | 'rides'][b.id];
      if (b.ahead && ((o.driver >= 0 && o.driver !== this.me) || Math.hypot(o.vx, o.vy) < 0.05)) { const at = b.at(beat, part); b.ahead = false; b.moved(at, b.at(beat, part)); }
      if (!b.ahead && b.home) this.wheels = null;
    }
  }
  /** Write what this page has worked out over the match on the screen. */
  private show() {
    const { s, w, g, wheels } = this, to = w.shoppers[this.me], put = (o: any, from: any, keys: readonly string[]) => { for (const k of keys) o[k] = from[k]; };
    put(to, s, BODY); to.cmd.attack = s.cmd.attack; to.cmd.sprint = s.cmd.sprint;
    for (const k of HELD) (to as any)[k] = s[k] && { ...s[k] };
    if (s.gadget && to.gadget?.kind === s.gadget.kind) { to.gadget.ammo = s.gadget.ammo; to.gadget.reload = s.gadget.reload; }
    if (wheels?.ahead) put(w[wheels.of][wheels.id], g[wheels.of][wheels.id], wheels.of === 'carts' ? TROLLEY : WHEELS);
  }
  /** Where to draw them, `dt` seconds on: `beat` is how far it is to the next command, and `part` to the next step of the
   *  match, 0..1. */
  led(beat: number, part: number, dt: number): Led[] {
    for (const b of this.bodies) b.ease(dt);
    return this.bodies.filter(b => b.ahead || !b.home).map(b => b.drawn(beat, part));
  }
}

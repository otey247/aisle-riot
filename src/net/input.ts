// What a player's controls ask for, on its way to the match. A command for every step, two to a message, each with a
// number. The browser's end is an Outbox and the server's an Inbox, which hands the match exactly one command a step
// however unevenly they come in. What is in a command is still nobody's word for anything: giveCommand cleans it.
import type { Cmd, WheelAction } from '../sim/state';
import { emptyCmd } from '../sim/state';
import { MAX_ACTIONS, letGo } from '../sim/commands';
import type { Distant } from '../sim/distance';
import { BadMessage, Memory, NUM, Reader, Writer, num, pick, type Bits } from './bits';
import { INPUT } from './frame';

/** steps of commands to a message */
export const PER_INPUT = 2;
/** a stick is told in this many parts, an angle in these to the radian, a place in these to the metre */
const STICK = 256, TURN = 8192, SPOT = 256, FAR = 1e5;

const HELD = ['sprint', 'interact', 'attack', 'brace', 'dodge', 'release', 'dismantle', 'taunt'] as const;
const PARTS = [['mx', STICK], ['my', STICK], ['throttle', STICK], ['steer', STICK], ['aimYaw', TURN], ['aimX', SPOT], ['aimY', SPOT], ['buildX', SPOT], ['buildY', SPOT]] as const;
const MENU: Record<WheelAction['a'], true> = { open: true, build: true, drop: true, toCart: true, toTote: true, dropGadget: true, reload: true, rot: true, cancel: true, hands: true };
const CHOICES = Object.keys(MENU) as WheelAction['a'][];

const COL = 2 + NUM, C_PART = 0, C_HELD = C_PART + PARTS.length * COL, C_ACT = C_HELD + HELD.length * 2, C_PICK = C_ACT + 1, C_ITEM = C_PICK + 16, C_HANDS = C_ITEM + NUM, C_SAME = C_HANDS + 4, C_COUNT = C_SAME + 1, C_FIRST = C_COUNT + 4, C_SEEN = C_FIRST + NUM, C_WATCH = C_SEEN + NUM, SIZE = C_WATCH + NUM;

/** (a control that is not a number is not being touched. An angle keeps its turns: which way is up to whoever aims by it) */
const whole = (x: number, unit: number) => { const most = unit === SPOT ? FAR : unit === TURN ? 100 : 1; return Math.round(Math.max(-most, Math.min(most, x === x ? x : 0)) * unit); };
/** A command as it comes out at the other end, for whoever wants to know what will be done about it. */
export function rounded(c: Cmd): Cmd { const o = { ...c, actions: c.actions.slice(0, MAX_ACTIONS), target: null }; for (const [k, unit] of PARTS) o[k] = whole(c[k], unit) / unit; return o; }

/** The last command, as it was sent: whole numbers, to say the next one by. */
class Last { readonly v = new Float64Array(PARTS.length); readonly turn = new Uint8Array(PARTS.length); readonly held = new Uint8Array(HELD.length); first = 0; seen = 0; watch = -1; }

function command(b: Bits, last: Last, c: Cmd): Cmd {
  for (let i = 0; i < PARTS.length; i++) {
    const [k, unit] = PARTS[i], d = num2(b, C_PART + i * COL, last.turn[i], b.writing ? whole(c[k], unit) - last.v[i] : 0);
    last.turn[i] = d ? 1 : 0; last.v[i] += d; c[k] = last.v[i] / unit;
  }
  for (let i = 0; i < HELD.length; i++) { const on = b.bit(C_HELD + i * 2 + last.held[i], c[HELD[i]] === true); last.held[i] = +on; c[HELD[i]] = on; }
  const list = c.actions.slice(0, MAX_ACTIONS); c.actions = [];
  for (let i = 0; b.bit(C_ACT, i < list.length); i++) {
    if (i >= MAX_ACTIONS) throw new BadMessage('too many choices');
    const o = list[i] as { a: WheelAction['a']; item?: number; v?: boolean } | undefined, a = CHOICES[pick(b, C_PICK, 4, o ? CHOICES.indexOf(o.a) : 0)];
    if (!a) throw new BadMessage('no such choice');
    if (a === 'hands') { const set = b.bit(C_HANDS, o?.v !== undefined), v = set && b.bit(C_HANDS + 1, o?.v === true); c.actions.push(set ? { a, v } : { a }); }
    else if (a === 'dropGadget' || a === 'reload' || a === 'rot' || a === 'cancel') c.actions.push({ a });
    else c.actions.push({ a, item: num(b, C_ITEM, o?.item ?? 0) });
  }
  c.target = null;
  return c;
}
/** a change, by whether there was one last time as well */
const num2 = (b: Bits, at: number, had: number, v: number) => (b.bit(at + had, v !== 0) ? (num(b, at + 2, v) || 0) : 0);

/** What goes with the commands: the last step of the match that has reached the screen, and whom they are watching. */
export interface Report { seen: number; watch: number }
const NOTHING: Report = { seen: 0, watch: -1 };

function message(b: Bits, last: Last, first: number, list: Cmd[], r: Report): { first: number; list: Cmd[]; seen: number; watch: number } {
  const n = pick(b, C_COUNT, 2, list.length);
  if (n > PER_INPUT) throw new BadMessage('too many commands');
  last.first += num(b, C_FIRST, first - last.first); last.seen += num(b, C_SEEN, r.seen - last.seen); last.watch += num(b, C_WATCH, r.watch - last.watch);
  const out = { first: last.first, list: [] as Cmd[], seen: last.seen, watch: last.watch };
  for (let i = 0; i < n; i++) out.list.push(command(b, last, b.writing ? list[i] : emptyCmd()));
  last.first += n; last.seen += n;
  return out;
}

/** The browser's end. */
export class Outbox {
  private readonly pen = new Writer(new Memory(SIZE)); private readonly last = new Last();
  private list: Cmd[] = []; private quiet = 0;
  /** the number of the last command made */
  made = 0;
  /** `run`: which match they are for (frame.ts) */
  constructor(private readonly run = 0) {}

  /** One step's command (null: nobody is at the controls). Every second step there is a message to send. */
  add(cmd: Cmd | null, r: Report): Uint8Array | null {
    if (cmd) { this.made++; this.list.push({ ...cmd, actions: cmd.actions.slice() }); }
    if (++this.quiet < PER_INPUT) return null;
    this.quiet = 0;
    message(this.pen, this.last, this.made - this.list.length + 1, this.list, r); this.list = [];
    const body = this.pen.done(), m = new Uint8Array(body.length + 1);
    m[0] = INPUT | (this.run << 4); m.set(body, 1);
    return m;
  }
}

/** how long a contestant goes on doing what they were doing when nothing comes in */
const COAST = 6;
/** a second's worth. When more than that has come in at once, what is older than a second is too late to be meant */
const MOST = 60;
/** this many steps in a row with a command to spare, and it is caught up with; half as many for each one more than that.
 *  When it turns out to have been too soon, and they run out again, it is twice as many the next time, up to the second of
 *  these: every step that is made up or left out is one that the player's own screen did not see coming, and everything
 *  that was on its way is then a step out (src/client/net/ahead.ts) */
const SPARE = 240, PATIENT = 960;

/** Somebody is at the controls. (Looking about is not enough: a mouse is moved by a cat, and a stick drifts) */
const asks = (c: Cmd) => Math.hypot(c.mx, c.my) > 0.2 || Math.abs(c.throttle) > 0.2 || Math.abs(c.steer) > 0.2 || c.actions.length > 0 || HELD.some(k => c[k]);

/** What is pressed rather than held on to. Somebody whose commands stopped with one of these down has had what they
 *  pressed it for: it is not pressed for them again when the commands come back. */
const PRESSES = ['attack', 'dodge', 'release', 'dismantle', 'taunt'] as const;

/** A command, its number, and the last step of the match that was on the screen when it was made. */
interface Sent { n: number; c: Cmd; seen: number }

/** The server's end, for one connection. */
export class Inbox implements Distant {
  private readonly pen = new Reader(new Memory(SIZE)); private readonly last = new Last();
  private readonly waiting: Sent[] = [];
  private now = emptyCmd(); private readonly spent = new Set<typeof PRESSES[number]>(); private dry = 0; private spare = 0; private least = 0;
  private patience = SPARE; private since = 0;
  /** the numbers of the last command that has come in, and the last one the match has had */
  got = 0; used = 0;
  /** what was on their screen when they asked for what the match is doing for them now */
  seen = 0; watch = -1;
  /** How far back their screen may be said to have been when something of theirs comes in, steps. Whoever is a stranger is
   *  not believed beyond what their connection accounts for (Room) */
  most = Infinity;
  /** by how many steps their commands have said more than that, altogether */
  doubted = 0;
  /** Steps in a row that they have asked for nothing at all */
  idle = 0;
  constructor(private readonly run = 0) {}

  /** A message has come in, during step `at` of the match. Throws BadMessage when it is not one of ours. */
  hear(m: Uint8Array, at = 0) {
    if ((m[0] & 3) !== INPUT) throw new BadMessage('not commands');
    if (m[0] >> 4 !== this.run) return; // (the last few for the match before this one)
    const { first, list, seen, watch } = message(this.pen.open(m.subarray(1)), this.last, 0, [], NOTHING);
    this.watch = watch;
    list.forEach((c, i) => {
      const n = first + i;
      if (n <= this.got || !(n < this.got + 2 ** 20)) return; // (a repeat, or nonsense)
      this.got = n;
      const said = seen - (list.length - 1 - i), least = at - this.most; if (said < least) this.doubted += least - said;
      this.waiting.push({ n, c, seen: Math.max(said, least) }); if (this.waiting.length > MOST) this.waiting.shift();
    });
  }

  /** (what has come in and has not been used: distance.ts) */
  get coming(): readonly Sent[] { return this.waiting; }

  /** The command for the next step, to be given to the match. Null when there has never been one. */
  next(): Cmd | null { const c = this.take(); this.idle = c && asks(c) ? 0 : this.idle + 1; return c; }
  private take(): Cmd | null {
    const q = this.waiting, had = q.shift();
    this.since++;
    if (!had) {
      this.spare = 0;
      if (!this.used) return null;
      // nothing has come in: they carry on as they were for a moment and then stand still. A choice is only made once
      this.now.actions = []; this.seen++;
      if (!this.dry && this.since < this.patience * 2) this.patience = Math.min(PATIENT, this.patience * 2);
      if (++this.dry > COAST) { for (const k of PRESSES) if (this.now[k]) this.spent.add(k); letGo({ cmd: this.now }); }
      return this.now;
    }
    this.dry = 0; this.now = had.c; this.used = had.n; this.seen = had.seen;
    // after a hitch they come in a heap, and playing them one a step would leave the contestant that far behind the
    // controls for good. So when there have been some to spare for a while, two go into one step: no press is lost
    this.least = this.spare ? Math.min(this.least, q.length) : q.length;
    if (q.length > PER_INPUT + 12 || (++this.spare >= this.patience >> Math.max(0, this.least - PER_INPUT) && this.least >= PER_INPUT)) { this.merge(q.shift()!); this.spare = this.since = 0; }
    else if (this.spare >= this.patience) this.spare = 0;
    for (const k of this.spent) if (this.now[k]) this.now[k] = false; else this.spent.delete(k);
    return this.now;
  }
  private merge({ n, c, seen }: Sent) {
    const was = this.now;
    if (was.actions.length + c.actions.length > MAX_ACTIONS) { this.waiting.unshift({ n, c, seen }); return; }
    for (const k of HELD) c[k] ||= was[k];
    c.actions = [...was.actions, ...c.actions];
    this.now = c; this.used = n; this.seen = seen;
  }
}

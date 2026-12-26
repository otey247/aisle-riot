// Keeps a room going: opens its door to WebSockets, calls it when it has asked to be called, and has it written down often
// enough that little is lost when the server falls over. The same for every kind of server (node.ts, cloudflare.ts), which
// only have to find the right room, hand over the socket, and know where to write.
import { WHY, type Why } from '../net/talk';
import { SAYS, type Vacancy } from './lobby';
import { LONGEST, type Caller, type KeptRoom, type Room } from './room';

/** As much of a WebSocket as a server's end needs, whoever made it. Its messages have to come as ArrayBuffers. */
export interface Socket {
  send(m: Uint8Array | string): void; close(code?: number, reason?: string): void;
  addEventListener(type: 'message' | 'close' | 'error', f: (e: any) => void): void;
}

/** a match is written down this often, milliseconds, and anything else that changes in a room this soon after it has */
const EVERY = 5000, SOON = 500;

export interface Keeping {
  /** The room has nobody in it, and will not need calling before `closes`. True: the server will see to that by itself, and
   *  nothing is to be left ticking. */
  quiet?(closes: number): boolean;
  /** there is no such room any more */
  closed?(): void;
  /** Write this down, before returning: it is the room itself, and moves on with it. */
  save?(k: KeptRoom): void;
  /** What a room for anybody has for whoever comes along, whenever that is not what it was. (null: nothing any more) */
  vacant?(v: Vacancy | null): void;
}

/** Not let in, and told why. (A page cannot see why it was refused, so it is let in to be told) */
export function turnAway(s: Socket, why: Why) { try { s.send(JSON.stringify({ t: 'bye', why, say: WHY[why] })); s.close(1000); } catch { /* they have gone */ } }
/** Somebody calls from where too many wrong codes have come from (limits.ts). Only whoever has a place in the room already
 *  is let into it. Everybody else hears the same, at the same moment, whatever they say or do not say, and whether or not
 *  there is such a room: or they could go on trying codes, and see which of them is answered differently. */
export function barred(s: Socket, room: Keeper | undefined, from = '') {
  let over = false; const late = setTimeout(() => { if (!over) { over = true; turnAway(s, 'tries'); } }, 5000);
  s.addEventListener('message', e => {
    if (over) return; over = true; clearTimeout(late);
    if (room && typeof e.data === 'string' && e.data.length <= LONGEST && room.room.knows(e.data)) room.open(s, from, e.data); else turnAway(s, 'tries');
  });
  for (const how of ['close', 'error'] as const) s.addEventListener(how, () => { over = true; clearTimeout(late); });
}

export class Keeper {
  private timer: ReturnType<typeof setTimeout> | undefined; private asleep = false; private over = false; private saved = -Infinity; private said = ''; private looked = -Infinity; private spoke = -Infinity;
  /** `speed` is for checks: a match that plays this many times as fast as life. */
  constructor(readonly room: Room, private readonly on: Keeping = {}, private readonly speed = 1) { this.call(); }
  static now(speed = 1) { return Date.now() * speed; }
  private now() { return Keeper.now(this.speed); }

  /** `from`: the address it comes from. `first`: what has been heard from it already */
  open(s: Socket, from = '', first?: string) {
    const c: Caller = this.room.enter({ send: m => s.send(m), close: () => { try { s.close(1000); } catch { /* it is closed */ } } }, this.now(), from);
    this.asleep = false;
    // (words may change what is due next: a match starts. Commands wait for the step they are for)
    s.addEventListener('message', e => { this.safely(() => this.room.hear(c, typeof e.data === 'string' ? e.data : new Uint8Array(e.data), this.now())); if (typeof e.data === 'string') this.call(); });
    const gone = () => { this.safely(() => this.room.gone(c, this.now())); this.call(); };
    s.addEventListener('close', gone); s.addEventListener('error', gone);
    if (first !== undefined) this.safely(() => this.room.hear(c, first, this.now()));
    this.call();
  }

  /** Let the room do what is due, and see when it wants to be called again. */
  readonly call = () => {
    clearTimeout(this.timer);
    let next = this.room.closed ? null : this.safely(() => this.room.run(this.now())) ?? null;
    if (this.over) return;
    if (this.room.closed) { this.over = true; if (this.room.anybody) this.on.vacant?.(null); this.on.closed?.(); return; }
    this.write(); const soon = this.vacant();
    if (next === null) return;
    if (this.room.empty) { if (this.asleep) return; if (this.on.quiet?.(next / this.speed)) { this.asleep = true; return; } }
    if (soon) next = Math.min(next, soon);
    if (this.on.save && this.room.changed) next = Math.min(next, this.saved + SOON);
    this.timer = setTimeout(this.call, Math.max(0, (next - this.now()) / this.speed));
  };
  /** Have it known what there is here for whoever comes along: when that changes, and every so often when it does not.
   *  Returns when to look again, if it is too soon to. */
  private vacant(at = this.now()): number | void {
    if (!this.on.vacant || !this.room.anybody) return;
    if (at - this.looked < 250) return this.looked + 250;
    this.looked = at; const v = this.room.vacancy(at), now = v ? `${v.mode} ${v.people} ${v.places > 0 && v.places} ${v.waiting}` : '';
    if (now === this.said && at - this.spoke < SAYS) return;
    this.said = now; this.spoke = at; this.on.vacant(v && { ...v, lasts: v.lasts / this.speed });
  }
  /** Have the room written down, if it is time. (Whoever is the last to leave takes the timer with them: at once, then) */
  private write(at = this.now()) {
    const { room } = this, since = at - this.saved;
    if (!this.on.save || !(room.changed ? since >= SOON || room.empty : room.game && since >= EVERY)) return;
    this.saved = at;
    // (a room that cannot be written down is a room all the same)
    try { this.on.save(room.keep()); } catch (e) { console.error(`room ${room.code} could not be written down:`, e); }
  }
  /** Whatever goes wrong in a room is the end of that room, and of no other on the same server. */
  private safely<V>(f: () => V): V | undefined {
    try { return f(); } catch (e) { console.error(`room ${this.room.code}:`, e); this.room.close('broken', this.now()); return undefined; }
  }
  /** The server wants to stop: everybody out, but for a room with a match on, which is seen to its end first. */
  finish() { this.room.closing = true; this.call(); }
  /** The server wants to stop, now. The room is written down as it is, and everybody's connection goes without a word: their
   *  pages come looking for it, and find it where it is opened again. */
  putAway() { if (this.over) return; this.saved = -Infinity; this.room.changed = true; this.write(); this.drop(); }
  /** Gone, as if the power had. (By itself, for checks) */
  drop() { this.over = true; clearTimeout(this.timer); this.room.hang(); }
}

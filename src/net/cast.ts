// The server's end: a match goes in, and out come the messages that let any number of browsers follow it. Two steps to a
// message. What everybody is told is written once, however many are listening; each of them gets that and a few bytes of
// their own.
import type { World } from '../sim/world';
import { FromWorld, OWN_SIZE, OwnSheet, PUBLIC_SIZE, Sheet, everything, ownStep, step, type OwnSource } from './sheet';
import { Memory, PLAIN, Writer, plain } from './bits';
import { UPDATE, WELCOME, type Welcome } from './frame';
import { STEP } from './table';

/** steps to a message: 30 messages a second */
export const PER_UPDATE = 2;

/** One browser following the match: from a contestant's side, or only watching (-1). */
export class Listener implements OwnSource {
  /** messages to send, in order */
  readonly out: Uint8Array[] = [];
  /** whoever they are watching, once they are out of it themselves */
  watching = -1;
  /** the last of their commands that the match has used (Inbox) */
  used = 0;
  readonly own = new OwnSheet();
  readonly pen = new Writer(new Memory(OWN_SIZE));
  /** they have been told how things stand, and get everything from here on */
  in = false;
  constructor(readonly w: World, readonly me: number) {}
  get who() { const s = this.w.shoppers[this.me]; return s && s.state !== 'out' ? this.me : this.w.shoppers[this.watching] ? this.watching : this.me; }
}

export class Caster {
  readonly sheet: Sheet;
  private readonly from: FromWorld; private readonly stock: number;
  private readonly pen = new Writer(new Memory(PUBLIC_SIZE));
  private readonly listeners: Listener[] = [];
  private told = 0; private afresh = false;

  /** for a match that has just been made, or one that is under way. `run` is its number (frame.ts) */
  constructor(readonly w: World, readonly run = 0) {
    this.stock = w.map.startStock.length;
    this.sheet = new Sheet({ shoppers: w.shoppers.length, rides: w.rides.length, stands: w.stands.length }, w.map.startStock);
    this.from = new FromWorld(w).start(this.stock);
    this.sheet.tick = w.tick; this.sheet.now = Math.round(w.time * 60) * STEP;
    step(new Writer(new Memory(PUBLIC_SIZE)), this.sheet, this.from, true);
  }

  join(me: number): Listener {
    const l = new Listener(this.w, me);
    this.listeners.push(l);
    if (!this.told) this.welcome(l);
    return l;
  }
  leave(l: Listener) { const i = this.listeners.indexOf(l); if (i >= 0) this.listeners.splice(i, 1); }
  /** They have lost the thread, or fallen too far behind to be worth catching up: tell them how things stand now. */
  again(l: Listener) { l.in = false; l.out.length = 0; l.own.who = -1; l.own.used = 0; l.pen.mem.forget(); if (!this.told) this.welcome(l); }

  private welcome(l: Listener) {
    const { mode, seed, duration, shoppers } = this.w.opts, pen = new Writer(new Memory(PUBLIC_SIZE + PLAIN));
    const hello: Welcome = { mode, seed, duration, shoppers, names: this.w.shoppers.map(s => s.name), me: l.me, tick: this.sheet.tick, now: this.sheet.now, run: this.run };
    plain(pen, PUBLIC_SIZE, { ...hello });
    const s = new Sheet({ shoppers, rides: this.w.rides.length, stands: this.w.stands.length }, this.w.map.startStock);
    s.tick = this.sheet.tick; s.now = this.sheet.now;
    step(pen, s, everything(this.sheet, this.w, this.stock), true);
    const body = pen.done(), m = new Uint8Array(body.length + 1);
    m[0] = WELCOME; m.set(body, 1);
    l.out.push(m); l.in = true;
    // the next update is one they can read
    this.afresh = true;
  }

  /** The match has moved on a step. True when there are messages to send. */
  step(): boolean {
    if (!this.told && this.afresh) { this.sheet.forget(); this.pen.mem.forget(); }
    step(this.pen, this.sheet, this.from.read());
    for (const l of this.listeners) if (l.in) ownStep(l.pen, l.own, this.sheet, l);
    if (++this.told < PER_UPDATE) return false;
    const all = this.pen.done(), n = all.length, head = UPDATE | (this.afresh ? 4 : 0) | (((this.sheet.tick - PER_UPDATE + 1) & 15) << 4);
    for (const l of this.listeners) {
      if (!l.in) { this.told = 0; continue; }
      const own = l.pen.done(), m = new Uint8Array((n < 128 ? 2 : 3) + n + own.length);
      let at = 0; m[at++] = head;
      if (n < 128) m[at++] = n; else { m[at++] = 128 | (n & 127); m[at++] = n >> 7; }
      m.set(all, at); m.set(own, at + n);
      l.out.push(m);
    }
    this.told = 0; this.afresh = false;
    for (const l of this.listeners) if (!l.in) this.welcome(l);
    return true;
  }
}

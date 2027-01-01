// The server's end: a match goes in, and out come the messages that let any number of browsers follow it. Two steps to a
// message. What everybody is told is written once, however many are listening; each of them gets that and a few bytes of
// their own. Among strangers (`veiled`) nobody is told where everybody is (veil.ts), and what each of them is told is written
// for them alone: sixteen times the writing, which is about a tenth of what a server has time for.
import type { World } from '../sim/world';
import type { SimEvent } from '../sim/state';
import { FromWorld, OWN_SIZE, OwnSheet, PUBLIC_SIZE, Sheet, everything, ownStep, step, type OwnSource } from './sheet';
import { Memory, PLAIN, Writer, plain } from './bits';
import { UPDATE, WELCOME, type Welcome } from './frame';
import { STEP } from './table';
import { Nowhere, Veil } from './veil';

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
  /** among strangers: what they have been told, what is kept from them, and what it is all written with */
  alone: { sheet: Sheet; veil: Veil; pen: Writer } | null = null;
  constructor(readonly w: World, readonly me: number) {}
  get events(): readonly SimEvent[] { return this.alone?.veil.events ?? this.w.events; }
  get who() { const s = this.w.shoppers[this.me]; return s && s.state !== 'out' ? this.me : this.w.shoppers[this.watching] ? this.watching : this.me; }
}

export class Caster {
  readonly sheet: Sheet;
  private readonly from: FromWorld; private readonly stock: number;
  private readonly pen = new Writer(new Memory(PUBLIC_SIZE));
  private readonly listeners: Listener[] = [];
  private told = 0; private afresh = false; private readonly nowhere: Nowhere | null;

  /** for a match that has just been made, or one that is under way. `run` is its number (frame.ts) */
  constructor(readonly w: World, readonly run = 0, veiled = false) {
    this.nowhere = veiled ? new Nowhere() : null;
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
    const { mode, seed, duration, shoppers, rules, floor } = this.w.opts, pen = new Writer(new Memory(PUBLIC_SIZE + PLAIN));
    const hello: Welcome = { mode, seed, duration, shoppers, names: this.w.shoppers.map(s => s.name), me: l.me, tick: this.sheet.tick, now: this.sheet.now, run: this.run, ...(rules ? { rules } : {}), ...(floor ? { floor } : {}) };
    plain(pen, PUBLIC_SIZE, { ...hello } as unknown as Parameters<typeof plain>[2]);
    const s = new Sheet({ shoppers, rides: this.w.rides.length, stands: this.w.stands.length }, this.w.map.startStock);
    s.tick = this.sheet.tick; s.now = this.sheet.now;
    if (this.nowhere) {
      const from = new FromWorld(this.w).start(this.stock), veil = new Veil(this.w, s, this.nowhere.read(from), l.me);
      step(pen, s, veil.start(from, l.who), true); l.alone = { sheet: s, veil, pen: new Writer(new Memory(PUBLIC_SIZE)) };
    } else step(pen, s, everything(this.sheet, this.w, this.stock), true);
    const body = pen.done(), m = new Uint8Array(body.length + 1);
    m[0] = WELCOME; m.set(body, 1);
    l.out.push(m); l.in = true;
    // the next update is one they can read
    this.afresh = !this.nowhere;
  }

  /** The match has moved on a step. True when there are messages to send. */
  step(): boolean {
    if (!this.told && this.afresh) { this.sheet.forget(); this.pen.mem.forget(); }
    this.from.read();
    if (this.nowhere) { this.sheet.tick++; if (this.from.ran) this.sheet.now += STEP; if (this.listeners.length) this.nowhere.read(this.from); } else step(this.pen, this.sheet, this.from);
    for (const l of this.listeners) if (l.in) { if (l.alone) { const { sheet, veil, pen } = l.alone; step(pen, sheet, veil.over(this.from, l.who)); } ownStep(l.pen, l.own, l.alone?.sheet ?? this.sheet, l); }
    if (++this.told < PER_UPDATE) return false;
    const every = this.nowhere ? null : this.pen.done(), head = UPDATE | (this.afresh ? 4 : 0) | (((this.sheet.tick - PER_UPDATE + 1) & 15) << 4);
    for (const l of this.listeners) {
      if (!l.in) { this.told = 0; continue; }
      const all = every ?? l.alone!.pen.done(), n = all.length, own = l.pen.done(), m = new Uint8Array((n < 128 ? 2 : 3) + n + own.length);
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

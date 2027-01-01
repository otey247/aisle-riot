// A room: some people, the line-up they make, and the match they are playing. Everything that happens in it happens here,
// and nothing here knows what it is running on: somebody else owns the sockets and the clock (keeper.ts), opens the door
// when a connection comes in, passes on what is said, and calls `run` when the room has asked to be called.
//
// Times are milliseconds on the caller's clock, which only has to go forwards.
//
// A room can be written down at any moment (`keep`) and opened again from that by another server, or the same one after it
// has fallen over. The people in it are then taken to have lost their connection, as they have, and the match waits a few
// seconds for them: what a restart costs them is that moment, and what they did since the last time it was written down.
//
// There are two kinds. One is opened by somebody and is for whoever they give the code to: it has a host, who says what is
// played and when. The other is for `anybody`: a page is sent there when somebody presses play (lobby.ts), it starts by
// itself, a bot takes over from whoever goes or falls asleep, and whoever comes late takes over from a bot.
import { TICK, T } from '../sim/defs';
import { another } from '../sim/floor';
import { SKILL } from '../sim/bots';
import { comeBack, dropOut, quit, takeOver } from '../sim/leaving';
import { REWIND } from '../sim/distance';
import { putAway, type KeptMatch } from '../sim/keep';
import { BadMessage } from '../net/bits';
import { INPUT, RUNS } from '../net/frame';
import { ONLOOKERS, SEATS, SHOWS, WHY, ask, outcome, type Ask, type Outcome, type Person, type RoomView, type Say, type Settings, type Why } from '../net/talk';
import { VERSION } from '../net/version';
import { Game, type Seat } from './game';
import type { Vacancy } from './lobby';
import { Tally, type Note } from './tally';

/** The other end of one connection. */
export interface Door { send(m: Uint8Array | string): void; close(): void }

const STEP_MS = TICK * 1000;
/** A place is kept this long for somebody whose connection has gone: the same as their contestant has (leaving.ts) */
const GRACE = T.disconnectGrace * 1000;
/** how often everybody is asked whether they are still there, and how long a silence is taken to mean that they are not */
const PING = 4000, SILENCE = 10000;
/** an empty room stays open this long */
export const EMPTY = 10 * 60 * 1000;
/** the match goes on for this long after the last buzzer, seconds: what is in the air comes down */
const AFTER = 5;
/** the most steps taken at once. A server that has been held up for longer lets the match be late, rather than trying to
 *  make up for it all in one go */
const RUSH = 15;
/** What one connection may send. A match takes 30 messages a second, and a line that has been stuck lets go of all it held
 *  at once. Words count for more: everybody in the room may have to hear about them */
const PER_SECOND = 60, SPARE = 1200, WORDS = 10;
/** the longest message there is any reason to send, bytes */
export const LONGEST = 1024;
/** Connections a room has open at once: everybody who can be in it, and some who are on their way in. Any more are somebody
 *  who opens them for the sake of it */
const CALLERS = (SEATS + ONLOOKERS) * 2;
/** A match that has been taken up again waits this long for whoever was playing it to be back, milliseconds, and says that
 *  it is there more often than usual */
const HOLD = 6000, HELD_PING = 1000;

// ---------- a room for anybody ----------
/** How long the line-up stands there, milliseconds: from when the first one comes, at least this long from when anybody
 *  does, when everybody has said that they are ready, and when there is nobody else to wait for. (The opening and the count
 *  take 10.5 s after that, and from *Play* to the horn is to be half a minute at the most) */
export const LINE_UP = 15000, LATEST_IN = 6000, ALL_READY = 2500, ALL_IN = 5000;
/** The same between two matches: there is an ending to watch, half a minute of it, and a receipt to read. When somebody new
 *  comes along it is no longer than the ending */
export const BETWEEN = 50000, ENDING = 30000;
/** it closes this long after the last person has gone */
export const EMPTY_ANYBODY = 30000;
/** a Toy Run is worth coming in late to while there is this much of it left, seconds */
const WORTH = 180;
/** nobody has touched the controls for this long, seconds: they are asked whether they are there, and a bot takes over */
export const ASLEEP = 25, GONE = 45;
/** people from one address in a room for anybody. (A family, and not a gang) */
const RELATED = 4;
/** How far behind the match somebody's screen may be besides what their messages take, steps: what it keeps in hand against
 *  an even line, and the picture it is drawing (4, most of the time). And so many times as much again as their round trips
 *  differ from each other, for a line that is not even */
const IN_HAND = 6, UNEVEN = 2;

/** A room as it is written down. It shares what is in it with the room: write it down before anything else happens. */
export interface KeptRoom {
  anybody: boolean; code: string; settings: Settings; floor: number; store: number; number: number; ids: number; last: Outcome | null;
  people: { id: number; token: string; seat: number; outfit: string; decal: string; playing: number; here: boolean }[];
  /** the match that was on, and the build it was played by: no other can go on with it */
  match: { v: string; scored: boolean; tally: Tally; w: KeptMatch } | null;
}

/** One connection, from when it is opened. */
export class Caller {
  /** who it turned out to be, once they have said */
  who: Guest | null = null;
  /** when anything was last heard from it, and how much more it may say */
  heard: number; private spare = SPARE; private at: number;
  open = true;
  /** `from`: the address they are calling from, which is not kept any longer than they are here ('': not known) */
  constructor(readonly door: Door, now: number, readonly from = '') { this.heard = this.at = now; }
  /** Something has come in. False when it is more than anybody would send. */
  within(now: number, cost: number) { this.spare = Math.min(SPARE, this.spare + (now - this.at) * PER_SECOND / 1000) - cost; this.heard = this.at = now; return this.spare >= 0; }
}

/** Somebody in the room, whether or not their connection is up just now. */
class Guest implements Person {
  ready = false; playing = -1;
  /** how they follow the match that is on */
  place: Seat | null = null;
  /** when their connection went */
  gone = 0;
  /** how long a message takes to get there and back, milliseconds (0: not known yet) */
  trip = 0; /** and by how much that differs from one time to the next */ sway = 0;
  /** they have been asked whether they are still there */
  asked = false;
  constructor(readonly id: number, readonly token: string, public seat: number, public outfit: string, public decal: string, public caller: Caller | null) {}
  get here() { return !!this.caller; }
  view(): Person { const { id, seat, outfit, decal, ready, here, playing } = this; return { id, seat, outfit, decal, ready, here, playing }; }
}

export class Room {
  /** in the order they came in */
  readonly people: Guest[] = [];
  private readonly callers = new Set<Caller>();
  settings: Settings;
  /** the match that is on */
  game: Game | null = null; private number = 0; private began = 0; private steps = 0; private scored = false;
  last: Outcome | null = null; private floor = 0; private store = 0; // (the seed of the match, and where the departments are for it)
  /** whom a match that has been taken up again is waiting for, and until when */
  private held: { who: Guest[]; until: number } | null = null; private tally = new Tally();
  /** something about the room is not as it was when it was last written down. (That a match has moved on goes without saying) */
  changed = true;
  private news = false; private ids = 0; private beat = 0; private pings = 0; private readonly sent = new Map<number, number>();
  /** when the last person left, or the room was opened */
  private quiet: number;
  /** no new matches: the server wants to stop */
  closing = false;
  /** it is over: nobody can come in, and there is nothing left to do */
  closed = false;

  /** anybody may be sent here, and nobody is host */
  readonly anybody: boolean;
  /** when the line-up of a room for anybody goes in (0: there is nobody to go), and the latest that may be put off to */
  private due = 0; private latest = 0; private soonest = 0;

  /** `rnd` picks the floors: 0 to 1, a different one each time. `kept`: a room that was open before, to go on with. `noted`
   *  is told how each match went, for whoever looks after the server (tally.ts). `show`: for anybody, and what they play */
  constructor(readonly code: string, now: number, private readonly rnd: () => number, kept: KeptRoom | null = null, private readonly noted: (n: Note) => void = () => {}, show: Settings['mode'] | null = null) {
    this.anybody = kept?.anybody ?? show !== null;
    this.settings = kept?.settings ?? (show ? { ...SHOWS[show] } : { mode: 'toyrun', minutes: 10, difficulty: 1 });
    this.quiet = now;
    if (kept) this.wake(kept, now);
  }

  // ---------- being written down ----------
  keep(): KeptRoom {
    this.changed = false;
    const { anybody, code, settings, floor, store, number, ids, last, game, scored, tally } = this;
    return { anybody, code, settings, floor, store, number, ids, last, people: this.people.map(p => ({ id: p.id, token: p.token, seat: p.seat, outfit: p.outfit, decal: p.decal, playing: p.playing, here: p.here || !!this.held?.who.includes(p) })), match: game && { v: VERSION, scored, tally, w: putAway(game.w) } };
  }
  private wake(k: KeptRoom, now: number) {
    this.floor = k.floor; this.store = k.store ?? 0; this.number = k.number; this.ids = k.ids; this.last = k.last;
    const m = k.match?.v === VERSION ? k.match : null, was: Guest[] = [];
    for (const o of k.people) { const p = new Guest(o.id, o.token, o.seat, o.outfit, o.decal, null); p.gone = now; p.playing = m ? o.playing : -1; this.people.push(p); if (o.here && p.playing >= 0) was.push(p); }
    if (!m || !this.people.length) return;
    this.game = Game.again(m.w, this.number); this.scored = m.scored; this.tally = Tally.again(m.tally);
    this.held = { who: was, until: now + HOLD }; this.began = now;
  }
  /** who has still to come back before the match goes on */
  private get missing() { return this.held ? this.held.who.filter(p => !p.here && this.people.includes(p)).length : 0; }
  /** On with it, if they are all here or have had their time. Whoever is not has as long to come back as anybody has. */
  private release(now: number) {
    if (!this.held || (this.missing && now < this.held.until)) return;
    this.held = null; this.began = now; this.steps = 0; this.news = true;
    for (const p of this.people) if (!p.here && p.playing >= 0) dropOut(this.game!.w, p.playing);
  }

  /** whoever has been here longest, of those who are here now */
  get host(): Guest | null { return this.anybody ? null : this.people.find(p => p.here) ?? this.people[0] ?? null; }
  get empty() { return !this.people.length && !this.callers.size; }
  /** when an empty room closes */
  get closes() { return this.quiet + (this.anybody ? EMPTY_ANYBODY : EMPTY); }
  /** What there is here for somebody who only wants to play, if this is a room for that. */
  vacancy(now: number): Vacancy | null {
    if (!this.anybody || this.closed || this.closing || this.held) return null;
    const { mode } = this.settings, people = this.people.length;
    if (!this.game) return { mode, people, places: SEATS - people, waiting: true, lasts: this.due ? this.due - now : EMPTY_ANYBODY };
    const left = this.worth; return { mode, people, places: left > 0 ? this.bots.length : 0, waiting: false, lasts: Math.max(0, left * 1000) };
  }
  /** how much longer it is worth coming in late, seconds */
  private get worth() { const { mode, ms, time } = this.game!.w; return mode !== 'toyrun' || ms.phase === 'ended' ? 0 : ms.duration - time - WORTH; }
  /** contestants that somebody who comes late can have */
  private get bots() { return this.game!.w.shoppers.filter(s => s.bot && s.state !== 'out' && !this.people.some(p => p.playing === s.id)); }

  // ---------- connections ----------
  /** These are the first words of somebody who has a place here. */
  knows(words: string) { const a = ask(words); return a?.t === 'join' && this.people.some(p => p.token === a.token); }
  /** A connection has been opened. Whose it is comes next, in words. */
  enter(door: Door, now: number, from = ''): Caller {
    const c = new Caller(door, now, from); this.callers.add(c);
    if (this.callers.size > CALLERS) this.end(c, 'full', now);
    return c;
  }

  /** Something came in on it. */
  hear(c: Caller, m: Uint8Array | string, now: number) {
    if (!c.open) return;
    if (m.length > LONGEST || !c.within(now, typeof m === 'string' ? WORDS : 1)) { this.end(c, 'rubbish', now); return; }
    if (typeof m === 'string') { const a = ask(m); if (a) this.answer(c, a, now); else this.end(c, 'rubbish', now); return; }
    // (the end of the last match may still be coming in, and somebody who only looks on sends whom they are looking at)
    if (!c.who || (m[0] & 3) !== INPUT) { this.end(c, 'rubbish', now); return; }
    try { c.who.place?.inbox.hear(m, this.game?.w.tick); } catch (e) { if (!(e instanceof BadMessage)) throw e; this.end(c, 'rubbish', now); }
  }

  /** The connection has gone, from the other end or by accident. */
  gone(c: Caller, now: number) {
    if (!c.open) return;
    c.open = false; this.callers.delete(c);
    const p = c.who; if (!p || p.caller !== c) return;
    p.caller = null; p.gone = now; p.ready = false; this.unfollow(p);
    if (this.game && p.playing >= 0) { dropOut(this.game.w, p.playing); this.tally.drops++; }
    this.tell(now);
  }

  /** Say why, and shut the door. Their place is kept as if the line had failed, but for somebody who has another. */
  private end(c: Caller, why: Why, now: number) { this.say(c, { t: 'bye', why, say: WHY[why] }); this.gone(c, now); c.door.close(); }

  /** The server is going, and the room with it: the connections go, and nothing is said. */
  hang() { this.closed = true; for (const c of [...this.callers]) { c.open = false; c.door.close(); } this.callers.clear(); }
  /** Everybody out. */
  close(why: Why, now: number) { this.closed = true; for (const c of [...this.callers]) this.end(c, why, now); this.people.length = 0; this.game = null; }

  // ---------- what people ask for ----------
  private answer(c: Caller, a: Ask, now: number) {
    if (a.t === 'join') { if (c.who) this.end(c, 'rubbish', now); else this.join(c, a, now); return; }
    const p = c.who; if (!p) { this.end(c, 'rubbish', now); return; }
    switch (a.t) {
      case 'pong': { const at = this.sent.get(a.n); if (at !== undefined) { const took = now - at; p.sway = p.trip ? p.sway * 0.75 + Math.abs(took - p.trip) * 0.25 : took / 4; p.trip = p.trip ? p.trip * 0.75 + took * 0.25 : took; this.believe(p); } return; }
      case 'report': if (this.game && p.playing >= 0) this.tally.page(p.id, a, p.trip); return;
      case 'leave': c.open = false; this.callers.delete(c); this.leave(p, now); c.door.close(); return;
      case 'seat': if (a.seat < 0 ? !this.anybody : !this.people.some(o => o !== p && o.seat === a.seat)) { p.seat = a.seat; p.ready = false; } break;
      case 'look': p.outfit = a.outfit; p.decal = a.decal; break;
      case 'ready': p.ready = a.on && p.seat >= 0; break;
      case 'settings': if (p === this.host && !this.game) this.settings = { mode: a.mode, minutes: a.minutes, difficulty: a.difficulty, mixed: a.mixed }; break;
      case 'start': if (p === this.host && this.start(a.again, now)) return; break;
    }
    this.count(now);
    // (somebody who asked for what they cannot have is told how things stand, like everybody else)
    this.tell(now);
  }

  private join(c: Caller, a: Ask & { t: 'join' }, now: number) {
    if (a.v !== VERSION) { this.end(c, 'old', now); return; }
    let p = this.people.find(o => o.token === a.token);
    if (p) {
      // back again, or here twice: the new connection is the one that counts
      const old = p.caller; p.caller = c; c.who = p;
      if (old) { this.unfollow(p); this.end(old, 'elsewhere', now); }
      p.outfit = a.outfit; p.decal = a.decal;
      if (this.game && p.playing >= 0) { comeBack(this.game.w, p.playing); if (!old && !this.held) this.tally.back++; }
    } else {
      if (this.people.length >= SEATS + ONLOOKERS) { this.end(c, 'full', now); return; }
      if (this.closing) { this.end(c, 'restart', now); return; }
      const late = this.anybody && this.game ? this.relief(a.seat) : -1;
      // (whoever is turned away from a room for anybody is sent to another)
      if (this.anybody && (this.game ? late < 0 : this.people.length >= SEATS || (c.from && this.people.filter(o => o.caller?.from === c.from).length >= RELATED))) { this.end(c, 'full', now); return; }
      p = c.who = new Guest(++this.ids, a.token, -1, a.outfit, a.decal, c); p.seat = this.free(late >= 0 ? late : a.seat); this.people.push(p);
      if (late >= 0) { takeOver(this.game!.w, late); p.playing = late; this.tally.joined++; this.tally.people++; }
      else if (this.anybody && this.due) this.due = Math.min(Math.max(this.due, Math.min(this.latest, now + LATEST_IN)), Math.max(this.soonest, now + LINE_UP));
      this.count(now);
    }
    // (how things stand first, and then the match: whoever is given one to play knows what it is)
    this.tell(now); this.follow(p);
  }
  /** Whom somebody who comes in late takes over from: the contestant they wanted, if a bot has it, or else one that is
   *  neither winning nor losing. -1: it is too late, or everybody is somebody */
  private relief(want: number) {
    const { bots } = this; if (this.held || this.worth <= 0 || !bots.length) return -1;
    return (bots.find(s => s.id === want) ?? bots.sort((a, b) => a.place - b.place || a.id - b.id)[bots.length >> 1]).id;
  }
  /** the seat they wanted, or the first that nobody has */
  private free(want: number) {
    const taken = new Set(this.people.map(p => p.seat));
    if (want >= 0 && !taken.has(want)) return want;
    for (let i = 0; i < SEATS; i++) if (!taken.has(i)) return i;
    return -1;
  }
  private leave(p: Guest, now: number) {
    this.unfollow(p); p.caller = null;
    if (this.game && p.playing >= 0) quit(this.game.w, p.playing);
    this.people.splice(this.people.indexOf(p), 1); this.tell(now);
  }

  // ---------- a room for anybody ----------
  /** When does the line-up go in, now that things are not as they were? */
  private count(now: number) {
    if (!this.anybody || this.game) return;
    const here = this.people.filter(p => p.here), was = this.due;
    if (!here.length || this.closing) { this.due = 0; return; }
    if (!this.due) { this.due = now + LINE_UP; this.latest = now + LINE_UP * 2; this.soonest = 0; }
    if (here.every(p => p.ready)) this.due = Math.min(this.due, now + ALL_READY); else if (this.people.length >= SEATS) this.due = Math.min(this.due, now + ALL_IN);
    if (this.due !== was) this.news = true;
  }
  /** Is anybody asleep? */
  private rouse(now: number) {
    const { w } = this.game!;
    for (const p of [...this.people]) {
      const s = w.shoppers[p.playing], on = p.place?.inbox; if (!s || !on) continue;
      if (w.ms.phase !== 'play' || s.bot || s.state === 'ko' || s.state === 'out') on.idle = 0; // (there is nothing for them to do)
      const secs = on.idle * TICK;
      if (secs >= GONE) { const c = p.caller!; this.tally.dozed++; this.say(c, { t: 'bye', why: 'idle', say: WHY.idle }); c.open = false; this.callers.delete(c); this.leave(p, now); c.door.close(); }
      else if (secs >= ASLEEP !== p.asked) { p.asked = !p.asked; this.say(p.caller!, { t: 'idle', secs: p.asked ? GONE - ASLEEP : 0 }); }
    }
  }
  /** What a stranger's page says was on its screen is believed as far as their connection accounts for it. (From REWIND on
   *  it is no use to anybody to have been further behind. And somebody who answers late on purpose has a slow connection, as
   *  far as anybody can tell) */
  private believe(p: Guest) { if (!this.anybody || !p.place) return; const most = Math.ceil((p.trip + p.sway * UNEVEN) / STEP_MS) + IN_HAND; p.place.inbox.most = most < REWIND ? most : Infinity; }

  // ---------- the match ----------
  /** Whoever is in the room and has a seat plays, ready or not: that is for the host to judge. Bots have the other seats. */
  private start(again: boolean, now: number): boolean {
    const playing = this.people.filter(p => p.seat >= 0);
    if (this.game || this.closing || !playing.some(p => p.here)) return false;
    const { mode, minutes, difficulty, mixed } = this.settings;
    // (a rematch is the same match in the same store)
    if (!again || !this.last) { this.floor = Math.floor(this.rnd() * 1e9); this.store = mixed ? another(this.store, this.floor) : 0; }
    this.game = new Game({ mode, seed: this.floor, duration: mode === 'toyrun' ? minutes * 60 : 600, shoppers: SEATS, humans: playing.map(p => p.seat), skill: SKILL[difficulty], cover: this.anybody, floor: this.store }, this.number = (this.number + 1) % RUNS);
    this.began = now; this.steps = 0; this.scored = false; this.held = null; this.due = 0; this.tally = new Tally(playing.length, this.anybody);
    for (const p of this.people) {
      p.playing = p.seat; p.ready = p.asked = false;
      // (somebody whose connection is down just now has as long to come back as they would have later)
      if (!p.here && p.playing >= 0) dropOut(this.game.w, p.playing);
    }
    this.tell(now); for (const p of this.people) this.follow(p);
    return true;
  }
  /** Tell them the match that is on, from the side of whoever they are in it. */
  private follow(p: Guest) { if (this.game && p.here && !p.place) { p.place = this.game.join(p.playing); this.believe(p); this.post(); } }
  private unfollow(p: Guest) { if (p.place) this.game?.leave(p.place); p.place = null; }
  private post() { for (const p of this.people) if (p.place) for (const m of p.place.to.out.splice(0)) this.send(p.caller, m); }

  /** Take the steps that are due. */
  private play(now: number) {
    let due = Math.floor((now - this.began) / STEP_MS + 1e-6) - this.steps;
    if (due > RUSH) { this.began += (due - RUSH) * STEP_MS; this.tally.lost += (due - RUSH) * STEP_MS; due = RUSH; }
    let sent = false;
    for (; due > 0 && this.game; due--) {
      this.steps++;
      const { w } = this.game, told = this.game.step();
      if (told) { this.post(); if (!sent) this.tally.update(now); sent = true; }
      if (this.anybody && w.tick % 30 === 0) this.rouse(now);
      if (w.ms.phase !== 'ended') continue;
      if (!this.scored) this.finish();
      if (told && w.ms.t > AFTER) this.done(now);
    }
  }
  private finish() {
    this.scored = true; this.news = true;
    this.last = { ...this.settings, ...outcome(this.game!.w), people: this.people.filter(p => p.playing >= 0).map(p => ({ id: p.id, seat: p.playing })) };
  }
  private done(now: number) {
    this.note(); for (const p of this.people) { this.unfollow(p); p.playing = -1; } this.game = null; this.news = true;
    if (this.anybody) { this.due = now + BETWEEN; this.latest = this.due + LINE_UP; this.soonest = now + ENDING; this.count(now); }
  }
  private note() { const { w } = this.game!; this.noted(this.tally.note(this.scored && this.last ? this.last : this.settings, w)); }

  // ---------- the clock ----------
  /** Do whatever is due. Returns when to call next, or null: not until something comes in. */
  run(now: number): number | null {
    if (this.closed) return null;
    this.release(now);
    if (this.game && !this.held) this.play(now);
    if (now >= this.beat && !this.empty) {
      this.beat = now + (this.held ? HELD_PING : PING);
      for (const c of [...this.callers]) if (now - c.heard > SILENCE) this.end(c, 'silent', now);
      this.sent.set(++this.pings, now); this.sent.delete(this.pings - 6);
      for (const c of this.callers) if (c.who) this.say(c, { t: 'ping', n: this.pings, trip: Math.round(c.who.trip) });
    }
    // whoever has been gone too long is forgotten. Somebody who is still in the match has until their contestant has not
    for (const p of [...this.people]) if (!p.here && now - p.gone >= GRACE && !(this.game && p.playing >= 0 && this.game.w.shoppers[p.playing].away > 0)) this.leave(p, now);
    // a match that everybody has left is over
    if (this.game && !this.people.length) { this.note(); this.game = this.held = null; }
    if (this.anybody && !this.game) { this.count(now); if (this.due && now >= this.due) this.start(false, now); }
    if (this.closing && !this.game) { this.close('restart', now); return null; }
    if (this.empty && now >= this.closes) { this.closed = true; return null; }
    if (this.news) this.tell(now);
    if (this.held) return Math.min(this.beat, this.held.until);
    if (this.game) return this.began + (this.steps + 1) * STEP_MS;
    if (this.empty) return this.closes;
    return Math.min(this.beat, this.due || Infinity, ...this.people.filter(p => !p.here).map(p => p.gone + GRACE));
  }

  // ---------- telling people ----------
  private send(c: Caller | null, m: Uint8Array | string) { if (c?.open) try { c.door.send(m); } catch { /* it is going down, and the door will say so */ } }
  private say(c: Caller, m: Say) { this.send(c, JSON.stringify(m)); }
  view(you: Guest, now: number): RoomView {
    return { anybody: this.anybody, starts: this.due ? Math.max(1, Math.round(this.due - now)) : 0, code: this.code, you: you.id, host: this.host?.id ?? 0, settings: this.settings, playing: !!this.game, waiting: this.missing, people: this.people.map(p => p.view()), last: this.last };
  }
  /** Tell everybody how things stand in the room. */
  private tell(now: number) { this.news = false; this.changed = true; if (this.empty) this.quiet = now; for (const p of this.people) if (p.caller) this.say(p.caller, { t: 'room', ...this.view(p, now) }); }
}

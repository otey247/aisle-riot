// Does a room do what it should? (src/server/room.ts, src/client/net/online.ts)
//   npm run room                                        everything, on every core
//   node out/room-check.cjs rules [which ...]           seats, hosts, coming and going, rubbish, one match after another
//   node out/room-check.cjs match <mode> <seed> <trip> [anybody]
//                                                       sixteen scripted players at a round trip of so many milliseconds,
//                                                       with messages late and lost. Some lose their connection and come
//                                                       back; one page is put away for a while. In the end every screen has
//                                                       to say what the server says, about everything. `anybody`: they are
//                                                       strangers, who were not told where everybody was until then
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { TICK, type Mode } from '../src/sim/defs';
import { Line, type Weather } from '../src/net/wire';
import { PLAIN, SEATS, ONLOOKERS, newCode, outcome, readCode, wish, type Why } from '../src/net/talk';
import { deserialize, serialize } from 'node:v8';
import { ALL_READY, ASLEEP, BETWEEN, EMPTY, EMPTY_ANYBODY, ENDING, GONE, LATEST_IN, LINE_UP, LONGEST, Room, type Caller, type KeptRoom } from '../src/server/room';
import { FORGOTTEN, Lobby, regionOf, type Vacancy } from '../src/server/lobby';
import { Keeper, barred } from '../src/server/keeper';
import { Allowance, OPENING, WRONG, addressOf } from '../src/server/limits';
import type { Note } from '../src/server/tally';
import { REWIND } from '../src/sim/distance';
import { VERSION } from '../src/net/version';
import type { Socket } from '../src/client/net/online';
import { quit } from '../src/sim/leaving';
import { differences } from './net-compare';
import { Player, dice } from './room-player';

let fails = 0, oks = 0;
const ok = (cond: unknown, what: string, detail: unknown = '') => { if (cond) oks++; else { fails++; console.log('FAIL', what, detail); } };
type M = Uint8Array | string;

/** One connection, from a page to the room and back, as slow and as bad as it is told to be. */
class Cable implements Socket {
  binaryType = ''; onopen = null; onmessage: ((e: any) => void) | null = null; onclose: ((e: any) => void) | null = null;
  readonly up: Line<M>; readonly down: Line<M>; caller: Caller; dead = false; private shut = false; private left = false;
  constructor(private readonly on: Stage, how: Weather, rnd: () => number, from = '') {
    this.up = new Line<M>(how, rnd); this.down = new Line<M>(how, rnd);
    this.caller = on.room.enter({ send: m => { if (!this.dead) this.down.send(m, on.now); }, close: () => { this.shut = true; } }, on.now * 1000, from);
    on.cables.add(this);
  }
  send(m: M) { if (!this.dead && !this.left) this.up.send(typeof m === 'string' ? m : m.slice(), this.on.now); }
  close() { this.left = true; }
  /** the line goes, and both ends find out */
  cut() { this.dead = true; this.on.cables.delete(this); this.on.room.gone(this.caller, this.on.now * 1000); this.onclose?.(null); }
  /** the line goes, and nobody is told */
  rot() { this.dead = true; }
  tick() {
    if (this.dead) return;
    const { now, room } = this.on;
    for (const m of this.up.arrived(now)) room.hear(this.caller, m, now * 1000);
    for (const m of this.down.arrived(now)) this.onmessage?.({ data: typeof m === 'string' ? m : m.slice().buffer });
    if (this.shut && !this.down.waiting) this.cut(); else if (this.left && !this.up.waiting) this.cut();
  }
}

/** A room and the people in it, on a clock of our own. */
class Stage {
  now = 1000; room: Room; notes: Note[] = []; readonly cables = new Set<Cable>(); readonly players: Player[] = []; busy = 0; ran = 0; private due: number | null = 0;
  constructor(seed: number, readonly how: Weather = { delay: 0.03, jitter: 0.01, loss: 0 }, /** for anybody, and this is what they play */ show: 'toyrun' | 'lss' | null = null) { this.rnd = dice(seed); this.room = new Room('TESTS'.replace(/./g, 'B'), this.now * 1000, this.rnd, null, n => this.notes.push(n), show); }
  /** The room as it is written down now. */
  kept() { return serialize(this.room.keep()); }
  /** The server falls over, and `secs` later there is another in its place with what was written down. Everybody finds out. */
  restart(kept: Buffer, secs = 1, change = (_: KeptRoom) => {}) {
    for (const c of [...this.cables]) c.cut(); this.now += secs; const k = deserialize(kept) as KeptRoom; change(k);
    this.room = new Room(k.code, this.now * 1000, this.rnd, k, n => this.notes.push(n));
  }
  readonly rnd: () => number;
  cable(how = this.how, from = '') { return new Cable(this, how, dice((this.rnd() * 1e9) | 0), from); }
  player(seat = -1, token?: string) { const p = new Player(seat, dice((this.rnd() * 1e9) | 0), token); p.leads = this.players.length % 8 === 0; this.players.push(p); return p; }
  /** somebody comes in, and is in */
  come(seat = -1, token?: string) { const p = this.player(seat, token).come(this.cable()); this.run(0.2); return p; }
  line(p: Player) { return [...this.cables].find(c => c.caller.who?.token === p.me.token && c.caller.open)!; }
  tick() {
    this.now += TICK;
    for (const c of [...this.cables]) c.tick();
    // (called when it asked to be, or whenever something was said, as keeper.ts does)
    const t0 = performance.now(); this.due = this.room.run(this.now * 1000); this.busy += performance.now() - t0; this.ran++;
    for (const p of this.players) p.tick(TICK);
  }
  run(secs: number, until?: () => boolean) { for (let n = Math.round(secs / TICK); n > 0; n--) { this.tick(); if (until?.()) return true; } return !until; }
  get w() { return this.room.game!.w; }
  /** the buzzer, soon */
  buzzer() { const { w } = this; w.ms.duration = w.time + 1; if (w.mode === 'lss') for (const s of w.shoppers.slice(1)) if (s.state !== 'out') quit(w, s.id); }
}

// ---------- the rules ----------
const RULES = { anybody, lateIn, asleep, believing, lobbies, codes, lineUp, starting, comingAndGoing, hidden, again, strangers, emptying, stopping, faults, waking, limits, noting };
const rules = () => { for (const f of Object.values(RULES)) f(); mess(); };
/** A room that nobody opened for anybody in particular: it has to look after itself. */
function anybody() {
  const s = new Stage(41, undefined, 'toyrun'), t0 = s.now, a = s.come(4);
  ok(a.view!.anybody && !a.online.host && a.view!.host === 0 && Math.abs(a.view!.starts - LINE_UP) < 200, 'whoever is first is not host, and the line-up goes in by itself', a.view);
  a.online.set({ mode: 'lss', minutes: 5, difficulty: 2 }); a.online.start(); a.online.sit(-1); s.run(0.3); ok(!s.room.game && s.room.settings.mode === 'toyrun' && s.room.settings.minutes === 10 && a.seat === 4, 'nothing about it is for them to say, and nobody comes to look on');
  s.run(11); const b = s.come(4); ok(b.seat !== 4 && s.players.every(p => p.view!.starts >= LATEST_IN - 200), 'whoever comes with only a moment to go has a moment longer', b.view!.starts);
  s.run(30, () => !!s.room.game); const at = s.now - t0; s.run(30, () => s.w.ms.phase === 'play');
  ok(at < 20 && s.now - t0 < 30.5 && s.w.shoppers.filter(o => o.bot).length === 14 && s.players.every(p => p.session?.me === p.seat), 'it does, with bots in the places that are left, and the horn is within half a minute of the first', `${at.toFixed(1)} s, ${(s.now - t0).toFixed(1)} s`);
  // somebody goes, somebody is cut off, and nobody else is any the worse for it
  const boxes = s.w.shoppers[4].score; a.online.leave(); s.run(0.4); ok(s.w.shoppers[4].bot && !s.w.shoppers[4].gone && !(s.w.shoppers[4].away > 0) && s.w.shoppers[4].score >= boxes && s.room.people.length === 1, 'a bot goes on with what somebody leaves');
  const c = s.come(4); ok(c.session?.me === 4 && !s.w.shoppers[4].bot, 'and somebody else can have it'); s.line(c).cut(); s.run(5); ok(s.w.shoppers[4].away > 0 && !s.w.shoppers[4].bot, 'somebody whose line went is waited for'); s.run(17); ok(s.w.shoppers[4].bot && !s.w.shoppers[4].gone && s.room.people.length === 1, 'as long as anywhere, and then it is the bot\'s');
  c.come(s.cable()); s.run(0.4); ok(c.session?.me === 4 && !s.w.shoppers[4].bot, 'until they are back');
  // and again
  const was = s.w.opts.seed, w = s.w; s.buzzer(); s.run(8, () => !s.room.game); const over = s.now; s.run(0.3); ok(Math.abs(b.view!.starts - BETWEEN) < 1000, 'after a match there is an ending to watch and a receipt to read', b.view!.starts);
  s.run(3); s.come(9); ok(Math.abs(s.now * 1000 + b.view!.starts - over * 1000 - ENDING) < 1000, 'but no more than the ending when somebody new comes along', b.view!.starts);
  s.run(60, () => !!s.room.game); s.run(1); ok(s.w !== w && s.w.opts.seed !== was && w.map.floor > 0 && s.w.map.floor > 0 && s.w.map.floor !== w.map.floor && s.players.filter(p => p.session?.w.opts.seed === s.w.opts.seed).length === 3, 'and the next one starts by itself, on another floor, with everybody who is still there');
  // the server goes in the middle of it
  s.run(20); const kept = s.kept(); s.restart(kept); for (const p of s.players.slice(1)) p.come(s.cable()); s.run(1.5); ok(s.room.anybody && s.room.game && s.players.slice(1).every(p => p.view!.anybody && s.w.shoppers[p.seat].away <= 0) && s.w.opts.cover, 'a room that is opened again is still one for anybody');
  for (const p of [...s.players]) if (p.online.view) p.online.leave(); s.run(0.5); const left = s.now; ok(!s.room.game, 'when they have all gone the match is over'); s.run(60, () => s.room.closed); ok(Math.abs(s.now - left - EMPTY_ANYBODY / 1000) < 2, 'and the room soon after', (s.now - left).toFixed(1));
  // everybody ready; one after another; and more than there is room for
  const q = new Stage(42, undefined, 'lss'), d = q.come(1), e = q.come(2); d.online.ready(true); q.run(0.3); ok(d.view!.starts > ALL_READY + 5000, 'one of two is ready'); e.online.ready(true); q.run(0.3); ok(d.view!.starts <= ALL_READY && d.view!.starts > ALL_READY - 500, 'when all of them are there is nothing to wait for', d.view!.starts); q.run(3); ok(q.room.game?.w.mode === 'lss', 'and it goes in');
  const t = new Stage(43, undefined, 'toyrun'); let n = 0; for (; !t.room.game && n < 16; n++) { t.come(n); t.run(3); } ok(t.now - 1000 < LINE_UP / 500 + 4, 'one after another cannot keep the others waiting for ever', `${n} came, ${(t.now - 1000).toFixed(0)} s`);
  const f = new Stage(44, undefined, 'toyrun'); for (let i = 0; i < SEATS; i++) f.come(); ok(f.players.every(p => p.seat >= 0) && f.players[0].view!.starts <= 5000, 'sixteen are a full line'); const g = f.come(); ok(g.over === 'full' && f.room.people.length === SEATS, 'and the seventeenth is sent elsewhere', g.over);
  const h = new Stage(45, undefined, 'toyrun'); for (let i = 0; i < 6; i++) h.player().come(h.cable(undefined, '10.0.0.7')); h.player().come(h.cable(undefined, '10.0.0.8')); h.run(0.3); ok(h.players.filter(p => p.over === 'full').length === 2 && h.room.people.length === 5, 'a gang from one address is split up', h.players.map(p => p.over || 'in').join(' '));
  ok(!JSON.stringify(h.room.keep()).includes('10.0.0'), 'and nowhere is it written down where anybody calls from');
}
/** Coming in late: what there is to have, and when there is nothing. */
function lateIn() {
  const s = new Stage(46, undefined, 'toyrun'), a = s.come(3); s.run(60, () => s.room.game?.w.ms.phase === 'play'); s.run(60);
  const v = () => s.room.vacancy(s.now * 1000)!, mid = s.w.shoppers.filter(o => o.bot).sort((x, y) => x.place - y.place)[7]; ok(!v().waiting && v().places === 15 && v().people === 1 && v().lasts > 300e3, 'a match that is on has the places of its bots to give', v());
  const boxes = s.w.items.map(i => `${i.loc} ${i.ref}`).join(), b = s.player(3).come(s.cable()); s.run(0.12); const me = b.session?.me ?? -1; ok(me === mid.id || Math.abs(s.w.shoppers[me].place - 8) < 4, 'whoever comes late is somebody in the middle, when their favourite is taken', `contestant ${me}, ${s.w.shoppers[me]?.place}th`);
  ok(boxes !== '' && !s.w.shoppers[me].bot && s.w.shoppers[me].protect > 2 && s.w.shoppers[me].brain === null, 'with a moment to find their feet'); s.run(10); ok(b.w.shoppers[me].score === s.w.shoppers[me].score && b.session!.me === me, 'and sees what the match has them down for');
  s.w.ms.duration = s.w.time + 175; ok(v().places === 0, 'with three minutes left there is no point'); ok(s.come(8).over === 'full', 'and nobody is let in to see for themselves'); void a;
  const l = new Stage(47, undefined, 'lss'); l.come(3); l.run(60, () => l.room.game?.w.ms.phase === 'play'); ok(l.room.vacancy(l.now * 1000)!.places === 0 && l.come(5).over === 'full', 'and there is no coming late to Last Shopper Standing');
  const p = new Stage(48); p.come(1); ok(p.room.vacancy(p.now * 1000) === null, 'a room that somebody opened has nothing for anybody else');
}
/** Nobody at the controls. */
function asleep() {
  const s = new Stage(49, undefined, 'toyrun'), a = s.come(3), b = s.come(5), said: number[][] = [[], []]; [a, b].forEach((p, i) => { const { on } = p.online as any; on.idle = (secs: number) => said[i].push(secs); });
  s.run(60, () => s.room.game?.w.ms.phase === 'play'); const at = s.now; a.idle = true; s.run(ASLEEP + 1.5); ok(said[0].join() === String(GONE - ASLEEP) && !said[1].length, 'somebody who has let go is asked whether they are there', said);
  a.idle = false; s.run(3); ok(said[0].at(-1) === 0 && !a.over, 'and is, once they have hold of it again', said[0]); a.idle = true; s.run(GONE + 1); ok(a.over === 'idle' && s.w.shoppers[3].bot && !s.w.shoppers[3].gone && s.room.people.length === 1 && !b.over, 'if not, a bot has their place', a.over); void at;
  const p = new Stage(50), c = p.come(2); c.idle = true; p.come(3); c.online.start(); p.run(80); ok(!c.over && !p.w.shoppers[2].bot, 'among friends nobody minds');
}
/** Somebody says that their screen was further behind than it can have been. */
function believing() {
  const rows: string[] = [], share: number[] = [];
  for (const [trip, jitter] of [[20, 0.001], [30, 0.006], [80, 0.012], [140, 0.02]]) {
    const s = new Stage(51 + trip, { delay: trip / 2000, jitter, loss: jitter > 0.005 ? 0.005 : 0 }, 'toyrun'), ps = [3, 6, 9, 12].map(k => s.come(k)); s.run(5); for (const p of ps) p.online.ready(true); s.run(60, () => s.room.game?.w.ms.phase === 'play'); s.run(10);
    const on = s.room.people.map(p => p.place!.inbox), from = on.map(i => [i.got, i.doubted]); s.run(30); const sum = (f: (i: number) => number) => on.reduce((n, _, k) => n + f(k), 0), all = sum(k => on[k].got - from[k][0]), not = sum(k => on[k].doubted - from[k][1]);
    share.push(not / all); rows.push(`${trip} ms, give or take ${jitter * 1000}: ${(not / all).toFixed(2)} steps too few on average, beyond ${on.map(i => i.most).join(' ')}`);
  }
  ok(share.every(x => x < 1), 'what an honest page says of its screen is believed, give or take a step', rows.join('; ')); if (process.env.SHOW) console.log(rows.join('\n'));
  // a page that has been altered to say it saw everything as late as counts
  const lag = (lie: boolean, show: 'toyrun' | null) => {
    const s = new Stage(60, { delay: 0.01, jitter: 0.002, loss: 0 }, show), p = s.come(3); s.run(5); if (show) p.online.ready(true); else p.online.start(); s.run(60, () => s.room.game?.w.ms.phase === 'play'); s.run(40);
    const box = s.room.people[0].place!.inbox, hear = box.hear.bind(box); if (lie) box.hear = (m, at = 0) => { const q = (box as any).last; q.seen -= 30; hear(m, at); q.seen += 30; }; let sum = 0; s.run(8, () => { sum += Math.min(REWIND, s.w.tick - box.seen); return false; }); return sum / (8 * 60);
  };
  const honest = lag(false, 'toyrun'), liar = lag(true, 'toyrun'), friend = lag(true, null); if (process.env.SHOW) console.log(honest, liar, friend); ok(friend > REWIND - 1 && liar < honest + 4 && liar < friend - 2, 'and somebody who says more gets next to nothing by it', `${honest.toFixed(1)} steps back honestly, ${liar.toFixed(1)} by lying, ${friend.toFixed(1)} if they were believed`);
}
/** Where somebody is sent who only wants to play. */
function lobbies() {
  const l = new Lobby(), any = { mode: null, avoid: [] as string[] }, room = (o: Partial<Vacancy> = {}): Vacancy => ({ mode: 'toyrun', people: 1, places: 15, waiting: true, lasts: 12e3, ...o }); let t = 1e12;
  ok(l.find(any, t) === null, 'with nothing on there is nothing to be sent to'); l.opened('AAAAA', 'toyrun', t); ok(l.find(any, t + 500) === 'AAAAA', 'two who press play at once are in the same line');
  l.tell('AAAAA', room({ people: 2, places: 14 }), t); l.tell('BBBBB', room({ people: 9, places: 7, mode: 'lss' }), t); l.tell('CCCCC', room({ people: 14, places: 2, waiting: false, lasts: 300e3 }), t);
  ok(l.find(any, t) === 'BBBBB' && l.find({ mode: 'toyrun', avoid: [] }, t) === 'AAAAA', 'the fullest line there is, of what they want'); ok(l.find({ mode: 'toyrun', avoid: ['AAAAA'] }, t) === 'CCCCC' && l.find({ mode: 'lss', avoid: ['BBBBB'] }, t) === null, 'not one that has just turned them away, and a show that is on if there is no line');
  l.tell('BBBBB', room({ people: 15, places: 1, mode: 'lss' }), t); const to = [1, 2, 3].map(() => l.find({ mode: 'lss', avoid: [] }, t)); ok(to.join() === 'BBBBB,,', 'one place is given to one person', to); ok(l.find({ mode: 'lss', avoid: [] }, t + 9000) === 'BBBBB', 'and to another when the first has not turned up');
  l.tell('BBBBB', room({ people: 3, places: 13, mode: 'lss', lasts: 1000 }), t); ok(l.find({ mode: 'lss', avoid: [] }, t) === null, 'nobody is sent after a line that has as good as gone in');
  const near = (c: unknown, x: unknown) => Object.values(regionOf(c, x)).join(); ok([near('NA', '-122.4'), near('NA', -74), near('EU', '2.3'), near('EU', 21), near('AS', 55), near('AS', 139.7), near('AF', 18), near('SA', -46), near('OC', 151), near(undefined, undefined)].join(' ') === 'na,wnam na,enam eu,weur eu,eeur eu,me ap,apac eu,afr sa,sam oc,oc eu,weur', 'people play with whoever is in their part of the world, on a machine that is near them');
  ok(wish('') === null && wish('[]') === null && wish('{"mode":"practice"}') === null && wish('{"mode":null,"avoid":[1]}') === null, 'and what they ask for is something there is', ['', '[]', '{"mode":"practice"}', '{"mode":null,"avoid":[1]}'].map(wish)); ok(JSON.stringify(wish('{"mode":"lss","avoid":["BBBBB"]}')) === '{"mode":"lss","avoid":["BBBBB"]}', 'said in so many words');
  const k = new Lobby(JSON.parse(JSON.stringify(l.keep()))); ok(k.size === 3, 'it can be written down'); l.tell('CCCCC', null, t); ok(l.size === 2, 'a room that closes is off the list'); t += FORGOTTEN + 1; l.find(any, t); ok(l.size === 0, 'and so is one that nobody has heard from');
}
function codes() {
  const r = dice(1), all = Array.from({ length: 2000 }, () => newCode(r));
  ok(all.every(c => readCode(c) === c) && new Set(all).size > 1990, 'codes are codes, and seldom the same twice');
  const c = all[0]; ok(readCode(` ${c.slice(0, 2).toLowerCase()}-${c.slice(2)} `) === c && readCode(`${c.slice(0, 3)}%20${c.slice(3)}`) === c && readCode('HELLO') === null && readCode('BBBB') === null && readCode('') === null, 'a code may be typed any old way, and has to be one');
}
function lineUp() {
  const s = new Stage(2), a = s.come(4), b = s.come(4), c = s.come(-1);
  ok(a.seat === 4 && b.seat === 0 && c.seat === 1, 'they get the seat they want, or the first that is free', [a.seat, b.seat, c.seat]);
  ok(a.online.host && !b.online.host && a.view!.people.length === 3 && s.players.every(p => JSON.stringify(p.view!.people) === JSON.stringify(a.view!.people)), 'the first is host, and everybody sees the same line-up');
  const secret = s.players.some(p => s.players.some(o => o !== p && JSON.stringify(p.view).includes(o.me.token))); ok(!secret, 'nobody is told what gets somebody else their place back');
  b.online.sit(4); s.run(0.2); ok(b.seat === 0, 'a seat that is taken is taken'); b.online.sit(9); s.run(0.2); ok(b.seat === 9 && a.view!.people[1].seat === 9, 'and one that is not can be had');
  b.online.ready(true); b.online.wear({ outfit: 'outfit-mint', decal: 'decal-bolt', hat: 12, back: 2, parts: 9 }); s.run(0.2);
  ok(a.view!.people[1].ready && a.view!.people[1].outfit === 'outfit-mint' && a.view!.people[1].hat === 12 && a.view!.people[1].back === 2 && a.view!.people[1].parts === 9, 'who is ready, and what they have on, is everybody\'s to see');
  b.online.sit(-1); s.run(0.2); b.online.ready(true); s.run(0.2); ok(b.seat === -1 && !a.view!.people[1].ready, 'somebody who only looks on has nothing to be ready for'); b.online.sit(9);
  b.online.set({ mode: 'lss', minutes: 5, difficulty: 2 }); b.online.start(); s.run(0.2); ok(a.view!.settings.mode === 'toyrun' && !s.room.game, 'what is played, and when, is for the host to say');
  a.online.set({ mode: 'lss', minutes: 5, difficulty: 2 }); s.run(0.2); ok(c.view!.settings.mode === 'lss' && c.view!.settings.difficulty === 2, 'and the host has said');
  a.online.set({ mode: 'lss', minutes: 5, difficulty: 2, mixed: true }); s.run(0.2); ok(c.view!.settings.mixed === true, 'the store can be rearranged as well');
  a.online.leave(); s.run(0.3); ok(b.online.host && b.view!.people.length === 2 && a.over === 'left', 'the host has gone, and whoever has been here longest is host');
}
function starting() {
  const s = new Stage(3), a = s.come(6), b = s.come(2), c = s.come(-1); c.online.sit(-1); s.run(0.2);
  a.online.start(); s.run(0.5);
  ok(s.players.every(p => p.session && p.view!.playing), 'the horn: everybody has a match'); const w = s.w;
  ok(a.session!.me === 6 && b.session!.me === 2 && c.session!.me === -1 && w.shoppers.filter(x => !x.bot).map(x => x.id).join() === '2,6', 'they are who they said they would be, bots are the rest, and whoever is looking on is nobody', w.shoppers.filter(x => !x.bot).map(x => x.id));
  ok(a.session!.w.opts.duration === 600 && w.opts.skill === 0.62, 'it is the match that was set');
  a.online.set({ mode: 'lss', minutes: 5, difficulty: 0 }); a.online.start(); s.run(0.3); ok(s.w === w && s.room.settings.mode === 'toyrun' && a.matches === 1, 'nothing about it changes once it is on');
  s.run(14); const at = { x: w.shoppers[6].x, y: w.shoppers[6].y }; s.run(6);
  ok(w.ms.phase === 'play' && Math.hypot(w.shoppers[6].x - at.x, w.shoppers[6].y - at.y) + w.shoppers[6].score > 0.5, 'what they do on their screens is done in the match');
  const late = s.come(2); ok(late.session?.me === -1 && late.seat === 0 && late.w.tick > 1000, 'somebody who comes in late looks on, with a seat for the next one', [late.session?.me, late.seat]);
  s.run(3); ok(!differences(w, late.w, -1, late.session!.mirror.own.who, { events: false }).length || late.w.tick < w.tick, 'and sees the match that is on');
}
function comingAndGoing() {
  const s = new Stage(4), a = s.come(6), b = s.come(2), c = s.come(3); a.online.start(); s.run(16); const w = s.w, me = () => w.shoppers[6];
  ok(w.ms.phase === 'play' && me().away === 0, 'a match is on');
  s.line(a).cut(); s.run(0.3); ok(me().away > 19 && b.online.host && !b.view!.people[0].here && a.over === 'lost', 'a line goes: their contestant stands there, and somebody else is host', [me().away, a.over]);
  s.run(8); const boxes = me().score; a.come(s.cable()); s.run(0.4);
  ok(me().away === 0 && !me().gone && a.session!.me === 6 && a.matches === 2 && a.online.host && me().score >= boxes - 1, 'back in time: the same contestant, and host again', [me().away, a.session!.me]);
  const { x, y } = me(); s.run(5); ok(Math.hypot(me().x - x, me().y - y) + Math.abs(me().score - boxes) > 0.3, 'and theirs to play');
  // back at any moment: how things stand is always said before the match is handed over
  for (let i = 0; i < 6; i++) { s.line(a).cut(); s.run(0.2 + i * TICK); a.come(s.cable()); s.run(0.4); }
  ok(!s.players.some(p => p.early) && a.matches === 8, 'nobody is given a match before they have been told that it is on', s.players.map(p => p.early));
  // the same person twice
  const old = a.online, line = s.line(a); let why = ''; (old as any).on.over = (x: Why) => { why = x; }; a.come(s.cable()); s.run(0.4);
  ok(why === 'elsewhere' && line.dead && me().away === 0 && a.session!.me === 6 && s.room.people.length === 3, 'here twice: the new page has the place, and the old one is told', [why, me().away]);
  // too long
  s.line(b).cut(); s.run(21.5); ok(w.shoppers[2].gone && s.room.people.length === 2, 'gone too long: out of the match, and out of the room');
  b.come(s.cable()); s.run(0.4); ok(b.session!.me === -1 && s.room.people.length === 3 && b.view!.last === null, 'back too late: they may look on');
  c.online.leave(); s.run(0.4); ok(w.shoppers[3].gone && s.room.people.length === 2, 'whoever leaves is out at once', w.shoppers[3].away);
  // a line that dies without a word
  const l = s.line(a); l.rot(); s.run(9); const still = me().away === 0; s.run(6); ok(still && me().away > 0 && !l.caller.open, 'a line that has gone quiet is taken to have gone', [still, me().away]);
  // somebody whose line is down when it starts has the same twenty seconds from the horn
  const t = new Stage(5), p = t.come(6), q = t.come(2); t.line(q).cut(); t.run(3); p.online.start(); t.run(1); ok(!t.w.shoppers[2].bot && t.w.shoppers[2].away > 19, 'a match starts without waiting for somebody whose line is down, and keeps their place');
  q.come(t.cable()); t.run(20); ok(q.session!.me === 2 && t.w.shoppers[2].away === 0 && !t.w.shoppers[2].gone, 'and they are in it when they are back');
}
function hidden() {
  const s = new Stage(6), a = s.come(6), b = s.come(2); a.online.start(); s.run(14); const w = s.w;
  b.hidden = true; s.run(40); ok(w.shoppers[2].away === 0 && s.line(b), 'a page nobody is looking at is still in the match');
  const waits = b.session!.waits; b.hidden = false; s.run(1.2); const behind = (w.tick - b.w.tick) * TICK;
  ok(behind < 0.4 && b.session!.waits === waits, 'and is back with it at once when somebody does', `${behind.toFixed(2)} s behind`);
  s.run(2); const d = differences(s.w, s.w, 2, 2); ok(!d.length, 'the match can be held against itself', d); // (that the comparison has not come loose)
}
function again() {
  const s = new Stage(7), a = s.come(6), b = s.come(2); a.online.start(); s.run(12); const one = s.w; s.buzzer(); s.run(1.5);
  ok(one.ms.phase === 'ended' && !!a.result && a.result === b.result && a.result === JSON.stringify(outcome(one)), 'the buzzer: the same result on both screens and on the server');
  ok(s.room.game && a.view!.last, 'what is in the air still comes down'); s.run(6);
  ok(!s.room.game && !a.view!.playing && a.view!.people.every(p => p.playing === -1) && JSON.stringify(a.view!.last!.places) === JSON.stringify(outcome(one).places) && a.view!.last!.people.length === 2, 'and then the room is a line-up again, with how it came out');
  ok(a.w.tick === one.tick && !differences(one, a.w, 6, 6, { events: false }).length, 'the last thing on the screen is the last thing that happened', [one.tick, a.w.tick, differences(one, a.w, 6, 6, { events: false }).slice(0, 6)]);
  b.online.sit(11); s.run(0.2); a.online.start(true); s.run(0.5); const two = s.w;
  ok(two !== one && two.opts.seed === one.opts.seed && b.session!.me === 11 && b.matches === 2 && b.w.tick > 5, 'a rematch: the same floor, and whoever wanted to be somebody else is');
  s.run(12); ok(!s.players.some(p => p.over) && two.ms.phase === 'play', 'commands for the last match do no harm in this one', s.players.map(p => p.over));
  s.buzzer(); s.run(8); a.online.start(); s.run(0.5); ok(s.w.opts.seed !== one.opts.seed && s.w.map.floor === 0, 'and otherwise it is a new one, in the usual store');
  const done = () => { s.run(12); s.buzzer(); s.run(8); }, round = (rematch: boolean) => { done(); a.online.start(rematch); s.run(0.5); return s.w.map.floor; };
  done(); a.online.set({ mode: 'toyrun', minutes: 5, difficulty: 1, mixed: true }); a.online.start(); s.run(0.5); const f = s.w.map.floor, g = round(true), h = round(false);
  ok(f > 0 && g === f && h > 0 && h !== f && s.players.every(p => p.session!.w.map.floor === h), 'a rearranged store is another one every time, but for a rematch, and everybody is in the same one', [f, g, h]);
}
function strangers() {
  const s = new Stage(8), a = s.come(0);
  const told = (first: M | null, then: M[] = []) => { const c = s.cable(); let why = ''; c.onmessage = e => { if (typeof e.data === 'string') { const m = JSON.parse(e.data); if (m.t === 'bye') why = m.why; } }; if (first !== null) c.send(first); for (const m of then) c.send(m); s.run(0.3); return { c, get why() { return why; } }; };
  const join = (o: object = {}) => JSON.stringify({ t: 'join', v: 'dev', token: 'x'.repeat(20), seat: 3, ...PLAIN, ...o });
  ok(told(join({ v: 'yesterday' })).why === 'old' && told(join({ v: 'yesterday', hat: undefined, back: 99 })).why === 'old', 'a page from yesterday is told to load again, whatever it thinks that there is to wear');
  ok([join({ token: 'short' }), join({ seat: 16 }), join({ seat: 1.5 }), join({ outfit: '<b>' }), join({ hat: 99 }), join({ parts: '1' }), join({ back: undefined }), '{', 'null', '[]', '{"t":"start","again":true}', '{"t":"__proto__"}', new Uint8Array([3, 1, 2]), 'x'.repeat(LONGEST + 1)].every(m => told(m).why === 'rubbish'), 'whoever does not make sense is shown the door');
  ok(told(join(), [join({ token: 'y'.repeat(20) })]).why === 'rubbish', 'and nobody is two people'); s.run(25);
  const quiet = told(null); s.run(14); /* (ten seconds' patience, looked at every four) */ ok(quiet.why === 'silent' && !quiet.c.caller.open, 'nor does anybody stand in the door saying nothing');
  const flood = told(join({ token: 'z'.repeat(20) })); for (let i = 0; i < 400; i++) flood.c.send('{"t":"ready","on":true}'); s.run(0.3); ok(flood.why === 'rubbish', 'somebody who will not stop talking is stopped');
  s.run(25); ok(s.room.people.length === 1 && !a.over, 'and nobody else has noticed', s.room.people.length);
  for (let i = 1; i < SEATS + ONLOOKERS; i++) s.come(-1); const seats = s.room.people.map(p => p.seat);
  ok(s.room.people.length === SEATS + ONLOOKERS && new Set(seats.slice(0, SEATS)).size === SEATS && seats.slice(SEATS).every(x => x === -1), 'sixteen have seats and eight look on');
  ok(told(join()).why === 'full', 'and then it is full'); a.online.start(); s.run(1); ok(s.players.every(p => p.session), 'they can all see the match');
}
function emptying() {
  const s = new Stage(9), a = s.come(1), b = s.come(2); a.online.start(); s.run(15); for (const p of [a, b]) s.line(p).cut();
  s.run(15); const on = !!s.room.game; s.run(10); ok(on && !s.room.game && s.room.empty, 'a match that everybody has left is over', [on, s.room.empty]);
  const at = s.now; ok(Math.abs(s.room.closes - s.now * 1000 - EMPTY) < 10000 && !s.room.closed, 'the room is still there');
  s.now += 8 * 60; const c = s.come(5); ok(c.online.host && c.view!.people.length === 1 && c.view!.settings.mode === 'toyrun', 'for whoever comes back'); c.online.leave(); s.run(0.3);
  s.now += 9.9 * 60; s.run(0.1); const open = !s.room.closed; s.now += 12; s.run(0.1); ok(open && s.room.closed && s.now - at > 17 * 60, 'and closes ten minutes after the last of them', [open, s.room.closed]);
}
function stopping() {
  const s = new Stage(10), a = s.come(1), b = s.come(2); a.online.start(); s.run(12); s.room.closing = true; s.run(1); ok(s.room.game && !a.over, 'a server that is to stop sees the match to its end');
  s.buzzer(); s.run(9); ok(a.over === 'restart' && b.over === 'restart' && s.room.closed && !!a.result, 'and then sends everybody home', [a.over, b.over]);
}
/** The server falls over in the middle of a match, and the room is opened again from what was written down. */
function waking() {
  const boxes = (w: Stage['w']) => w.shoppers.map(o => `${o.score} ${o.tote} ${o.cartId >= 0 ? w.carts[o.cartId].items : ''}`).join('|');
  const s = new Stage(31), [a, b, c, d] = [6, 2, 3, 9].map(i => s.come(i)); a.online.set({ mode: 'toyrun', minutes: 5, difficulty: 2 }); s.run(0.3); a.online.start(); s.run(70);
  const kept = s.kept(), then = boxes(s.w), tick = s.w.tick, pushing = s.w.shoppers.filter(o => !o.bot && o.state === 'cart').length; s.run(4); const seen = a.w.tick; s.restart(kept);
  ok(s.w.tick === tick && boxes(s.w) === then && s.w.shoppers.some(o => o.score > 0), 'the match is where it was when it was written down, with everybody\u2019s boxes', [s.w.tick, tick]);
  for (const p of [a, b, c]) p.come(s.cable()); s.run(1);
  ok(s.w.tick === tick && a.view!.waiting === 1 && a.view!.playing && a.session!.me === 6 && a.w.tick === tick && seen > tick, 'it waits for whoever is not back yet, and those who are see where it stands', [s.w.tick - tick, a.view!.waiting]);
  ok([a, b, c].every(p => !p.over), 'nobody takes the quiet for a line that is down'); d.come(s.cable()); s.run(1);
  ok(s.w.tick > tick + 30 && a.view!.waiting === 0 && [6, 2, 3, 9].every(i => s.w.shoppers[i].away === 0) && s.w.shoppers.filter(o => !o.bot && o.state === 'cart').length >= pushing - 1, 'when they all are it goes on, and nobody has had to let go of anything', [s.w.tick - tick, pushing]);
  ok(a.online.host && a.view!.people.map(p => p.seat).join() === '6,2,3,9' && a.view!.settings.difficulty === 2, 'the same people in the same places');
  // one of them does not come back
  s.run(5); s.restart(s.kept(), 3); for (const p of [a, b, c]) p.come(s.cable()); s.run(5); const waits = s.w.shoppers[9].away; s.run(3); const away = s.w.shoppers[9].away;
  ok(waits === 0 && away > 15 && a.view!.waiting === 0, 'six seconds is as long as it waits, and then whoever is missing has twenty more', [waits, away]); s.run(19); ok(s.w.shoppers[9].gone && s.room.people.length === 3, 'after which they are out');
  // somebody who was already missing has what was left to them, and somebody who leaves is not waited for
  s.line(b).cut(); s.run(12); const left = s.w.shoppers[2].away; s.restart(s.kept()); a.come(s.cable()); s.run(0.5); ok(a.view!.waiting === 1, 'whoever had gone already is not waited for', a.view!.waiting); c.come(s.cable()); s.run(0.5); ok(Math.abs(s.w.shoppers[2].away - left) < 1.2 && left < 9, 'and has as long as they had', [left, s.w.shoppers[2].away]);
  // the end of it is written down as well
  s.buzzer(); s.run(4); const end = s.kept(), out = JSON.stringify(s.room.last); s.restart(end); a.come(s.cable()); c.come(s.cable()); s.run(8); ok(!s.room.game && JSON.stringify(a.view!.last) === out && out.length > 20 && s.notes.length === 1 && s.notes[0].restarts === 4 && s.notes[0].gap < 100, 'a restart between the buzzer and the sweeping up changes nothing', s.notes);
  // another build cannot go on with it, and nobody comes back to a room for ever
  a.online.start(); s.run(15); const m = s.kept(); s.restart(m, 1, k => { k.match!.v = 'yesterday'; }); a.come(s.cable()); s.run(0.5); ok(!s.room.game && a.view!.people.map(p => `${p.seat}${p.here ? '' : ' away'}`).join() === '6,2 away,3 away' && a.seat === 6 && !a.view!.playing, 'a server with another version of the match has the room, and the people, and not the match', [!s.room.game, a.view!.people.map(p => `${p.seat}${p.here ? '' : ' away'}`), a.seat, a.view!.playing]);
  s.restart(m); s.run(25); const still = !!s.room.game; s.run(2); ok(still && !s.room.game && s.room.empty && !s.room.closed, 'and if nobody comes, it is over', [!!s.room.game, s.room.people.map(p => [p.seat, p.playing, (s.now * 1000 - p.gone) / 1000]), s.room.closed]); s.now += 600; s.run(0.1); ok(s.room.closed, 'and the room closes in the end');
  // a line-up is as it was, too
  const t = new Stage(32), p = t.come(4), q = t.come(7); q.online.ready(true); t.run(0.2); t.restart(t.kept(), 5); q.come(t.cable()); p.come(t.cable()); t.run(0.3); ok(p.online.host && t.room.people.map(o => o.seat).join() === '4,7' && !t.room.game, 'a line-up is as it was');
}
function limits() {
  const at = 1e12, a = new Allowance(WRONG); let n = 0; while (a.may('x', at) && n < 99) { a.use('x', at); n++; }
  ok(n === WRONG.most && a.may('y', at) && !a.may('x', at + WRONG.every * 0.9) && a.may('x', at + WRONG.every * 1.1), 'so many codes, and then one now and again', n);
  let tries = 0; for (let t = at; t < at + 3600e3; t += 1000) if (a.may('z', t)) { a.use('z', t); tries++; } ok(tries < 300 && 21 ** 5 / tries / 24 > 500, 'at that rate it takes years to have tried them all', `${tries} an hour`);
  a.use('x', at + 1e9); ok(a.size === 1, 'whoever has not been heard of for a while is forgotten', a.size); ok(OPENING.most >= 4, 'an evening may take a few rooms');
  ok(addressOf('::ffff:10.0.0.7') === '10.0.0.7' && addressOf('10.0.0.7') === '10.0.0.7' && addressOf('2001:0db8:0:1::5') === addressOf('2001:db8:0:1:ffff:1:2:3') && addressOf('2001:db8:0:2::5') !== addressOf('2001:db8:0:1::5') && addressOf('::1') === '0:0:0:0::/64' && addressOf('fe80::1%eth0') === 'fe80:0:0:0::/64', 'one address, however it is written', addressOf('2001:0db8:0:1::5'));
  // somebody has been guessing. A room that is there and one that is not are not to be told apart, whatever they try
  const k = new Keeper(new Room('BBBBB', Keeper.now(), dice(1))), sock = () => { const on: Record<string, ((e: any) => void)[]> = {}, said: string[] = [], z = { said, on: (t: string, e: any = {}) => { for (const f of [...(on[t] ?? [])]) f(e); }, send(m: any) { said.push(typeof m === 'string' ? m : 'news'); }, close() { said.push('closed'); }, addEventListener(t: string, f: any) { (on[t] ??= []).push(f); } }; return z; };
  const join = (token: string, v = VERSION) => JSON.stringify({ t: 'join', v, token, seat: 3, ...PLAIN }), friend = sock(); k.open(friend); friend.on('message', { data: join('a-friend-who-was-here-first') });
  const heard = [join('somebody-who-is-guessing'), join('somebody-who-is-guessing', 'yesterday'), 'what', '', 'x'.repeat(5000), new ArrayBuffer(8), JSON.stringify({ t: 'pong', n: 1 })].map(data => [k, undefined].map(room => { const z = sock(); barred(z as any, room); z.on('message', { data }); z.on('message', { data }); return z.said.join(); }));
  ok(heard.every(([a, b]) => a === b && /^{"t":"bye","why":"tries"[^{]*},closed$/.test(a)) && k.room.people.length === 1, 'whoever has tried too many hears the same from a room and from none, whatever they say', heard);
  const again = sock(); barred(again as any, k); again.on('message', { data: join('a-friend-who-was-here-first') }); ok(again.said.some(m => m.includes('"t":"room"')) && !again.said.includes('closed') && friend.said.at(-1) === 'closed', 'and whoever has a place in it gets back to it', again.said); k.drop();
  const s = new Stage(33), p = s.come(4);
  for (let i = 0; i < 80; i++) s.cable(); s.run(0.2); ok([...s.cables].length < 60 && !p.over, 'nobody fills the doorway', [...s.cables].length); s.run(12); ok(s.come(8).seat === 8, 'and it is clear again soon');
}
/** What is written down about a match, for whoever looks after the server. */
function noting() {
  const s = new Stage(34), a = s.come(6), b = s.come(2); a.online.set({ mode: 'toyrun', minutes: 5, difficulty: 2 }); s.run(0.2); a.online.start(); s.run(20); s.line(b).cut(); s.run(3); b.come(s.cable()); s.run(10); s.buzzer(); s.run(2); a.online.report(a.session!.report); b.online.report(b.session!.report); b.online.report(b.session!.report); s.run(6);
  const [n] = s.notes, text = JSON.stringify(n);
  ok(s.notes.length === 1 && n.whole && n.mode === 'toyrun' && n.bots === 2 && n.people === 2 && n.drops === 1 && n.back === 1 && n.restarts === 0 && n.pages.length === 2 && n.updates > 900 && n.late === 0 && n.gap < 60, 'a match leaves a note', text);
  ok(n.pages.every(p => p.trip >= 60 && p.trip < 140 && p.fps > 20 && p.fps < 70), 'with how it was for each of them', text);
  ok(![a.me.token, b.me.token, s.room.code, 'BRAM', 'seat', 'id'].some(x => text.toLowerCase().includes(`"${x}`.toLowerCase())) && !text.includes(a.me.token), 'and nothing about who they were', text);
  const t = new Stage(35), p = t.come(1); p.online.start(); t.run(15); p.online.leave(); t.run(1); ok(t.notes.length === 1 && !t.notes[0].whole, 'so does one that everybody has left');
}
/** Something nobody thought of goes wrong in a room: that one closes, and says so. */
function faults() {
  const say = console.error, heard: string[] = []; let closed = 0, logged = 0; console.error = () => { logged++; };
  const room = new Room('BBBBB', Date.now(), dice(1)), k = new Keeper(room, { closed: () => { closed++; } }), on: Record<string, (e: any) => void> = {};
  k.open({ send: m => { if (typeof m === 'string') heard.push(m); }, close: () => { on.close?.({}); }, addEventListener: (t, f) => { on[t] = f; } });
  on.message({ data: JSON.stringify({ t: 'join', v: 'dev', token: 'x'.repeat(20), seat: 3, ...PLAIN }) }); const fine = heard.length;
  room.run = () => { throw new Error('nobody thought of this'); }; k.call(); on.message({ data: '{"t":"ready","on":true}' }); k.call(); console.error = say;
  ok(fine > 0 && room.closed && closed === 1 && logged === 1 && heard[heard.length - 1].includes('"broken"'), 'when something goes wrong in a room, that room closes and everybody in it is told', [fine, room.closed, closed, logged, heard[heard.length - 1]]);
}
/** All of it at once, by people who do not know what they are doing. Nothing may be thrown, and the line-up has to make sense throughout. */
function mess(seeds = [21, 22, 23]) {
  for (const seed of seeds) {
    const s = new Stage(seed, { delay: 0.05, jitter: 0.1, loss: 0.03 }), r = dice(seed); let wrong = '', matches = 0, was: unknown = null, next = 20;
    for (let i = 0; i < 60 * 240 && !wrong; i++) {
      if (r() < 0.02) {
        const p = s.players[(r() * 30) | 0], q = r(), l = p && s.line(p);
        if (!p) { if (s.players.length < 30) s.player(((r() * 17) | 0) - 1).come(s.cable()); }
        else if (!l) { if (q < 0.5) p.come(s.cable()); }
        else if (q < 0.1) l.cut(); else if (q < 0.13) l.rot(); else if (q < 0.18) p.online.leave(); else if (q < 0.21) l.send(String.fromCharCode(...Array.from({ length: 9 }, () => 32 + r() * 90))); else if (q < 0.24) l.send(new Uint8Array(Array.from({ length: 30 }, (_, k) => (k ? r() * 256 : 3 | ((r() * 16) << 4)))));
        else if (q < 0.4) p.online.sit(((r() * 17) | 0) - 1); else if (q < 0.5) p.online.ready(r() < 0.7); else if (q < 0.6) p.online.set({ mode: r() < 0.5 ? 'lss' : 'toyrun', minutes: 5, difficulty: (r() * 3) | 0 }); else if (q < 0.8) { p.online.start(); s.players.find(o => o.online.host && !o.over)?.online.start(r() < 0.5); } else p.hidden = !p.hidden;
      }
      if (s.room.game && s.w !== was) { was = s.w; matches++; } if (s.room.game && s.w.ms.phase === 'play' && s.w.time > next) { s.buzzer(); next = 5 + r() * 40; }
      s.tick();
      const seats = s.room.people.map(p => p.seat).filter(x => x >= 0), playing = s.room.people.map(p => p.playing).filter(x => x >= 0);
      if (new Set(seats).size !== seats.length) wrong = `two in one seat: ${seats}`; else if (new Set(playing).size !== playing.length) wrong = `two are one contestant: ${playing}`;
      else if (s.room.people.some(p => p.here) && !s.room.host?.here) wrong = 'the host is not here'; else if (!s.room.game && playing.length) wrong = 'playing nothing';
      else if (s.room.game && playing.some(id => s.w.shoppers[id].bot)) wrong = 'a bot has been taken over';
    }
    for (const p of s.players) p.hidden = false; s.run(3);
    // whoever is left sees the room as it is
    const there = s.players.filter(p => s.line(p)?.caller.who), stale = there.filter(p => JSON.stringify(p.view!.people) !== JSON.stringify(s.room.people.map(q => q.view())));
    ok(!wrong && !stale.length && matches > 1 && there.length > 3, `four minutes of anything at all (${seed})`, wrong || `${matches} matches, ${there.length} there, ${stale.length} of them out of date`);
  }
}

// ---------- whole matches ----------
function match(mode: Mode, seed: number, trip: number, open = false) {
  const s = new Stage(seed, { delay: trip / 2000, jitter: trip / 5000, loss: 0.005 }, open ? mode as 'lss' : null), r = dice(seed * 13);
  // (whoever is heard first is host, and on a line like this that need not be whoever came first)
  for (let i = 0; i < SEATS; i++) { const p = s.player(i).come(s.cable()); if (!i) s.run(5, () => !!p.view); } s.run(5, () => s.players.every(p => p.view?.people.length === SEATS));
  const [host] = s.players;
  if (open) { for (const p of s.players) p.online.ready(true); s.run(9, () => s.players.every(p => p.session)); if (mode === 'toyrun') s.w.ms.duration = 300; } else { host.online.set({ mode: mode as 'lss', minutes: 5, difficulty: 1 }); s.run(5, () => host.view!.settings.minutes === 5); host.online.start(); s.run(5, () => s.players.every(p => p.session)); }
  if (host.online.host === open || !s.players.every(p => p.session)) throw new Error(`not everybody has a match: ${s.players.filter(p => !p.session).length} without, and player 0 is ${host.online.host ? '' : 'not '}host`); let { w } = s; s.busy = s.ran = 0;
  // some lose their connection, and all but one of them are back in time. One page is put away
  const plans = s.players.slice(1, 7).map((p, i) => ({ p, at: 25 + i * 22 + r() * 20, away: i ? 1 + r() * 15 : 30, back: 0 })), put = s.players[8]; let cuts = 0;
  // and the server falls over in the middle of it, with what it had written down in the last five seconds to go on with
  const falls = 118 + r() * 25; let kept = s.kept(), at = w.time, down = 0, then = '', gap = 0; const fell: string[] = [];
  const boxes = (o: Stage['w']) => JSON.stringify([o.items.map(i => [i.loc, i.ref]), o.carts.map(c => c.items), o.shoppers.map(x => x.score)]);
  while (s.room.game) {
    if (!down && w.ms.phase === 'play') {
      if (w.time - at >= 5) { kept = s.kept(); at = w.time; then = boxes(w); }
      if (w.time > falls && then) {
        const here = s.players.filter(p => !plans.some(x => x.p === p && x.back > 0 && x.back < Infinity)); // (all but those who are on their way back as it is)
        gap = w.time - at; s.restart(kept, 1.5); w = s.w; down = s.now; if (boxes(w) !== then) fell.push('the boxes were not where they had been');
        for (const p of here) { const plan = plans.find(x => x.p === p && x.back === Infinity) ?? { p, at: -1, away: 0, back: 0 }; plan.back = s.now + 0.2 + r() * 3; if (!plans.includes(plan)) plans.push(plan); }
      }
    } else if (down > 0 && s.now > down + 7.5) { down = -1; if (w.shoppers.some(x => x.away > 0 && !plans.some(o => o.p.me.seat === x.id && o.back < Infinity))) fell.push('somebody who came back is still taken to be away'); if (s.players.some(p => s.line(p) && p.w.tick < 60 * 60)) fell.push('somebody is not in the match'); }
    for (const x of plans) { if (!x.back && w.time > x.at) { const l = s.line(x.p); if (l) { l.cut(); cuts++; } x.back = s.now + x.away; } if (x.back && x.back < Infinity && s.now > x.back) { x.back = Infinity; x.p.come(s.cable()); } }
    put.hidden = w.time > 60 && w.time < 95;
    s.tick(); if (s.now > 1000 + 800) throw new Error('never ended'); if (process.env.STOP && w.time > +process.env.STOP) { console.log('stopped early', s.busy / s.ran); return; }
  }
  s.run(2);
  const says = JSON.stringify(outcome(w)), last = s.room.last!, wrong: string[] = [];
  for (const p of s.players) {
    // (half a minute is too long, and there is no coming late to this one, not even to one's own place)
    if (open && mode === 'lss' && p === plans[0].p && p.over === 'full') continue;
    if (p.result !== says) wrong.push(`player ${p.me.seat} has another result: ${p.result || 'none'}, not ${says}`);
    if (p.w.tick !== w.tick) { wrong.push(`player ${p.me.seat} stopped at step ${p.w.tick} of ${w.tick}${p.over && `, told ${p.over}`}`); continue; }
    const d = differences(w, p.w, p.session!.me, p.session!.mirror.own.who, { events: false }).filter(x => !open || !/^(slopes|pieces|drops|items\[\d+\](\.| has not))/.test(x)); if (d.length) wrong.push(`player ${p.me.seat}: ${d.slice(0, 4).join(' · ')}`);
    if (JSON.stringify(p.view!.last) !== JSON.stringify(last)) wrong.push(`player ${p.me.seat} was told of another match`);
  }
  if (!down) wrong.push('the server never fell over'); wrong.push(...fell);
  if (s.players.some(p => p.early)) wrong.push('somebody was given a match before they had been told that it was on');
  const gone = w.shoppers.filter(x => x.gone).length, best = Math.max(...last.scores), trips = s.room.people.map(p => p.trip), waits = s.players.map(p => p.session!.waits);
  // (out of Last Shopper Standing already, they have no place to give up)
  const late = w.shoppers[plans[0].p.me.seat]; if (open ? gone > 0 : gone > 1 || !(late.gone || late.state === 'out')) wrong.push(`${gone} gave up their place, and contestant ${late.id} was away for half a minute`); if (best < (mode === 'lss' ? 1 : 8)) wrong.push(`nobody did anything: ${last.scores}`);
  const typical = trips.sort((a, b) => a - b)[8]; if (typical < trip || typical > trip * 2 + 60) wrong.push(`a round trip of ${trip} ms was measured as ${typical.toFixed(0)}`);
  console.log(`${wrong.length ? 'FAIL' : 'ok  '} ${mode} seed ${seed}, 16 ${open ? 'strangers' : 'players'} ${trip} ms away, ${w.time.toFixed(0)} s: ${cuts} lost their connection and ${cuts - gone} were back in time, and the server fell over, ${gap.toFixed(1)} s after it had last written the match down. ${wrong.length ? wrong.slice(0, 6).join('\n     ') : `The same on all ${s.players.length} screens and the server: ${last.winners.map(i => w.shoppers[i].name).join(' and ')} on ${best}`}`);
  console.log(`       ${(s.busy / s.ran).toFixed(2)} ms a step for the whole room, measured round trips ${trips[0].toFixed(0)} to ${trips[trips.length - 1].toFixed(0)} ms, the picture stopped short ${Math.min(...waits)} to ${Math.max(...waits)} times`);
  if (wrong.length) process.exit(1);
}

// ---------- which of them to run ----------
const [what, ...a] = process.argv.slice(2);
if (what === 'rules') { if (!a[0]) rules(); else if (a[0] === 'mess') mess(a.length > 1 ? a.slice(1).map(Number) : undefined); else for (const k of a) RULES[k as keyof typeof RULES](); console.log(`${oks} things about a room hold${fails ? `, ${fails} do not` : ''}`); process.exit(fails ? 1 : 0); }
else if (what === 'match') match(a[0] as Mode, +a[1], +a[2], a[3] === 'anybody');
else {
  const jobs = [...['50', '100', '200'].map((trip, i) => ['match', 'lss', String(4 + i), trip]), ...['50', '100', '200'].map((trip, i) => ['match', 'toyrun', String(1 + i), trip]), ['match', 'toyrun', '7', '80', 'anybody'], ['rules', ...Object.keys(RULES).filter((_, i) => i % 2)], ['rules', ...Object.keys(RULES).filter((_, i) => !(i % 2))], ['rules', 'mess']]; let bad = 0;
  const run = (args: string[]) => new Promise<number>(res => { const p = spawn(process.execPath, [process.argv[1], ...args], { stdio: ['ignore', 'pipe', 'pipe'] }); let s = ''; for (const o of [p.stdout, p.stderr]) o.on('data', d => { s += d; }); p.on('close', c => { console.log((c ? `FAIL ${args.join(' ')}\n` : '') + s.trimEnd()); res(c ? 1 : 0); }); });
  Promise.all(Array.from({ length: Math.max(1, availableParallelism()) }, async () => { for (let j; (j = jobs.shift());) { const n = await run(j); bad += n; } })).then(() => { if (bad) console.log(`${bad} failed`); process.exit(bad ? 1 : 0); });
}

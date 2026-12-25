// Two people fight, one of them close to the server and the other a long way off. They are the same person: the same
// habits, the same reactions, and nothing to go by but their own screen. So over enough fights each should win about half,
// and what plainly happened on a screen should be what happened.
//   npm run duels                                              every pair below, and what is asked of them
//   node out/duel-check.cjs fight <ms> <ms> <toy> <seed> <n>   one pair, n fights
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { T, TICK } from '../src/sim/defs';
import { emptyCmd, type Cmd, type Shopper } from '../src/sim/state';
import { threatsTo, type Threat } from '../src/sim/threats';
import { angleDiff } from '../src/sim/util';
import type { World } from '../src/sim/world';
import { Line } from '../src/net/wire';
import { Game, type Seat } from '../src/server/game';
import { RemoteSession } from '../src/client/net/remote';
import { dice } from './room-player';

type Toy = 'fists' | 'bat' | 'noodle';
/** what somebody does with what they see: nobody answers a thing sooner than this after it is on their screen, seconds */
const REACT = 0.2, SPREAD = 0.05;
/** a fight is over when somebody is out cold, or after this long: then whoever is the better off has it */
const LONG = 20;
/** where they fight: the middle of the Court, with nothing in the way */
const RING = { x: 42, y: 42, r: 5 };

/** Somebody who likes a fight. All they know is on the screen, and what they do about it is late by as long as it takes a
 *  person to see it. */
class Fighter {
  private readonly c = emptyCmd(); private readonly saw: { threats: Threat[]; brace: boolean; down: boolean }[] = [];
  private t = 0; private side = 1; private turn = 0; private away = 0; private press = 0; private guard = 0; private dodge = 0; private wind = 0; private rest = 0;
  private answered = ''; private late: number; private readonly bin: Threat[] = [];
  constructor(private readonly r: () => number) { this.late = REACT; }
  begin() { this.saw.length = 0; this.away = this.guard = this.dodge = this.wind = this.press = this.rest = 0; this.answered = ''; }
  think(w: World, me: number, him: number): Cmd {
    const { c, r } = this, s = w.shoppers[me], o = w.shoppers[him]; this.t += TICK;
    Object.assign(c, emptyCmd());
    this.saw.push({ threats: threatsTo(w, s, this.bin).filter(t => t.id === him).map(t => ({ ...t })), brace: o.brace, down: o.downT > 0 });
    const n = Math.round(this.late / TICK); while (this.saw.length > n + 1) this.saw.shift();
    const seen = this.saw[0], dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy), at = Math.atan2(dy, dx);
    c.aimYaw = at; c.aimX = o.x; c.aimY = o.y;
    if (s.state !== 'foot' || s.downT > 0) { this.press = 0; return c; }
    // something is coming: some of the time they do the right thing about it
    const th = seen.threats[0], key = th ? th.kind : '';
    if (key !== this.answered) {
      this.answered = key; this.late = REACT + (r() - 0.5) * 2 * SPREAD;
      if (th && r() < 0.65) { if (th.answer === 'guard' && r() < 0.7) this.guard = 0.3 + r() * 0.2; else if (s.dodgeCd <= 0) this.dodge = 0.1; }
    }
    if (this.dodge > 0) { this.dodge -= TICK; const a = at + (this.side * Math.PI) / 2; c.mx = Math.cos(a); c.my = Math.sin(a); c.dodge = true; this.wind = 0; return c; }
    if (this.guard > 0) { this.guard -= TICK; c.brace = true; this.wind = 0; return c; }
    // winding up against somebody who hides behind a guard
    if (this.wind > 0) { this.wind -= TICK; c.attack = this.wind > 0; c.mx = Math.cos(at) * 0.8; c.my = Math.sin(at) * 0.8; return c; }
    if ((this.turn -= TICK) < 0) { this.turn = 0.3 + r() * 0.6; this.side = r() < 0.5 ? -1 : 1; if (r() < 0.22) this.away = 0.35 + r() * 0.5; if (r() < 0.15) this.rest = 0.2 + r() * 0.3; }
    const g = s.gadget, reach = !g ? T.jabRange : g.kind === 'bat' ? T.batRange : T.noodleRange, near = reach + T.shopperR - 0.25, home = Math.hypot(s.x - RING.x, s.y - RING.y) > RING.r;
    this.away -= TICK; this.rest -= TICK;
    if (home) { const a = Math.atan2(RING.y - s.y, RING.x - s.x); c.mx = Math.cos(a); c.my = Math.sin(a); }
    else if (this.away > 0) { const a = at + Math.PI + this.side * 0.5; c.mx = Math.cos(a); c.my = Math.sin(a); c.sprint = true; }
    else { const a = at + (d > near ? 0.25 : d < 0.9 ? 2.4 : 1.35) * this.side; c.mx = Math.cos(a); c.my = Math.sin(a); c.sprint = d > 3.2 || (d > near && seen.down); }
    if (this.away > 0 || this.rest > 0) return c;
    if (seen.brace && d < near + 0.5 && !g && r() < 0.04) { this.wind = T.chargeMin + 0.12 + r() * 0.15; return c; }
    // (a sprint and a press is a tackle)
    const tackle = c.sprint && s.speed > T.tackleMinSpeed && d < 2.9 && !g;
    this.press -= TICK;
    if ((d < near || tackle) && this.press <= 0) this.press = 0.12 + r() * 0.12;
    c.attack = this.press > 0.08; return c;
  }
}

/** One of them, and their end of the line. */
class Page {
  session: RemoteSession | null = null; readonly up: Line; readonly down: Line; readonly mind: Fighter; private lag = 0; private readonly cmd = emptyCmd();
  /** how their contestant was on their own screen when they had seen each step of the match, for a while */
  readonly own = new Map<number, { brace: boolean; dodge: boolean; yaw: number; x: number; y: number }>();
  /** swings of theirs that touched somebody on their own screen: when, and what the match made of it */
  readonly touches: { n: number; kind: string }[] = []; swings = 0;
  constructor(readonly me: number, readonly seat: Seat, trip: number, readonly r: () => number) {
    const one = trip / 2000, how = { delay: one * 0.85, jitter: one * 0.3, loss: 0 }; this.up = new Line(how, r); this.down = new Line(how, r); this.mind = new Fighter(r);
  }
  /** a sixtieth of a second at their end */
  tick(now: number, fighting: (w: World) => boolean) {
    if (!this.session) {
      const [m, ...rest] = this.down.arrived(now); if (!m) return;
      this.session = new RemoteSession({ send: x => this.up.send(x, now0.t), receive: () => this.down.arrived(now0.t) }, m); for (const x of rest) this.session.mirror.hear(x);
      const a = this.session.ahead!, ask = a.ask.bind(a);
      a.ask = (n, c, part) => {
        const w = this.session!.w, was = a.s.atkT, kind = a.s.atkKind, said = ask(n, c, part), s = a.s;
        this.own.set(w.tick, { brace: s.brace, dodge: s.dodgeT > 0, yaw: s.yaw, x: s.x, y: s.y }); this.own.delete(w.tick - 200);
        if (was > 0 && s.atkT <= 0 && s.downT <= 0 && kind in REACH) { this.swings++; if (touches(s, w.shoppers[1 - this.me], kind)) this.touches.push({ n, kind }); }
        return said;
      };
    }
    this.lag += TICK; if (this.r() < 0.2) return; // (frames as uneven as they are)
    const s = this.session, dt = this.lag; this.lag = 0;
    s.follow(this.me); s.advance(dt, fighting(s.w) ? Object.assign(this.cmd, this.mind.think(s.w, this.me, 1 - this.me)) : Object.assign(this.cmd, emptyCmd()), {}, 5);
  }
}
const now0 = { t: 0 };
const REACH: Record<string, [number, number]> = { jab: [T.jabRange, T.jabArc], haymaker: [T.jabRange + 0.1, T.jabArc], charge: [T.chargeRange, T.jabArc], bat: [T.batRange, T.batArc], homer: [T.batRange + 0.1, T.batArc], noodle: [T.noodleRange, T.noodleArc] };
/** by the rules of the match, on one screen: does this swing touch them? */
function touches(s: Shopper, o: Shopper, kind: string): boolean {
  const [range, arc] = REACH[kind], dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy);
  return o.state === 'foot' && o.protect <= 0 && o.dodgeT <= 0 && d <= range + T.shopperR && (d <= 0.5 || Math.abs(angleDiff(Math.atan2(dy, dx), s.aimYaw)) <= arc);
}

interface Told { trips: [number, number]; toy: Toy; wins: [number, number]; even: number; dealt: [number, number]; touched: [number, number]; robbed: [number, number]; guarded: [number, number]; ignored: [number, number]; far: number[]; time: number }

function fight(trips: [number, number], toy: Toy, seed: number, rounds: number): Told {
  const game = new Game({ mode: 'toyrun', seed, duration: 36000, shoppers: 2, humans: [0, 1], skill: 0.6, skipIntro: true }), w = game.w, r = dice(seed * 77 + 5);
  const pages = trips.map((t, i) => new Page(i, game.join(i), t, dice(seed * 131 + i * 17 + 1)));
  const out: Told = { trips, toy, wins: [0, 0], even: 0, dealt: [0, 0], touched: [0, 0], robbed: [0, 0], guarded: [0, 0], ignored: [0, 0], far: [], time: 0 };
  // what the match said came of each swing, by who swung: the step it was over, and the last of their commands it had had
  const landed: { n: number; tick: number; kind: string }[][] = [[], []], over: [number, number] = [0, 0];
  let from = 0, till = 0, now = 0;
  const set = () => {
    const a = r() * 6.28; from = w.tick + 45; till = from + LONG * 60;
    for (const s of w.shoppers) {
      const k = s.id ? 1 : -1, x = RING.x + Math.cos(a) * 2.6 * k, y = RING.y + Math.sin(a) * 2.6 * k;
      Object.assign(s, { state: 'foot', x, y, z: 0, vx: 0, vy: 0, vz: 0, kx: 0, ky: 0, comp: T.composure, koT: 0, downT: 0, downImm: 0, stun: 0, protect: 0, rattle: 0, dodgeT: 0, dodgeCd: 0, atkT: 0, atkKind: '', atkCd: 0, shoveCd: 0, tackleCd: 0, tackleT: 0, combo: 0, comboT: 0, charge: 0, holdT: 0, flyT: 0, yaw: Math.atan2(-Math.sin(a) * k, -Math.cos(a) * k),
        gadget: toy === 'fists' ? null : { kind: toy, ammo: 999, reload: 0 }, hands: false });
    }
    pages.forEach(p => p.mind.begin());
  };
  for (const c of w.carts) { c.x = 4 + c.id * 3; c.y = 4; } // (out of the way)
  set();
  const swung = w.shoppers.map(() => 0);
  while (rounds > 0) {
    now += TICK; now0.t = now;
    w.ms.seg = null;
    for (const p of pages) p.tick(now, m => m.tick >= from && m.tick < till);
    for (const p of pages) for (const m of p.up.arrived(now)) p.seat.inbox.hear(m);
    const was = w.shoppers.map(s => s.atkT); game.step();
    for (const p of pages) for (const m of p.seat.to.out.splice(0)) p.down.send(m, now);
    w.shoppers.forEach((s, i) => { if (was[i] > 0 && s.atkT <= 0) swung[i] = w.tick; });
    for (const e of w.events) {
      if ((e.type === 'hurt' || e.type === 'evade') && e.a !== undefined && e.b !== undefined && e.a >= 0) {
        const by = e.type === 'hurt' ? e.a : e.b, to = 1 - by, kind = e.k ?? '';
        landed[by].push({ n: pages[by].seat.inbox.used, tick: w.tick, kind });
        if (e.type === 'hurt' && kind in REACH) {
          out.dealt[by] += e.n ?? 0; out.far.push(Math.hypot(w.shoppers[0].x - w.shoppers[1].x, w.shoppers[0].y - w.shoppers[1].y) - REACH[kind][0] - T.shopperR);
          // had they a guard up on their own screen by the time it showed them being hit?
          over[to]++; owed.push({ to, at: swung[by], by: w.tick, blocked: w.events.some(x => x.type === 'braceBlock' && x.b === to) || kind === 'charge' });
        }
      }
    }
    for (let i = owed.length - 1; i >= 0; i--) {
      const q = owed[i], p = pages[q.to]; let own; for (let t = q.at - 1; t > q.at - 4 && !own; t--) own = p.own.get(t); // (the last thing they asked for before it was on their screen)
      if (!own) { if (w.tick - q.at > 90) owed.splice(i, 1); continue; }
      owed.splice(i, 1); const o = w.shoppers[1 - q.to], d = Math.hypot(o.x - own.x, o.y - own.y) || 1, front = Math.cos(own.yaw) * (o.x - own.x) + Math.sin(own.yaw) * (o.y - own.y) > 0.6 * d;
      if ((own.brace && front) || own.dodge) { out.guarded[q.to]++; if (!q.blocked) out.ignored[q.to]++; }
    }
    if (w.tick < from) continue;
    const [a, b] = w.shoppers, done = a.state !== 'foot' || b.state !== 'foot' || w.tick >= till;
    if (!done) continue;
    out.time += (w.tick - from) / 60;
    const ca = a.state === 'foot' ? a.comp : 0, cb = b.state === 'foot' ? b.comp : 0;
    if (Math.abs(ca - cb) < 0.5) out.even++; else out.wins[ca > cb ? 0 : 1]++;
    rounds--; set(); w.time = Math.min(w.time, 60);
  }
  pages.forEach((p, i) => { for (const t of p.touches) { out.touched[i]++; if (!landed[i].some(l => l.kind === t.kind && l.n >= t.n - 4 && l.n <= t.n + 24)) out.robbed[i]++; } });
  return out;
}
const owed: { to: number; at: number; by: number; blocked: boolean }[] = [];

const pc = (x: number, y: number) => (y ? ((x / y) * 100).toFixed(1) : '-') + '%';
const at = (l: number[], q: number) => l.slice().sort((a, b) => a - b)[Math.floor((l.length - 1) * q)] ?? 0;
function say(t: Told): string {
  const n = t.wins[0] + t.wins[1] + t.even, line = (i: number) => `\n       at ${String(t.trips[i]).padStart(3)} ms: won ${pc(t.wins[i] + t.even / 2, n)}, ${(t.dealt[i] / n).toFixed(0)} composure a fight · touched on their screen ${t.touched[i]}, nothing came of it ${pc(t.robbed[i], t.touched[i])} · guard or dodge up in time ${t.guarded[i]}, did not count ${pc(t.ignored[i], t.guarded[i])}`;
  return `${t.toy}, ${t.trips[0]} against ${t.trips[1]} ms: ${n} fights of ${(t.time / n).toFixed(1)} s, ${t.even} even${line(0)}${line(1)}\n       hit from out of reach by ${at(t.far, 0.5).toFixed(2)} m, one in twenty by over ${at(t.far, 0.95).toFixed(2)} m`;
}

if (process.argv[2] === 'fight') {
  const [a, b, toy, seed, n] = process.argv.slice(3), t = fight([+a, +b], toy as Toy, +seed, +n);
  console.log(say(t)); console.log('SUM ' + JSON.stringify(t));
} else (async () => {
  // (in half of them the near one has the first seat, and in half the second)
  const NEAR = 20, FAR = 150, jobs: [Toy, number, number][] = [['fists', 1, 24], ['fists', 2, 24], ['bat', 3, 24], ['bat', 4, 24], ['fists', 5, 24], ['fists', 6, 24], ['noodle', 7, 20], ['noodle', 8, 20]];
  const one = ([toy, seed, n]: [Toy, number, number]) => new Promise<Told>((res, rej) => {
    const trips = seed % 2 ? [NEAR, FAR] : [FAR, NEAR], p = spawn(process.execPath, [process.argv[1], 'fight', ...trips.map(String), toy, String(seed), String(n)], { stdio: ['ignore', 'pipe', 'inherit'] }); let s = '';
    p.stdout.on('data', d => { s += d; }); p.on('close', () => { const m = s.match(/^SUM (.*)$/m); m ? res(turned(JSON.parse(m[1]))) : rej(new Error(`${toy} ${seed} never ended`)); });
  });
  /** the near one first */
  const turned = (t: Told): Told => { if (t.trips[0] <= t.trips[1]) return t; for (const k of ['trips', 'wins', 'dealt', 'touched', 'robbed', 'guarded', 'ignored'] as const) t[k].reverse(); return t; };
  const sum = (l: Told[]): Told => l.reduce((a, b) => { const o = { ...a, even: a.even + b.even, time: a.time + b.time, far: a.far.concat(b.far) }; for (const k of ['wins', 'dealt', 'touched', 'robbed', 'guarded', 'ignored'] as const) o[k] = [a[k][0] + b[k][0], a[k][1] + b[k][1]]; return o; });
  const all: Told[] = [], left = jobs.map((_, i) => i);
  await Promise.all(Array.from({ length: Math.min(jobs.length, availableParallelism()) }, async () => { for (let i; (i = left.shift()) !== undefined;) all[i] = await one(jobs[i]); }));
  let bad = 0; const ok = (c: boolean, label: string, detail: string) => { if (!c) bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${label} · ${detail}`); };
  const toys = [...new Set(jobs.map(j => j[0]))].map(toy => sum(all.filter(t => t.toy === toy))), t = sum(all), n = t.wins[0] + t.wins[1] + t.even;
  for (const x of toys) console.log(say(x));
  // (how far off half a fair fight comes out by luck alone: a third of what is let pass)
  const won = (t.wins[0] + t.even / 2) / n; ok(Math.abs(won - 0.5) < 0.12, `${NEAR} ms against ${FAR} ms comes out even`, `the near one won ${pc(won, 1)} of ${n} fights`);
  for (const x of toys) { const d = x.dealt[0] / (x.dealt[0] + x.dealt[1]); ok(Math.abs(d - 0.5) < 0.07, `${x.toy}: both do as much harm`, `the near one ${pc(d, 1)} of it`); }
  for (const i of [0, 1]) ok(t.robbed[i] < t.touched[i] * 0.16, `at ${t.trips[i]} ms, a blow that lands on their screen lands`, `${pc(t.robbed[i], t.touched[i])} of ${t.touched[i]} came to nothing`);
  for (const i of [0, 1]) ok(t.ignored[i] < t.guarded[i] * 0.14, `at ${t.trips[i]} ms, a guard or a dodge that is up in time counts`, `${pc(t.ignored[i], t.guarded[i])} of ${t.guarded[i]} did not`);
  const reach = at(t.far, 0.95); ok(reach < 1.05, 'nobody is hit from a long way off', `one blow in twenty from more than ${reach.toFixed(2)} m out of reach`);
  console.log(bad ? `${bad} failed` : 'all duels as they should be'); process.exit(bad ? 1 : 0);
})();

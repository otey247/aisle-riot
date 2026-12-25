// Is a player's own contestant where this page says they are, before the server has said so? (src/client/net/ahead.ts)
//   npm run ahead                                                  everything, on every core
//   node out/ahead-check.cjs match <mode> <seed> <trip> <who> <seconds>
//                                                                  part of a match, on a line that takes `trip` milliseconds
//                                                                  there and back. WHY=1 names what was not the same
// Somebody is at the controls of the game's own session: a bot's brain (`plain`), one who goes for everybody and presses
// everything (`trouble`), or one who takes every ramp there is (`stunts`). For every command: where it was worked out to
// have got them the moment it was given, against where the match had them when it had had it. How far the picture of them
// had to be put right, what was seen and heard of their own moves and when, and what it all costs.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { T, TICK, type Mode } from '../src/sim/defs';
import { CART_FRONT, CART_REAR } from '../src/sim/cart';
import { rampSites } from '../src/sim/ramps';
import { emptyCmd, type Cmd, type Shopper, type SimEvent } from '../src/sim/state';
import { wrapAngle } from '../src/sim/util';
import type { World } from '../src/sim/world';
import { Line } from '../src/net/wire';
import { Game } from '../src/server/game';
import { RemoteSession } from '../src/client/net/remote';
import { Hands, dice } from './room-player';

/** what the plan asks for (docs/multiplayer-plan.md, step 5) when there and back takes 100 ms and nobody is hitting them or
 *  up against them: the share of commands within a centimetre. And what is asked of a line twice as long */
const WANT: Record<number, { cart: number; foot: number }> = { 100: { cart: 0.95, foot: 0.88 }, 200: { cart: 0.92, foot: 0.8 } };
/** put right by more than this in a sixtieth of a second, metres, the picture of them jumps; and in how many of its frames
 *  it may, when nobody has hit them */
const JOLT = 0.1, JOLTS = 0.001;
/** milliseconds, on the average, for each step of the match that is heard of. (Alone on a machine it is nearer a third of one) */
const COST = 3;

type Who = 'plain' | 'trouble' | 'stunts';
type Hand = (w: World, id: number) => Cmd | null;
const MOVES = ['dodge', 'vault', 'land', 'jab', 'swing', 'chargeStart', 'tackle', 'tackleMiss', 'taunt', 'boost', 'grip', 'release', 'launch', 'trickGo', 'dart', 'reload', 'rideEnter', 'rideExit'], WHEELS = ['cartJump', 'cartLand'];
/** what somebody else does to them, by what happened */
const BLOWS = new Set(['hurt', 'knockdown', 'ram', 'shoveHit', 'batHit', 'dartHit', 'ballHit', 'slip', 'tackleHit', 'slam', 'broadside', 'braceBlock', 'ko', 'respawn', 'jabHit', 'stagger', 'noodleHit', 'strike']);
/** what comes of one part of a match, on its way to be added up */
interface Told { trip: number; who: Who; cart: [number, number]; foot: [number, number]; early: number; late: number; never: number; twice: number; frames: number; jolts: number; cost: number; launches: number }

/** Somebody who goes for whoever is nearest and presses everything. */
function brawler(r: () => number) {
  const c = emptyCmd(), left: Record<string, number> = {}; let t = 0, side = 0;
  return (w: World, id: number): Cmd => {
    const s = w.shoppers[id], o = w.shoppers.filter(o => o.id !== id && (o.state === 'foot' || o.state === 'cart') && o.downT <= 0).sort((a, b) => Math.hypot(a.x - s.x, a.y - s.y) - Math.hypot(b.x - s.x, b.y - s.y))[0] ?? s;
    const dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy) || 1; if (++t % 40 === 0) side = (r() - 0.5) * 2;
    const way = Math.atan2(dy, dx) + (d < 3 ? side : Math.sin(t / 50 + id) * 0.5);
    c.mx = Math.cos(way) * (d < 1.1 ? 0.3 : 1); c.my = Math.sin(way) * (d < 1.1 ? 0.3 : 1); c.aimYaw = Math.atan2(dy, dx); c.aimX = o.x; c.aimY = o.y; c.throttle = 1; c.steer = Math.max(-1, Math.min(1, wrapAngle(way - s.yaw) * 2)); c.sprint = d > 2 && t % 500 < 400;
    for (const [k, often, long] of [['attack', d < 3.5 ? 0.12 : 0.01, 8], ['attack', 0.004, 40], ['dodge', 0.008, 5], ['brace', 0.006, 40], ['taunt', 0.002, 4], ['interact', 0.02, 6], ['interact', 0.004, 90], ['release', 0.002, 4]] as const) { if (r() < often) left[k] = Math.ceil(r() * long); if (left[k] > 0) left[k]--; c[k] = left[k] > 0; }
    c.actions = r() < 0.01 ? [{ a: 'hands' }] : [];
    return c;
  };
}

const WHY_NOT = new Set(['impactImm', 'lastHurt', 'comp', 'evadeT', 'outAt', 'place', 'score', 'cart.spillProt', 'bot']), num = (x: unknown) => (typeof x === 'number' ? +x.toFixed(3) : x);

/** Somebody who takes a ramp every few seconds, in a cart or one of the little cars, with a trick on the way. The match is
 *  made to put one in front of them. */
function stunts(w: World, id: number, r: () => number): Hand {
  const sites = rampSites(w.map, w.nav).filter(q => q.dash), c = emptyCmd(); let n = 0, ramp = -1, aim = 0, turn = 0;
  const stage = () => {
    if (w.ms.phase !== 'play' || w.tick % 300 !== 0) return;
    const s = w.shoppers[id], q = sites[Math.floor(r() * sites.length)], a = Math.atan2(q.y - q.ry, q.x - q.rx), go = { x: q.rx, y: q.ry, z: 0, vz: 0, yaw: a, vx: Math.cos(a) * 5, vy: Math.sin(a) * 5, driver: id, fly: 0, ramp: -1 };
    if (ramp >= 0) w.removePiece(w.pieces[ramp], 'dismantle');
    ramp = w.addPiece('ramp', id, q.x, q.y, q.rot).id; aim = a; turn = (r() - 0.5) * 1.5;
    for (const o of w.rides) if (o.driver === id) o.driver = -1;
    const cart = w.carts[s.cartId]; if (cart?.driver === id) cart.driver = -1;
    if (++n % 3 && cart) { Object.assign(cart, go, { air: false }); s.state = 'cart'; s.rideId = -1; } else { const o = w.rides.find(o => o.driver < 0)!; Object.assign(o, go); s.state = 'ride'; s.rideId = o.id; }
    Object.assign(s, { downT: 0, stun: 0, noGrip: 0, protect: 0, downImm: 0, comp: T.composure });
  };
  const step = w.step.bind(w); w.step = () => { stage(); step(); };
  return (m, id) => {
    const s = m.shoppers[id], o = s.state === 'cart' ? m.carts[s.cartId] : s.state === 'ride' ? m.rides[s.rideId] : null, up = !!o && o.fly > 0;
    c.throttle = 1; c.sprint = true; c.steer = up ? turn : o ? Math.max(-1, Math.min(1, wrapAngle(aim - o.yaw) * 2)) : 0; c.aimYaw = aim; c.taunt = up && o.fly > 0.15 && o.fly < 0.3; c.attack = m.tick % 300 > 20 && m.tick % 300 < 26;
    return c;
  };
}

/** a contestant and whatever they are pushing, as the simulation has them: what can touch something */
function outline(w: World, s: Shopper) {
  if (s.state !== 'foot' && s.state !== 'cart' && s.state !== 'ride') return [];
  const c = s.state === 'cart' ? w.carts[s.cartId] : null, parts = [{ x: s.x, y: s.y, r: s.state === 'ride' ? T.rideR : T.shopperR }];
  if (c) for (const f of [CART_FRONT, CART_REAR]) parts.push({ x: c.x + Math.cos(c.yaw) * f, y: c.y + Math.sin(c.yaw) * f, r: T.cartR });
  return parts;
}
const touching = (w: World, me: number) => {
  const s = w.shoppers[me], mine = outline(w, s);
  return w.shoppers.some(o => o.id !== me && Math.abs(o.x - s.x) < 4 && Math.abs(o.y - s.y) < 4 && outline(w, o).some(a => mine.some(b => Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r + 0.1)));
};

/** Everything there is to know about one contestant, for WHY: what was worked out against what was so. */
const NOT_SAID = new Set(['impactImm', 'lastHurt', 'lastAttacker', 'bump', 'comp', 'evadeT', 'outAt', 'place', 'score', 'cart.spillProt', 'bot']);
function flat(w: World, me: number) {
  const o: Record<string, unknown> = {}, s = w.shoppers[me], put = (n: string, x: object) => { for (const [k, v] of Object.entries(x)) if (typeof v !== 'object' && !NOT_SAID.has(n + k)) o[n + k] = v; };
  put('', s); if (s.act) put('act.', s.act); if (s.state === 'cart') put('cart.', w.carts[s.cartId]); if (s.state === 'ride') put('ride.', w.rides[s.rideId]);
  return o;
}

const at = (l: number[], q: number) => l.slice().sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * q))] ?? 0, mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);
const near = (l: number[]) => l.filter(d => d <= 0.01).length, pc = (x: number) => `${(x * 100).toFixed(1)}%`;

function play(mode: Mode, seed: number, trip: number, who: Who, secs: number) {
  const me = 2, game = new Game({ mode, seed, duration: 600, shoppers: 16, humans: [me], skill: 0.62, skipIntro: true }), w = game.w, r = dice(seed * 77);
  const one = trip / 2000, how = { delay: one * 0.85, jitter: one * 0.3, loss: 0 }, up = new Line(how, dice(seed + 1)), down = new Line(how, dice(seed + 2)), seat = game.join(me);
  const brain = new Hands(), hand: Hand = who === 'trouble' ? brawler(dice(seed + 9)) : who === 'stunts' ? stunts(w, me, dice(seed + 9)) : (w, id) => brain.think(w, id), cmd = emptyCmd();
  let now = 0, lag = 0, session: RemoteSession | null = null;
  // where each command was thought to have got them, and how far out that was: alone, up against somebody, or being hit
  const guess = new Map<number, { x: number; y: number; at: number; state: string }>(), out = { cart: [] as number[], foot: [] as number[], touch: [] as number[], hit: [] as number[] };
  const slides: number[] = [], knocks: number[] = [], jolts: string[] = [], ask: number[] = [], hear: number[] = []; let hit = -99, touched = -99;
  const early: { type: string; n: number }[] = [], late: string[] = [], never: string[] = [], twice: string[] = []; let told = 0;
  const real = new Map<number, Record<string, unknown>>(), thought = new Map<number, Record<string, unknown>>(), why = !!process.env.WHY;

  const begin = (m: Uint8Array) => {
    const s = session = new RemoteSession({ send: x => up.send(x, now), receive: () => down.arrived(now) }, m), a = s.ahead!; brain.take(s.w, me);
    const ours = (e: SimEvent) => (e.a === me && MOVES.includes(e.type)) || (WHEELS.includes(e.type) && (e.b === me || (s.w.shoppers[me].state === 'cart' && e.a === s.w.shoppers[me].cartId)));
    // how far they are drawn in a frame that they did not go themselves
    const body = (a as unknown as { body: { off: { x: number; y: number }; ease(dt: number): void } }).body, ease = body.ease.bind(body), asked = a.ask.bind(a), heard = a.hear.bind(a);
    body.ease = dt => {
      const { x, y } = body.off; ease(dt); const by = Math.hypot(x - body.off.x, y - body.off.y) * Math.min(1, TICK / dt), knocked = hit >= s.w.tick - 20;
      (knocked ? knocks : slides).push(by); if (by > JOLT && !knocked) jolts.push(`${(by * 100).toFixed(0)} cm at step ${s.w.tick}${touched >= s.w.tick - 12 ? ', up against somebody' : ''}`);
    };
    a.ask = (n, c, part) => {
      const t = performance.now(), said = asked(n, c, part); ask.push(performance.now() - t);
      for (const e of said) if (ours(e)) early.push({ type: e.type, n });
      if (why) thought.set(n, flat((a as unknown as { g: World }).g, me));
      if (a.ahead) guess.set(n, { x: a.s.x, y: a.s.y, at: s.w.tick, state: a.s.state });
      return said;
    };
    a.hear = (used, beat) => {
      // (the World is as the match has it until this is done with it)
      const x = s.w.shoppers[me], g = guess.get(used), all = s.w.events, th = thought.get(used), re = real.get(s.w.tick);
      if (x.downT > 0 || x.stun > 0 || Math.abs(x.kx) + Math.abs(x.ky) > 0.3 || x.state === 'ko' || all.some(e => e.b === me && e.a !== me && e.a !== undefined && BLOWS.has(e.type)) || (who === 'stunts' && s.w.tick % 300 < 2)) hit = s.w.tick;
      if (touching(s.w, me)) touched = s.w.tick;
      if (g) { out[hit >= g.at ? 'hit' : touched >= g.at ? 'touch' : x.state === 'foot' ? 'foot' : 'cart'].push(Math.hypot(g.x - x.x, g.y - x.y)); for (const n of guess.keys()) if (n <= used) guess.delete(n); }
      if (th && re) { const say = (v: unknown) => (typeof v === 'number' ? +v.toFixed(3) : v), d = Object.keys(re).filter(k => (typeof re[k] === 'number' ? !(Math.abs((re[k] as number) - (th[k] as number)) < 0.004) : re[k] !== th[k])); if (d.length) console.log(s.w.tick, used, d.map(k => `${k} ${say(th[k])} is ${say(re[k])}`).join(', ')); thought.delete(used); }
      const t = performance.now(), left = heard(used, beat); hear.push(performance.now() - t);
      for (const e of all) if (ours(e)) {
        const i = early.findIndex(o => o.type === e.type && Math.abs(o.n - used) < 30);
        if (!left.includes(e)) { if (i >= 0) early.splice(i, 1); told++; } else { late.push(e.type); if (i >= 0) { early.splice(i, 1); twice.push(`${e.type} at step ${s.w.tick}`); } }
      }
      while (early.length && early[0].n < used - 40) never.push(early.shift()!.type);
      return left;
    };
  };
  while (w.time < secs) {
    now += TICK; lag += TICK;
    if (!session) { const [m, ...rest] = down.arrived(now); if (m) { begin(m); for (const x of rest) session!.mirror.hear(x); } }
    // (frames as uneven as they are on a phone)
    if (session && r() > 0.25) {
      const s: RemoteSession = session, c = s.w.shoppers[me].state === 'out' ? null : hand(s.w, me), dt = lag; lag = 0; if (s.w.shoppers[me].state === 'out') break;
      if (c) { Object.assign(cmd, c); for (const a of c.actions) s.choose(a); }
      s.follow(me); s.advance(dt, c ? cmd : null, {}, 5);
    }
    for (const m of up.arrived(now)) seat.inbox.hear(m);
    game.step(); if (why) { real.set(w.tick, flat(w, me)); real.delete(w.tick - 200); }
    for (const m of seat.to.out.splice(0)) down.send(m, now);
  }
  const say = (k: keyof typeof out, what: string) => (out[k].length ? `\n       ${what}: ${pc(near(out[k]) / out[k].length)} of ${out[k].length} commands within 1 cm, 95% within ${(at(out[k], 0.95) * 100).toFixed(1)} cm, the worst ${(at(out[k], 1) * 100).toFixed(0)} cm` : '');
  const tally = (l: string[]) => (l.length ? ` (${[...new Set(l)].map(t => `${l.filter(x => x === t).length} ${t}`).join(', ')})` : '');
  console.log(`${mode} seed ${seed}, ${trip} ms there and back, ${who}, ${w.time.toFixed(0)} s` + say('cart', 'on wheels') + say('foot', 'on foot') + say('touch', 'up against somebody') + say('hit', 'being hit')
    + `\n       the picture: put right by over ${JOLT * 100} cm in a sixtieth of a second ${jolts.length} times in ${slides.length}, 99% of them under ${(at(slides, 0.99) * 100).toFixed(1)} cm (${(at(knocks, 0.99) * 100).toFixed(0)} cm when hit)${jolts.length ? ': ' + jolts.slice(0, 4).join('; ') : ''}`
    + `\n       their own moves: ${told} seen at once, ${late.length} when the match said so${tally(late)}, ${never.length} that never were${tally(never)}, ${twice.length} seen twice${twice.length ? ': ' + twice.slice(0, 4).join(', ') : ''}`
    + `\n       ${(mean(ask) * 1000).toFixed(0)} millionths of a second for a command, ${(mean(hear) * 1000).toFixed(0)} for a step heard of (one in a hundred over ${(at(hear, 0.99) * 1000).toFixed(0)})`);
  const sum: Told = { trip, who, cart: [near(out.cart), out.cart.length], foot: [near(out.foot), out.foot.length], early: told, late: late.length, never: never.length, twice: twice.length, frames: slides.length, jolts: jolts.length, cost: mean(hear), launches: w.shoppers[me].stat.jumps };
  console.log('SUM ' + JSON.stringify(sum));
}

// ---------- which of them to run ----------
const [what, ...a] = process.argv.slice(2);
if (what === 'match') play(a[0] as Mode, +a[1], +a[2], (a[3] ?? 'plain') as Who, +(a[4] ?? 60));
else {
  const jobs = [...[1, 3, 4, 5].map(s => ['toyrun', s, 100, 'plain', 50]), ...[2, 6].map(s => ['lss', s, 100, 'plain', 50]), ['toyrun', 1, 100, 'trouble', 50], ['toyrun', 3, 100, 'trouble', 50], ['lss', 5, 100, 'trouble', 50], ['lss', 6, 100, 'trouble', 50],
    ['toyrun', 7, 100, 'stunts', 50], ['toyrun', 3, 200, 'plain', 50], ['toyrun', 5, 200, 'plain', 50], ['lss', 6, 200, 'plain', 50], ['lss', 6, 200, 'trouble', 50], ['toyrun', 8, 200, 'stunts', 50]].map(j => ['match', ...j.map(String)]);
  const sums: Told[] = []; let bad = 0;
  const ok = (cond: boolean, what: string) => { if (!cond) bad++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); };
  const run = (args: string[]) => new Promise<void>(res => {
    const p = spawn(process.execPath, [process.argv[1], ...args], { stdio: ['ignore', 'pipe', 'inherit'] }); let s = ''; p.stdout.on('data', d => { s += d; });
    p.on('close', c => { const [text, sum] = s.split('SUM '); console.log(text.trimEnd()); if (c || !sum) { bad++; console.log(`FAIL ${args.join(' ')} did not get to the end`); } else sums.push(JSON.parse(sum) as Told); res(); });
  });
  // (one core is left alone: what a step costs is measured as well)
  void Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 1) }, async () => { for (let j; (j = jobs.shift());) await run(j); })).then(() => {
    const all = (l: Told[], k: (t: Told) => number) => l.reduce((n, t) => n + k(t), 0);
    console.log('');
    for (const [trip, want] of Object.entries(WANT)) for (const k of ['cart', 'foot'] as const) {
      const l = sums.filter(t => t.trip === +trip), n = all(l, t => t[k][1]), share = all(l, t => t[k][0]) / Math.max(1, n);
      ok(n > 3000 && share >= want[k], `${trip} ms there and back, ${k === 'cart' ? 'on wheels' : 'on foot'}, nobody near: ${pc(share)} of ${n} commands within a centimetre (at least ${pc(want[k])})`);
    }
    const frames = all(sums, t => t.frames), jolts = all(sums, t => t.jolts), early = all(sums, t => t.early), late = all(sums, t => t.late), never = all(sums, t => t.never), twice = all(sums, t => t.twice), cost = all(sums, t => t.cost) / sums.length;
    ok(jolts / frames <= JOLTS, `the picture of them jumps in ${(jolts / frames * 100).toFixed(2)}% of ${frames} frames (at most ${(JOLTS * 100).toFixed(2)}%)`);
    ok(early > 300 && late < early * 0.1 && never < early * 0.1, `${early} of their own moves seen at once, ${late} late and ${never} that never were (at most a tenth of either)`);
    ok(twice <= early * 0.01, `${twice} seen twice (at most one in a hundred)`);
    ok(all(sums, t => t.launches) >= 12, `${all(sums, t => t.launches)} jumps taken`);
    ok(cost < COST, `${cost.toFixed(2)} ms for each step heard of (at most ${COST})`);
    process.exit(bad ? 1 : 0);
  });
}

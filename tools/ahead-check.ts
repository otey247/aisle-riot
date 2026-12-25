// Is a player's own contestant where this page says they are, before the server has said so? (src/client/net/ahead.ts)
//   npm run ahead                                          everything, on every core
//   node out/ahead-check.cjs match <mode> <seed> <trip>    two minutes of a match with a round trip of so many milliseconds,
//                                                          played by a bot's brain at the controls of the game's own session
// For every command: where it was worked out to have got them the moment it was given, against where the match had them
// when it had had it; what each frame of the picture showed; what was seen and heard of their own moves; and the cost.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { T, TICK, type Mode } from '../src/sim/defs';
import { CART_FRONT, CART_REAR } from '../src/sim/cart';
import { emptyCmd, type Cmd, type SimEvent } from '../src/sim/state';
import { wrapAngle } from '../src/sim/util';
import type { World } from '../src/sim/world';
import { Line } from '../src/net/wire';
import { Game } from '../src/server/game';
import { Interp } from '../src/client/gfx/interp';
import { RemoteSession } from '../src/client/net/remote';
import { Hands, dice } from './room-player';

/** what the plan asks for with a round trip of 100 ms, when nobody is hitting them: the share within a centimetre */
/** more than this in a sixtieth of a second, metres, is a jump and not a stride */
const JOLT = 0.1;
const WANT = { cart: 0.95, foot: 0.88 };
const OWN = ['dodge', 'vault', 'land', 'jab', 'swing', 'chargeStart', 'tackle', 'tackleMiss', 'taunt', 'boost', 'grip', 'release', 'launch', 'trickGo', 'dart', 'reload', 'rideEnter', 'rideExit'];
const TOUCHED = new Set(['hurt', 'knockdown', 'ram', 'shoveHit', 'batHit', 'dartHit', 'ballHit', 'slip', 'tackleHit', 'slam', 'crash', 'block', 'ko', 'respawn', 'jabHit', 'bump', 'guardBreak', 'wipeout', 'splat', 'noodleHit']);

/** a cart and whoever is behind it, as the simulation has them: what can touch something */
const shape = (c: { x: number; y: number; yaw: number }, d: { x: number; y: number }) => [CART_FRONT, CART_REAR].map(f => ({ x: c.x + Math.cos(c.yaw) * f, y: c.y + Math.sin(c.yaw) * f, r: T.cartR })).concat({ x: d.x, y: d.y, r: T.shopperR });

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

function play(mode: Mode, seed: number, trip: number, secs: number, brawl: boolean) {
  const humans = [2], me = 2, game = new Game({ mode, seed, duration: 600, shoppers: 16, humans, skill: 0.62, skipIntro: true }), w = game.w, r = dice(seed * 77);
  const one = trip / 2000, how = { delay: one * 0.85, jitter: one * 0.3, loss: 0 }, up = new Line(how, dice(seed + 1)), down = new Line(how, dice(seed + 2)), seat = game.join(me), hands = new Hands(), cmd = emptyCmd(), fists = brawl ? brawler(dice(seed + 9)) : null;
  let now = 0, lag = 0, session: RemoteSession | null = null; const interp = new Interp();
  const guess = new Map<number, { x: number; y: number; at: number }>(), off = { cart: [] as number[], foot: [] as number[], touch: [] as number[], hit: [] as number[] }, cost = { ask: [] as number[], hear: [] as number[] };
  const early: { type: string; n: number }[] = [], late: string[] = [], never: string[] = [], twice: string[] = [], jumps: string[] = [], slides: number[] = [], knocks: number[] = []; let held = 0, steps = 0, dries = 0, told = 0, struck = -9, touched = -9, frames = 0;
  // (WHY=1: what was not the same after a command, when it was not where it was thought to be)
  const kept = new Map<number, Record<string, unknown>>(), thought = new Map<number, Record<string, unknown>>();
  const flat = (w: World) => { const o: Record<string, unknown> = {}, s = w.shoppers[me], put = (n: string, x: any) => { for (const [k, v] of Object.entries(x)) if (typeof v !== 'object') o[n + k] = v; }; put('', s); if (s.act) put('act.', s.act); if (s.state === 'cart') put('cart.', w.carts[s.cartId]); if (s.state === 'ride') put('ride.', w.rides[s.rideId]); return o; };
  const begin = (m: Uint8Array) => {
    const s = session = new RemoteSession({ send: x => up.send(x, now), receive: () => down.arrived(now) }, m); hands.take(s.w, me); interp.reset(s.w);
    // how far the picture of them goes in a frame that they do not go themselves
    const a = s.ahead!, body = (a as any).body, ease = body.ease.bind(body);
    body.ease = (dt: number) => { const { x, y } = body.off; ease(dt); const by = Math.hypot(x - body.off.x, y - body.off.y) * Math.min(1, TICK / dt); frames++; (struck < s.w.tick - 20 ? slides : knocks).push(by); if (by > JOLT && struck < s.w.tick - 20) jumps.push(`${s.w.tick}: ${(by * 100).toFixed(0)} cm in a frame${touched >= s.w.tick - 12 ? ' (touching)' : ''}`); };
    const moved = body.moved.bind(body); body.moved = (f: any, t: any, wear: number) => { if (process.env.EV && Math.hypot(f.x - t.x, f.y - t.y) > 0.1) { const q = (a as any).g.shoppers[me]; console.log('    ', s.w.tick, 'put right by', Math.hypot(f.x - t.x, f.y - t.y).toFixed(2), 'asked', (a as any).asked.length, q.state, q.atkKind, 'atkT', q.atkT.toFixed(2), 'tackleT', q.tackleT.toFixed(2), 'down', q.downT.toFixed(2), 'v', q.vx.toFixed(1), q.vy.toFixed(1), 'k', q.kx.toFixed(1), q.ky.toFixed(1), 'at', q.x.toFixed(2), q.y.toFixed(2)); } moved(f, t, wear); };
    const ask = a.ask.bind(a), hear = a.hear.bind(a);
    a.ask = (n, c, part) => { const t = performance.now(), out = ask(n, c, part); cost.ask.push(performance.now() - t); for (const e of out) if (e.a === me && OWN.includes(e.type)) { early.push({ type: e.type, n }); if (process.env.EV) console.log('    ', s.w.tick, 'ask', n, JSON.stringify(e).slice(0, 90), a.s.atkKind, a.s.combo); } if (process.env.WHY) thought.set(n, flat((a as any).g)); if (a.ahead) guess.set(n, { x: a.s.x, y: a.s.y, at: s.w.tick }); return out; };
    a.hear = (used, beat) => {
      // (the World is as the match has it until this is done with it)
      const x = s.w.shoppers[me], g = guess.get(used);
      for (const e of s.w.events) if (e.b === me && e.a !== me && e.a !== undefined && TOUCHED.has(e.type)) struck = s.w.tick;
      // (or is up against them: which of two carts gives way depends on what somebody else is doing with theirs)
      const cart = x.state === 'cart' ? s.w.carts[x.cartId] : null, round = (o: typeof x) => (o.state === 'cart' ? shape(s.w.carts[o.cartId], o) : o.state === 'foot' ? [{ x: o.x, y: o.y, r: T.shopperR }] : []), mine = round(x);
      if (s.w.shoppers.some(o => o.id !== me && Math.abs(o.x - x.x) < 4 && Math.abs(o.y - x.y) < 4 && round(o).some(a => mine.some(b => Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r + 0.1)))) touched = s.w.tick;
      if (x.downT > 0 || x.stun > 0 || Math.abs(x.kx) + Math.abs(x.ky) > 0.3 || x.state === 'ko') struck = s.w.tick;
      if (g) { const d = Math.hypot(g.x - x.x, g.y - x.y), hit = struck >= g.at, by = !hit && touched >= g.at; off[hit ? 'hit' : by ? 'touch' : x.state === 'foot' ? 'foot' : 'cart'].push(d); if (process.env.EV) { if (g && Math.hypot(g.x - x.x, g.y - x.y) > 0.1) console.log('    ', s.w.tick, 'out by', Math.hypot(g.x - x.x, g.y - x.y).toFixed(2), 'used', used, x.state, 'down', x.downT.toFixed(2), 'v', x.speed.toFixed(1), 'k', x.kx.toFixed(1), x.ky.toFixed(1)); for (const e of s.w.events) if (e.a === cart?.id || e.b === me || e.a === me || e.b === cart?.id) console.log('   ', s.w.tick, 'used', used, a.ahead, JSON.stringify(e).slice(0, 120)); } if (process.env.SHOW && !hit && !by && d > 0.01) { const c = s.w.carts[x.cartId], n = (l: any[]) => Math.min(...l.filter(o => o !== x && o !== c && o.state !== 'cart' && o.state !== 'ko').map(o => Math.hypot(o.x - (x.state === 'cart' ? c.x : x.x), o.y - (x.state === 'cart' ? c.y : x.y)))).toFixed(1); console.log(s.w.tick, x.state, d.toFixed(3), 'cart', n(s.w.carts), 'kid', n(s.w.shoppers), 'z', x.z.toFixed(2), 'speed', x.speed.toFixed(1), x.act?.kind ?? '', x.atkKind, 'dept', x.dept, x.gunkT > 0 ? 'gunk' : '', x.vaultT > 0 ? 'vault' : '', x.dodgeT > 0 ? 'dodge' : '', x.tackleT > 0 ? 'tackle' : ''); } for (const n of guess.keys()) if (n <= used) guess.delete(n); }
      const th = thought.get(used), re = kept.get(s.w.tick); if (th && re) { const d = Object.keys(re).filter(k => !WHY_NOT.has(k) && (typeof re[k] === 'number' ? Math.abs(re[k] as number - (th[k] as number)) > 0.004 : re[k] !== th[k])); if (d.length) console.log(s.w.tick, used, d.map(k => `${k} ${num(th[k])} is ${num(re[k])}`).join(', ')); thought.delete(used); }
      const all = s.w.events, t = performance.now(), left = hear(used, beat); cost.hear.push(performance.now() - t);
      for (const e of all) if (e.a === me && OWN.includes(e.type)) { const i = early.findIndex(o => o.type === e.type && Math.abs(o.n - used) < 30); if (left.includes(e)) { late.push(e.type); if (i >= 0) { twice.push(`${s.w.tick}: ${e.type}`); early.splice(i, 1); } } else if (i >= 0) { early.splice(i, 1); told++; } }
      while (early.length && early[0].n < used - 40) never.push(early.shift()!.type);
      return left;
    };
  };
  while (w.time < secs) {
    now += TICK;
    if (!session) { const [m, ...rest] = down.arrived(now); if (m) { begin(m); for (const x of rest) session!.mirror.hear(x); } }
    lag += TICK;
    if (session && r() > 0.25) {
      const s: RemoteSession = session, x = s.w.shoppers[me], c = x.state === 'out' ? null : fists ? fists(s.w, me) : hands.think(s.w, me), dt = lag; lag = 0; if (x.state === 'out') break;
      if (c) { Object.assign(cmd, c); for (const a of c.actions) s.choose(a); }
      s.follow(me);
      s.advance(dt, c ? cmd : null, { before: () => interp.pre(s.w) }, 5);
      interp.blend(s.w, s.part, s.led);
    }
    for (const m of up.arrived(now)) seat.inbox.hear(m);
    held += (seat.inbox as any).waiting.length; dries += (seat.inbox as any).dry === 1 ? 1 : 0; steps++; game.step(); if (process.env.WHY) { kept.set(w.tick, flat(w)); kept.delete(w.tick - 200); }
    for (const m of seat.to.out.splice(0)) down.send(m, now);
  }
  const at = (l: number[], q: number) => l.slice().sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * q))] ?? 0, within = (l: number[]) => l.filter(d => d <= 0.01).length / Math.max(1, l.length), pc = (x: number) => `${(x * 100).toFixed(1)}%`;
  const say = (k: keyof typeof off) => `${k} ${off[k].length}: ${pc(within(off[k]))} within 1 cm, 95% within ${(at(off[k], 0.95) * 100).toFixed(1)} cm, the worst ${(at(off[k], 1) * 100).toFixed(0)} cm`;
  const tally = (l: string[]) => [...new Set(l)].map(t => `${l.filter(x => x === t).length} ${t}`).join(', ');
  console.log(`${mode} seed ${seed}, ${trip} ms${brawl ? ', looking for trouble' : ''}: ${say('cart')}\n       ${say('foot')}\n       ${say('touch')}\n       ${say('hit')}\n       the picture was put right by more than ${JOLT * 100} cm in a frame ${jumps.length} times in ${frames}, 99% within ${(at(slides, 0.99) * 100).toFixed(1)} cm (${(at(knocks, 0.99) * 100).toFixed(0)} cm when they are hit)${jumps.length ? ': ' + jumps.slice(0, 6).join('; ') : ''}`
    + `\n       ${told} of their own moves shown before the match said so, ${late.length} after (${tally(late)}), ${never.length} that never were (${tally(never)}), ${twice.length} shown twice (${twice.slice(0, 5).join(', ')})\n       ${(cost.ask.reduce((a, b) => a + b, 0) / cost.ask.length * 1000).toFixed(0)} millionths of a second a command and ${(cost.hear.reduce((a, b) => a + b, 0) / cost.hear.length * 1000).toFixed(0)} a step heard of (99%: ${(at(cost.hear, 0.99) * 1000).toFixed(0)}), the picture waited ${session!.waits} times; ${(held / steps).toFixed(1)} commands waiting at the server, which ran out ${dries} times`);
}

const [what, ...a] = process.argv.slice(2);
if (what === 'match') play(a[0] as Mode, +a[1], +a[2], +(a[3] || 60), a[4] === 'brawl');

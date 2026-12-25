// No special player: a match treats everybody in it alike, however many of them are people and wherever they sit.
//   npm run players                              everything, on every core
//   node out/selftest-players.cjs rules          what is said to whom, what a command may hold, who has left (seconds)
//   node out/selftest-players.cjs match <mode> <seed> <players> <seconds> [again]
//                                                a whole match of outside players: commands through the front door, some of
//                                                them rubbish, some missing; connections that drop, come back and give up.
//                                                `again` plays it twice, to see that it comes out the same
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { World } from '../src/sim/world';
import { CONTESTANTS, T, type Mode } from '../src/sim/defs';
import { emptyCmd, type Cmd, type SimEvent } from '../src/sim/state';
import { about, heardBy } from '../src/sim/announce';
import { cleanCommand, giveCommand } from '../src/sim/commands';
import { comeBack, dropOut, quit } from '../src/sim/leaving';
import { botThink, initBot } from '../src/sim/bots';
import { standings } from '../src/sim/modes';
import { handlePos } from '../src/sim/interact';
import { check } from './invariants';

let fails = 0, oks = 0;
const ok = (cond: unknown, what: string) => { if (cond) oks++; else { fails++; console.log('FAIL', what); } };
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const everyone = (n: number) => [...Array(n).keys()];
const match = (mode: Mode, seed: number, shoppers: number, humans: number[], duration = 600) => new World({ mode, seed, duration, shoppers, humans, skill: 0.62, skipIntro: true });

// ---------- what may be said ----------
const NAME = new RegExp(`\\b(${CONTESTANTS.map(c => c.name).join('|')})\\b`, 'g'), YOU = /\byou(r)?\b/i;
/** A line about people names every one of them, and has a wording for each that talks to them instead. */
function lineFaults(w: World, e: SimEvent): string[] {
  const out: string[] = [], named = new Set(e.s!.match(NAME) ?? []), ids = Object.keys(e.you ?? {}).map(Number);
  for (const id of ids) {
    const n = w.shoppers[id].name, mine = heardBy(e, id);
    if (!named.has(n)) out.push(`${n} has a wording of a line they are not in: "${e.s}"`);
    if (new RegExp(`\\b${n}\\b`).test(mine) || !(YOU.test(mine) || /Now look up/.test(mine))) out.push(`${n} hears "${mine}"`);
    for (const o of ids) if (o !== id && !new RegExp(`\\b${w.shoppers[o].name}\\b`).test(mine)) out.push(`${n} does not hear about ${w.shoppers[o].name}: "${mine}"`);
  }
  for (const n of named) if (!ids.some(id => w.shoppers[id].name === n)) out.push(`nobody tells ${n} it is them: "${e.s}"`);
  return out;
}

// ---------- commands ----------
const JUNK: unknown[] = [NaN, Infinity, -Infinity, 1e308, -1e308, 1e9, -0, 7, '1', 'true', '', null, undefined, true, {}, [], [[1]], { a: 1 }, () => 1, 2 ** 53, 0.1];
const ACTS: unknown[] = [null, 3, 'open', [], {}, { a: 'open' }, { a: 'open', item: -1 }, { a: 'open', item: 1.5 }, { a: 'open', item: 1e9 }, { a: 'build', item: NaN }, { a: 'drop', item: '3' }, { a: 'toCart', item: 0 }, { a: 'toTote', item: 40 },
  { a: 'dropGadget', item: { x: 1 } }, { a: 'rot' }, { a: 'cancel' }, { a: 'reload' }, { a: 'hands', v: 'yes' }, { a: 'hands', v: true }, { a: 'constructor', item: 1 }, { a: '__proto__' }, { a: { toString: () => 'open' }, item: 1 }];
function junk(r: () => number): any {
  const c: any = {}, any = () => JUNK[(r() * JUNK.length) | 0];
  for (const k of [...Object.keys(emptyCmd()), 'bot', 'x', '__proto__x']) if (r() < 0.8) c[k] = any();
  if (r() < 0.7) c.actions = Array.from({ length: (r() * 40) | 0 }, () => ACTS[(r() * ACTS.length) | 0]);
  if (r() < 0.5) c.target = { kind: 'cart', id: (r() * 16) | 0 };
  return c;
}
function cmdFaults(w: World, c: Cmd): string[] {
  const out: string[] = [], lim = (k: keyof Cmd, m: number) => { const v = c[k] as number; if (typeof v !== 'number' || !(Math.abs(v) <= m)) out.push(`${k} is ${String(v)}`); };
  for (const k of ['mx', 'my', 'throttle', 'steer'] as const) lim(k, 1);
  lim('aimYaw', 100); for (const k of ['aimX', 'aimY', 'buildX', 'buildY'] as const) lim(k, 1e5);
  for (const k of ['sprint', 'interact', 'attack', 'brace', 'dodge', 'release', 'dismantle', 'taunt'] as const) if (typeof c[k] !== 'boolean') out.push(`${k} is ${String(c[k])}`);
  if (c.target !== null) out.push('a target'); if (c.actions.length > 4) out.push(`${c.actions.length} actions`);
  for (const a of c.actions) if ('item' in a && !w.items[a.item!]) out.push(`item ${String(a.item)}`);
  if (Object.keys(c).sort().join() !== Object.keys(emptyCmd()).sort().join()) out.push(`fields ${Object.keys(c)}`);
  return out;
}

// ---------- the rules, one at a time ----------
type Ev = SimEvent;
/** steps until `t` more seconds of the match have gone, and everything that happened in them */
function go(w: World, t: number, each?: () => void): Ev[] {
  const out: Ev[] = [], end = w.tick + Math.round(t * 60);
  while (w.tick < end && w.ms.phase !== 'ended') { each?.(); w.step(); out.push(...w.events); }
  check(w);
  return out;
}
const has = (ev: Ev[], type: string, b?: number) => ev.some(e => e.type === type && (b === undefined || e.b === b));
const upTo = (w: World, t: number) => { for (let i = 0; i < 6000 && !(w.ms.phase === 'play' && w.time >= t) && w.ms.phase !== 'ended'; i++) w.step(); };

function announcements() {
  const S = [{ id: 3, name: 'Mika' }, { id: 0, name: 'Ace' }] as any[];
  const a = about(S, to => S.map(s => (s === to ? 'You' : s.name)).join(' and ') + ' win.'), e: Ev = { type: 'pa', ...a };
  ok(heardBy(e, 3) === 'You and Ace win.' && heardBy(e, 0) === 'Mika and You win.' && heardBy(e, 5) === 'Mika and Ace win.' && heardBy(e, -1) === 'Mika and Ace win.', 'each winner hears "you", everybody else the names');
  ok(heardBy({ type: 'pa', s: 'Hello.' }, 0) === 'Hello.', 'a line about nobody is the same for everybody');
  ok(!CONTESTANTS.some(c => YOU.test(c.name)) && new Set(CONTESTANTS.map(c => c.name)).size === 16, 'sixteen names, and none of them is "You"');
}

function commands() {
  const w = match('toyrun', 5, 16, [2]), r = dice(9), out = emptyCmd();
  let bad = 0, changed = 0;
  for (let i = 0; i < 20000; i++) { const raw = junk(r), f = cmdFaults(w, cleanCommand(w, raw, out)); if (f.length && bad++ < 5) console.log('  ', f.join(', ')); }
  ok(!bad, '20,000 rubbish commands all come out as something a controller could send');
  // and a real one is passed on exactly as it was sent
  const u = () => r() * 2 - 1;
  for (let i = 0; i < 5000; i++) {
    const c: Cmd = Object.assign(emptyCmd(), { mx: u(), my: u(), sprint: r() < 0.5, throttle: u(), steer: u(), aimYaw: u() * 20, aimX: u() * 400, aimY: u() * 400, interact: r() < 0.5, attack: r() < 0.5, brace: r() < 0.5, dodge: r() < 0.5, release: r() < 0.5, dismantle: r() < 0.5, taunt: r() < 0.5,
      actions: [{ a: 'toCart', item: (r() * w.items.length) | 0 }, { a: 'rot' }, { a: 'hands', v: r() < 0.5 }].slice(0, (r() * 4) | 0) as Cmd['actions'], buildX: u() * 400, buildY: u() * 400 });
    const was = JSON.stringify(c); if (JSON.stringify(cleanCommand(w, c, emptyCmd())) !== was || JSON.stringify(c) !== was) changed++;
  }
  ok(!changed, 'an honest command goes through untouched, and the sender\'s copy is left alone');
  const far = cleanCommand(w, { aimYaw: 1e12 }, emptyCmd()).aimYaw; ok(Math.abs(far) <= Math.PI + 1e-6, 'a heading wound round a million times still points somewhere');
  ok(giveCommand(w, 2, { mx: 1 }) && w.shoppers[2].cmd.mx === 1, 'a player\'s command reaches their contestant');
  const before = JSON.stringify(w.shoppers[4].cmd);
  ok(!giveCommand(w, 4, { mx: 1 }) && JSON.stringify(w.shoppers[4].cmd) === before, 'nobody can command a bot');
  ok(![-1, 16, 1.5, NaN].some(id => giveCommand(w, id, { mx: 1 })) && ![null, undefined, 7, 'mx'].some(raw => giveCommand(w, 2, raw as any)), 'strangers, and things that are not commands, are turned away');
}

function leaving() {
  const G = T.disconnectGrace;
  // Toy Run: off the cart, fair game, and the same contestant if they are back in time
  {
    const w = match('toyrun', 21, 16, everyone(16)), s = w.shoppers[5], hold = () => { for (const p of w.shoppers) giveCommand(w, p.id, { interact: p.id === 5 && p.state === 'foot', throttle: p.id === 5 ? 0.6 : 0, aimYaw: p.yaw }); };
    upTo(w, 1);
    const c = w.carts[s.cartId]; s.x = c.x - Math.cos(c.yaw) * 0.9; s.y = c.y - Math.sin(c.yaw) * 0.9; s.yaw = s.aimYaw = c.yaw;
    for (let i = 0; i < 120 && s.state !== 'cart'; i++) { hold(); w.step(); }
    ok(s.state === 'cart', 'the player has hold of their cart');
    giveCommand(w, 5, { throttle: 1, attack: true, sprint: true, aimYaw: s.yaw });
    dropOut(w, 5); ok(s.away === 0 && s.state === 'cart', 'nothing happens between steps');
    const gone = go(w, 1);
    ok(s.state === 'foot' && c.driver === -1 && c.owner === 5 && has(gone, 'away', 5), 'dropping out lets go of the handle: the cart is still theirs');
    ok(!s.cmd.throttle && !s.cmd.attack && !giveCommand(w, 5, { mx: 1 }), 'and they stand still, whatever arrives late');
    const was = s.comp; w.shoppers[6].x = s.x + 0.7; w.shoppers[6].y = s.y; w.shoppers[6].vx = w.shoppers[6].vy = 0;
    go(w, 1.5, () => giveCommand(w, 6, { attack: (w.tick >> 3) % 2 === 0, aimYaw: Math.atan2(s.y - w.shoppers[6].y, s.x - w.shoppers[6].x) }));
    ok(s.comp < was, 'they can be hit while they are away');
    const score = s.score, cart = s.cartId; comeBack(w, 5); const back = go(w, 0.5);
    ok(s.away === 0 && !s.gone && s.cartId === cart && s.score === score && has(back, 'back', 5) && giveCommand(w, 5, { mx: 1 }), 'back in time: the same contestant, the same things, in control');
    dropOut(w, 5); go(w, G - 0.5); ok(s.away > 0 && !s.gone, 'a second drop gets its own twenty seconds');
    comeBack(w, 5); go(w, 0.1); ok(!s.gone && s.away === 0, 'and coming back in the last half second still counts');
  }
  // Toy Run: too late. The cart is anybody's, everything else is on the floor, and they are not in the standings
  {
    const w = match('toyrun', 22, 16, everyone(16)); upTo(w, 1);
    const s = w.shoppers[7], c = w.carts[s.cartId], shelf = w.map.bays.flatMap(b => b.items.slice()), own = shelf.slice(0, 2), load = shelf.slice(2, 5), stock = shelf.slice(5, 7);
    const take = (id: number) => { const it = w.items[id], b = w.map.bays[it.ref]; b.items.splice(b.items.indexOf(id), 1); return it; };
    for (const id of own) { const it = take(id); it.loc = 2; it.ref = s.id; s.tote.push(id); }
    for (const id of load) { const it = take(id); it.loc = 3; it.ref = c.id; c.items.push(id); }
    const bin = w.addPiece('bin', s.id, s.x + 1.8, s.y, 0);
    for (const id of stock) { const it = take(id); it.loc = 4; it.ref = bin.id; bin.items.push(id); }
    s.prize = 3; check(w); go(w, 0.2);
    ok(s.score > 3 + 6, 'tote, cart, bin and prizes all count while they are in it');
    dropOut(w, 7); const ev = go(w, G + 1);
    ok(s.gone && s.state === 'out' && has(ev, 'left', 7) && s.outAt > 0 && s.cause === 'left', 'after twenty seconds they are out of the show');
    ok(c.owner === -1 && s.cartId === -1 && load.every(id => c.items.includes(id)), 'their cart is nobody\'s, with its load still in it');
    ok(!s.tote.length && own.every(id => w.items[id].loc === 1), 'their tote is on the floor');
    ok(!bin.alive && stock.every(id => w.items[id].loc === 1), 'their bin is taken down and its boxes are on the floor');
    ok(s.score === 0 && !standings(w).includes(s) && standings(w).length === 15, 'and they are not in the standings');
    comeBack(w, 7); go(w, 0.5); ok(s.gone && !giveCommand(w, 7, { mx: 1 }), 'coming back after that is too late');
    // somebody else tags the cart they left
    const o = w.shoppers[8]; w.carts[o.cartId].owner = -1; o.cartId = -1; const hp = { x: 0, y: 0 }; handlePos(c, hp); o.x = hp.x - Math.cos(c.yaw) * 0.8; o.y = hp.y - Math.sin(c.yaw) * 0.8;
    go(w, 4, () => giveCommand(w, 8, { interact: true, aimYaw: c.yaw, aimX: hp.x, aimY: hp.y }));
    ok(c.owner === 8, 'anybody can tag it');
    w.ms.duration = w.time + 1; const end = go(w, 3); ok(w.ms.phase === 'ended' && !w.ms.winners.includes(7) && has(end, 'end'), 'the show goes on without them');
  }
  // Last Shopper Standing: the same twenty seconds, then a place like anybody else's
  {
    const w = match('lss', 23, 16, everyone(16)); upTo(w, 1);
    const s = w.shoppers[4]; dropOut(w, 4); go(w, 5); ok(s.state !== 'out' && s.away > 0, 'one life: still standing after five seconds');
    const ev = go(w, G); ok(s.state === 'out' && s.place === 16 && ev.some(e => e.type === 'eliminated' && e.b === 4 && e.k === 'left'), 'then out, in sixteenth place');
    // put out while they are away: once is enough
    dropOut(w, 9); go(w, 1); const v = w.shoppers[9]; v.comp = 0.5; w.closed[v.dept] = true; go(w, 1); ok(v.state === 'out' && v.away === 0 && v.place === 15 && v.cause !== 'left', 'put out by the store while away: that is what counts');
  }
  // choosing to go, before the horn and after it
  {
    const w = new World({ mode: 'toyrun', seed: 24, duration: 600, shoppers: 16, humans: everyone(16), skill: 0.6, skipIntro: false });
    go(w, 1); ok(w.ms.phase === 'intro', 'the cold open is running'); quit(w, 3); dropOut(w, 4); go(w, 2); ok(!w.shoppers[3].gone && w.shoppers[4].away === G, 'nobody leaves the line-up, and no clock runs, before the horn');
    upTo(w, 0.2); ok(w.shoppers[3].gone && w.shoppers[4].away > G - 1, 'on the horn whoever quit is gone, and the clock starts for the rest');
    quit(w, 6); const ev = go(w, 0.1); ok(w.shoppers[6].gone && has(ev, 'left', 6), 'quitting is at once');
  }
  // people the show is about
  {
    const w = match('toyrun', 25, 16, everyone(16)); upTo(w, 20); let holder = -1, jumped = -1;
    for (let i = 0; i < 60 * 400 && w.ms.phase === 'play' && (holder < 0 || jumped < 0); i++) {
      const g = w.ms.seg;
      if (holder < 0 && g?.kind === 'bounty' && g.phase === 'live') { holder = g.holder; quit(w, holder); go(w, 0.2); ok(w.shoppers[holder].gone && w.ms.seg?.holder !== holder || w.ms.seg?.phase === 'done', 'the front-runner quits: the bounty is closed'); }
      if (jumped < 0 && g?.jump && g.phase === 'live' && !w.shoppers[10].gone) { jumped = 10; g.jump.mine[10] = 19; g.jump.best = 19; g.holder = 10; quit(w, 10); go(w, 0.2); ok(w.ms.seg?.holder !== 10 && g.jump.mine[10] === 0, 'the longest jump leaves with whoever made it'); }
      w.shoppers[1].prize = Math.max(w.shoppers[1].prize, 6); w.step();
    }
    ok(holder >= 0, 'a bounty was called');
  }
  // the golden box, and the last of them out of the door
  for (const mode of ['toyrun', 'lss'] as const) {
    const w = match(mode, 26, 4, everyone(4)); upTo(w, 1);
    for (const p of w.shoppers) quit(w, p.id); go(w, 2); ok(w.shoppers.every(p => p.gone), `${mode}: everybody walks out at once`);
    w.ms.duration = Math.min(w.ms.duration, w.time + 70); go(w, 80); ok(w.ms.phase === 'ended', `${mode}: an empty store still closes`);
  }
  { const w = match('practice', 27, 2, [0]); upTo(w, 1); dropOut(w, 0); go(w, 1); ok(w.shoppers[0].away === 0, 'the practice aisle has nobody to leave'); }
  { const w = match('toyrun', 28, 16, [0]); upTo(w, 1); dropOut(w, 3); quit(w, 99); go(w, 1); ok(w.shoppers[3].away === 0, 'and bots have no connection to lose'); }
}

// ---------- whole matches ----------
function play(mode: Mode, seed: number, n: number, duration: number) {
  const w = match(mode, seed, n, everyone(n), duration), r = dice(seed * 977), said: string[] = [], personal = new Set<number>();
  let h = 0x811c9dc5, drops = 0, backs = 0, left = 0, rubbish = 0;
  const mix = (s: string) => { for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); };
  // each of them is played by a bot's brain sitting outside: it writes a command, which goes over the wire as text
  for (const s of w.shoppers) { s.bot = true; initBot(w, s); s.bot = false; }
  const minds = w.shoppers.map(() => ({ cut: 0, mute: 0 }));
  while (w.ms.phase !== 'ended' && w.tick < 60 * 720) {
    for (const s of w.shoppers) {
      if (s.state === 'out') continue;
      const m = minds[s.id];
      if (s.away > 0) { if (w.time > m.cut) { comeBack(w, s.id); backs++; m.cut = Infinity; } continue; }
      if (m.mute > 0) { m.mute--; continue; } // packets missing: the last command stands
      const q = r();
      if (q < 0.004) m.mute = (r() * 30) | 0;
      else if (q < 0.012) { giveCommand(w, s.id, junk(r)); rubbish++; }
      else if (w.ms.phase === 'play' && q < 0.0121) { drops++; if (r() < 0.15) quit(w, s.id); else { dropOut(w, s.id); m.cut = w.time + r() * 30; } }
      else { const held = s.cmd; s.cmd = emptyCmd(); s.cmd.aimYaw = held.aimYaw; botThink(w, s); const sent = JSON.stringify(s.cmd); s.cmd = held; giveCommand(w, s.id, JSON.parse(sent)); }
    }
    w.step();
    for (const e of w.events) {
      if (e.type === 'left') left++;
      if (e.type === 'pa') { const f = lineFaults(w, e); if (f.length) throw new Error(f[0]); said.push(e.s!); for (const k in e.you) personal.add(+k); }
      mix(JSON.stringify(e));
    }
    if (w.tick % 30 === 0) check(w);
    if (w.tick % 60 === 0) mix(JSON.stringify(w.shoppers.map(s => [s.x, s.y, s.comp, s.score, s.state])));
    for (const s of w.shoppers) if (!s.gone && s.away <= 0 && cmdFaults(w, s.cmd).length) throw new Error(`shopper ${s.id} was handed ${cmdFaults(w, s.cmd)}`);
  }
  check(w);
  if (w.ms.phase !== 'ended') throw new Error('never ended');
  const here = w.shoppers.filter(s => !s.gone);
  if (mode === 'toyrun') { if (w.ms.winners.some(i => w.shoppers[i].gone) || (here.length && !w.ms.winners.length)) throw new Error('wrong winners'); }
  else if (w.shoppers.some(s => !s.place) || !w.ms.winners.length || w.shoppers.filter(s => s.place === 1).length !== w.ms.winners.length) throw new Error('places ' + w.shoppers.map(s => s.place));
  return { sum: (h >>> 0).toString(16).padStart(8, '0'), text: `${mode} seed ${seed}: ${n} players, ${w.time.toFixed(0)} s, ${drops} dropped, ${backs} came back, ${left} left, ${rubbish} rubbish commands, ${said.length} announcements (${personal.size} players heard one about themselves), winner ${w.ms.winners.map(i => w.shoppers[i].name).join(' and ') || 'nobody'} on ${mode === 'lss' ? w.shoppers.reduce((a, s) => a + s.stat.kos, 0) + ' knockouts' : Math.max(0, ...here.map(s => s.score)) + ' boxes'}` };
}

// ---------- which of them to run ----------
const [what, ...a] = process.argv.slice(2);
if (what === 'rules') {
  announcements(); commands(); leaving();
  console.log(`${oks} rules hold${fails ? `, ${fails} do not` : ''}`);
  process.exit(fails ? 1 : 0);
} else if (what === 'match') {
  const [mode, seed, n, dur, again] = a, one = play(mode as Mode, +seed, +n, +dur);
  if (again && play(mode as Mode, +seed, +n, +dur).sum !== one.sum) throw new Error('the same match came out differently');
  console.log(`ok   ${one.text}${again ? ' (twice, the same)' : ''}`);
} else {
  const jobs = [['rules'], ['match', 'toyrun', '1', '16', '300', 'again'], ['match', 'toyrun', '2', '16', '600'], ['match', 'lss', '3', '16', '600'], ['match', 'lss', '4', '16', '600'],
    ['match', 'toyrun', '5', '2', '180'], ['match', 'lss', '6', '2', '600'], ['match', 'toyrun', '7', '5', '180'], ['match', 'lss', '8', '5', '600']];
  const run = (args: string[]) => new Promise<number>(res => { const p = spawn(process.execPath, [process.argv[1], ...args], { stdio: ['ignore', 'pipe', 'pipe'] }); let s = ''; for (const o of [p.stdout, p.stderr]) o.on('data', d => { s += d; }); p.on('close', c => { console.log((c ? `FAIL ${args.join(' ')}\n` : '') + s.trimEnd()); res(c ? 1 : 0); }); });
  let bad = 0;
  Promise.all(Array.from({ length: Math.max(1, availableParallelism()) }, async () => { for (let j; (j = jobs.shift());) { const n = await run(j); bad += n; } })).then(() => { if (bad) console.log(`${bad} failed`); process.exit(bad ? 1 : 0); });
}

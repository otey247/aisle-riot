// Is what a player's browser is told about a match the match? (src/net, src/server/game.ts, src/client/net/remote.ts)
//   npm run mirror                                everything, on every core
//   node out/mirror-check.cjs format              the coder, the commands, rubbish, and arithmetic that differs by machine
//   node out/mirror-check.cjs match <mode> <seed> <players> <seconds> <line> [late]
//                                                 a whole match of players on the far end of a line (LINES), some of them
//                                                 looking on through the game's own session. After every step each of them
//                                                 shows, everything they are told is held against the match itself at that
//                                                 step (net-compare.ts). `late` comes in that many seconds after the start
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { World } from '../src/sim/world';
import { TICK, type Mode } from '../src/sim/defs';
import { emptyCmd, type Cmd, type WheelAction } from '../src/sim/state';
import { botThink, initBot } from '../src/sim/bots';
import { comeBack, dropOut, quit } from '../src/sim/leaving';
import { giveCommand } from '../src/sim/commands';
import { BadMessage, Memory, PLAIN, Reader, TEXT, NUM, Writer, num, pick, plain, same, text, type Bits, type Plain } from '../src/net/bits';
import { atan2, cos, sin, wrap } from '../src/net/turn';
import { Inbox, Outbox } from '../src/net/input';
import { Line, type Weather, type Wire } from '../src/net/wire';
import { Caster } from '../src/net/cast';
import { Mirror } from '../src/net/mirror';
import { As, CART, DROP, HAZARD, MODE, OWN, PROJ, RIDE, SEGMENT, SHOPPER, STAND, TOKEN, WORLD, type Col, type Fields } from '../src/net/table';
import { Game, type Seat } from '../src/server/game';
import { RemoteSession } from '../src/client/net/remote';
import { differences } from './net-compare';

let fails = 0, oks = 0;
const ok = (cond: unknown, what: string, detail = '') => { if (cond) oks++; else { fails++; console.log('FAIL', what, detail); } };
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const LINES: Record<string, Weather> = { none: { delay: 0, jitter: 0, loss: 0 }, good: { delay: 0.03, jitter: 0.015, loss: 0 }, far: { delay: 0.1, jitter: 0.04, loss: 0.005 }, bad: { delay: 0.12, jitter: 0.12, loss: 0.03 } };
/** what the plan allows, bytes a second */
const LIMIT = 12_000;

// ---------- the format ----------
function coder() {
  const r = dice(4), SIZE = NUM * 3 + 256 + TEXT + PLAIN, w = new Writer(new Memory(SIZE)), rd = new Reader(new Memory(SIZE)); let bad = 0, longest = 0;
  const whole = () => { const k = Math.floor(r() * 31), v = Math.floor(r() * 2 ** k); return r() < 0.5 ? -v : v; };
  const thing = (deep = 0): Plain => { const q = r(); return q < 0.1 ? null : q < 0.2 ? r() < 0.5 : q < 0.4 ? whole() : q < 0.5 ? (r() - 0.5) * 1e6 : q < 0.7 ? 'words é ✓ '.slice(0, r() * 11) + ((r() * 9) | 0) : deep > 3 ? Infinity : q < 0.85 ? Array.from({ length: (r() * 5) | 0 }, () => thing(deep + 1)) : Object.fromEntries(Array.from({ length: (r() * 5) | 0 }, (_, i) => ['k' + i, thing(deep + 1)])); };
  for (let i = 0; i < 3000; i++) {
    const n = (r() * 40) | 0, says = Array.from({ length: n }, () => { const q = (r() * 6) | 0; return [q, q === 0 ? r() < 0.03 : q === 1 ? whole() : q === 2 ? (r() * 256) | 0 : q === 3 ? (r() * 4096) | 0 : q === 4 ? 'said ' + ((r() * 40) | 0) : thing()] as [number, any]; });
    const go = (b: Bits, writing: boolean) => says.map(([q, v]) => { const x = writing ? v : undefined; return q === 0 ? b.bit(0, x) : q === 1 ? num(b, 1, x ?? 0) : q === 2 ? pick(b, NUM + 1, 8, x ?? 0) : q === 3 ? b.raw(12, x ?? 0) : q === 4 ? text(b, NUM * 2 + 256, x ?? '') : plain(b, NUM * 2 + 256 + TEXT, x ?? null); });
    if (r() < 0.02) { w.mem.forget(); rd.mem.forget(); }
    go(w, true); const m = w.done(); longest = Math.max(longest, m.length);
    const got = go(rd.open(m), false); if (!got.every((g, k) => same(g as Plain, says[k][1]))) bad++;
  }
  // nothing much happening, for a long time: a message that is all noughts
  let quiet = 0; for (let k = 0; k < 400; k++) { const a = new Writer(new Memory(NUM)), z = new Reader(new Memory(NUM)), n = k * 5; for (let i = 0; i < n; i++) a.raw(1 + (i % 16), 0); const m = a.done(); z.open(m); try { for (let i = 0; i < n; i++) if (z.raw(1 + (i % 16), 0)) quiet++; } catch { quiet++; } }
  ok(!quiet, 'a message of nothing but noughts is read to its end', String(quiet));
  ok(!bad, '3,000 messages of everything a message can hold come out as they went in', `${bad} did not, longest ${longest}`);
  // the angles worked out the same way everywhere are the angles
  let out = 0; for (let i = 0; i < 200000; i++) { const a = (r() - 0.5) * 60, x = (r() - 0.5) * 20, y = (r() - 0.5) * 20; out = Math.max(out, Math.abs(sin(a) - Math.sin(a)), Math.abs(cos(a) - Math.cos(a)), Math.abs(wrap(atan2(y, x) - Math.atan2(y, x)))); }
  ok(out < 1e-4, 'angles come out right without the machine\'s own sines', String(out));
}

/** A player who presses things, and says how often. */
function presser(seed: number) {
  const r = dice(seed), c = emptyCmd(), left: Record<string, number> = {}, KEYS = ['attack', 'dodge', 'release', 'dismantle', 'taunt', 'interact', 'brace', 'sprint'] as const;
  return () => {
    c.mx = Math.cos(r() * 6); c.my = r() * 2 - 1; c.aimYaw += (r() - 0.5) * 0.2; c.aimX = r() * 90; c.actions = r() < 0.05 ? Array.from({ length: 1 + ((r() * 4) | 0) }, () => ({ a: 'open', item: (r() * 400) | 0 }) as WheelAction) : [];
    // (down for at least four steps and up for at least four: nobody is faster)
    for (const k of KEYS) { left[k] = (left[k] ?? 5) - 1; if (left[k] <= 0) { c[k] = !c[k]; left[k] = 4 + ((r() * 25) | 0); } }
    return { ...c, actions: c.actions.slice() };
  };
}
function commands() {
  const PRESS = ['attack', 'dodge', 'release', 'dismantle', 'taunt'] as const;
  for (const [name, how] of Object.entries(LINES)) {
    const out = new Outbox(), inbox = new Inbox(), line = new Line(how, dice(8)), next = presser(3), sent: Cmd[] = [], N = 60 * 120;
    let last = 0, back = 0, off = 0, dry = 0, still = true, lag = 0; const picks: string[] = [], got: string[] = [], down: Record<string, number> = {}, had: Record<string, number> = {}, was: any = emptyCmd(), had0: any = emptyCmd();
    for (let t = 0; t < N + 120; t++) {
      if (t < N) { const c = next(); sent.push(c); for (const a of c.actions) picks.push(JSON.stringify(a)); for (const k of PRESS) { if (c[k] && !was[k]) down[k] = (down[k] ?? 0) + 1; was[k] = c[k]; } const m = out.add(c, { seen: t, watch: t % 7 }); if (m) line.send(m, t * TICK); }
      for (const m of line.arrived(t * TICK)) inbox.hear(m);
      const used = inbox.used, c = inbox.next(); if (!c) continue;
      if (inbox.used < used) back++;
      if (inbox.used === used) { dry++; if (dry > 6 && (c.mx || c.attack || c.brace)) still = false; } else { dry = 0; if (inbox.used === used + 1) { const s = sent[used]; if (Math.abs(s.mx - c.mx) > 0.01 || Math.abs(s.aimYaw - c.aimYaw) > 0.001 || Math.abs(s.aimX - c.aimX) > 0.01 || s.interact !== c.interact) off++; } }
      for (const a of c.actions) got.push(JSON.stringify(a));
      for (const k of PRESS) { if (c[k] && !had0[k]) had[k] = (had[k] ?? 0) + 1; had0[k] = c[k]; }
      last = inbox.used; if (t < N) lag = Math.max(lag, t + 1 - inbox.used);
    }
    ok(last === N && !back && !off, `${name} line: every command gets there, in order, as it was sent`, `${last} of ${N}, ${back} back, ${off} off`);
    // (a line that is dead for more than a second loses what was asked for in the first of it)
    let at = 0; for (const p of picks) if (p === got[at]) at++;
    ok(how.loss < 0.01 ? picks.join('|') === got.join('|') : at === got.length && got.length > picks.length * 0.97, `${name} line: every menu choice is made, once, in order`, `${got.length} of ${picks.length}`);
    ok(PRESS.every(k => had[k] === down[k]) || (how.loss > 0 && PRESS.every(k => had[k] <= down[k] && had[k] > down[k] * 0.97)), `${name} line: nothing is pressed that was not`, JSON.stringify([down, had]));
    ok(still, `${name} line: a tenth of a second without a word, and they stand still`);
  }
  // a heap of them does not leave anybody behind for good, and nobody gets more steps than there are
  {
    const out = new Outbox(), inbox = new Inbox(), next = presser(5); let steps = 0;
    const step = (on: boolean, msgs: Uint8Array[]) => { const m = out.add(next(), { seen: 0, watch: -1 }); if (m) { if (on) inbox.hear(m); else msgs.push(m); } inbox.next(); steps++; };
    const held: Uint8Array[] = []; for (let i = 0; i < 60; i++) step(true, held); for (let i = 0; i < 40; i++) step(false, held); for (const m of held) inbox.hear(m);
    const behind = out.made - inbox.used; for (let i = 0; i < 600; i++) step(true, held);
    ok(behind > 30 && out.made - inbox.used <= 4, 'after a hitch the match catches up with the controls', `${behind} behind, then ${out.made - inbox.used}`);
    for (let k = 0; k < 400; k++) { const m = out.add(next(), { seen: 0, watch: -1 }); if (m) inbox.hear(m); }
    inbox.next(); const from = inbox.used; ok(out.made - from <= 60 && from > 1000, 'seven seconds of commands at once: only the last second of them is still meant', `${out.made - from} left`);
    for (let i = 0; i < 20; i++) inbox.next(); ok(inbox.used - from <= 40, 'and they are not gone through any faster than two at a time', String(inbox.used - from));
  }
  // the same message twice (somebody sending again what they are not sure arrived) counts once
  {
    const out = new Outbox(), inbox = new Inbox(), c = emptyCmd(), r = { seen: 0, watch: -1 }; c.actions = [{ a: 'rot' }];
    out.add(c, r); inbox.hear(out.add(c, r)!); inbox.next(); inbox.next();
    out.made = 0; out.add(c, r); inbox.hear(out.add(c, r)!);
    ok(inbox.got === 2 && !inbox.next()!.actions.length && inbox.used === 2, 'a command that arrives twice is ignored the second time');
  }
  // the last few commands for a match that is over come in when the next one has started: they are not for that one
  {
    const old = new Outbox(4), out = new Outbox(5), inbox = new Inbox(5), c = emptyCmd(), r = { seen: 0, watch: -1 }; c.mx = 1;
    for (let i = 0; i < 9; i++) { const m = old.add(c, r); if (m) inbox.hear(m); } const none = inbox.next(); c.mx = -1;
    out.add(c, r); inbox.hear(out.add(c, r)!);
    ok(none === null && inbox.next()!.mx === -1, 'commands for the match before are not taken for this one');
  }
}

function rubbish() {
  // whatever is sent to the server, it is turned away in one way only, and what gets through is still only a command
  const r = dice(77), w = new World({ mode: 'toyrun', seed: 3, duration: 600, shoppers: 16, humans: [0], skill: 0.5, skipIntro: true }), next = presser(9); let odd = '', refused = 0, slow = 0;
  for (let i = 0; i < 400; i++) {
    const inbox = new Inbox(), out = new Outbox();
    for (let k = 0; k < 40; k++) {
      let m = out.add(next(), { seen: k, watch: 1 }); if (!m) continue;
      const q = r(); if (q < 0.3) { m = m.slice(); m[(r() * m.length) | 0] = (r() * 256) | 0; } else if (q < 0.4) m = m.slice(0, (r() * m.length) | 0); else if (q < 0.5) m = Uint8Array.from({ length: (r() * 3000) | 0 }, () => (r() * 256) | 0); else if (q < 0.55) m = new Uint8Array(5000).fill(255); else if (q < 0.6) { m = new Uint8Array(5000); m[0] = 3; }
      const t0 = performance.now();
      try { inbox.hear(m); } catch (e) { if (!(e instanceof BadMessage)) odd ||= String((e as Error).stack); refused++; break; }
      finally { slow = Math.max(slow, performance.now() - t0); }
      const c = inbox.next(); if (c) { giveCommand(w, 0, c); const s = w.shoppers[0].cmd; if (![s.mx, s.my, s.throttle, s.steer].every(v => Math.abs(v) <= 1) || !Number.isFinite(s.aimYaw + s.aimX + s.aimY + s.buildX + s.buildY) || s.actions.length > 4) odd ||= JSON.stringify(s); w.step(); }
    }
  }
  ok(!odd && refused > 50, 'rubbish sent to the server is refused, and never anything worse', odd); ok(slow < 60, 'and never keeps it busy', `${slow.toFixed(1)} ms`);
  // a browser that has lost the thread notices, and does not hang
  const c = new Caster(w), l = c.join(0), hello = l.out.shift()!, real: Uint8Array[] = [];
  for (let i = 0; i < 240; i++) { w.step(); if (c.step()) real.push(...l.out.splice(0)); }
  let lost = 0, worst = 0;
  for (let i = 0; i < 60; i++) {
    const m = new Mirror(hello), at = (r() * 100) | 0, t0 = performance.now();
    try { real.forEach((x, k) => { if (k === at && i % 3 === 0) return; if (k === at) { x = x.slice(); for (let j = 0; j < 3; j++) x[1 + ((r() * (x.length - 1)) | 0)] ^= 1 + ((r() * 255) | 0); } m.hear(x); while (m.waiting) m.step(); }); } catch { lost++; }
    worst = Math.max(worst, performance.now() - t0);
  }
  ok(lost >= 20 && worst < 5000, 'a browser that misses a message says so, and a spoilt one never hangs it', `${lost} of 60 noticed, longest ${worst.toFixed(0)} ms`);
}

/** Every field there is, set to anything it could be, whether or not a match ever would: matches seldom put a ride-on car in
 *  the air, or have the tutorial running. */
function anything() {
  const r = dice(12), w = new World({ mode: 'toyrun', seed: 5, duration: 600, shoppers: 16, humans: [0], skill: 0.5, skipIntro: true }), WHO = 4; w.shoppers[WHO].state = 'foot';
  const c = new Caster(w), l = c.join(WHO), m = new Mirror(l.out.shift()!), set = new Set<string>(), all = new Set<string>(); let wrong = '';
  const value = (k: Col) => {
    if (k.as === As.Flag) return r() < 0.5; if (k.as === As.One) return k.words ? k.words[(r() * k.words.length) | 0] : ((r() * 17) | 0) - 1;
    if (k.as === As.Stamp) return Math.round((w.time + (r() < 0.2 ? 0 : (r() - 0.8) * 60)) * 1200) / 1200;
    if (k.fine.unit === 1) return (r() < 0.8 ? (r() * 40) | 0 : ((r() - 0.5) * 1e6) | 0);
    const v = (r() - 0.3) * 10 ** ((r() * 4) - 2); return k.fine.sure && r() < 0.3 ? [0, 1e-9, -1e-9, TICK][(r() * 4) | 0] : v;
  };
  const put = (f: Fields<any>, o: any, share: number) => f.cols.forEach(k => {
    const name = `${f.name}.${k.path.join('.')}`, [a, b] = k.path; all.add(name);
    if (a === 'id' || r() > share) return;
    if (b !== undefined) { if (o[a]) { o[a][b] = value(k); set.add(name); } return; }
    set.add(name);
    // something with fields of its own comes whole, or goes
    const own = k.as === As.Flag && f.cols.filter(x => x.path[0] === a && x.path.length > 1);
    if (own && own.length) { o[a] = r() < 0.4 ? null : Object.fromEntries(own.map(x => [x.path[1], value(x)])); if (a === 'preview' && o[a]) o[a].reason = r() < 0.5 ? '' : 'No room.'; own.forEach(x => o[a] && set.add(`${f.name}.${x.path.join('.')}`)); }
    else o[a] = name === 'World.carpetR' && r() < 0.3 ? Infinity : value(k);
  });
  let id = 5000; const lists: [Fields<any>, () => any[], (x: any[]) => void, () => any][] = [
    [PROJ, () => w.projs, x => { w.projs = x; }, () => ({ dead: false })], [HAZARD, () => w.hazards, x => { w.hazards = x; }, () => ({ dead: false })], [DROP, () => w.drops, x => { w.drops = x; }, () => ({ g: { kind: 'bat', ammo: 1, reload: 0 } })], [TOKEN, () => w.ms.seg!.tokens, x => { w.ms.seg!.tokens = x; }, () => ({ alive: true })]];
  for (let i = 0; i < 1200 && !wrong; i++) {
    w.tick++; if (r() < 0.9) w.time += TICK; w.events = []; w.transfers.length = 0;
    const share = i % 7 ? 0.05 : 0.6;
    put(MODE, w.ms, share); put(WORLD, w, share); for (const o of w.carts) put(CART, o, share); for (const o of w.rides) put(RIDE, o, share); for (const o of w.stands) put(STAND, o, share);
    // (they stay in it: what somebody who is out is told is about whoever they are watching)
    for (const o of w.shoppers) { put(SHOPPER, o, share); if (o.state === 'out') o.state = 'cart'; o.cartId %= w.carts.length; o.rideId %= w.rides.length; }
    put(OWN, w.shoppers[WHO], share);
    if (r() < 0.02) w.ms.seg = w.ms.seg ? null : { tokens: [], z: 0, quiet: false } as any;
    if (w.ms.seg) put(SEGMENT, w.ms.seg, w.ms.seg.kind ? share : 2);
    for (const [f, get, give, made] of lists) { if (f === TOKEN && !w.ms.seg) continue; let x = get().filter(() => r() > 0.05); if (r() < 0.2) x = [...x, ...Array.from({ length: 1 + ((r() * 3) | 0) }, () => { const o = { ...made(), id: id++ }; put(f, o, 2); return o; })]; for (const o of x) { put(f, o, share); if (f === DROP) { if (o.stand < 0) delete o.stand; } } give(x); }
    if (c.step()) { for (const x of l.out.splice(0)) m.hear(x); m.step(); m.step(); const d = differences(w, m.w, WHO, WHO); if (d.length) wrong = `step ${i}: ${d.slice(0, 5).join(' · ')}`; }
  }
  const never = [...all].filter(n => !set.has(n)).filter(n => !/\.id$/.test(n));
  ok(!wrong && !never.length && all.size > 180, 'every field there is, set to anything it could be, is the same at both ends', wrong || `never set: ${never}`);
}

/** Composure runs down at every rate there is and stops at nought, over and over: by then the other end is guessing that it
 *  goes on down, and it has to come back to nought and not to a hair above it, which is somebody who is still standing.
 *  (In a match that is taken up in the middle, after a restart: one that is told from its beginning only has round numbers) */
function nought() {
  const r = dice(21), w = new World({ mode: 'lss', seed: 5, duration: 600, shoppers: 16, humans: [0], skill: 0.5, skipIntro: true }); for (const s of w.shoppers) s.comp = r() * 8;
  const c = new Caster(w), l = c.join(0), m = new Mirror(l.out.shift()!), rate = w.shoppers.map(() => r() * 0.2); let wrong = '', stops = 0;
  for (let i = 0; i < 6000 && !wrong; i++) {
    w.tick++; w.time += TICK; w.events = []; w.transfers.length = 0;
    for (const s of w.shoppers) { if (s.comp > 0) { s.comp -= rate[s.id]; if (s.comp <= 0) { s.comp = 0; stops++; } } else if (r() < 0.05) { s.comp = r() * 8; rate[s.id] = r() * 0.2; } }
    if (c.step()) { for (const x of l.out.splice(0)) m.hear(x); m.step(); m.step(); for (const s of w.shoppers) if (s.comp > 0 !== m.w.shoppers[s.id].comp > 0) wrong = `step ${i}: ${s.comp} against ${m.w.shoppers[s.id].comp}`; }
  }
  ok(!wrong && stops > 300, 'what has run down to nought is at nought at both ends', wrong || `only ${stops} times`);
}

/** Two machines need not agree on the last place of a sine, and the two ends have to agree about everything: so neither
 *  may use the machine's own. (Here they are a thousandth out, for it to show at once if one does.) */
function machines() {
  const w = new World({ mode: 'toyrun', seed: 31, duration: 600, shoppers: 16, humans: [], skill: 0.7, skipIntro: true }), c = new Caster(w), l = c.join(2), m = new Mirror(l.out.shift()!);
  const own = Object.getOwnPropertyNames(Math).filter(k => ['sin', 'cos', 'tan', 'atan', 'atan2', 'asin', 'acos', 'exp', 'log', 'pow', 'hypot'].includes(k)), real = own.map(k => (Math as any)[k]);
  const theirs = (f: () => void) => { own.forEach((k, i) => { (Math as any)[k] = (...a: number[]) => real[i](...a) * 1.001; }); try { f(); } finally { own.forEach((k, i) => { (Math as any)[k] = real[i]; }); } };
  const facts = (s: any) => JSON.stringify([s.tick, s.now, s.carts, s.rides, s.shoppers, s.pieces, s.projs, s.hazards, s.drops, s.seg, s.tokens, s.awake, s.parts]);
  let apart = -1;
  for (let i = 0; i < 60 * 50 && apart < 0; i++) { w.step(); if (c.step()) { theirs(() => { for (const x of l.out.splice(0)) m.hear(x); while (m.waiting) m.step(); }); if (facts(c.sheet) !== facts(m.sheet)) apart = w.tick; } }
  ok(apart < 0, 'a browser whose sines are a little different is told exactly the same match', `apart at step ${apart}`);
}

// ---------- whole matches ----------
/** what went into a step, so that it can be taken again: who thought about it, what they were heard to ask for, what they
 *  had on their screens and what else had come in from them (sim/distance.ts), who left */
interface Before { minds: number[]; cmds: { id: number; c: Cmd }[]; far: World['far']; partings: World['partings'] }
const far = (w: World): World['far'] => Array.from(w.far, f => f && { seen: f.seen, coming: f.coming.map(({ c, seen }) => ({ c: { ...c }, seen })) });
/** Outside players are played by a bot's brain, which looks at the match they are in and writes a command. */
const minds = (w: World, ids: number[]) => { for (const id of ids) { const s = w.shoppers[id]; s.bot = true; initBot(w, s); s.bot = false; } };
function think(w: World, id: number): Cmd | null {
  const s = w.shoppers[id]; if (s.state === 'out' || s.away > 0) return null;
  const held = s.cmd; s.cmd = emptyCmd(); s.cmd.aimYaw = held.aimYaw; botThink(w, s); const c = s.cmd; s.cmd = held; return c;
}
/** One browser looking on through the game's own session, and the match it should be seeing. */
class Looker {
  readonly ref: World; session: RemoteSession | null = null; wrong = 0; readonly said: string[] = []; shown = 0; bytes = 0; worst = 0; private second = 0; private lag = 0; hello = 0; private strays = 0; strayed = 0; behind = 0; looks = 0;
  private readonly cmd = emptyCmd(); private readonly uneven: () => number;
  constructor(readonly opts: any, readonly me: number, readonly from: number, private readonly past: Before[], readonly seed: number) { this.ref = new World(opts); minds(this.ref, opts.humans); this.uneven = dice(seed); }
  readonly wire = { up: null as unknown as Line, down: null as unknown as Line, now: 0 };
  readonly pipe: Wire = { send: m => this.wire.up.send(m, this.wire.now), receive: () => this.wire.down.arrived(this.wire.now) };

  /** the match as it was at step `tick`: the same commands, the same dice */
  private upTo(tick: number) {
    const r = this.ref;
    while (r.tick < tick) { const b = this.past[r.tick]; for (const id of b.minds) think(r, id); for (const { id, c } of b.cmds) Object.assign(r.shoppers[id].cmd, c, { actions: c.actions.slice() }); r.far.splice(0, r.far.length, ...b.far); r.partings.push(...b.partings.map(p => ({ ...p }))); r.step(); }
  }
  sent(m: Uint8Array) { this.bytes += m.length; this.second += m.length; }
  aSecond() { this.worst = Math.max(this.worst, this.second); this.second = 0; }

  tick(now: number, cmd: Cmd | null, live: number) {
    this.wire.now = now;
    if (!this.session) {
      const [m, ...rest] = this.wire.down.arrived(now); if (!m) return;
      this.hello = m.length; this.session = new RemoteSession(this.pipe, m); for (const x of rest) this.session.mirror.hear(x);
      this.upTo(this.session.w.tick); this.note(differences(this.ref, this.session.w, this.me, -1, { events: false }));
    }
    // (frames as they come: some long, some short)
    this.lag += TICK; if (this.uneven() < 0.3) return;
    const s = this.session, dt = this.lag; this.lag = 0;
    const out = this.me < 0 || s.w.shoppers[this.me].state === 'out', follow = out ? s.w.shoppers.find(x => x.state !== 'out' && x.id >= ((s.w.tick / 300) | 0) % 16)?.id ?? s.w.shoppers.find(x => x.state !== 'out')?.id ?? 0 : this.me;
    s.follow(follow);
    if (cmd) Object.assign(this.cmd, cmd); for (const a of cmd?.actions ?? []) s.choose(a);
    s.advance(dt, cmd ? this.cmd : null, { told: () => { this.upTo(s.w.tick); this.shown++; this.note(differences(this.ref, s.w, this.me, s.mirror.own.who)); } }, 5);
    this.behind += (live - s.w.tick - s.part + 1) * TICK; this.looks++;
    // whoever is on the screen is whom they are told about, but for the time it takes to say so
    this.strays = s.mirror.own.who === follow || (s.mirror.own.who === this.me && !out) ? 0 : this.strays + 1; this.strayed = Math.max(this.strayed, this.strays);
  }
  private note(d: string[]) { if (d.length && !this.wrong++) this.said.push(`step ${this.ref.tick}: ${d.slice(0, 6).join(' · ').slice(0, 900)}`); }
}

function play(mode: Mode, seed: number, n: number, duration: number, line: string, late: number) {
  const how = LINES[line], humans = Array.from({ length: n }, (_, i) => (i * 5 + 2) % 16), opts = { mode, seed, duration, shoppers: 16, humans, skill: 0.62, skipIntro: seed % 2 === 0 };
  const game = new Game(opts), w = game.w, r = dice(seed * 31), past: Before[] = [];
  minds(w, humans); let thought: number[] = [];
  const step = w.step.bind(w); w.step = () => { past.push({ minds: thought, cmds: humans.map(id => ({ id, c: { ...w.shoppers[id].cmd, actions: w.shoppers[id].cmd.actions.slice() } })), far: far(w), partings: w.partings.map(p => ({ ...p })) }); thought = []; step(); };
  const [first] = humans, lookers = [new Looker(opts, first, 0, past, seed), new Looker(opts, late ? -1 : humans[1] ?? -1, late, past, seed + 1)], seats: (Seat | null)[] = lookers.map(() => null);
  // everybody else only sends: what they are sent is weighed and not opened
  const others = humans.filter(id => !lookers.some(l => l.me === id)).map(id => ({ id, seat: game.join(id), out: new Outbox(), up: new Line(how, dice(seed * 7 + id)) }));
  let up = 0, down = 0, tick = 0, busy = 0, cut = -1, since = 0;
  const asks = (id: number) => { thought.push(id); return think(w, id); };
  while (w.ms.phase !== 'ended' || since++ < 300) {
    const now = ++tick * TICK;
    lookers.forEach((l, i) => {
      if (!seats[i]) { if (w.time < l.from) return; seats[i] = game.join(l.me); l.wire.up = new Line(how, dice(seed + 50 + i)); l.wire.down = new Line(how, dice(seed + 60 + i)); }
      l.tick(now, l.me >= 0 ? asks(l.me) : null, w.tick);
      for (const m of l.wire.up.arrived(now)) seats[i]!.inbox.hear(m);
    });
    for (const o of others) { const m = o.out.add(asks(o.id), { seen: w.tick, watch: 0 }); if (m) o.up.send(m, now); for (const x of o.up.arrived(now)) o.seat.inbox.hear(x); }
    // one of the others comes and goes
    if (others.length && w.ms.phase === 'play' && w.tick % 1800 === 900) { cut = others[(r() * others.length) | 0].id; if (r() < 0.2) quit(w, cut); else dropOut(w, cut); }
    if (cut >= 0 && w.tick % 1800 === 1500) { comeBack(w, cut); cut = -1; }
    const t0 = performance.now(); game.step(); busy += performance.now() - t0;
    lookers.forEach((l, i) => { for (const m of seats[i]?.to.out.splice(0) ?? []) { l.wire.down.send(m, now); if (m[0] !== 2) l.sent(m); } if (w.tick % 60 === 0) l.aSecond(); });
    for (const o of others) { for (const m of o.seat.to.out.splice(0)) down += m.length; }
    if (w.tick > 60 * 720) throw new Error('never ended');
  }
  const secs = w.tick / 60; for (const o of others) up += o.up.bytes;
  let bad = false;
  const views = lookers.map(l => {
    const s = l.session!, over = l.worst > LIMIT, short = s.w.ms.phase !== 'ended' || l.shown < 100, astray = l.strayed > (how.loss > 0.01 ? 180 : 60); // (a line that goes dead for a second takes that long to say so)
    if (l.wrong || over || short || astray) bad = true;
    return `${l.me < 0 ? 'somebody watching' : 'player ' + l.me}${l.from ? ` from ${l.from} s` : ''}: ${l.shown} steps shown, ${l.wrong} of them wrong${l.wrong ? `, first at ${l.said[0]}` : ''}, ${(l.bytes / (w.tick / 60 - l.from) / 1000).toFixed(2)} KB/s down (${(l.worst / 1000).toFixed(1)} in the busiest second), ${(l.wire.up.bytes / (secs - l.from) / 1000).toFixed(2)} up, ${l.hello} bytes to come in, the screen ${(l.behind / l.looks * 1000).toFixed(0)} ms behind the match, stopped short ${s.waits} times${astray ? `, told about the wrong contestant for ${l.strayed} steps` : ''}${short ? ', NEVER SAW THE END' : ''}`;
  });
  console.log(`${bad ? 'FAIL' : 'ok  '} ${mode} seed ${seed}, ${n} players, ${line} line, ${w.time.toFixed(0)} s, ${(busy / w.tick).toFixed(2)} ms a step on the server for ${others.length + 2} listeners\n       ${views.join('\n       ')}${others.length ? `\n       everybody else: ${(down / others.length / secs / 1000).toFixed(2)} KB/s down, ${(up / others.length / secs / 1000).toFixed(2)} up` : ''}`);
  if (bad) process.exit(1);
}

// ---------- which of them to run ----------
const [what, ...a] = process.argv.slice(2);
if (what === 'format') {
  coder(); commands(); anything(); nought(); rubbish(); machines();
  console.log(`${oks} things about the messages hold${fails ? `, ${fails} do not` : ''}`);
  process.exit(fails ? 1 : 0);
} else if (what === 'match') play(a[0] as Mode, +a[1], +a[2], +a[3], a[4], +(a[5] ?? 0));
else {
  const jobs = [['match', 'toyrun', '1', '16', '600', 'far'], ['match', 'toyrun', '2', '2', '600', 'good', '250'], ['match', 'lss', '3', '16', '600', 'bad', '100'], ['match', 'lss', '4', '3', '600', 'none'], ['match', 'toyrun', '6', '5', '180', 'bad'], ['format']];
  const run = (args: string[]) => new Promise<number>(res => { const p = spawn(process.execPath, [process.argv[1], ...args], { stdio: ['ignore', 'pipe', 'pipe'] }); let s = ''; for (const o of [p.stdout, p.stderr]) o.on('data', d => { s += d; }); p.on('close', c => { console.log((c ? `FAIL ${args.join(' ')}\n` : '') + s.trimEnd()); res(c ? 1 : 0); }); });
  let bad = 0;
  Promise.all(Array.from({ length: Math.max(1, availableParallelism()) }, async () => { for (let j; (j = jobs.shift());) { const n = await run(j); bad += n; } })).then(() => { if (bad) console.log(`${bad} failed`); process.exit(bad ? 1 : 0); });
}

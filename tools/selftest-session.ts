// The match loop on its own (src/client/session.ts), without a browser.
//   esbuild tools/selftest-session.ts --bundle --platform=node | node
// A match played through a session is the match the World would have played, on any frame rate; the clock, the menu
// choices and the holds do what main.ts counts on; and nothing else in the client makes a match or steps one.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { LocalSession, localMatch, demoMatch, type Watcher } from '../src/client/session';
import { World, type MatchOpts } from '../src/sim/world';
import { giveCommand } from '../src/sim/commands';
import { TICK, type Mode } from '../src/sim/defs';
import { emptyCmd, type Cmd, type WheelAction } from '../src/sim/state';
import { RemoteSession } from '../src/client/net/remote';
import { Line } from '../src/net/wire';
import { Game } from '../src/server/game';

let bad = 0;
const ok = (c: boolean, label: string, detail = '') => { if (!c) bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`); };
const opts = (mode: Mode, seed: number, humans = [0]): MatchOpts => ({ mode, seed, duration: 90, shoppers: mode === 'practice' ? 2 : 16, humans, skill: 0.62, skipIntro: true });
/** where a match has got to, to the last bit */
const state = (w: World) => JSON.stringify([w.tick, w.time, w.ms.phase, w.shoppers.map(s => [s.x, s.y, s.z, s.yaw, s.comp, s.score, s.state, s.tote.length, s.stat.kos]), w.carts.map(c => [c.x, c.y, c.yaw, c.items.length])]);
/** a player who runs about and hits things, by the step */
const wants = (tick: number, c: Cmd) => { const a = tick / 90; c.mx = Math.cos(a); c.my = Math.sin(a); c.aimYaw = a; c.sprint = tick % 300 < 200; c.attack = tick % 40 < 3; c.interact = tick % 200 > 120; return c; };
const quiet: Watcher = {};

// ---- the same match ----
for (const mode of ['toyrun', 'lss', 'practice'] as Mode[]) {
  const seed = 21, w = new World(opts(mode, seed)), cmd = emptyCmd(), N = 60 * 40;
  let heard = 0; for (let i = 0; i < N; i++) { giveCommand(w, 0, wants(w.tick, cmd)); w.step(); heard += w.events.length; }
  for (const [name, frames] of [['60 a second', [TICK]], ['uneven', [1 / 144, 1 / 60, 0.021, 1 / 30, 1 / 240, 0.05]]] as const) {
    const s = new LocalSession(opts(mode, seed), 0), c = emptyCmd(); let told = 0, order = true, at = 0;
    // (the command is made for a step in `before`, which comes after the last one went in: so it is made one step ahead)
    wants(0, c);
    const on: Watcher = { before() { order = order && s.w.tick === at; wants(s.w.tick + 1, c); }, after() { at++; order = order && s.w.tick === at; told += s.w.events.length; return at >= N; } };
    for (let f = 0; at < N && f < N * 10; f++) s.advance(frames[f % frames.length], c, on, 5);
    ok(order && at === N && told === heard && state(s.w) === state(w), `${mode}: ${N} steps on ${name} frames are the match the World plays`, `${told} events`);
  }
}

// ---- the clock ----
{
  const s = new LocalSession(opts('toyrun', 1), 0), c = emptyCmd();
  ok(s.part === 0 && s.advance(TICK / 2, c, quiet, 5) === 0 && Math.abs(s.part - 0.5) < 1e-9, 'half a step on, nothing has moved and the picture is half way');
  ok(s.advance(TICK, c, quiet, 5) === 1 && Math.abs(s.part - 0.5) < 1e-9, 'a frame later one step has gone, and the half is kept');
  ok(s.advance(0.1, c, quiet, 5) === 5 && s.part === 0, 'a frame too long to catch up with takes its five steps and lets the rest go');
  ok(s.advance(0, c, quiet, 5) === 0 && s.w.tick === 6, 'no time, no steps');
  let n = 0; const took = s.advance(TICK * 4.5, c, { after: () => ++n === 2 }, 5);
  ok(took === 2 && s.w.tick === 8 && s.part > 0.97 && s.part < 1, 'a hold stops on the step it was asked at, shown whole', `part ${s.part.toFixed(2)}`);
  ok(s.run(100, { after: () => s.w.tick === 40 }) === 32 && s.part === 0, 'run goes until it is stopped, and starts the clock afresh');
  ok(s.run(0, quiet) === 0 && s.w.tick === 40, 'running nothing does nothing');
}

// ---- a match with other people in it ----
{
  const s = new LocalSession(opts('toyrun', 1, [0, 1]), 0, false), c = emptyCmd(); let t = 0;
  for (let f = 0; f < 600; f++) { const dt = [0.1, 1 / 144, 1 / 60, 0.09][f % 4]; t += dt; s.advance(dt, c, { after: () => true }, 5); }
  ok(Math.abs(s.w.tick - t / TICK) <= 1 && s.part >= 0 && s.part < 1, 'it keeps to the clock through long frames and holds', `${s.w.tick} steps in ${t.toFixed(1)} s`);
}

// ---- menu choices ----
{
  const s = new LocalSession(opts('toyrun', 1), 0), c = emptyCmd(), got: WheelAction[][] = [];
  const see: Watcher = { before() { got.push(s.w.shoppers[0].cmd.actions.slice()); } };
  const picks: WheelAction[] = [{ a: 'rot' }, { a: 'cancel' }, { a: 'reload' }, { a: 'dropGadget' }, { a: 'hands', v: true }, { a: 'rot' }];
  for (const p of picks) s.choose(p);
  s.advance(TICK * 1.01, null, see, 5); ok(got.pop()!.length === 0, 'with nobody at the controls no choice is made');
  s.advance(TICK * 3, c, see, 5);
  ok(JSON.stringify(got.map(g => g.map(a => a.a))) === '[["rot","cancel","reload","dropGadget"],["hands","rot"],[]]', 'six choices go in over two steps, in order, once each', JSON.stringify(got.map(g => g.length)));
}

// ---- which match ----
{
  const t = localMatch({ mode: 'toyrun', minutes: 5, difficulty: 2 }), l = localMatch({ mode: 'lss', minutes: 5, difficulty: 0, seat: 9 }), p = localMatch({ mode: 'practice', minutes: 0, difficulty: 1 }), d = demoMatch();
  const people = (w: World) => w.shoppers.filter(s => !s.bot).map(s => s.id).join();
  ok(t.w.opts.duration === 300 && t.w.shoppers.length === 16 && t.w.opts.skill === 0.95 && t.me === 0 && people(t.w) === '0' && t.alone, 'a Toy Run as it was asked for');
  ok(l.w.mode === 'lss' && l.me === 9 && people(l.w) === '9' && l.w.opts.skill === 0.3, 'Last Shopper Standing from another seat');
  ok(p.w.shoppers.length === 2 && d.me === -1 && people(d.w) === '' && d.w.ms.phase !== 'intro', 'a rehearsal has one rival, and nobody plays the match behind the title');
}

// ---- nobody else makes a match, or steps one ----
{
  const root = path.resolve('src/client'), files: string[] = [], walk = (d: string) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts')) files.push(p); } };
  walk(root);
  const found = files.filter(f => path.basename(f) !== 'session.ts').flatMap(f => readFileSync(f, 'utf8').split('\n').map((l, i) => [`${path.relative(root, f)}:${i + 1}`, l.replace(/\/\/.*|^\s*\*.*/, '')]).filter(([, l]) => /new World\(|\b(w|world)\.step\(|giveCommand\(/.test(l)).map(([at]) => at));
  ok(files.length > 50 && !found.length, 'only session.ts makes a match, steps it or hands it commands', found.join(', '));
}
// ---- a match somewhere else, on a page that cannot keep up ----
// (main.ts never tells a session that more than a tenth of a second has gone by, whatever the frame took)
for (const [name, every, most] of [['60 frames a second', () => 1, 0.4], ['10', () => 6, 0.6], ['4', () => 15, 2.2], ['1', () => 60, 3], ['60, and stuck for six seconds', (t: number) => (t === 600 ? 360 : 1), 0.4]] as [string, (tick: number) => number, number][]) {
  const g = new Game({ ...opts('toyrun', 5, [2]), duration: 600 }), how = { delay: 0.04, jitter: 0.02, loss: 0 }, up = new Line(how, () => 0.3), down = new Line(how, () => 0.6), seat = g.join(2), c = emptyCmd();
  let s: RemoteSession | null = null, now = 0, next = 0, worst = 0, since = 0, waits = 0, back = 0;
  for (let t = 0; t < 60 * 30; t++) {
    now += TICK; since += TICK;
    if (!s) { const [m, ...rest] = down.arrived(now); if (m) { s = new RemoteSession({ send: x => up.send(x, now), receive: () => down.arrived(now) }, m); for (const x of rest) s.mirror.hear(x); next = t + 1; } }
    else if (t >= next) { next = t + every(t); s.advance(Math.min(0.1, since), wants(t, c), quiet, 5); since = 0; if (t <= 600) waits = s.waits; else if (t < 1200) back = s.waits - waits; if (t > 60 * 15) worst = Math.max(worst, (g.w.tick - s.w.tick) * TICK); }
    for (const m of up.arrived(now)) seat.inbox.hear(m);
    g.step(); for (const m of seat.to.out.splice(0)) down.send(m, now);
  }
  ok(!!s && worst < most, `a page at ${name} stays with a match on a server`, `${worst.toFixed(2)} s behind at the most, after 15 s of it`);
  if (name.includes('stuck')) ok(!back, 'and does not stop short when it is back', `${back} times`);
}

console.log(bad ? `${bad} failed` : 'the match loop holds');
process.exit(bad ? 1 : 0);

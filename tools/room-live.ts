// Sixteen scripted players in a room on a real server, over real sockets: do they all see a match to its end, and does it
// come out the same for everybody? Everything here goes through the game's own code but for the picture.
//   node out/room-live.cjs node                 starts the server for Node, and plays both modes on it
//   node out/room-live.cjs cloudflare           the same in Cloudflare's own runtime, on this machine (wrangler dev)
//   node out/room-live.cjs https://somewhere    the same on a server that is up already, wherever it is
// Matches on a server started here play four times as fast as life (--speed 1 to have them as they are). `--mode lss`
// or `--mode toyrun` plays only one; `--secs 60` looks no further than that many seconds into it.
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import WebSocket from 'ws';
import { SEATS } from '../src/net/talk';
import { VERSION } from '../src/net/version';
import type { World } from '../src/sim/world';
import { warm } from '../src/server/game';
import { Player, dice } from './room-player';

const argv = process.argv.slice(2), opt = (name: string, or: string) => { const i = argv.indexOf(`--${name}`); return i < 0 ? or : argv[i + 1]; };
const wait = (ms: number) => new Promise<void>(ok => setTimeout(ok, ms));
let fails = 0; const ok = (cond: unknown, what: string, detail: unknown = '') => { if (!cond) { fails++; console.log('FAIL', what, detail); } };
const socket = (at: string, code: string) => { const s = new WebSocket(`${at.replace(/^http/, 'ws')}/rooms/${code}`, { perMessageDeflate: false }); s.on('error', () => {}); return s; };

/** everything everybody is told, boiled down */
function digest(w: World) {
  let h = 0x811c9dc5; const mix = (x: unknown) => { const s = String(x); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); };
  for (const s of w.shoppers) mix([s.x, s.y, s.z, s.yaw, s.state, s.comp, s.score, s.place, s.cartId, s.tote]);
  for (const c of w.carts) mix([c.x, c.y, c.yaw, c.owner, c.driver, c.items]);
  for (const i of w.items) mix([i.loc, i.ref]); for (const p of w.pieces) mix([p.alive, p.kind, p.x, p.y, p.owner]);
  return (h >>> 0).toString(16);
}

// ---------- some of the players, in a program of their own ----------
interface Told { seat: number; result: string; last: string; tick: number; digest: string; matches: number; over: string; trip: number; /** milliseconds between updates, and how many times it was that long */ gaps: [number, number][]; bytes: number; waits: number }
async function crowd() {
  const [at, code, from, many, mode, speed, secs] = [argv[1], argv[2], +argv[3], +argv[4], argv[5] as 'lss', +argv[6], +argv[7]], r = dice(from * 31 + 7);
  const heard = new Map<Player, { at: number; gaps: number[]; trips: number[]; bytes: number }>();
  const players = Array.from({ length: many }, (_, i) => new Player(from + i, dice(from + i + 1))), lines = new Map<Player, WebSocket>();
  const come = (p: Player) => {
    const s = socket(at, code), h = heard.get(p) ?? { at: 0, gaps: [], trips: [], bytes: 0 }; heard.set(p, h); h.at = 0; lines.set(p, s); p.come(s as any, false);
    s.on('open', () => { const ask = setInterval(() => { const t = performance.now(); s.once('pong', () => h.trips.push(performance.now() - t)); s.ping(); }, 1000); s.on('close', () => clearInterval(ask)); });
    s.on('message', (m: ArrayBuffer | string, binary: boolean) => { if (!binary) return; const now = performance.now(); if (h.at) h.gaps.push(now - h.at); h.at = now; h.bytes += (m as ArrayBuffer).byteLength; });
  };
  warm(); // (making the first match in a program takes a while, and at four times life the room is soon out of patience)
  // the first of them all is there before the rest, and so is host
  for (const p of players) { come(p); if (p.me.seat === 0) { while (!p.view) await wait(5); p.online.set({ mode, minutes: 5, difficulty: 1 }); console.log('in'); } }
  const host = players.find(p => p.me.seat === 0), cut = players[1 + ((r() * (many - 1)) | 0)]; let cutAt = 30 + r() * 60, started = false, before = performance.now(), end = 0;
  for (;;) {
    await wait(Math.max(1, 10 / speed)); const now = performance.now(), dt = (now - before) / 1000 * speed; before = now;
    if (host && !started && host.view!.people.filter(p => p.here).length === SEATS && host.view!.settings.mode === mode) { started = true; host.online.start(); }
    for (const p of players) p.tick(dt);
    const w = players[0].session?.w;
    // one of them loses the connection, and is back in five seconds
    if (w && w.time > cutAt) { cutAt = Infinity; lines.get(cut)!.terminate(); setTimeout(() => come(cut), 5000 / speed); }
    if (!end && ((w && w.time > secs) || players.every(p => p.view?.last && !p.view.playing && !p.session!.mirror.waiting))) end = now + 100;
    if (end && now > end || players.some(p => p.over && p !== cut)) break;
  }
  for (const p of players) {
    const h = heard.get(p)!, w = p.session?.w;
    const t: Told = { seat: p.me.seat, result: p.result, last: JSON.stringify(p.view?.last), tick: w?.tick ?? 0, digest: w ? digest(w) : '', matches: p.matches, over: p.over, trip: h.trips.sort((a, b) => a - b)[h.trips.length >> 1] ?? 0, gaps: [...h.gaps.reduce((m, g) => m.set(Math.round(g), (m.get(Math.round(g)) ?? 0) + 1), new Map<number, number>())], bytes: h.bytes, waits: p.session?.waits ?? 0 };
    await new Promise<unknown>(done => process.stdout.write(JSON.stringify(t) + '\n', done));
  }
  for (const p of players) p.online.leave(); await wait(100); process.exit(0);
}

// ---------- a whole match ----------
async function match(at: string, mode: string, speed: number, secs: number) {
  const open = await fetch(`${at}/rooms`, { method: 'POST' }), { code } = (await open.json()) as { code: string }, t0 = performance.now(), told: Told[] = [], EACH = 8;
  const group = (from: number, up = () => {}) => new Promise<void>(done => {
    const p = spawn(process.execPath, [process.argv[1], 'crowd', at, code, String(from), String(EACH), mode, String(speed), String(secs)], { stdio: ['ignore', 'pipe', 'inherit'] });
    createInterface(p.stdout).on('line', l => { if (l === 'in') up(); else if (l[0] === '{') told.push(JSON.parse(l)); else console.log(l); }); p.on('close', () => done());
  });
  const all: Promise<void>[] = []; await new Promise<void>(up => { all.push(group(0, up)); }); for (let i = EACH; i < SEATS; i += EACH) all.push(group(i));
  await Promise.all(all); const took = (performance.now() - t0) / 1000, [one] = told, whole = secs === Infinity;
  ok(told.length === SEATS, `${mode}: all of them have something to say`, told.length); if (!one) return;
  ok(told.every(t => !t.over), `${mode}: nobody lost the room`, told.filter(t => t.over).map(t => `${t.seat}: ${t.over}`));
  if (whole) ok(told.filter(t => t.matches === 2).length === SEATS / EACH && told.every(t => t.matches <= 2), `${mode}: those who lost their connection were back in the match, and nobody else had to be`, told.map(t => t.matches));
  if (whole) {
    ok(one.result && told.every(t => t.result === one.result), `${mode}: the same result on every screen`, new Set(told.map(t => t.result)));
    ok(told.every(t => t.last === one.last) && one.last.includes(one.result.slice(1, -1)), `${mode}: and it is the server's`, [one.last, one.result]);
    ok(told.every(t => t.digest === one.digest && t.tick === one.tick), `${mode}: and the same shop, to the last box`, told.map(t => `${t.tick} ${t.digest}`));
  }
  const gaps = told.flatMap(t => t.gaps).sort((a, b) => a[0] - b[0]), n = gaps.reduce((a, g) => a + g[1], 0), q = (x: number) => { let k = n * x; for (const [ms, many] of gaps) if ((k -= many) <= 0) return ms * speed; return gaps[gaps.length - 1][0] * speed; }, last = whole ? JSON.parse(one.last) : null, trips = told.map(t => t.trip).sort((a, b) => a - b);
  console.log(`${fails ? '    ' : 'ok  '} ${mode}, ${(one.tick / 60).toFixed(0)} s of it in ${took.toFixed(0)} s: ${last ? `the same on ${told.length} screens and the server, ${last.winners.length > 1 ? 'a tie' : `won by contestant ${last.winners[0]}`} on ${Math.max(...last.scores)}` : 'as far as it went'}`);
  console.log(`       updates every ${q(0.5).toFixed(0)} ms (one in a hundred over ${q(0.99).toFixed(0)}, the longest ${q(1).toFixed(0)}), ${(told.reduce((a, t) => a + t.bytes, 0) / told.length / (one.tick / 60) / 1024).toFixed(1)} KB/s each, round trips ${trips[8].toFixed(1)} ms, the picture stopped short ${Math.max(...told.map(t => t.waits))} times at most`);
}

// ---------- the doors ----------
async function doors(at: string, files: boolean) {
  const get = async (p: string, how: RequestInit = {}) => (await fetch(at + p, how)).status;
  { const r = await fetch(`${at}/rooms`), a = await r.json() as { rooms: boolean; v: string }; ok(r.status === 200 && a.rooms === true && a.v === VERSION, 'a page can ask whether there are rooms, and of which build', a.v); } ok(await get('/rooms/BBBBB') === 426, 'a room is for sockets');
  if (files) { const r = await fetch(at + '/'); ok(r.status === 200 && (await r.text()).includes('<title>Aisle Riot'), 'the game is there', r.status); ok(await get('/no-such-thing.png') === 404 && await get('/..%2f..%2fpackage.json') !== 200, 'and only the game'); }
  for (const code of ['BBBBB', 'hello', '%E0%A4%A']) { const s = socket(at, code); let said = ''; s.on('message', m => { said += m; }); await Promise.race([new Promise(done => s.on('close', done)), wait(5000)]); ok(said.includes('"none"'), `there is no room called ${code}, and it says so`, said || 'nothing was said'); s.terminate(); }
}

// ---------- servers ----------
function start(kind: string, port: number, speed: number): ChildProcess {
  const env = { ...process.env, PORT: String(port), SPEED: String(speed), WRANGLER_SEND_METRICS: 'false', CI: '1' };
  return kind === 'node' ? spawn(process.execPath, ['out/rooms.cjs', '--serve'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn('node_modules/.bin/wrangler', ['dev', '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', String(port + 1000), '--var', `SPEED:${speed}`, '--persist-to', `out/wrangler-${port}`, '--show-interactive-dev-session=false'], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
}
async function main() {
  const [what] = argv, here = what === 'node' || what === 'cloudflare', speed = here ? +opt('speed', '4') : 1, port = +opt('port', what === 'node' ? '8841' : '8842'), secs = +opt('secs', 'Infinity');
  const at = here ? `http://127.0.0.1:${port}` : what.replace(/\/$/, ''); let server: ChildProcess | null = null, log = '';
  const kill = () => { if (server && server.exitCode === null) { if (what === 'cloudflare') process.kill(-server.pid!, 'SIGTERM'); else server.kill(); } };
  if (here) {
    server = start(what, port, speed); for (const o of [server.stdout!, server.stderr!]) o.on('data', d => { log += d; });
    process.on('exit', kill); process.on('SIGINT', () => process.exit(1)); process.on('SIGTERM', () => process.exit(1));
    const t = Date.now(); for (;;) { try { await fetch(`${at}/rooms`); break; } catch { if (Date.now() - t > 60000 || server.exitCode !== null) { console.log(`FAIL the server did not start\n${log}`); process.exit(1); } await wait(200); } }
  }
  await doors(at, here || argv.includes('--files'));
  const modes = opt('mode', 'toyrun,lss').split(',');
  await Promise.all(modes.map(m => match(at, m, speed, secs)));
  if (server) { const over = new Promise<string>(done => server!.on('close', c => done('stopped'))); kill(); const how = await Promise.race([over, wait(8000).then(() => 'still running')]); ok(how === 'stopped', 'told to stop with nobody there, the server stops', how); if (how !== 'stopped') server.kill('SIGKILL'); }
  // (wrangler has things of its own to complain of, such as not being on the internet)
  const cross = log.split('\n').filter(l => (here && what === 'node' ? l.trim() && !/^(Aisle Riot, with|no more rooms)/.test(l) : /uncaught|\[ERROR\]|wrangler:error/i.test(l))); ok(!cross.length, 'the server has nothing to complain of', cross.slice(0, 12).join('\n'));
  console.log(fails ? `${what}: ${fails} failed` : `${what}: all well`); process.exit(fails ? 1 : 0);
}
void (argv[0] === 'crowd' ? crowd() : main());

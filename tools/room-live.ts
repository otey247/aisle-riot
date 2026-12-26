// Sixteen scripted players in a room on a real server, over real sockets: do they all see a match to its end, and does it
// come out the same for everybody? Everything here goes through the game's own code but for the picture.
//   node out/room-live.cjs node                 starts the server for Node, and plays both modes on it
//   node out/room-live.cjs cloudflare           the same in Cloudflare's own runtime, on this machine (wrangler dev)
//   node out/room-live.cjs https://somewhere    the same on a server that is up already, wherever it is
// A server started here is killed in the middle of the matches, without a word, and started again: they go on from where
// they had last been written down, with every box where it was.
// Matches on a server started here play four times as fast as life (--speed 1 to have them as they are). `--mode lss`
// or `--mode toyrun` plays only one; `--play` tries matches between strangers instead, which find each other; `--secs 60` looks no further than that many seconds into it.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import WebSocket from 'ws';
import { SEATS } from '../src/net/talk';
import { VERSION } from '../src/net/version';
import type { World } from '../src/sim/world';
import { warm } from '../src/server/game';
import type { Note } from '../src/server/tally';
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
interface Told { seat: number; result: string; last: string; tick: number; digest: string; matches: number; over: string; trip: number; /** milliseconds between updates, and how many times it was that long */ gaps: [number, number][]; bytes: number; waits: number; /** the step the match was at when they were back after the server had fallen over, and whether everything was where they had seen it at that step the first time (null: they had not got that far), and where it is */ again: [number, boolean | null, number] | null }
const boxes = (w: World) => { let h = 0; for (const i of w.items) h = Math.imul(h ^ (i.loc * 4001 + i.ref), 0x01000193); for (const c of w.carts) for (const i of c.items) h = Math.imul(h ^ (c.id * 4001 + i), 0x01000193); for (const s of w.shoppers) h = Math.imul(h ^ s.score, 0x01000193); return h; };
async function crowd() {
  // (whoever started this has gone: nobody is left knocking at a door that somebody else is about to test)
  process.stdin.resume().on('end', () => process.exit(1));
  const [at, code, from, many, mode, speed, secs, falls] = [argv[1], argv[2], +argv[3], +argv[4], argv[5] as 'lss', +argv[6], +argv[7], +argv[8]], r = dice(from * 31 + 7);
  const heard = new Map<Player, { at: number; gaps: number[]; trips: number[]; bytes: number }>();
  const players = Array.from({ length: many }, (_, i) => new Player(from + i, dice(from + i + 1))), lines = new Map<Player, WebSocket>();
  // what everybody saw, step by step, for as long as the server may have to go back
  const saw = new Map<Player, Map<number, number>>(), again = new Map<Player, [number, boolean | null, number]>(), back = new Set<Player>();
  const come = (p: Player) => {
    const s = socket(at, code), h = heard.get(p) ?? { at: 0, gaps: [], trips: [], bytes: 0 }; heard.set(p, h); h.at = 0; lines.set(p, s); p.come(s as any, false);
    s.on('open', () => { const ask = setInterval(() => { const t = performance.now(); s.once('pong', () => h.trips.push(performance.now() - t)); s.ping(); }, 1000); s.on('close', () => clearInterval(ask)); });
    s.on('message', (m: ArrayBuffer | string, binary: boolean) => { if (!binary) return; const now = performance.now(); if (h.at) h.gaps.push(now - h.at); h.at = now; h.bytes += (m as ArrayBuffer).byteLength; });
  };
  warm(); // (making the first match in a program takes a while, and at four times life the room is soon out of patience)
  // the first of them all is there before the rest, and so is host
  for (const p of players) { come(p); if (p.me.seat === 0) { while (!p.view) { if (p.over) { console.log(`FAIL ${mode}: the first of them was not let in: ${p.over}`); process.exit(1); } await wait(5); } p.online.set({ mode, minutes: 5, difficulty: 1 }); console.log('in'); } }
  const host = players.find(p => p.me.seat === 0), cut = players[1 + ((r() * (many - 1)) | 0)]; let cutAt = 30 + r() * 60, started = false, before = performance.now(), end = 0;
  let gone: Player | null = null, said = false; const tries = new Set<Player>(), reported = new Set<unknown>(), w0 = () => (from === 0 && players[0].session?.w.time) || 0;
  for (;;) {
    await wait(Math.max(1, 10 / speed)); const now = performance.now(), dt = (now - before) / 1000 * speed; before = now;
    if (host && !started && host.view!.people.filter(p => p.here).length === SEATS && host.view!.settings.mode === mode) { started = true; host.online.start(); }
    for (const p of players) {
      if (falls < Infinity && p.session && !again.has(p)) {
        const { w } = p.session, seen = saw.get(p) ?? new Map<number, number>(); saw.set(p, seen);
        if (back.has(p)) { if (w.tick > 3600) { const x = seen.get(w.tick), is = boxes(w); again.set(p, [w.tick, x === undefined ? null : x === is, is]); } }
        else p.watch = w.time > falls - 12 ? () => { const x = p.session!.w; seen.set(x.tick, boxes(x)); } : undefined;
      }
      p.tick(dt); if (p.session?.w.ms.phase === 'ended' && !reported.has(p.session)) { reported.add(p.session); p.online.report(p.session.report); }
      // the server has gone: it is asked after until it is there again, as a page would
      if (p.over === 'lost' && p !== gone && !tries.has(p)) { if (falls < Infinity && !again.has(p)) { back.add(p); p.watch = undefined; p.session = null; } tries.add(p); setTimeout(() => { tries.delete(p); come(p); }, 1200 / speed); }
    }
    if (w0() > falls && !said) { said = true; console.log('now'); }
    const w = players[0].session?.w;
    // one of them loses the connection, and is back in five seconds
    if (w && w.time > cutAt) { cutAt = Infinity; gone = cut; lines.get(cut)!.terminate(); setTimeout(() => { gone = null; come(cut); }, 5000 / speed); }
    if (!end && ((w && w.time > secs) || players.every(p => p.view?.last && !p.view.playing && p.session && !p.session.mirror.waiting))) end = now + 100;
    if (end && now > end || players.some(p => p.over && p.over !== 'lost')) break;
  }
  for (const p of players) {
    const h = heard.get(p)!, w = p.session?.w;
    const t: Told = { seat: p.me.seat, result: p.result, last: JSON.stringify(p.view?.last), tick: w?.tick ?? 0, digest: w ? digest(w) : '', matches: p.matches, over: p === gone ? '' : p.over, trip: h.trips.sort((a, b) => a - b)[h.trips.length >> 1] ?? 0, gaps: [...h.gaps.reduce((m, g) => m.set(Math.round(g), (m.get(Math.round(g)) ?? 0) + 1), new Map<number, number>())], bytes: h.bytes, waits: p.session?.waits ?? 0, again: again.get(p) ?? null };
    await new Promise<unknown>(done => process.stdout.write(JSON.stringify(t) + '\n', done));
  }
  for (const p of players) p.online.leave(); await wait(100); process.exit(0);
}

// ---------- a whole match ----------
async function match(at: string, mode: string, speed: number, secs: number, falls = Infinity, now = () => {}) {
  const open = await fetch(`${at}/rooms`, { method: 'POST' }), { code } = (await open.json()) as { code: string }, t0 = performance.now(), told: Told[] = [], EACH = 8;
  const group = (from: number, up = () => {}) => new Promise<void>(done => {
    const p = spawn(process.execPath, [process.argv[1], 'crowd', at, code, String(from), String(EACH), mode, String(speed), String(secs), String(falls)], { stdio: ['pipe', 'pipe', 'inherit'] });
    createInterface(p.stdout).on('line', l => { if (l === 'in') up(); else if (l === 'now') now(); else if (l[0] === '{') told.push(JSON.parse(l)); else console.log(l); }); p.on('close', () => done());
  });
  const all: Promise<void>[] = []; await new Promise<void>(up => { const first = group(0, up); all.push(first); void first.then(up); }); for (let i = EACH; i < SEATS; i += EACH) all.push(group(i));
  await Promise.all(all); const took = (performance.now() - t0) / 1000, [one] = told, whole = secs === Infinity;
  ok(told.length === SEATS, `${mode}: all of them have something to say`, told.length); if (!one) return;
  ok(told.every(t => !t.over), `${mode}: nobody lost the room`, told.filter(t => t.over).map(t => `${t.seat}: ${t.over}`));
  if (falls < Infinity) {
    const [a] = told.filter(t => t.again).map(t => t.again![0]), seen = told.filter(t => t.again && t.again[1] !== null).length;
    ok(told.every(t => t.again && t.again[0] === a), `${mode}: the server fell over, and everybody was back at the same moment of the match`, told.map(t => t.again?.[0]));
    // (whoever has seen it before speaks for the others, if they all see the same now)
    ok(seen > 0 && told.every(t => t.again && t.again[1] !== false && t.again[2] === told[0].again![2]), `${mode}: with every box where it had been`, told.map(t => t.again));
    console.log(`       it fell over, and went on from ${(a / 60).toFixed(0)} s, as ${seen} of them had seen it the first time`);
  } else if (whole) ok(told.filter(t => t.matches === 2).length === SEATS / EACH && told.every(t => t.matches <= 2), `${mode}: those who lost their connection were back in the match, and nobody else had to be`, told.map(t => t.matches));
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

/** Too much of anything from one address. (Last: there is no more to be had from here for a while) */
async function enough(at: string) {
  const { code } = (await (await fetch(`${at}/rooms`, { method: 'POST' })).json()) as { code: string };
  const says = async (c: string, token = 'somebody-who-has-been-guessing') => { const s = socket(at, c); let said = ''; s.on('open', () => s.send(JSON.stringify({ t: 'join', v: VERSION, token, seat: 3, outfit: '', decal: '' }))); s.on('message', (m, binary) => { if (!binary) said += m; }); await Promise.race([new Promise(done => s.on('close', done)), wait(1500)]); s.terminate(); return /"why":"(\w+)"/.exec(said)?.[1] ?? 'in'; };
  ok(await says(code, 'a-friend-who-has-the-code') === 'in', 'a room lets in whoever has its code'); let n = 0, last = ''; while (n < 20 && (last = await says(`BBBB${'BCDFGHJKMNPQRTVWXYZ'[n]}`)) === 'none') n++;
  const silent = async (c: string) => { const s = socket(at, c), t = Date.now(); let said = ''; s.on('message', m => { said += m; }); await Promise.race([new Promise(done => s.on('close', done)), wait(9000)]); s.terminate(); return [/"why":"(\w+)"/.exec(said)?.[1], Math.round((Date.now() - t) / 1000)].join(); };
  ok(last === 'tries' && n >= 8 && n <= 13, 'a dozen codes that are nobody\u2019s, and that is all', [n, last]); ok(await says(code) === 'tries', 'and then the right one is no different from the others'); ok(await says(code, 'a-friend-who-has-the-code') === 'in', 'but for somebody who was in there already');
  { const [a, b] = await Promise.all([silent(code), silent('BBBBB')]); ok(a === b && a.startsWith('tries'), 'not even to somebody who says nothing', [a, b]); }
  let rooms = 0, how = 201; while (rooms < 12 && (how = (await fetch(`${at}/rooms`, { method: 'POST' })).status) === 201) rooms++; ok(how === 429 && rooms >= 2 && rooms <= 6, 'nor are there rooms without end', [rooms, how]);
}

/** Strangers who only want to play: do they find each other, and whoever comes late a match that is on? */
async function strangers(at: string, speed: number) {
  const players: Player[] = []; let before = performance.now(), on = true;
  const find = async (body: unknown) => { const a = await fetch(`${at}/play`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }); return a.status === 201 ? ((await a.json()) as { code: string }).code : String(a.status); };
  const come = (code: string, seat: number) => { const p = new Player(seat, dice(seat + 90)); players.push(p); p.come(socket(at, code) as any, false); return p; };
  const till = async (what: () => unknown, secs: number) => { for (const t = Date.now(); Date.now() - t < secs * 1000;) { if (what()) return true; await wait(20); } return false; };
  void (async () => { while (on) { await wait(5); const now = performance.now(), dt = (now - before) / 1000 * speed; before = now; for (const p of players) p.tick(dt); } })(); warm();
  const t0 = Date.now(), since = () => (Date.now() - t0) / 1000 * speed, codes: string[] = []; for (let i = 0; i < 4; i++) { codes.push(await find({ mode: null, avoid: [] })); come(codes[i], i * 3); }
  ok(/^[A-Z0-9]{5}$/.test(codes[0]) && codes.every(c => c === codes[0]), 'strangers who press play are sent to the same room', codes);
  ok(await till(() => players.every(p => p.view?.people.length === 4), 6) && players.every(p => p.view!.anybody && p.view!.starts > 0 && !p.online.host), 'and are there, with nobody to start it', players.map(p => p.over || p.view?.people.length));
  // (all of them call from here: a fifth would be one too many from one address)
  const other = await find({ mode: 'lss', avoid: [] }), five = come(codes[0], 13); ok(other !== codes[0] && other.length === 5, 'somebody who wants the other show is sent elsewhere', other);
  ok(await till(() => five.over === 'full', 6), 'a room says when it will not have somebody', five.over); const next = await find({ mode: 'toyrun', avoid: [codes[0]] }); ok(next !== codes[0] && next !== other && next.length === 5, 'who is then sent to another', next);
  const [a, b, c, d] = players; ok(await till(() => [a, b, c, d].every(p => p.session?.w.ms.phase === 'play'), 40 / speed + 5) && since() < 32, 'it starts by itself, half a minute after the first of them pressed play', since().toFixed(1)); const horn = since(); const { w } = a.session!, played = () => a.view!.people.filter(p => p.playing >= 0).map(p => p.playing).sort((x, y) => x - y).join(); ok(played() === '0,3,6,9' && w.shoppers.length === SEATS && w.shoppers.every(o => !o.gone), 'with bots in the other places', played());
  d.online.leave(); const left = await till(() => played() === '0,3,6', 6), was = w.tick; await wait(1500); ok(left && !w.shoppers[9].gone && w.tick > was, 'a bot plays on for whoever leaves', played());
  const late = await find({ mode: 'toyrun', avoid: [next, other] }); ok(late === codes[0], 'whoever comes late is sent to a match that is on', late); const e = come(late, 9); ok(await till(() => e.session && played() === '0,3,6,9', 6) && e.session!.me === 9, 'and has the place of a bot', e.over || e.session?.me);
  ok(await till(() => e.w.tick > 0 && Math.abs(e.w.tick - w.tick) < 60 && e.w.shoppers[9].score === w.shoppers[9].score, 6), 'and sees the same match', [e.w.tick, w.tick]);
  ok(await find('nonsense') === '400' && (await fetch(`${at}/play`)).status === 405, 'nothing else is a way of asking'); let n = 0, last = ''; while (n < 30 && (last = await find({ mode: 'toyrun', avoid: [next, other] })).length === 5) n++; ok(last === '429' && n >= 8, 'and nobody asks without end', [n, last]);
  console.log(`${fails ? '    ' : 'ok  '} strangers: ${horn.toFixed(1)} s from play to the horn, a latecomer in the place of a bot, and ${n + 8} asked before it was too much`);
  for (const p of players) p.online.leave(); await wait(200); on = false;
}

// ---------- servers ----------
/** whatever a server of ours keeps, for as long as this takes */
const keeps = mkdtempSync(join(tmpdir(), 'aisle-riot-')); process.on('exit', () => rmSync(keeps, { recursive: true, force: true }));
function start(kind: string, port: number, speed: number): ChildProcess {
  const env = { ...process.env, PORT: String(port), SPEED: String(speed), SAVES: join(keeps, 'rooms'), WRANGLER_SEND_METRICS: 'false', CI: '1' };
  return kind === 'node' ? spawn(process.execPath, ['out/rooms.cjs', '--serve'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn('node_modules/.bin/wrangler', ['dev', '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', String(port + 1000), '--var', `SPEED:${speed}`, '--persist-to', join(keeps, 'wrangler'), '--show-interactive-dev-session=false'], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
}
/** how long ago anything about a room was written down, milliseconds */
const quiet = () => {
  let last = 0;
  for (const f of readdirSync(keeps, { recursive: true, encoding: 'utf8' })) if (/^rooms|wrangler.v3.do./.test(f)) { try { const s = statSync(join(keeps, f)); if (s.isFile()) last = Math.max(last, s.mtimeMs); } catch { /* it has been put in the place of another */ } }
  return Date.now() - last;
};
async function main() {
  const [what] = argv, here = what === 'node' || what === 'cloudflare', speed = here ? +opt('speed', '4') : 1, port = +opt('port', what === 'node' ? '8841' : '8842'), secs = +opt('secs', 'Infinity');
  const at = here ? `http://127.0.0.1:${port}` : what.replace(/\/$/, ''); let server: ChildProcess | null = null, log = '';
  const kill = () => { if (server && server.exitCode === null) { if (what === 'cloudflare') process.kill(-server.pid!, 'SIGTERM'); else server.kill(); } };
  const up = async () => {
    server = start(what, port, speed); for (const o of [server.stdout!, server.stderr!]) o.on('data', d => { log += d; });
    const t = Date.now(); for (;;) { try { await fetch(`${at}/rooms`); break; } catch { if (Date.now() - t > 60000 || server.exitCode !== null) { console.log(`FAIL the server did not start\n${log}`); process.exit(1); } await wait(100); } }
  };
  if (here) { process.on('exit', kill); process.on('SIGINT', () => process.exit(1)); process.on('SIGTERM', () => process.exit(1)); await up(); }
  const play = argv.includes('--play'); if (play) await strangers(at, speed); else await doors(at, here || argv.includes('--files'));
  const modes = play ? [] : opt('mode', 'toyrun,lss').split(',');
  // without a word, when all of the matches are far enough on: what is left of it is what it had written down
  const falls = here && secs === Infinity ? 100 : Infinity; let so = 0; const fall = async () => {
    if (++so < modes.length) return;
    // (not in the very moment that a match has been written down: nobody would have seen it like that yet)
    for (const t = Date.now(); quiet() < 300 && Date.now() - t < 5000;) await wait(10);
    const q = quiet(); console.log(`the server is made to fall over, ${Math.round(q)} ms after it last wrote something down`); ok(q < 6000, 'what is being played is written down all the time', q);
    const dead = new Promise(done => server!.on('exit', done)); if (what === 'cloudflare') process.kill(-server!.pid!, 'SIGKILL'); else server!.kill('SIGKILL'); await dead; await up();
  };
  await Promise.all(modes.map(m => match(at, m, speed, secs, falls, () => void fall())));
  if (here && !play) await enough(at);
  if (server) { const over = new Promise<string>(done => server!.on('close', c => done('stopped'))); kill(); const how = await Promise.race([over, wait(8000).then(() => 'still running')]); ok(how === 'stopped', 'told to stop with nobody there, the server stops', how); if (how !== 'stopped') (server as ChildProcess).kill('SIGKILL'); }
  if (here && !play && secs === Infinity) {
    writeFileSync(`out/rooms-${what}.log`, log); const notes: Note[] = log.split('\n').filter(l => l.includes('{"match":')).map(l => JSON.parse(l.slice(l.indexOf('{"match":'))).match);
    ok(notes.length === modes.length && notes.every(n => n.whole && n.people === SEATS && n.restarts === 1 && n.pages.length === SEATS && n.drops >= 1 && n.back >= 1), 'the server has a note about each match', JSON.stringify(notes).slice(0, 600));
  }
  // (wrangler has things of its own to complain of, such as not being on the internet)
  const cross = log.split('\n').filter(l => (here && what === 'node' ? l.trim() && !/^(Aisle Riot, with|no more rooms|stopping, with|\{"match")/.test(l) : /uncaught|\[ERROR\]|wrangler:error/i.test(l))); ok(!cross.length, 'the server has nothing to complain of', cross.slice(0, 12).join('\n'));
  console.log(fails ? `${what}: ${fails} failed` : `${what}: all well`); process.exit(fails ? 1 : 0);
}
void (argv[0] === 'crowd' ? crowd() : main());

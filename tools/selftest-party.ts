// A visit to a room without the room, and without a browser (src/client/net/party.ts, src/client/ui/qr.ts).
//   npx esbuild tools/selftest-party.ts --bundle --platform=node --outfile=out/selftest-party.cjs --log-level=error && node out/selftest-party.cjs
// The clock is turned by hand and the line is cut on purpose: what is tried, when, for how long, and what the player is
// told; that a window is the same person after it is loaded again and another window is not; and that the square code is
// the one that was read back, right, by somebody else's reader (jsQR, all 187 lengths from 1 to 187 bytes) when it was
// made.
import { createHash } from 'node:crypto';
import { Party, codeInLink, forget, tokenFor, beat, type End } from '../src/client/net/party';
import type { Listening, Me, Online } from '../src/client/net/online';
import type { RoomView, Why } from '../src/net/talk';
import { qr, qrPath } from '../src/client/ui/qr';

let bad = 0;
const ok = (c: boolean, label: string, detail = '') => { if (!c) bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`); };

// ---- a room that is only an idea ----
let now = 1000;
interface Fake { on: Listening; me: Me; heard: number; trip: number; dropped: boolean; asked: string[] }
function visit() {
  const lines: Fake[] = [], log: string[] = [], knocks = { n: 0, /** somebody answers when they are asked whether they are there */ there: true };
  const view = (seat = 4, playing = false, you = 1): RoomView => ({ code: 'K7FQX', you, host: 1, settings: { mode: 'toyrun', minutes: 5, difficulty: 1 }, playing, waiting: 0, people: [{ id: 1, seat, here: true, ready: false, playing: playing ? seat : -1, outfit: '', decal: '' }], last: null } as unknown as RoomView);
  const p = new Party({
    room: (v, back) => { log.push((back ? 'back ' : 'room ') + (v.playing ? 'on' : 'off')); }, match: (s, _v, same) => { log.push(`match ${(s as any).name}${same ? ' again' : ''}`); }, over: (why: End) => { log.push('over ' + why); },
  }, () => now, (_code, me, on) => { const f: Fake = { on, me, heard: now, trip: 40, dropped: false, asked: [] }; lines.push(f); return Object.assign(f, { drop() { f.dropped = true; }, leave() { f.asked.push('leave'); }, report(r: unknown) { f.asked.push('report ' + JSON.stringify(r)); }, sit(n: number) { f.asked.push('sit ' + n); } }) as unknown as Online; }, say => { knocks.n++; say(knocks.there); });
  const match = (name: string, run: number, seed: number, me = 4) => ({ name, me, mirror: { run }, report: { of: name }, w: { opts: { seed }, ms: { phase: 'play' } } }) as any;
  const pass = (ms: number) => { for (let t = 0; t < ms; t += 250) { now += 250; const f = lines.at(-1)!; if (!cut) f.heard = now; p.step(); } };
  let cut = false; return { p, lines, log, knocks, view, match, pass, cut: (on: boolean) => { cut = on; }, last: () => lines.at(-1)! };
}
const me: Me = { token: 't', seat: 4, outfit: '', decal: '' };

{ // in, a match, and the line goes in the middle of it
  const v = visit(); v.p.go('k7 fqx', me); ok(v.p.line === 'going' && v.p.code === 'K7FQX' && v.lines.length === 1, 'on the way in, by a code typed any old way');
  v.last().on.room!(v.view()); ok(v.p.line === 'in' && v.p.seat === 4 && v.p.host && v.log.join() === 'back off', 'in the room');
  v.last().on.room!(v.view(4, true)); v.last().on.match(v.match('one', 1, 77)); v.pass(3000); ok(v.p.trouble === null && v.log.join() === 'back off,room on,match one', 'a match');
  v.last().on.over!('lost', ''); ok(v.p.line === 'lost' && v.p.trouble === 'lost' && v.p.left > 19.9, 'the line goes: twenty seconds to get back', v.p.left.toFixed(1));
  v.pass(500); ok(v.lines.length === 2 && v.last().me.seat === 4 && v.last().me.token === 't', 'it is tried again at once, as the same person'); v.last().on.over!('lost', ''); v.pass(1000); ok(v.lines.length === 3, 'and again');
  v.last().on.room!(v.view(4, true)); v.last().on.match(v.match('one', 1, 77)); ok(v.p.line === 'in' && v.log.at(-1) === 'match one again' && v.log.at(-2) === 'back on', 'back in the same match, and it is known for the same one');
  v.lines[0].on.over!('lost', ''); v.lines[1].on.room!(v.view()); ok(v.p.line === 'in' && v.log.at(-1) === 'match one again', 'nothing the old lines still have to say counts');
  v.last().on.match(v.match('two', 2, 77)); ok(v.log.at(-1) === 'match two', 'a rematch on the same floor is another match');
}
{ // a line that goes quiet, without saying so
  const v = visit(); v.p.go('K7FQX', me); v.last().on.room!(v.view(4, true)); v.last().on.match(v.match('one', 1, 5)); v.pass(3000); v.cut(true);
  v.pass(1000); ok(v.p.line === 'in' && v.p.trouble === 'patchy', 'nothing heard for a second of a match: said to be patchy'); v.pass(3000); ok(v.p.line === 'lost' && v.lines[0].dropped, 'nothing for three and a half: taken to be down');
  v.last().on.up!(); v.pass(21000); ok(v.p.line === 'off' && v.log.at(-1) === 'over late' && v.lines.length > 3, 'twenty seconds of that, and it is over', `${v.lines.length - 1} tries`); const n = v.lines.length; v.pass(5000); ok(v.lines.length === n, 'and is left alone');
}
{ // nobody answers at all: it may be the server that is down, and then the show waits for them
  const v = visit(), on = () => { v.p.go('K7FQX', me); v.last().on.room!(v.view(4, true)); v.last().on.match(v.match('one', 1, 5)); v.pass(3000); v.last().on.over!('lost', ''); v.cut(true); v.knocks.there = false; }; on(); v.pass(250); v.last().on.over!('lost', ''); v.pass(750); v.last().on.over!('lost', '');
  v.pass(17000); const secs = v.p.left; v.pass(43000); ok(v.p.line === 'lost' && secs > 0 && v.p.left === 0 && !v.log.at(-1)!.startsWith('over'), 'a minute without an answer, and it is still trying', `${v.lines.length - 1} tries, asked ${v.knocks.n} times, ${secs} s left at first, then ${v.p.left}`);
  ok(v.lines.length === 3 && v.knocks.n > 40, 'after two that failed it asks whether there is anybody before it opens another, so that the browser does not hold it back when there is'); v.knocks.there = true; v.pass(1000); ok(v.lines.length === 4, 'and opens one as soon as there is');
  v.cut(false); v.last().on.up!(); v.pass(1500); ok(v.p.line === 'lost', 'it answers, and is given the time to let them in'); v.last().on.room!({ ...v.view(4, true), waiting: 3 }); v.last().on.match(v.match('one', 1, 5)); ok(v.p.line === 'in' && v.p.trouble === 'held' && v.p.waiting === 3 && v.log.at(-1) === 'match one again', 'back in the same match, which waits for three more');
  v.last().on.room!(v.view(4, true)); v.pass(250); ok(v.p.trouble === null && v.p.waiting === 0, 'and then goes on');
  const u = visit(); u.p.go('K7FQX', me); u.last().on.room!(u.view(4, true)); u.last().on.over!('lost', ''); u.cut(true); u.pass(149000); const still = u.p.line; u.pass(8000); ok(still === 'lost' && u.log.at(-1) === 'over unreached' && u.p.line === 'off', 'two and a half minutes is enough of that'); 
  const x = visit(); x.p.go('K7FQX', me); x.last().on.room!(x.view(4, true)); x.last().on.over!('lost', ''); x.cut(true); x.pass(600); x.last().on.up!(); x.pass(24000); ok(x.log.at(-1) === 'over late', 'somebody answers, and it comes to nothing: the place is only kept for twenty seconds');
}
{ // what a page has to say about a match, once
  const v = visit(), said = () => v.lines.flatMap(f => f.asked).filter(a => a.startsWith('report')).join(); v.p.go('K7FQX', me); v.last().on.room!(v.view(4, true)); const m = v.match('one', 1, 5); v.last().on.match(m); (v.last() as any).session = m; v.pass(2000); const early = said();
  m.w.ms.phase = 'ended'; v.pass(2000); ok(early === '' && said() === 'report {"of":"one"}', 'how it went is said when it is over, and only once', said()); v.p.leave(); ok(said() === 'report {"of":"one"}', 'and not again on the way out');
  const u = visit(); u.p.go('K7FQX', me); u.last().on.room!(u.view(4, true)); const n = u.match('two', 1, 5); u.last().on.match(n); (u.last() as any).session = n; u.pass(1000); u.p.leave(); ok(u.last().asked.join() === 'report {"of":"two"},leave', 'whoever goes home early says it as they go', u.last().asked.join());
}
{ // between matches there is a lot less to hear, and a page that was asleep has not been cut off
  const v = visit(); v.p.go('K7FQX', me); v.last().on.room!(v.view()); v.pass(2500); v.cut(true); v.pass(6000); ok(v.p.line === 'in' && v.p.trouble === null, 'six quiet seconds in the line-up are nothing'); v.pass(5000); ok(v.p.line === 'lost', 'ten are something');
  const s = visit(); s.p.go('K7FQX', me); s.last().on.room!(s.view(4, true)); s.last().on.match(s.match('one', 1, 5)); s.pass(3000); now += 60000; s.p.step(); ok(s.p.line === 'in' && s.p.trouble === null, 'a page that slept for a minute first waits to hear what it has missed');
}
{ // a slow line, and one that never comes up
  const v = visit(); v.p.go('K7FQX', me); v.last().on.room!(v.view()); v.last().trip = 260; const slow = v.p.trouble; v.last().trip = 220; const still = v.p.trouble; v.last().trip = 180; ok(slow === 'slow' && still === 'slow' && v.p.trouble === null, 'slow from a quarter of a second, and well under it before it is not');
  const u = visit(); u.p.go('K7FQX', me); u.cut(true); u.pass(4500); ok(u.lines.length === 2, 'a try that comes to nothing is given up for another'); u.pass(6000); ok(u.log.join() === 'over unreached' && u.p.line === 'off', 'nine seconds of that is enough');
}
for (const why of ['none', 'full', 'old', 'closed', 'elsewhere'] as Why[]) { const v = visit(); v.p.go('K7FQX', me); if (why === 'closed' || why === 'elsewhere') v.last().on.room!(v.view()); v.last().on.over!(why, 'x'); v.pass(3000); if (v.log.at(-1) !== 'over ' + why || v.lines.length !== 1 || v.p.line !== 'off') ok(false, `turned away: ${why}`, v.log.join()); }
ok(true, 'whoever is turned away is told why, and is not sent back to the door');
{ const v = visit(); v.p.go('K7FQX', me); v.last().on.room!(v.view()); v.p.sit(9); v.last().on.over!('lost', ''); v.pass(500); ok(v.last().me.seat === 9, 'who they had picked goes with them'); v.p.leave(); ok(v.log.at(-1) === 'over left' && v.last().asked.join() === 'leave' && v.p.code === 'K7FQX', 'going home, on purpose'); v.p.leave(); ok(v.log.filter(l => l === 'over left').length === 1, 'once'); }

// ---- who we are ----
const box = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
const g = globalThis as any, real = Date.now; let clock = 1e12; Date.now = () => clock; g.localStorage = box(); const window1 = g.sessionStorage = box();
const mine = tokenFor('K7FQX'); beat('K7FQX'); ok(tokenFor('K7FQX') === mine, 'a window that is loaded again is the same person'); ok(tokenFor('GHJKM') !== mine, 'in another room, somebody else');
g.sessionStorage = window1; tokenFor('K7FQX'); const back = tokenFor('K7FQX'); beat('K7FQX'); clock += 1000; g.sessionStorage = box(); const other = tokenFor('K7FQX'); ok(other !== back, 'a second window beside it is another person');
g.sessionStorage = window1; beat('K7FQX'); clock += 8000; g.sessionStorage = box(); ok(tokenFor('K7FQX') === back, 'a window that was shut by mistake leaves its place to the next one'); beat('K7FQX'); clock += 11 * 60000; g.sessionStorage = box(); ok(tokenFor('K7FQX') !== back, 'but not for ever'); forget();
Date.now = real;
ok(codeInLink('#k7fqx') === 'K7FQX' && codeInLink('#K7F QX') === 'K7FQX' && codeInLink('') === null && codeInLink('#settings') === null, 'the code in a link');

// ---- the square code ----
const print = (t: string) => { const m = qr(t); return m ? `${m.length} ${createHash('sha256').update(m.map(r => r.map(b => +b).join('')).join('/')).digest('hex').slice(0, 12)}` : 'null'; };
// (these five as well)
const KNOWN: [string, string][] = [['https://aisle-riot.example/#K7FQX', '29 fe29cb18d228'], ['http://192.168.1.20:8080/#GHJKM', '29 6e6c0a704d24'], ['x', '21 d17fbaa4c91d'], ['a'.repeat(100), '41 28e1b4c078ec'], ['h\u00e9'.repeat(40), '45 50ceaa5c71be']];
for (const [t, want] of KNOWN) ok(print(t) === want, `the square for ${t.length > 40 ? t.length + ' letters' : t}`, print(t));
{ const m = qr('https://aisle-riot.example/#K7FQX')!, n = m.length, eye = (x: number, y: number) => [0, 1, 2, 3, 4, 5, 6].every(i => m[y][x + i] && m[y + 6][x + i] && m[y + i][x] && m[y + i][x + 6]) && m[y + 3][x + 3] && !m[y + 1][x + 1];
  ok(eye(0, 0) && eye(n - 7, 0) && eye(0, n - 7) && m.every(r => r.length === n), 'an eye in three corners', `${n} across`); const p = qrPath('x')!; ok(p.n === 21 && /^M/.test(p.d), 'and it can be drawn'); ok(qr('x'.repeat(500)) === null, 'too long: no square, rather than a wrong one'); }

console.log(bad ? `${bad} FAILED` : 'a visit to a room: all well'); process.exit(bad ? 1 : 0);

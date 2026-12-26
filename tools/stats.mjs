// What a server has written down about the matches played on it, added up. Feed it the server's log:
//   node out/rooms.cjs --serve > rooms.log     and later     npm run stats -- rooms.log
//   npx wrangler tail --format json | tee rooms.log          the same on Cloudflare
// Lines that are about something else are left alone. (What is in a line: src/server/tally.ts)
import { readFileSync } from 'node:fs';

const files = process.argv.slice(2), text = files.length ? files.map(f => readFileSync(f, 'utf8')).join('\n') : readFileSync(0, 'utf8');
const notes = [];
/** a note is a line of its own, or text somewhere inside of what Cloudflare has to say about a room */
const look = x => {
  if (typeof x === 'string') { if (x.includes('"match"')) { let o; try { o = JSON.parse(x); } catch { return; } look(o); } }
  else if (Array.isArray(x)) x.forEach(look);
  else if (x && typeof x === 'object') { if (x.match && Array.isArray(x.match.pages)) notes.push(x.match); else Object.values(x).forEach(look); }
};
for (const l of text.split('\n')) look(l.trim());
if (!notes.length) { console.log('no matches in that'); process.exit(files.length ? 1 : 0); }

const sum = (a, f) => a.reduce((n, x) => n + f(x), 0), part = (n, of) => (of ? `${(n / of * 100).toFixed(n / of < 0.1 ? 1 : 0)}%` : 'none');
const mid = (a, q = 0.5) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0; };
for (const [mode, name] of [['toyrun', 'Toy Run'], ['lss', 'Last Shopper Standing'], ['practice', 'Practice Aisle']]) {
  const m = notes.filter(n => n.mode === mode), p = m.flatMap(n => n.pages.map(x => ({ ...x, mins: n.secs / 60 }))); if (!m.length) continue;
  const drops = sum(m, n => n.drops), blows = sum(p, x => x.blows), minutes = sum(p, x => x.mins);
  console.log(`${name}: ${m.length} played, ${part(m.filter(n => n.whole).length, m.length)} of them to the end`);
  console.log(`  people in each        ${mid(m.map(n => n.people))} usually, ${Math.max(...m.map(n => n.people))} at most`);
  console.log(`  length                ${(mid(m.map(n => n.secs)) / 60).toFixed(1)} minutes usually`);
  console.log(`  updates late          ${part(sum(m, n => n.late), sum(m, n => n.updates))} over a tenth of a second, the longest gap ${(Math.max(...m.map(n => n.gap)) / 1000).toFixed(1)} s`);
  console.log(`  server could not keep up in ${m.filter(n => n.lost > 0).length} of them, and was restarted in ${m.filter(n => n.restarts).length}`);
  console.log(`  connections lost      ${drops}, of which ${sum(m, n => n.back)} came back in time`);
  if (!p.length) continue;
  console.log(`  round trip            ${mid(p.map(x => x.trip))} ms usually, one in ten over ${mid(p.map(x => x.trip), 0.9)}`);
  console.log(`  pictures a second     ${mid(p.map(x => x.fps))} usually, one in ten under ${mid(p.map(x => x.fps), 0.1)}`);
  console.log(`  own contestant moved  ${(sum(p, x => x.jumps) / minutes).toFixed(2)} times a minute by more than 10 cm, ${Math.max(...p.map(x => x.far))} cm at most`);
  console.log(`  blows shown landing   ${blows}, and nothing came of ${part(sum(p, x => x.empty), blows)}`);
}

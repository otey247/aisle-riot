// Seasons, without a screen: the rules on made-up results; seasons played through by bots, once straight and once with
// every episode put away in the middle and taken out again, which have to come out the same; and what an old save becomes.
//   npm run season        [seconds of a Toy Run in the played seasons]
import { spawn } from 'node:child_process';
import { World } from '../src/sim/world';
import { SKILL } from '../src/sim/bots';
import { putAway, takeOut, type KeptMatch } from '../src/sim/keep';
import { Rng } from '../src/sim/util';
import { Ledger, freshMemory, remember } from '../src/client/rivals';
import { EPISODES, HEAD, LAST, POINTS, canRerun, episodeOpts, headStart, newSeason, next, over, placesOf, rerun, shown, table, walkedOut, type Season, floorOf } from '../src/client/season';
import { FLOORS, palletsOn, planOf, shutOf } from '../src/sim/floor';
import { pack, unpack } from '../src/client/pack';

let bad = 0;
const ok = (what: string, is: boolean, more = '') => { if (!is) bad++; console.log(`${is ? 'ok  ' : 'FAIL'} ${what}${more ? ': ' + more : ''}`); };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** the places of an episode, for sixteen who are this good */
function deal(r: Rng, good: number[]): number[] {
  const order = good.map((g, id) => ({ id, v: g + r.next() + r.next() })).sort((a, b) => b.v - a.v), out = good.map(() => 0);
  order.forEach((o, i) => { out[o.id] = i + 1; }); return out;
}

function rules() {
  const s = newSeason(1, 5, 1, 10), r = new Rng(3), flat = new Array(16).fill(0), m = freshMemory();
  ok('eight episodes, the first and last of them as they should be', s.order.length === 8 && next(s)!.id === 'pilot' && s.order[LAST] === 'finale');
  ok('points for places', POINTS.length === 16 && POINTS.every((p, i) => !i || p < POINTS[i - 1]));
  const a = episodeOpts(s, m, 0.6), b = episodeOpts(s, m, 0.6);
  ok('the same episode is the same match', same(a, b));
  const p1 = deal(r, flat); shown(s, p1, m);
  ok('the winner leads the table', table(s)[0].id === p1.indexOf(1) && table(s)[0].points === 25);
  ok('another episode is another match', episodeOpts(s, m, 0.6).seed !== a.seed);
  const p2 = deal(r, flat); shown(s, p2, { ...m, rival: 4 });
  const back = rerun(s);
  ok('a rerun takes back the episode, and what was done in it', s.past.length === 1 && back?.rival === 4 && !canRerun(s) && same(table(s), table(s, 1)));
  ok('and it is another match than the one before', episodeOpts(s, m, 0.6).seed !== a.seed);
  while (!over(s)) { const last = s.past.length === LAST; if (last) { const h = headStart(s), t = table(s); ok('the first eight have a head start in the finale', t.every((l, i) => h[l.id] === (HEAD[i] ?? 0)) && same(episodeOpts(s, m, 0.6).start, h)); } shown(s, deal(r, flat), m); }
  ok('whoever wins the finale is the champion', s.past[LAST].places[s.champion] === 1);
  ok('and then there is no next one', next(s) === null && shown(s, p1, m) && s.past.length === 8);
  // later seasons: another running order, between the same first and last
  { const kinds = new Set<string>(); let odd = 0;
    for (let i = 0; i < 300; i++) { const o = newSeason(2 + (i % 5), i * 7919, 1, 10).order; o.slice(1, 7).forEach(e => kinds.add(e)); const lss = o.map(e => EPISODES[e].mode === 'lss'); if (o.length !== 8 || o[0] !== 'pilot' || o[7] !== 'finale' || new Set(o).size !== 8 || lss.filter(Boolean).length !== 2 || lss.some((x, k) => x && lss[k + 1])) odd++; }
    ok('later seasons draw their six in the middle from ten', odd === 0 && kinds.size === 10 && newSeason(1, 3, 1, 10).order.join() === 'pilot,clearance,dark,stunts,rush,grudge,works,finale', kinds.size); }
  // the store: as always for the first and the last, and in other places from one episode to the next where it moves
  { let odd = 0; for (let i = 0; i < 200; i++) { const q = newSeason(1 + (i % 4), i * 31 + 7, 1, 10); let was = 0; for (let at = 0; at < 8; at++) { const f = floorOf(q, at), e = EPISODES[q.order[at]], a = planOf(f), b = planOf(was); if (!!e.boards !== (shutOf(f) >= 0) || !!e.pallets !== palletsOn(f) || (e.moved ? a.filter((d, r) => d !== b[r]).length < 7 : f % FLOORS !== 0) || floorOf(q, at) !== f) odd++; was = f; } } ok('each episode has its store, and it is not the one from the time before', odd === 0, odd); }
  const tied = newSeason(2, 5, 1, 10); for (let i = 0; i < LAST; i++) shown(tied, p1, m);
  const both = p1.map(p => (p <= 2 ? 1 : p)); shown(tied, both, m); ok('level in the finale: whoever led the table', tied.champion === p1.indexOf(1));
  const w = walkedOut([3, 1, 2, 4, 5]); ok('walking out is the last place', same(w, [5, 1, 2, 3, 4]), w.join(' '));
  // a good player should win most of them and not all, and a middling one now and then
  const share = (good: number) => { let n = 0; for (let i = 0; i < 4000; i++) { const q = newSeason(1, i, 1, 10), g = flat.map((_, id) => (id ? 0 : good)); while (q.past.length < LAST) shown(q, deal(r, g), m); const h = headStart(q); shown(q, deal(r, g.map((x, id) => x + h[id] * 0.07)), m); if (!q.champion) n++; } return n / 4000; };
  const [strong, fair, weak] = [share(0.75), share(0.2), share(-0.4)];
  ok('strong, middling and weak players', strong > 0.4 && strong < 0.95 && fair > 0.05 && weak < fair, `champions in ${(strong * 100).toFixed(0)}%, ${(fair * 100).toFixed(0)}% and ${(weak * 100).toFixed(0)}% of seasons`);
  // whatever a match has in it can be written down and read back
  const shared = { n: 1 }, odd = { a: shared, b: [shared, -0, Infinity, NaN, undefined, null, 'x'], bytes: new Uint8Array([0, 0, 0, 7, 1, 1]), self: null as unknown }; odd.self = odd;
  const c = unpack(pack(odd)) as typeof odd;
  ok('what is written down comes back as it was', c.a === c.b[0] && Object.is(c.b[1], -0) && c.b[2] === Infinity && Number.isNaN(c.b[3] as number) && 4 in c.b && c.b[4] === undefined && c.b[5] === null && c.self === c && [...c.bytes].join() === '0,0,0,7,1,1');
}

/** One season, a bot in the player's place. halves: every episode is put away twice, and goes on from what was written down */
function season(seed: number, secs: number, halves: boolean): Season & { sizes: number[]; ms: number[] } {
  const s = newSeason(1, seed, 1, 10), m = freshMemory(), sizes: number[] = [], ms: number[] = [];
  while (!over(s)) {
    const opts = { ...episodeOpts(s, m, SKILL[1]), humans: [] as number[], skipIntro: true }; if (opts.mode === 'toyrun') opts.duration = secs;
    let w = new World(opts), l = new Ledger(0), at = [secs * 0.37, secs * 0.81];
    while (w.ms.phase !== 'ended') {
      w.step(); for (const e of w.events) l.note(e);
      if (halves && at.length && w.time >= at[0]) {
        at.shift(); const t = performance.now(), text = pack({ by: l.by, match: putAway(w) }); ms.push(performance.now() - t); sizes.push(text.length);
        const k = JSON.parse(JSON.stringify(s)) as Season, o = unpack(text) as { by: Ledger['by']; match: KeptMatch };
        if (!same(k, s)) throw new Error('the season itself cannot be written down');
        w = takeOut(o.match); l = new Ledger(0, o.by);
      }
    }
    const before = JSON.parse(JSON.stringify(m)), p = placesOf(w); remember(m, l, `in episode ${s.past.length + 1}`, id => p[0] < p[id]); shown(s, p, before);
  }
  return Object.assign(s, { sizes, ms });
}
const run = (args: string[]) => new Promise<ReturnType<typeof season>>((res, rej) => {
  const p = spawn(process.execPath, [__filename, 'play', ...args], { stdio: ['ignore', 'pipe', 'inherit'] }); let t = '';
  p.stdout.on('data', d => { t += d; }); p.on('close', c => (c ? rej(new Error(`season ${args.join(' ')} failed`)) : res(JSON.parse(t))));
});

async function main() {
  rules();
  const secs = +(process.argv[2] ?? 240), seeds = [11, 12], jobs = seeds.flatMap(n => [false, true].map(h => ({ n, h })));
  const got = await Promise.all(jobs.map(j => run([String(j.n), String(secs), j.h ? '1' : '0'])));
  seeds.forEach((n, i) => {
    const [a, b] = [got[i * 2], got[i * 2 + 1]], t = table(a);
    ok(`season ${n}, straight through and with every episode left in the middle, comes out the same`, same(a.past, b.past) && a.champion === b.champion, `the champion is ${a.champion}, ${t[0].points} points led the table, the player had ${t.find(l => l.id === 0)!.points}`);
    ok('an episode fits where a page keeps things', Math.max(...b.sizes) < 600e3, `${(Math.max(...b.sizes) / 1000).toFixed(0)} KB at the most, ${(b.ms.reduce((x, y) => x + y, 0) / b.ms.length).toFixed(0)} ms to write down`);
  });
  ok('every episode has a name and a match to it', Object.values(EPISODES).every(e => e.name && e.mode));
  process.exit(bad ? 1 : 0);
}
if (process.argv[2] === 'play') console.log(JSON.stringify(season(+process.argv[3], +process.argv[4], process.argv[5] === '1'))); else void main();

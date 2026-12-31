// Every way to put the departments (src/sim/floor.ts), as they are, with a room boarded up and with pallets on the
// floor: each of them has to be a store one can play in. Then whole
// matches on some of them beside the usual one, a match that comes over a connection on another floor, and the same
// match with another floor being played on beside it.
//   npm run floors        the floors as they are
//   npm run sets          with a room boarded up, and with pallets
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { World, type MatchOpts } from '../src/sim/world';
import { SKILL } from '../src/sim/bots';
import { D, DEPT, STORE } from '../src/sim/defs';
import { deptAt, deptRect } from '../src/sim/map';
import { BOARDED, FLOORS, PALLETS, another, palletsOn, planOf } from '../src/sim/floor';
import { rampSites } from '../src/sim/ramps';
import { CLOSE_PAIRS } from '../src/sim/modes';
import { Caster } from '../src/net/cast';
import { Mirror } from '../src/net/mirror';

const [, , what, ...args] = process.argv;
let bad = 0;
const ok = (name: string, is: boolean, more: unknown = '') => { if (!is) bad++; console.log(`${is ? 'ok  ' : 'FAIL'} ${name}${more !== '' ? ': ' + more : ''}`); };
const opts = (floor: number, mode: 'toyrun' | 'lss', seed: number): MatchOpts => ({ mode, seed, duration: 600, shoppers: 16, humans: [], skill: SKILL[1], skipIntro: true, floor } as MatchOpts);
const apart = (a: { x0: number; y0: number; x1: number; y1: number }, b: { x0: number; y0: number; x1: number; y1: number }, by = 0.05) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) <= by || Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) <= by;

/** what is wrong with one floor, in words */
function wrong(floor: number, usual: World): string[] {
  const out: string[] = [], w = new World(opts(floor, 'toyrun', 5)), m = w.map, open = m.recovery.map((_, d) => d === m.shut), route: number[] = [], was = (i: number) => usual.map.solids[i];
  const say = (n: number, of: string) => { if (n) out.push(`${n} ${of}`); };
  let n = 0;
  for (const a of m.solids) for (const b of m.solids) if (a.id < b.id && a.base === b.base && !apart(a, b) && (!was(b.id) || apart(was(a.id), was(b.id)))) n++;
  say(n, 'fixtures standing in each other');
  n = 0; for (const s of m.solids) if (s.kind !== 'outer' && s.kind !== 'partition' && s.kind !== 'rack' && s.kind !== 'boards') { const r = deptRect(s.dept); if (s.x0 < r.x0 - 0.01 || s.x1 > r.x1 + 0.01 || s.y0 < r.y0 - 0.01 || s.y1 > r.y1 + 0.01) n++; }
  say(n, 'fixtures outside their room');
  n = 0; for (const s of m.solids) if (s.kind !== 'outer' && s.kind !== 'partition' && s.kind !== 'boards' && [...m.lanes, ...m.doorZones].some(l => !apart(s, l)) && !usual.map.lanes.concat(usual.map.doorZones).some(l => was(s.id) && !apart(was(s.id), l))) n++;
  say(n, 'fixtures on a main aisle or in a doorway');
  // from the Demo Court to everywhere, on foot, and with a cart to every shelf a cart was good for
  const from = m.recovery[DEPT.court], way = (x: number, y: number, cart = false) => w.nav.findPath(from.x, from.y, x, y, cart, open, route);
  n = 0; for (const b of m.bays) if (b.dept !== m.shut) if (Math.hypot(b.ax - b.x, b.ay - b.y) > 2.1 || deptAt(b.ax, b.ay) !== b.dept || !way(b.ax, b.ay)) n++; say(n, 'shelves nobody can get to');
  const carts = (x: World) => x.map.bays.filter((b, i) => b.cartOk && i < usual.map.bays.length && planOf(floor)[x === w ? b.dept : planOf(floor).indexOf(b.dept)] !== planOf(floor)[m.shut]).length, c = carts(w) / carts(usual); if (c < 0.97) out.push(`only ${Math.round(c * 100)}% of the shelves a cart is usually good for`);
  n = 0; for (const s of w.stands) if (s.dept !== m.shut) if (w.nav.blocked(s.x, s.y, false) || !way(s.x, s.y)) n++; say(n, 'TRY ME stands out of reach');
  n = 0; for (const r of w.rides) if (w.nav.blocked(r.x, r.y, false) || !way(r.x, r.y)) n++; say(n, 'ride-ons out of reach');
  n = 0; m.recovery.forEach((p, d) => { if (w.nav.blocked(p.x, p.y, true) || (d !== DEPT.court && !way(p.x, p.y, true))) n++; }); say(n, 'rooms a cart cannot be taken to');
  // boarded up is boarded up, and what stands on pallets leaves room for a cart on every side of it
  if (m.shut >= 0) { const r = deptRect(m.shut), none = new Array(9).fill(false); n = 0; for (const b of m.bays) if (b.dept === m.shut && (w.nav.findPath(from.x, from.y, b.ax, b.ay, false, none, route) || b.items.length)) n++; void r; say(n, 'shelves behind the boards that are not out of reach, or not empty'); if (m.solids.filter(s => s.kind === 'boards').length !== 3) out.push('not three doorways boarded up'); }
  if (palletsOn(floor)) { const k = m.solids.filter(s => s.kind === 'pallet'); if (k.length !== 12) out.push(`${k.length} pallets`); n = 0; for (const a of k) for (const b of m.solids) if (a !== b && Math.max(a.x0 - b.x1, b.x0 - a.x1, a.y0 - b.y1, b.y0 - a.y1) < 1.89) n++; say(n, 'things too close to a pallet'); }
  // whatever has closed by then, whoever is in an open room can get to the Demo Court
  const shut = open.slice();
  for (const pair of CLOSE_PAIRS) { for (const d of pair) shut[d] = true; for (let d = 0; d < 9; d++) if (!shut[d] && d !== DEPT.court && !w.nav.findPath(m.recovery[d].x, m.recovery[d].y, from.x, from.y, false, shut, route)) out.push(`no way out of room ${d} once ${pair.join(' and ')} have closed`); }
  const more = m.startStock.length - usual.map.startStock.length; if (m.shut >= 0 ? more >= 0 || more < -70 : palletsOn(floor) ? more < 12 || more > 48 : more) out.push(`other stock (${more})`);
  const kinds = (x: World) => x.map.bays.slice(0, usual.map.bays.length).map(b => b.kind).sort().join(); if (kinds(w) !== kinds(usual)) out.push('other shelves');
  if (m.bays.some(b => (usual.map.bays[b.id] ? planOf(floor)[b.dept] !== usual.map.bays[b.id].dept : deptAt(b.x, b.y) !== b.dept))) out.push('a shelf in the wrong department');
  if (rampSites(m, w.nav).length < 1500) out.push(`only ${rampSites(m, w.nav).length} places for a ramp`);
  return out;
}
function some() {
  const usual = new World(opts(0, 'toyrun', 5)); let n = 0;
  for (const set of args[2] === 'plain' ? [0] : args[2] === 'sets' ? [BOARDED, PALLETS] : [0, BOARDED, PALLETS]) for (let f = set + +args[0]; f < set + FLOORS; f += +args[1]) { const w = wrong(f, usual); if (w.length) { n++; if (n < 6) console.log(`     floor ${f} (${planOf(f).join('')}): ${w.join('; ')}`); } }
  console.log(`#${n}`); process.exit(0);
}
/** the figures of one match */
function match() {
  const [floor, mode, seed] = [+args[0], args[1] as 'toyrun' | 'lss', +args[2]], w = new World(opts(floor, mode, seed)), falls: number[] = [];
  let kos = 0; const still = w.shoppers.map(() => ({ x: 0, y: 0, t: 0, most: 0 }));
  while (w.ms.phase !== 'ended') {
    w.step(); for (const ev of w.events) { if (ev.type === 'ko' || ev.type === 'out') kos++; if (ev.type === 'out') falls.push(w.time); }
    if (w.tick % 30 === 0) w.shoppers.forEach((s, i) => { const q = still[i]; if (s.state === 'out' || s.act || s.downT > 0 || Math.hypot(s.x - q.x, s.y - q.y) > 1) { q.x = s.x; q.y = s.y; q.t = w.time; } q.most = Math.max(q.most, w.time - q.t); });
  }
  const sc = w.shoppers.map(s => s.score).sort((a, b) => b - a), sum = (f: (s: (typeof w.shoppers)[number]) => number) => w.shoppers.reduce((a, s) => a + f(s), 0);
  console.log('#' + JSON.stringify({ time: w.time, kos, win: sc[0], all: sc.reduce((a, b) => a + b, 0), swept: sum(s => s.stat.swept), stolen: sum(s => s.stat.stolen), rams: sum(s => s.stat.rams), still: Math.max(...still.map(s => s.most)), won: w.ms.winners.length }));
  process.exit(0);
}
function rest() {
  // the plan is a plan: every department once, corners with corners and sides with sides, and no two floors the same
  const all = new Set<string>(); let odd = 0;
  for (let f = 0; f < FLOORS; f++) { const p = planOf(f); all.add(p.join()); if (new Set(p).size !== 9 || p[4] !== 4 || p.some((d, r) => (d % 2) !== (r % 2))) odd++; }
  ok('576 floors, no two of them the same', all.size === FLOORS && !odd && planOf(0).join('') === '012345678', all.size);
  let least = 9; for (let f = 0; f < FLOORS; f += 7) for (let k = 0; k < 40; k++) { const a = planOf(f), b = planOf(another(f, k * 37)); least = Math.min(least, a.filter((d, r) => d !== b[r]).length); }
  ok('from one episode to the next, nearly everything has moved', least >= 7, `${least} of 8 departments at the least`);
  // over a connection, on a floor of its own
  const w = new World(opts(333, 'toyrun', 8)), cast = new Caster(w), l = cast.join(0), m = new Mirror(l.out.shift()!); let drift = 0;
  for (let i = 0; i < 60 * 60; i++) { w.step(); cast.step(); for (const x of l.out.splice(0)) m.hear(x); while (m.step()) { /* as it comes */ } if (i % 30 === 0 && m.w.tick === w.tick) for (const s of w.shoppers) { const o = m.w.shoppers[s.id]; if (Math.abs(o.x - s.x) > 0.01 || Math.abs(o.y - s.y) > 0.01 || o.score !== s.score) drift++; } }
  ok('whoever hears of it over a connection is in the same store', drift === 0 && m.w.map.plan.join() === w.map.plan.join() && m.w.map.bays.every((b, i) => b.x === w.map.bays[i].x && b.y === w.map.bays[i].y), drift);
  // two floors in one process
  const sum = (x: World) => x.shoppers.map(s => `${s.x.toFixed(4)},${s.y.toFixed(4)},${s.score}`).join(), a1 = new World(opts(100, 'toyrun', 3)); for (let i = 0; i < 3600; i++) a1.step();
  const a2 = new World(opts(100, 'toyrun', 3)), b2 = new World(opts(451, 'lss', 4)); for (let i = 0; i < 3600; i++) { a2.step(); b2.step(); }
  ok('a match does not notice another floor being played on beside it', sum(a1) === sum(a2));
  for (const x of [w, b2]) if (x.shoppers.some(s => s.x < -8 || s.y < -8 || s.x > STORE + 8 || s.y > STORE + 8)) ok('nobody has left the building', false);
  void D; process.exit(bad ? 1 : 0);
}
const run = (a: string[]) => new Promise<string>(r => { let out = ''; const p = spawn(process.execPath, [process.argv[1], ...a]); p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; }); p.on('close', c => r(out + (c ? '\n!' : ''))); });
async function main() {
  const many = Math.max(2, cpus().length), each = +(what ?? 12), only = args[0]; // (only: 'plain' or 'sets', to do one half of the matches)
  const parts = await Promise.all([...Array(many)].map((_, i) => run(['some', String(i), String(many), only ?? ''])));
  for (const p of parts) for (const l of p.split('\n')) if (l.startsWith('     ')) console.log(l);
  const n = parts.reduce((a, p) => a + +(p.match(/#(\d+)/)?.[1] ?? NaN), 0); ok(only === 'plain' ? 'all 576 are stores one can play in' : 'all 576 are stores one can play in with a room boarded up, and with pallets', n === 0, `${n} are not`);
  if (only !== 'sets') { const r = await run(['rest']); process.stdout.write(r.replace(/\n!$/, '\n')); if (r.includes('FAIL') || r.endsWith('!')) bad++; }
  // the same number of matches on the usual floor and on as many others
  const jobs: { mode: 'toyrun' | 'lss'; floor: number; seed: number }[] = [];
  for (const mode of ['toyrun', 'lss'] as const) for (let i = 0; i < each; i++) { { const f = another(0, i * 53 + 11); if (only !== 'sets') jobs.push({ mode, floor: f, seed: 70 + i }); if (only !== 'plain') jobs.push({ mode, floor: f + BOARDED, seed: 70 + i }, { mode, floor: f + PALLETS, seed: 70 + i }); jobs.push({ mode, floor: 0, seed: 70 + i }); } }
  const got = new Map<string, Record<string, number>[]>();
  const work = async () => { for (let j = jobs.shift(); j; j = jobs.shift()) { const o = await run(['match', String(j.floor), j.mode, String(j.seed)]), k = j.mode + (j.floor ? Math.floor(j.floor / FLOORS) + 1 : '0'); const x = o.match(/#(\{.*\})/); if (!x) { ok(`floor ${j.floor}`, false, o.slice(-300)); continue; } (got.get(k) ?? got.set(k, []).get(k)!).push(JSON.parse(x[1])); } };
  await Promise.all([...Array(many)].map(work));
  for (const mode of ['toyrun', 'lss']) for (const [set, what] of [['1', 'on others'], ['2', 'with a room boarded up'], ['3', 'with pallets']]) {
    if (!got.has(mode + set)) continue;
    const mean = (k: string, f: string) => got.get(k)!.reduce((a, x) => a + x[f], 0) / got.get(k)!.length, keys = mode === 'toyrun' ? ['all', 'win', 'swept', 'stolen', 'rams', 'kos'] : ['time', 'kos', 'rams'], main = mode === 'toyrun' ? 'all' : 'time';
    const by = (f: string) => mean(mode + set, f) / mean(mode + '0', f) - 1, list = keys.map(f => `${f} ${mean(mode + '0', f).toFixed(0)} and ${mean(mode + set, f).toFixed(0)}`).join(', '), all = got.get(mode + set)!, most = Math.max(...all.map(x => x.still));
    // (a room's stock less is a room's stock less: a Toy Run with one boarded up may be up to a sixth smaller)
    ok(`${mode === 'toyrun' ? 'Toy Run' : 'Last Shopper Standing'}, ${each} on the usual floor and ${each} ${what}: within ${set === '2' && mode === 'toyrun' ? '17' : '10'}%`, Math.abs(by(main)) < (set === '2' && mode === 'toyrun' ? 0.17 : 0.1), list);
    ok('and nobody is stuck', most < 60 && all.every(x => x.won > 0), `${most.toFixed(0)} s in one place at the most`);
  }
  process.exit(bad ? 1 : 0);
}
if (what === 'some') some(); else if (what === 'match') match(); else if (what === 'rest') rest(); else void main();

// Does a rival who remembers make themselves felt, without the match getting much harder? The same Toy Runs with and
// without a grudge brought along, a bot in the player's place; and the accounts themselves, on made-up shows.
//   npm run rivals        [matches of each kind]
import { spawn } from 'node:child_process';
import { World } from '../src/sim/world';
import { SKILL } from '../src/sim/bots';
import { Ledger, freshMemory, grudges, remember, say } from '../src/client/rivals';
import type { SimEvent } from '../src/sim/state';

interface Seen { hits: number; all: number; place: number; kos: number }
function play(seed: number, who: number, keep: boolean): Seen {
  const w = new World({ mode: 'toyrun', seed, duration: 600, shoppers: 16, humans: [], skill: SKILL[1], skipIntro: true, grudges: keep ? [{ a: who, b: 0, heat: 10, keep: true }, { a: (who + 5) % 15 + 1, b: 0, heat: 5 }, { a: (who + 9) % 15 + 1, b: 0, heat: 5 }] : undefined });
  let hits = 0, all = 0, kos = 0;
  while (w.ms.phase !== 'ended') { w.step(); for (const e of w.events) { if (e.type === 'hurt' && e.b === 0) { all++; if (e.a === who) hits++; } else if (e.type === 'ko' && e.b === 0) kos++; } }
  return { hits, all, kos, place: w.shoppers[0].place };
}
const run = (args: string[]) => new Promise<Seen>((res, rej) => {
  const p = spawn(process.execPath, [__filename, 'play', ...args], { stdio: ['ignore', 'pipe', 'inherit'] }); let s = '';
  p.stdout.on('data', d => { s += d; }); p.on('close', c => (c ? rej(new Error('a match failed')) : res(JSON.parse(s))));
});

let bad = 0;
const ok = (what: string, is: boolean, more = '') => { if (!is) bad++; console.log(`${is ? 'ok  ' : 'FAIL'} ${what}${more ? ': ' + more : ''}`); };

function accounts() {
  const show = (evs: Partial<SimEvent>[]) => { const l = new Ledger(0); for (const e of evs) l.note(e as SimEvent); return l; };
  const cart = (a: number, of: number) => ({ type: 'retagDone', a, b: 3, k: String(of) }) as Partial<SimEvent>, floor = (a: number, v: number) => ({ type: 'knockdown', a: v, b: a }) as Partial<SimEvent>;
  const m = freshMemory();
  ok('nobody is owed anything to begin with', grudges(m, 0).length === 0);
  let r = remember(m, show([floor(4, 0), cart(2, 7)]), 'in episode 1', () => false);
  ok('a single fall makes no rival, and other people\'s business is theirs', r.next === -1);
  r = remember(m, show([cart(0, 4), cart(0, 4), floor(5, 0), cart(5, 0), cart(9, 0)]), 'in episode 2', () => false);
  ok('the largest account is the rival', m.rival === 4 && say(r.over!) === 'You took their cart twice in episode 2.', say(r.over!));
  const g = grudges(m, 0);
  ok('and two more come in with something', g.length === 3 && g[0].keep === true && !g[1].keep && g[1].a === 5 && g[2].a === 9);
  r = remember(m, show([floor(0, 4), cart(5, 0), cart(5, 0), cart(5, 0)]), 'in episode 3', id => id !== 4);
  ok('floored, but they finished above you: it is not settled', !r.settled && m.rival === 4);
  r = remember(m, show([cart(0, 9)]), 'in episode 4', () => true);
  ok('above them without a fall: nor is this', !r.settled && m.rival === 4);
  r = remember(m, show([floor(0, 4)]), 'in episode 5', () => true);
  ok('both, and it is', r.settled && r.rival === 4 && m.settled[0] === 4 && m.rival === 5, `next: ${m.rival}, ${say(r.over!)}`);
  const back = JSON.parse(JSON.stringify(m)); ok('it can be written down', JSON.stringify(back) === JSON.stringify(m));
}

async function main() {
  accounts();
  const n = +(process.argv[2] ?? 16), jobs: { keep: boolean; args: string[] }[] = [];
  for (let i = 0; i < n; i++) for (const keep of [false, true]) jobs.push({ keep, args: [String(700 + i), String(1 + (i * 4) % 15), keep ? '1' : '0'] });
  const got: Record<string, Seen[]> = { true: [], false: [] };
  await Promise.all([0, 1, 2, 3].map(async () => { for (let j; (j = jobs.shift());) got[String(j.keep)].push(await run(j.args)); }));
  const mean = (k: boolean, f: (s: Seen) => number) => got[String(k)].reduce((a, s) => a + f(s), 0) / n;
  const [h0, h1, a0, a1] = [mean(false, s => s.hits), mean(true, s => s.hits), mean(false, s => s.all), mean(true, s => s.all)];
  ok('the rival is felt', h1 >= h0 * 2, `${h0.toFixed(1)} hits a match without it, ${h1.toFixed(1)} with it`);
  ok('and the rest stays about as hard', a1 <= a0 * 1.15, `${a0.toFixed(0)} hits from anybody, and ${a1.toFixed(0)}; knocked out ${mean(false, s => s.kos).toFixed(1)} times, and ${mean(true, s => s.kos).toFixed(1)}; place ${mean(false, s => s.place).toFixed(1)}, and ${mean(true, s => s.place).toFixed(1)}`);
  process.exit(bad ? 1 : 0);
}
if (process.argv[2] === 'play') console.log(JSON.stringify(play(+process.argv[3], +process.argv[4], process.argv[5] === '1'))); else void main();

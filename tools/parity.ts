// One fixed set of matches, boiled down to a line each: everything that happened, everything that was said, and where
// everybody stood once a second. tools/parity.mjs runs it against two checkouts and compares the lines.
//   shopper 0 is a stand-in for the person at the keyboard: played by the bots' own brain, but from outside the match,
//   the way commands arrive from a player. Announcements are taken the way shopper 0 hears them.
import { World } from '../src/sim/world';
import { botThink, initBot } from '../src/sim/bots';
import { appendFileSync, writeFileSync } from 'node:fs';

const [mode, seed, player] = [process.argv[2] as any, +process.argv[3], process.argv[4] === 'player'];
// what a later version may add to a match without changing it, and the names (contestant 01 used to be called "You")
const SKIP = new Set(['name', 'names', 'away', 'gone', 'brain', 'map', 'nav', 'segDue']);

let h = 0x811c9dc5;
// PARITY_LOG=<file>: every line that goes into the sum, to find where two matches part (diff the two files)
const LOG = process.env.PARITY_LOG; if (LOG) writeFileSync(LOG, '');
let held = '';
const mix = (s: string) => { if (LOG) { held += w.tick + ' ' + s + '\n'; if (held.length > 4e6) { appendFileSync(LOG, held); held = ''; } } for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); };
const text = (o: unknown) => JSON.stringify(o, (k, v) => (SKIP.has(k) ? undefined : typeof v === 'number' && !Number.isFinite(v) ? String(v) : k === 'blocked' && v === 'You has it · knock them off' ? 'Ace has it · knock them off' : v));

const w = new World({ mode, seed, duration: 600, shoppers: mode === 'practice' ? 2 : 16, humans: player ? [0] : [], skill: 0.62, skipIntro: seed % 2 === 0 });
const me = w.shoppers[0];
if (player && mode !== 'practice') { me.bot = true; initBot(w, me); me.bot = false; }
let said = 0, events = 0, toMe = 0;
const cap = mode === 'practice' ? 60 * 90 : 60 * 720;
for (let i = 0; i < cap && w.ms.phase !== 'ended'; i++) {
  if (player && mode !== 'practice') botThink(w, me);
  w.step();
  for (const e of w.events as any[]) {
    events++;
    const { you, ...rest } = e;
    const s = you?.[0] ?? e.s;
    if (e.type === 'pa') { said++; if (/\b[Yy]ou(r)?\b/.test(s)) toMe++; }
    mix(text({ ...rest, s }));
  }
  if (i % 60 === 0) for (const part of [w.shoppers, w.carts, w.rides, w.pieces, w.items, w.drops, w.hazards, w.projs, w.stands, w.ms, w.carpetR, w.rng]) mix(text(part));
}
mix(text(w.shoppers));
if (LOG) appendFileSync(LOG, held);
console.log(`${mode} ${seed} ${player ? 'player' : 'bots'}: ${(h >>> 0).toString(16).padStart(8, '0')} ticks ${w.tick} events ${events} said ${said} (${toMe} say "you") winner ${w.ms.winners} on ${w.shoppers.map(s => (mode === 'lss' ? s.place : s.score)).join(' ')}`);

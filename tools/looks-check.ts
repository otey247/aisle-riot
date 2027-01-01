// What there is to wear, without a screen: how it is won and lost, who has what on, and what an old save becomes.
//   npm run looks
import { existsSync, readFileSync } from 'node:fs';
import { CONTESTANTS } from '../src/sim/defs';
import type { SimEvent } from '../src/sim/world';
import { BARE, DRESS, HATS, OWN, PAPER, cameLast, dress, hatOn, ownsHat, theHat, yours } from '../src/client/looks';
import { Ledger, freshMemory, remember } from '../src/client/rivals';
import { newSeason, shown, type Season } from '../src/client/season';
import { loadProfile, saveProfile, defaultProfile } from '../src/client/settings';

let bad = 0;
const ok = (what: string, is: boolean, more = '') => { if (!is) bad++; console.log(`${is ? 'ok  ' : 'FAIL'} ${what}${more ? ': ' + more : ''}`); };

// a page's own storage, for the save
const store = new Map<string, string>(); (globalThis as any).window = { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } } };

/** places in which the player comes in at this one, and the rest in their order */
const places = (mine: number) => CONTESTANTS.map((_, i) => (i === 0 ? mine : i < mine ? i : i + 1));
const heads = () => DRESS.map(d => d.hat).join();
const OWNS = CONTESTANTS.map(() => OWN).join();

function saves() {
  store.set('aisle-riot.profile', JSON.stringify({ version: 1, xp: 1300, matches: 9, wins: 2, bestToyRun: 31, bestPlace: 1, stamps: ['sweeper', 'settled'], outfit: 'outfit-floor', decal: 'decal-plain', practiceDone: true, seenHints: ['x'], seasons: [3] }));
  const p = loadProfile(); ok('a save from before there was anything to wear is read, and all of it is still there', p.version === defaultProfile().version && p.xp === 1300 && p.stamps.length === 2 && p.seasons[0] === 3 && p.hat === OWN && !p.paper);
  p.hat = 4; p.paper = true; saveProfile(p); const q = loadProfile(); ok('and what is picked is kept', q.hat === 4 && q.paper && q.xp === 1300);
  store.set('aisle-riot.profile', JSON.stringify({ ...q, hat: 99 })); ok('a hat that there is not is their own', loadProfile().hat === OWN);
  store.set('aisle-riot.profile', '{"version":2,'); ok('a save that is broken starts again', loadProfile().xp === 0);
}

function hats() {
  const p = defaultProfile(), m = freshMemory(), s: Season = newSeason(1, 5, 1, 10);
  ok('everybody has a hat, and it can be said in a sentence', HATS.length === PAPER + 1 && HATS.every((h, i) => !!h.name && !!h.note && !/the the|undefined/.test(theHat(i))) && yours(4) === 'the cat ears are yours' && yours(12) === 'the crown is yours');
  dress(p, m, s, false); ok('to begin with everybody is in their own', heads() === OWNS);
  ok('and nobody else\'s is theirs', CONTESTANTS.every((_, i) => ownsHat(p, m, i) === (i === 0)) && !ownsHat(p, m, PAPER) && ownsHat(p, m, BARE));
  p.hat = 4; ok('one that was not won is not on them', hatOn(p, m, s) === OWN);
  // it is settled with Odette
  m.rival = 4; const l = new Ledger(0); l.note({ type: 'ko', a: 0, b: 4 } as SimEvent); const got = remember(m, l, 'in episode 1', () => true); const before = JSON.parse(JSON.stringify(m)); shown(s, places(3), before);
  ok('settling it with somebody wins their hat', got.settled && ownsHat(p, m, 4) && hatOn(p, m, s) === 4);
  dress(p, m, s, false); ok('they come in a paper crown, and only they do', DRESS[4].hat === PAPER && DRESS[0].hat === 4 && DRESS.filter(d => d.hat !== OWN).length === 2);
  p.hat = OWN; dress(p, m, s, false); ok('also when the player does not have it on', DRESS[4].hat === PAPER && DRESS[0].hat === OWN);
  remember(m, new Ledger(0), 'in episode 2', () => false); dress(p, m, s, false); ok('for one episode, and then they have another of the same', heads() === OWNS);
  p.hat = 4; dress(p, m, s, false); ok('unless the player is wearing it', DRESS[4].hat === PAPER); p.hat = OWN;
  m.rival = 6; const o = new Ledger(0); o.note({ type: 'ko', a: 0, b: 6 } as SimEvent); const quick = remember(m, o, 'last time', () => true, false);
  ok('nothing is won in a quick match', !quick.settled && !ownsHat(p, m, 6));
  // last
  const now: Season = JSON.parse(JSON.stringify(s)); shown(now, places(16), m); p.paper = p.paper || cameLast(now);
  dress(p, m, now, false); ok('whoever came last has the paper crown on, whatever they picked', DRESS[0].hat === PAPER && p.paper);
  p.took = true; dress(p, m, now, false); ok('until they take it off', DRESS[0].hat === OWN); p.hat = PAPER; ok('and it stays theirs to put on', hatOn(p, m, now) === PAPER);
  p.took = false; p.hat = OWN; shown(now, places(15), m); dress(p, m, now, false); ok('or are not last in the next one', DRESS[0].hat === OWN);
  p.hat = 4; dress(p, m, now, true); ok('with other people about, everybody is who they are', heads() === OWNS);
}

function files() {
  const css = readFileSync('src/client/ui/things.ts', 'utf8'); ok('the pictures of them are there', existsSync('assets/ui/looks.webp') && css.includes('ui/looks.webp'));
}

saves(); hats(); files();
console.log(bad ? `FAIL ${bad} of them` : 'ok   everything that there is to wear'); process.exit(bad ? 1 : 0);

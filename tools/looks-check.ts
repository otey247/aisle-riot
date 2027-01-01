// What there is to wear, without a screen: how it is won and lost, who has what on, and what an old save becomes.
//   npm run looks
import { existsSync, readFileSync } from 'node:fs';
import { CONTESTANTS } from '../src/sim/defs';
import type { SimEvent } from '../src/sim/world';
import { ALL_PARTS, BACKS, BARE, DRESS, HATS, OWN, PAPER, PARTS, backOn, cameLast, dress, hatOn, ownsHat, partsOn, theHat, unlockOf, wearing, yours } from '../src/client/looks';
import { Ledger, freshMemory, remember } from '../src/client/rivals';
import { newSeason, shown, type Season } from '../src/client/season';
import { STAMPS, TOP_LEVEL, UNLOCKS, XP_PER_LEVEL, defaultProfile, levelOf, levelProgress, loadProfile, saveProfile } from '../src/client/settings';
import { look, lookOf } from '../src/net/talk';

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
  dress(p, m, s, null); ok('to begin with everybody is in their own', heads() === OWNS);
  ok('and nobody else\'s is theirs', CONTESTANTS.every((_, i) => ownsHat(p, m, i) === (i === 0)) && !ownsHat(p, m, PAPER) && ownsHat(p, m, BARE));
  p.hat = 4; ok('one that was not won is not on them', hatOn(p, m, s) === OWN);
  // it is settled with Odette
  m.rival = 4; const l = new Ledger(0); l.note({ type: 'ko', a: 0, b: 4 } as SimEvent); const got = remember(m, l, 'in episode 1', () => true); const before = JSON.parse(JSON.stringify(m)); shown(s, places(3), before);
  ok('settling it with somebody wins their hat', got.settled && ownsHat(p, m, 4) && hatOn(p, m, s) === 4);
  dress(p, m, s, null); ok('they come in a paper crown, and only they do', DRESS[4].hat === PAPER && DRESS[0].hat === 4 && DRESS.filter(d => d.hat !== OWN).length === 2);
  p.hat = OWN; dress(p, m, s, null); ok('also when the player does not have it on', DRESS[4].hat === PAPER && DRESS[0].hat === OWN);
  remember(m, new Ledger(0), 'in episode 2', () => false); dress(p, m, s, null); ok('for one episode, and then they have another of the same', heads() === OWNS);
  p.hat = 4; dress(p, m, s, null); ok('unless the player is wearing it', DRESS[4].hat === PAPER); p.hat = OWN;
  m.rival = 6; const o = new Ledger(0); o.note({ type: 'ko', a: 0, b: 6 } as SimEvent); const quick = remember(m, o, 'last time', () => true, false);
  ok('nothing is won in a quick match', !quick.settled && !ownsHat(p, m, 6));
  // last
  const now: Season = JSON.parse(JSON.stringify(s)); shown(now, places(16), m); p.paper = p.paper || cameLast(now);
  dress(p, m, now, null); ok('whoever came last has the paper crown on, whatever they picked', DRESS[0].hat === PAPER && p.paper);
  p.took = true; dress(p, m, now, null); ok('until they take it off', DRESS[0].hat === OWN); p.hat = PAPER; ok('and it stays theirs to put on', hatOn(p, m, now) === PAPER);
  p.took = false; p.hat = OWN; shown(now, places(15), m); dress(p, m, now, null); ok('or are not last in the next one', DRESS[0].hat === OWN);
  p.hat = 4; dress(p, m, now, [{ seat: 6, hat: 4, back: 0, parts: 0 }, { seat: 9, hat: PAPER, back: 2, parts: 5 }, { seat: -1, hat: 12, back: 1, parts: 255 }]);
  ok('with other people about, everybody has on what they picked, and whoever nobody picked is who they are', DRESS[6].hat === 4 && DRESS[9].hat === PAPER && DRESS[9].back === 2 && DRESS[9].parts === 5 && DRESS.filter(d => d.hat !== OWN || d.back || d.parts).length === 2);
  dress(p, m, now, null); ok('and when they are gone nothing of it is left', DRESS[0].hat === 4 && DRESS[4].hat === PAPER && DRESS.filter(d => d.hat !== OWN || d.back || d.parts).length === 2);
}

/** what comes with a level, and what comes with a stamp */
function levels() {
  const at = (l: number) => { let x = 0; while (levelOf(x) < l) x += 50; return x; }, cost = Array.from({ length: TOP_LEVEL - 1 }, (_, i) => at(i + 2) - at(i + 1));
  ok('the first twelve levels are as dear as they were', cost.slice(0, 11).every(c => c === XP_PER_LEVEL) && levelOf(6599) === 11 && levelOf(6600) === 12, String(at(12)));
  ok('and from there each is fifty dearer than the one before', cost.slice(11).every((c, i) => c === XP_PER_LEVEL + 50 * (i + 1)), `${cost[11]} to ${cost.at(-1)}, ${at(TOP_LEVEL)} in all`);
  ok('after the last one there is nothing to do', levelOf(1e7) === TOP_LEVEL && levelProgress(1e7).of === 0 && levelProgress(1e7).k === 1 && levelProgress(300).k === 0.5 && levelProgress(300).done === 300);
  const p = defaultProfile(), m = freshMemory(), all = [...PARTS.map(x => 'part-' + x), ...BACKS.map(x => 'back-' + x)].map(id => unlockOf(id)!);
  ok('everything there is to be had can be had', all.every(Boolean) && UNLOCKS.every(u => (u.stamp ? STAMPS.some(x => x.id === u.stamp) : u.level >= 1 && u.level <= TOP_LEVEL) && !!u.name && !!u.note) && new Set(UNLOCKS.map(u => u.id)).size === UNLOCKS.length);
  ok('some of it at the very end, and never much at once', UNLOCKS.some(u => u.level === TOP_LEVEL) && Array.from({ length: TOP_LEVEL }, (_, l) => UNLOCKS.filter(u => !u.stamp && u.level === l + 1 && l > 0).length).every(n => n <= 2));
  p.parts = [...PARTS]; p.back = 'cape'; ok('what was not won is not on them, whatever the save says', partsOn(p) === 0 && backOn(p) === 0);
  p.xp = at(unlockOf('part-streamers')!.level); ok('a level brings a part', partsOn(p) === 1);
  p.stamps.push('champion'); ok('and a stamp a cape', backOn(p) === BACKS.indexOf('cape') + 1);
  p.xp = 1e6; ok('all of the parts go on at once', partsOn(p) === ALL_PARTS && wearing(p, m, null).parts === ALL_PARTS && wearing(p, m, null).hat === OWN);
  p.parts = ['duck']; p.back = 'jet'; dress(p, m, null, null); ok('and only on the player, when nobody else is about', DRESS[0].parts === 2 && DRESS[0].back === 5 && DRESS.slice(1).every(d => !d.back && !d.parts));
  saveProfile(p); const q = loadProfile(); ok('what is picked is kept', q.back === 'jet' && q.parts.join() === 'duck');
  store.set('aisle-riot.profile', JSON.stringify({ ...q, back: 'anvil', parts: ['duck', 'duck', 7, 'engine'] })); const z = loadProfile(); ok('and what there is not is left out', z.back === '' && z.parts.join() === 'duck');
  // what the others are told is all that it can be, and nothing else gets past the room
  const w = lookOf(wearing(p, m, null)), wire = JSON.parse(JSON.stringify(w)); ok('the room takes what somebody has on', JSON.stringify(look(wire)) === JSON.stringify(w), JSON.stringify(w));
  ok('and nothing that is no such thing', [{ hat: 18 }, { hat: 1.5 }, { back: 7 }, { back: -1 }, { parts: 256 }, { parts: '1' }, { hat: null }].every(x => look({ ...wire, ...x }) === null));
}

function files() {
  const css = readFileSync('src/client/ui/things.ts', 'utf8'); ok('the pictures of them are there', existsSync('assets/ui/looks.webp') && css.includes('ui/looks.webp'));
}

saves(); hats(); levels(); files();
console.log(bad ? `FAIL ${bad} of them` : 'ok   everything that there is to wear'); process.exit(bad ? 1 : 0);

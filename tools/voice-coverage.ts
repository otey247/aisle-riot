// Voice coverage: composes every line the game can ask the recorded voices for, against the shipped index.
//   npx esbuild tools/voice-coverage.ts --bundle --platform=node --outfile=out/voice-coverage.cjs --log-level=error
//   node out/voice-coverage.cjs [index=assets/voice/vo-index.json] [--seeds 4] [--json out/voice-coverage.json]
// 1. Index: every one of its lines composes with every value of each slot (names of all 16 contestants and the
//    fallback, box counts 0-99, places, shopper counts 2-16), and the composed caption is word for word what the clips
//    say (the caption shown is the text spoken), and mark for mark the words the HUD reveals (plan.words).
// 2. Host: every commentary line (commentary.ts, all lists and indices), contestant card, sponsor read, disclaimer and
//    aside has a voiced line, and its composed caption matches the commentary's own text for the same slot values.
// 3. PA: every PA string the sim emits in whole matches (Toy Run at three lengths, Last Shopper Standing; all-bot
//    matches, each line in every wording of it: by name, and as each contestant it is about hears it, sim/announce.ts)
//    plus the practice aisle's lines, matched with the
//    index's exact table and patterns, then composed. Reports the match rate, what failed, and how long the
//    end-of-match calls run: each must be over by 5 s after the buzzer (vo/director.ts END_BY: the short chime's lead
//    or, for the Toy Run, the 1 s buzzer cue, plus the call; the director takes the call's short form when the whole
//    one would run on), checked with the longest takes of every part and the longest score; and when the results come
//    up after each (main.ts: 5.2 s at the earliest, else 0.3 s after the call ends, no later than 5.5 s from the
//    buzzer: paBusy) and how long a call reads on under the results screen. Ties: two names (with and without "You")
//    and three to sixteen shoppers.
// Exits 1 if anything the game can say is not voiced.
import * as fs from 'fs';
import * as path from 'path';
import { World } from '../src/sim/world';
import type { SimEvent } from '../src/sim/state';
import { CONTESTANTS, DEPT_SHORT } from '../src/sim/defs';
import { VoBank, type VoIndex, type Slots } from '../src/client/vo/bank';
import { __LINES } from '../src/client/commentary';
import { SPONSORS } from '../src/client/sponsors';
import { castLine } from '../src/client/cast';
import { heardBy } from '../src/sim/announce';

const args = process.argv.slice(2);
const flag = (n: string, d: string) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const pos = args.filter((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));
const idxPath = path.resolve(pos[0] ?? 'assets/voice/vo-index.json');
const seeds = +flag('seeds', '4');
const jsonOut = flag('json', '');
const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8')) as VoIndex;
const bank = new VoBank(idx);
for (const b of Object.keys((idx as unknown as { banks: Record<string, unknown> }).banks)) bank.addBank(b, new ArrayBuffer(8));

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
// any of them can be named to somebody else; whoever is listening is "You" (the PA's .you lines bake that in, and the
// host never names the player)
const NAMES = CONTESTANTS.map(c => c.name);
const ORD = ['second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth'];
const fails: string[] = [];
let composed = 0, capMismatch = 0, shownMismatch = 0, reworded = 0;
// the word ducks a line gets (vo/director.ts phrases(): words closer than the gap share one dip) at the gap in use
// (0.6 s) and at the one before (0.35 s), and the joins whose level step compose() closed (PlanPart.env)
const dips = { host: { lines: 0, at035: 0, at06: 0 }, pa: { lines: 0, at035: 0, at06: 0 } };
const levelled = { joins: 0, of: 0, lines: 0 };
const nPhrases = (w: [string, number, number][], gap: number) => { let n = 0, end = -9; for (const [, a, b] of w) { if (a - end >= gap) n++; end = Math.max(end, b); } return n; };
const rewordedEx: string[] = [];

// ---------- 1. every index line with every slot value ----------
function slotValues(slot: string, voice: string): (string | number)[] {
  if (slot === 'a' || slot === 'b' || slot === 'name') return voice === 'host' ? [...NAMES, 'Somebody'] : NAMES;
  if (slot === 'n' || slot === 'score') return [...Array(100).keys()];
  if (slot === 'p') return ORD;
  if (slot === 'm') return [...Array(220).keys()].map(i => ((i + 60) / 10).toFixed(1)); // 6.0 .. 27.9 metres
  if (slot === 'count') return [...Array(voice === 'host' ? 8 : 15).keys()].map(i => i + 2);
  return [];
}
function check(lineId: string, slots: Slots, want?: string, short = false): boolean {
  const plan = bank.compose(lineId, slots, undefined, short);
  if (!plan) { fails.push(`compose ${lineId} ${JSON.stringify(slots)}`); return false; }
  composed++;
  const dv = dips[plan.voice === 'pa' ? 'pa' : 'host']; dv.lines++; dv.at035 += nPhrases(plan.words, 0.35); dv.at06 += nPhrases(plan.words, 0.6);
  const lj = plan.parts.slice(1).filter((p, i) => p.env && plan.parts[i].env && p.env[0][1] !== 1).length;
  levelled.joins += lj; levelled.of += plan.parts.length - 1; if (lj) levelled.lines++;
  const spoken = norm(plan.words.map(w => w[0]).join(' '));
  if (spoken !== norm(plan.caption)) { capMismatch++; if (capMismatch < 12) fails.push(`caption != words: ${lineId}: "${plan.caption}" vs "${spoken}"`); }
  // what the HUD shows word by word (ui/hud.ts voLay: the plan's word tokens) against the caption, mark for mark
  const shown = plan.words.map(w => w[0]).join(' ');
  if (shown !== plan.caption.replace(/\s+/g, ' ').trim()) { shownMismatch++; if (shownMismatch < 12) fails.push(`caption != words shown: ${lineId}: "${plan.caption}" vs "${shown}"`); }
  // the voice script rewrote some lines so names sit at phrase edges: the caption follows the recording (information)
  if (want !== undefined && norm(want) !== norm(plan.caption)) { reworded++; if (rewordedEx.length < 3) rewordedEx.push(`${lineId}: game "${want}" / spoken "${plan.caption}"`); }
  return true;
}
const lineIds = Object.keys(idx.lines);
let idxOk = 0;
for (const id of lineIds) {
  const line = idx.lines[id];
  const slots = [...new Set(line.parts.filter(p => p.slot).map(p => p.slot as string))];
  const base: Slots = {};
  for (const s of slots) base[s] = slotValues(s, line.voice)[0];
  let ok = check(id, base);
  for (const s of slots) for (const v of slotValues(s, line.voice)) ok = check(id, { ...base, [s]: v }) && ok;
  if (line.short) for (const s of slots) for (const v of slotValues(s, line.voice)) ok = check(id, { ...base, [s]: v }, undefined, true) && ok;
  if (ok) idxOk++;
}

// ---------- 2. the game's host lines ----------
let hostN = 0, hostOk = 0;
const hostMiss: string[] = [];
const fill = (t: string, v: Slots) => t.replace(/\{a\}/g, String(v.a)).replace(/\{b\}/g, String(v.b)).replace(/\{n\}/g, String(v.n ?? '')).replace(/\{m\}/g, String(v.m ?? '')).replace(/\{p\}/g, String(v.p ?? '')).replace(/\{d\}/g, String(v.d ?? ''));
function host(id: string, text: string, v: Slots = {}) {
  hostN++;
  if (bank.lineFor(id, v) && check(id, v, fill(text, v))) hostOk++; else hostMiss.push(id + (v.d ? ' d=' + v.d : '') + (v.p ? ' p=' + v.p : ''));
}
const FIRST_OF_PAIR = ['Games', 'Wheels', 'Party', 'Dolls'];
for (const key in __LINES) __LINES[key].forEach((t, i) => {
  const id = `host.${key}.${i}`;
  const base: Slots = { a: 'Lux', b: 'Gus', n: 12, count: 3, m: '18.6' };
  if (/\{d\}/.test(t)) for (const d of FIRST_OF_PAIR) host(id, t, { ...base, d });
  else if (key === 'me_break') for (const p of ['noodle', 'bat']) host(id, t, { ...base, p });
  else if (/\{p\}/.test(t)) for (const p of ORD) host(id, t, { ...base, p });
  else host(id, t, base);
});
CONTESTANTS.forEach((c, i) => host(`host.cast.${c.name.toLowerCase()}`, castLine(c.name, i)));
for (const s of SPONSORS) s.read.forEach((t, i) => host(`host.sponsor.${s.id}.${i}`, t));

// ---------- 3. the PA strings the sim emits ----------
const pas = new Map<string, number>();
const seen = (t: string) => pas.set(t, (pas.get(t) ?? 0) + 1);
const all = (evs: SimEvent[]) => { for (const e of evs) if (e.type === 'pa') { seen(e.s!); for (const id in e.you) seen(heardBy(e, +id)); } };
let matches = 0;
const t0 = Date.now();
const runs: [string, number][] = [['toyrun', 180], ['toyrun', 300], ['toyrun', 600], ['lss', 600]];
for (const [mode, dur] of runs) for (let s = 0; s < seeds; s++) {
  const w = new World({ mode: mode as 'toyrun', seed: 1000 + s * 7919 + dur, duration: dur, shoppers: 16, humans: [], skill: 0.62 + 0.08 * (s % 3), skipIntro: false });
  let guard = 0;
  while (w.ms.phase !== 'ended' && guard++ < 60 * (dur + 400)) {
    w.step();
    all(w.events);
  }
  matches++;
}
// the practice aisle's lines (a scripted tutorial: its strings, from src/sim/modes.ts)
seen('Welcome to the practice aisle. Nobody is watching. Mostly.');
for (const d of DEPT_SHORT) if (d !== 'Court') seen(`${d} is closing. Follow the arrows to the rocket.`); // never the Court itself
// cleanups in every department (world.ts: rare in a run, so all of them here)
const w0 = new World({ mode: 'toyrun', seed: 1, duration: 60, shoppers: 2, humans: [], skill: 0.5, skipIntro: true });
for (let d = 0; d < DEPT_SHORT.length; d++) {
  const name = (w0 as unknown as { deptName(d: number): string }).deptName(d);
  seen(`Cleanup in ${name}. One display bin, slightly used. Gary, we are sorry.`);
  seen(`Cleanup in ${name}. One dollhouse, slightly used. No refunds.`);
}
const HEARD = [...NAMES, 'You']; // who a line can be about, to somebody listening
// the end calls for every contestant and the ties the sim can make (two to four names)
for (const n of HEARD) {
  const you = n === 'You';
  seen(`That is the buzzer! ${n} ${you ? 'take' : 'takes'} the Toy Run with 47 boxes.`);
  seen(`${n} ${you ? 'are' : 'is'} the last shopper standing! Somebody get that kid a towel.`);
  seen(`One minute left! ${n} ${you ? 'lead' : 'leads'} with 31. Everyone else knows where that cart is.`);
}
// the longest score the PA can say (by its longest take)
const takeDurs = (id: string) => { const c = idx.clips[id]; return c ? [c.dur, ...(c.alt ?? []).map(t => t.dur)] : [0]; };
const longScore = [...Array(100).keys()].sort((a, b) => Math.max(...takeDurs(`num.pa.${b}`)) - Math.max(...takeDurs(`num.pa.${a}`)))[0];
for (const n of HEARD) seen(`That is the buzzer! ${n} ${n === 'You' ? 'take' : 'takes'} the Toy Run with ${longScore} boxes.`);
for (let k = 2; k <= 16; k++) {
  for (const off of k === 2 ? [0, 1, 3, 7, 11] : [0, 1]) for (const you of [-1, 0, k - 1]) { // as everybody else hears it, and as the first and the last of them do
    const ns = [...NAMES, ...NAMES].slice(off, off + k).map((n, i) => (i === you ? 'You' : n));
    for (const sc of [22, longScore]) seen(`That is the buzzer! ${ns.join(' and ')} share first place with ${sc}. Split the prize nicely.`);
    seen(`${ns.join(' and ')} go down together and share the win. The lawyers will sort it out.`);
  }
  if (k <= 4) seen(`One minute left! ${k} shoppers tied on 9. Somebody be selfish.`);
}
// the Big Jump (sim/segments.ts): every call in every room it is run from, and every way it ends
for (const d of ['the Building Yard', 'Plush', 'Sports', 'Checkouts']) {
  seen(`The Big Jump! There is a ramp going up between ${d} and the Demo Court. Bring a cart. Longest jump wins.`);
  seen(`Clear the aisle out of ${d}. It is the Big Jump, and the insurance people have gone home.`);
  seen(`Get on something with wheels and get to ${d}. One very large ramp, one very hard floor. It is the Big Jump!`);
  seen(`The Big Jump! The crew have wheeled your carts round to ${d}, and there is a very large ramp in front of them. Longest jump wins.`);
  seen(`Somebody has parked your carts in ${d}, pointing at a ramp. It is the Big Jump, and yes, it still counts if you land on somebody.`);
  seen(`Carts at the ready over in ${d}! One ramp, one very hard floor, one life each. It is the Big Jump!`);
}
seen('That is the bell, and not one of you got off the ground. The ramp is very hurt.');
for (const n of HEARD) for (const bell of ['That is the bell!', 'It came down after the bell and it counts!']) for (const prize of ['3 prize boxes', 'a big breath of composure'])
  seen(`${bell} ${n} ${n === 'You' ? 'take' : 'takes'} the Big Jump with 18.6 metres. That is ${prize}, and a word with the insurers.`);
// the other four segments (sim/segments.ts), the same way
for (const d of ['Games', 'Plush', 'Wheels', 'the Building Yard', 'the Demo Court', 'Sports', 'Dolls', 'Checkouts', 'the Party aisle']) {
  seen(`Golden box, coming down in ${d}. Whoever is holding it at the bell keeps it. Hug it like rent money.`);
  seen(`Eyes up in ${d}. One golden box, one winner, thirty seconds of poor decisions.`);
  seen(`There is a golden box over ${d}. Carry it, defend it, and do not trust your friends.`);
  seen(`Lights out in ${d} in ten seconds. Glow boxes on the floor. Mind the elbows, you will not see them.`);
  seen(`We did not pay the electric in ${d}. Glow boxes for anyone brave or badly supervised.`);
  seen(`Somebody is about to trip a breaker in ${d}. Get in, grab the glow boxes, stay on your feet.`);
}
for (const n of HEARD) {
  const you = n === 'You', v = n === 'Lux' ? 'Gus' : 'Lux';
  for (const prize of ['3 prize boxes', 'a big breath of composure']) {
    seen(`And that is the bell! ${n} ${you ? 'keep' : 'keeps'} the golden box. That is ${prize}.`);
    seen(`The bell went ages ago and ${n} still ${you ? 'want' : 'wants'} it! Golden box, ${prize}.`);
  }
  seen(you ? 'New segment! There is a price on you. Every time you hit the floor, somebody gets paid.' : `New segment! There is a price on ${n}. Every time ${n} hits the floor, somebody gets paid.`);
  seen(you ? 'You are having far too nice a day. Prizes for anybody who puts you on the floor.' : `${n} is having far too nice a day. Prizes for anybody who puts ${n} on the floor.`);
  seen(`Let us talk about ${you ? 'you' : n}. In front, unbothered, and now worth money horizontal.`);
  seen(you ? 'Three prize boxes on your head. Everybody heard that.' : `Three prize boxes on ${n}'s head. Go and get them.`);
  for (const w of [v, 'You']) if (w !== n) seen(`That is the lot! ${n} ${you ? 'take' : 'takes'} the last of the bounty. ${w === 'You' ? 'You may' : w + ', you may'} get up now.`);
  seen(`${you ? 'You did that all on your own.' : `${n} managed that without any help.`} The bounty goes back in the drawer.`);
  seen(`Not a mark on ${you ? 'you' : n}! The whole bounty stays right where it was.`);
  seen(you ? 'Time! And you are still upright, more or less. You keep what is left of the bounty.' : `Time! ${n} is still upright, more or less, and keeps what is left of the bounty.`);
  for (const k of [1, 4, 9]) seen(`Lights up! ${n} ${you ? 'come' : 'comes'} out with ${k} glow ${k === 1 ? 'box' : 'boxes'}. Everybody else, check your pockets.`);
  for (const w of [v, 'You']) if (w !== n) seen(`${n} ${you ? 'pull' : 'pulls'} it! ${w === 'You' ? 'Now' : w + ','} look up. Actually, do not look up.`);
  seen(`${n} ${you ? 'pull' : 'pulls'} it! And nobody is standing under it. Wasteful.`);
}
for (const t of ['That is the bell and nobody is holding it! Next hand on the box wins.', 'Nobody? Really? A golden box, just sitting there. Take it away, Gary.',
  'Lights up! It is a tie for best burglar. Everybody banks what they are holding.', 'Lights up! And nobody is holding anything. A triumph of cooperation.',
  'The pull cord is coming down in the Demo Court. Haul it all the way and the gunk tank lands on whoever is winning.', 'Who wants to pull the cord? Demo Court. The leader does not want you to. That is the appeal.',
  'The gunk tank is full and the pull cord is dropping in the Demo Court. The leader may wish to intervene.', 'The pull cord is dropping in the Demo Court. Last hand on it sends the gunk tank to whoever is in front.',
  'Stand clear of the cord! Time is up, nobody pulled it, and the tank does not care.']) seen(t);
const simMs = Date.now() - t0;
let paOk = 0, paReworded = 0;
const paRewordedEx: string[] = [];
const paMiss: string[] = [];
const ends: { text: string; line: string; dur: number; lead: number; fits: boolean; short: boolean }[] = [];
const CHIME_END = 1.14; // an end call's chime lead: the short chimes only (audio.ts paChime 'end', CHIME_VOICE)
const BUZZER_CUE = 1.0; // the Toy Run's buzzer call: no chime, it comes in this long after the buzzer (vo/director.ts)
const END_BY = 5.0; // an end call is over by then (vo/director.ts)
const RESULTS_UNDER = 5.5; // a match-end call still reading this long after the buzzer reads on under the results
// the longest a line can run: its longest take of every part (compose picks by the joins, so any take can come up)
const longest = (lineId: string, slots: Slots, short = false) => {
  let d = 0;
  for (let i = 0; i < 12; i++) d = Math.max(d, bank.compose(lineId, slots, undefined, short)?.dur ?? 0);
  const l = idx.lines[lineId]; if (!l) return d;
  const parts = short && l.short ? l.parts.slice(0, l.short.parts) : l.parts;
  let w = 0;
  parts.forEach((p, i) => {
    const id = p.clip ?? (p.slot ? bank.slotClip(l.voice, p.slot, p.infl, slots[p.slot]) : null);
    w += id ? Math.max(...takeDurs(id)) : 0;
    if (i < parts.length - 1) w += p.gap ?? 0;
  });
  return Math.max(d, w);
};
for (const t of pas.keys()) {
  const m = bank.matchPa(t);
  let plan = m ? bank.compose(m.line, m.slots) : null;
  for (const a of m?.alt ?? []) if (!plan) plan = bank.compose(a, m!.slots);
  if (!plan) { paMiss.push(t); continue; }
  paOk++;
  // the patterned PA lines were rewritten for splicing ("The Toy Run goes to... Koji. 19 boxes."): the caption shown
  // is the recording's wording (information); the caption-vs-words check above applies to every composed line
  if (norm(plan.caption) !== norm(t)) { paReworded++; if (paRewordedEx.length < 3) paRewordedEx.push(`sim "${t}" / spoken "${plan.caption}"`); }
  check(m!.line, m!.slots);
  if (/buzzer|last shopper standing|share the win/.test(t)) {
    const lead = plan.line.startsWith('pa.end.toyrun') ? BUZZER_CUE : CHIME_END;
    let dur = longest(plan.line, m!.slots), short = false;
    // the director's choice: a call whose takes can run past END_BY is said in the takes that fit (VoBank.pickFit);
    // when none do, in its short form (its takes the ones that fit); the check is on the longest the chosen form can
    // run (any take when it fits as picked, the fitted takes when it is over)
    if (lead + dur > END_BY) {
      const room = END_BY - lead, l = idx.lines[plan.line];
      const whole = bank.compose(plan.line, m!.slots, undefined, false, room)!.dur;
      if (whole <= room || !l.short) dur = whole;
      else { short = true; const ds = longest(plan.line, m!.slots, true); dur = lead + ds <= END_BY ? ds : bank.compose(plan.line, m!.slots, undefined, true, room)!.dur; check(plan.line, m!.slots, undefined, true); }
    }
    ends.push({ text: t, line: plan.line, dur: +dur.toFixed(2), lead, fits: dur + lead <= END_BY, short });
  }
}
for (const t of paMiss) fails.push('PA unmatched: ' + t);
for (const e of ends) if (!e.fits) fails.push(`end call over ${END_BY} s: ${e.text} (${(e.lead + e.dur).toFixed(2)} s)`);
for (const h of hostMiss) fails.push('host line not voiced: ' + h);

// cold open: open line, then a card that must end before the horn (intro 7.5 s + countdown 3 s)
const open = Object.keys(idx.lines).filter(k => k.startsWith('host.open.')).map(k => bank.compose(k, {})!.dur);
const cast = CONTESTANTS.map(c => bank.compose(`host.cast.${c.name.toLowerCase()}`, {})?.dur ?? NaN);
const left = (o: number) => 7.5 + 3 - 0.4 - (0.5 + o + 0.4);
const cardFit = open.map(o => cast.filter(c => c <= left(o)).length);
// an episode of a season: its own opening, then whoever has it in for the player, always both of them
const durs = (p: string) => Object.keys(idx.lines).filter(k => k.startsWith(p)).map(k => ({ k, d: bank.compose(k, {})!.dur })), eps = durs('host.ep_'), rivs = durs('host.riv_');
const tight = eps.flatMap(e => rivs.filter(r => r.d > left(e.d)).map(r => `${e.k} + ${r.k}`));
if (tight.length) fails.push(`${tight.length} openings of an episode run into the horn: ${tight.slice(0, 4).join(', ')}`);
const endsLong = ends.filter(e => !e.fits);
const stat = (v: number[]) => { const r = [...v].sort((a, b) => a - b); return { min: +r[0].toFixed(2), median: +r[r.length >> 1].toFixed(2), max: +r[r.length - 1].toFixed(2) }; };
const r = {
  index: { lines: lineIds.length, linesOk: idxOk, composed, captionMismatches: capMismatch, shownMismatches: shownMismatch },
  wordDucksPerLine: { host: { gap035: +(dips.host.at035 / dips.host.lines).toFixed(2), gap06: +(dips.host.at06 / dips.host.lines).toFixed(2) }, pa: { gap035: +(dips.pa.at035 / dips.pa.lines).toFixed(2), gap06: +(dips.pa.at06 / dips.pa.lines).toFixed(2) } },
  levelledJoins: { ...levelled, share: +(levelled.joins / Math.max(1, levelled.of)).toFixed(4) },
  host: { lines: hostN, voiced: hostOk, rate: +(hostOk / hostN).toFixed(4), missing: hostMiss.slice(0, 20), rewordedInRecording: reworded, rewordedExamples: rewordedEx },
  pa: { distinct: pas.size, matched: paOk, rate: +(paOk / pas.size).toFixed(4), unmatched: paMiss, matches, simSeconds: +(simMs / 1000).toFixed(1), rewordedInRecording: paReworded, rewordedExamples: paRewordedEx },
  endCalls: {
    n: ends.length, longest: ends.reduce((a, e) => Math.max(a, e.dur), 0), over: endsLong.length, overExamples: endsLong.slice(0, 6),
    shortForm: ends.filter(e => e.short).length, endAfterBuzzer: stat(ends.map(e => e.lead + e.dur)),
    lines: [...new Set(ends.map(e => e.line))],
    // seconds from the buzzer to the results screen, with the longest lead for chimed calls
    resultsAfter: stat(ends.map(e => Math.max(5.2, Math.min(e.lead + e.dur + 0.3, RESULTS_UNDER)))),
    // seconds of the call heard under the results screen
    underResults: stat(ends.map(e => Math.max(0, e.lead + e.dur - Math.max(5.2, Math.min(e.lead + e.dur + 0.3, RESULTS_UNDER))))),
  },
  coldOpen: { openDur: [Math.min(...open), Math.max(...open)].map(x => +x.toFixed(2)), castDur: [Math.min(...cast), Math.max(...cast)].map(x => +x.toFixed(2)), cardsThatFitPerOpen: cardFit },
  seasonOpen: { episodes: eps.length, rivals: rivs.length, longest: +(Math.max(0, ...eps.map(e => e.d)) + Math.max(0, ...rivs.map(e => e.d))).toFixed(2), intoTheHorn: tight.length },
  fails: fails.slice(0, 40),
};
console.log(JSON.stringify(r, null, 1));
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ ...r, paStrings: [...pas.entries()] }, null, 1));
process.exit(fails.length || capMismatch || shownMismatch ? 1 : 0);

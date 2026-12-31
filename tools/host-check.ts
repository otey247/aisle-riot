// What the host says over a season, without a screen or a voice: every episode played by bots, and his lines as text.
//   npm run host
import { World } from '../src/sim/world';
import type { SimEvent } from '../src/sim/state';
import { Commentary, __LINES as L, type Tonight } from '../src/client/commentary';
import { EPISODES, LAST, episodeOpts, headStart, newSeason, next, table, type Season } from '../src/client/season';
import { freshMemory } from '../src/client/rivals';
import { TEMPER } from '../src/sim/temper';
import { CONTESTANTS } from '../src/sim/defs';

let bad = 0, seed = +(process.argv[2] ?? 1); Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // (what he picks is chance: the same chance every time)
const ok = (what: string, is: boolean, more = '') => { if (!is) bad++; console.log(`${is ? 'ok  ' : 'FAIL'} ${what}${more ? ': ' + more : ''}`); };
const is = (key: string, text: string) => (L[key] ?? []).some(t => new RegExp('^' + t.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w\}/g, '.+') + '$').test(text));
interface Said { at: number; intro: boolean; text: string; key: string }
/** which list a line is from (the season's are looked at first) */
const KEYS = Object.keys(L).sort((a, b) => +/^(ep|tw|riv|flr|mv)_|tbl|_head|_noHead|hat|paper/i.test(b) - +/^(ep|tw|riv|flr|mv)_|tbl|_head|_noHead|hat|paper/i.test(a));
const from = (text: string) => KEYS.find(k => is(k, text)) ?? '';

function play(w: World, t: Tonight | null, on?: (w: World, c: Commentary) => void): Said[] {
  const c = new Commentary(), said: Said[] = []; c.onLine = text => { said.push({ at: w.time, intro: w.ms.phase !== 'play', text, key: from(text) }); };
  c.reset(w, 0); if (t) c.season(t, w);
  for (let i = 0; i < 60 * 720 && w.ms.phase !== 'ended'; i++) { w.step(); for (const ev of w.events) c.event(ev, w, 0); on?.(w, c); c.frame(w, 0, 1 / 60); }
  return said;
}

const all: Said[] = [], moves = new Set<string>(); let twice = 0, k = 0;
for (const id of Object.keys(EPISODES)) {
  const s: Season = newSeason(1, 40 + k, 1, 5), at = id === 'pilot' ? 0 : id === 'finale' ? LAST : 1 + (k % 6), rival = id === 'pilot' ? -1 : 1 + (k * 4) % 15; s.order[at] = id;
  for (let i = 0; i < at; i++) s.past.push({ id: s.order[i], places: CONTESTANTS.map((_, n) => ((n + i + k * 3) % 16) + 1) });
  const m = freshMemory(); m.rival = rival; const o = episodeOpts(s, m, 0.7), tb = at ? table(s) : [], place = tb.find(l => l.id === 0)?.rank ?? 0, start = headStart(s)[0];
  const w = new World({ ...o, humans: [], grudges: rival >= 0 ? [{ a: rival, b: 0, n: 3, keep: true } as never] : [] }), hat = k % 3 === 0 ? 'won' : k % 3 === 1 ? 'paper' : '';
  let floored = false; const said = play(w, { episode: next(s)!.id, rival, place, leader: tb[0]?.id ?? -1, finale: at === LAST, start, hat, paper: k % 3 === 2 }, (w, c) => { if (rival >= 0 && !floored && w.time > 100) { floored = true; c.event({ type: 'ko', a: 0, b: rival } as SimEvent, w, 0); } });
  const has = (key: string) => said.filter(x => x.key === key), name = rival >= 0 ? CONTESTANTS[rival].name : '', intro = said.filter(x => x.intro), mv = said.filter(x => x.key.startsWith('mv_')), tbl = said.filter(x => /tbl|ead$/i.test(x.key) && x.key !== 'lead' && x.key !== 'me_lead');
  ok(`${EPISODES[id].name}: opens as itself${name ? `, and then with ${name}` : ''}`, intro[0]?.key === 'ep_' + id && (rival < 0 ? !intro.some(x => x.key.startsWith('riv_')) : intro[1]?.key === 'riv_' + name.toLowerCase()), intro.map(x => x.key).join(' '));
  ok('  what is odd about it, the table, and what is on whose head', has('tw_' + id).length >= 1 && has('tw_' + id).every((x, i) => x.text === L['tw_' + id][(id === 'golden' ? 1 : 0) ^ +(x.at > 170)] && i < 2) && (at ? tbl.length === 1 : !tbl.length) && said.filter(x => /^(me_hat|me_paper|paper)$/.test(x.key)).length <= 1, `${said.length} lines, ${tbl.map(x => x.key).join(' ')} at place ${place}`);
  if (rival >= 0) ok(`  ${name} on the floor, and what that is worth, once`, has('flr_' + name.toLowerCase()).length === 1);
  if (new Set(mv.map(x => x.key)).size !== mv.length) twice++; for (const x of mv) moves.add(x.key.slice(3)); all.push(...said); k++;
}
ok('no move is called twice in a match', !twice); ok('and most of them are heard in twelve episodes', moves.size >= 10, `${moves.size} of 15: ${[...moves].join(' ')}`);
ok('nothing is said with a hole in it, or that is in no list', all.every(x => !/[{}]|undefined/.test(x.text)));
ok('every one of them who does something has it called', TEMPER.every(t => !t.move || L['mv_' + t.move]?.every(l => l.length > 20)) && CONTESTANTS.every((c, i) => !i || (L['riv_' + c.name.toLowerCase()] && L['flr_' + c.name.toLowerCase()])) && Object.keys(EPISODES).every(e => L['ep_' + e] && L['tw_' + e]));

// a match that is no episode: nothing of the season in it, but a rival is a rival
{ const w = new World({ mode: 'toyrun', seed: 5, duration: 300, shoppers: 16, humans: [], skill: 0.7, grudges: [{ a: 4, b: 0, n: 3, keep: true } as never] }), said = play(w, null);
  ok('a match on its own opens as it always has, and has the rival in it', said[0].key === 'open' && said.some(x => x.key === 'riv_odette') && !said.some(x => /^(ep|tw|flr)_|tbl/i.test(x.key)), said.slice(0, 2).map(x => x.key).join(' ')); }

// the last word, on the steps
{ const w = new World({ mode: 'toyrun', seed: 5, duration: 60, shoppers: 16, humans: [], skill: 0.7 }), end = (champion: number, settled: boolean, paper: boolean, on: boolean) => {
    const c = new Commentary(), out: string[] = []; c.reset(w, 0); c.onLine = t => { out.push(from(t)); }; c.signOff(champion, champion >= 0 ? w.shoppers[champion].name : '', settled, paper); const d = c.bow(on); for (let i = 0; i < 3; i++) c.bow(on); return { out: out.join(' '), d, c, more: () => { c.bow(true); return out.join(' '); } }; };
  ok('whoever has won the season is told so, and then about the hat', end(0, true, false, true).out === 'me_champion me_settled'); const e = end(4, false, true, false);
  ok('or hears who did, and the paper crown waits until they are in the picture', e.out === 'champion' && e.more() === 'champion you_paper' && e.d > 1); ok('and mostly there is nothing to say', end(-1, false, false, true).out === ''); }
console.log(bad ? `FAIL ${bad} of them` : 'ok   the host has something to say all season'); process.exit(bad ? 1 : 0);

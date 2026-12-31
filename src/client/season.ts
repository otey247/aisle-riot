// A season: eight episodes with the same fifteen rivals. Seven are for points, the points buy a head start, and whoever
// wins the last one is the champion. Plain logic with no screen in it, so that it can be played through without a browser
// (npm run season). What is saved is the season as it stands after each episode, the one before it kept beside it, and
// an episode that was left in the middle, whole (pack.ts, sim/keep.ts).
import { CONTESTANTS, type Mode } from '../sim/defs';
import type { MatchOpts, World } from '../sim/world';
import { standings } from '../sim/modes';
import type { Rules } from '../sim/rules';
import { BOARDED, PALLETS, another } from '../sim/floor';
import { Rng } from '../sim/util';
import type { Night } from './gfx/textures';
import { grudges, type Memory } from './rivals';

export interface Episode {
  id: string; name: string; mode: Exclude<Mode, 'practice'>;
  /** what is different about it, in a sentence or two */
  say: string;
  /** and in a few words, on the card before the horn */
  card: string;
  /** the store: departments that have changed places, pallets left on the open floor, a room boarded up */
  moved?: boolean; pallets?: boolean; boards?: boolean;
  /** what it looks like: the banners round the walls, and the color of the light */
  night: Night;
  /** and the same for the match. `rival` is whoever has it in for the player, `top` whoever leads the table (-1: nobody yet) */
  rules?: (rival: number, top: number) => Rules;
}
export const EPISODES: Record<string, Episode> = {
  pilot: { id: 'pilot', name: 'Pilot', mode: 'toyrun', night: { name: 'Pilot', line: 'EPISODE ONE. SIXTEEN KIDS, NO GROWN-UPS.', ground: '#16213a', ink: '#ffffff', tint: [1, 1, 1] }, card: 'Fifteen strangers. Make an enemy.', say: 'An ordinary Toy Run, and fifteen strangers. It is where you make an enemy.' },
  clearance: { id: 'clearance', name: 'Clearance Night', mode: 'toyrun', moved: true, night: { name: 'Clearance Night', line: 'A RED TAG COUNTS AS TWO.', ground: '#c4202e', ink: '#ffd400', tint: [1.08, 0.99, 0.9] }, card: 'A red tag counts as two.', say: 'Twenty boxes have a red tag. Each of those counts as two.', rules: () => ({ red: 20 }) },
  dark: { id: 'dark', name: 'Lights Out Special', mode: 'lss', moved: true, night: { name: 'Lights Out Special', line: 'MIND THE STEP. MIND EVERYBODY.', ground: '#0b0d1a', ink: '#8fb4ff', tint: [0.86, 0.97, 1.22] }, card: 'Every segment is Lights Out.', say: 'Every show segment is Lights Out, and the rest of the store is not much brighter.', rules: () => ({ bag: ['lights'], house: 0.4 }) },
  stunts: { id: 'stunts', name: 'Stunt Night', mode: 'toyrun', night: { name: 'Stunt Night', line: 'FOUR RAMPS. BRING A CART.', ground: '#e0570c', ink: '#101216', tint: [1.1, 0.985, 0.86] }, card: 'Four big ramps. Each pays you once.', say: 'The crew left four big ramps up in the doorways of the Demo Court. Each pays the first time you clear it, and the Big Jump comes twice.',
    rules: () => ({ ramps: true, rundown: [{ at: 0.1, kind: 'jump' }, { at: 0.55, kind: 'jump' }], bag: ['golden', 'bounty', 'lights', 'cord'], restocks: [0.4, 0.78] }) },
  rush: { id: 'rush', name: 'Holiday Rush', mode: 'toyrun', moved: true, pallets: true, night: { name: 'Holiday Rush', line: 'FOUR DELIVERIES. ONE COURT.', ground: '#0f6b3a', ink: '#ffffff', tint: [0.95, 1, 1.08] }, card: 'Four restocks, all in the Demo Court.', say: 'Four restocks instead of two, all of them in the Demo Court, and pallets all over the floor.', rules: () => ({ restocks: [0.2, 0.4, 0.6, 0.78], bag: ['golden', 'bounty', 'lights'] }) },
  grudge: { id: 'grudge', name: 'Grudge Match', mode: 'lss', moved: true, night: { name: 'Grudge Match', line: 'YOU KNOW WHO YOU ARE.', ground: '#3b1060', ink: '#ff4fa0', tint: [1.07, 0.955, 1.08] }, card: 'A price on your rival. Then one on you.', say: 'There is a price on your rival. When that is settled, there is one on you.',
    rules: (rival, top) => ({ house: 0.75, rundown: [{ at: 0.05, kind: 'bounty', on: rival >= 0 ? rival : top }, { at: 0.15, kind: 'bounty', on: 0 }] }) },
  works: { id: 'works', name: 'Under Construction', mode: 'toyrun', boards: true, night: { name: 'Under Construction', line: 'PARDON OUR DUST. KEEP RUNNING.', ground: '#f5c400', ink: '#15181e', tint: [1.1, 1.01, 0.8] }, card: 'Everybody starts with a kit. Build.', say: 'One room is boarded up, and everybody walks in with a kit. Build something before somebody builds round you.', rules: () => ({ kit: true }) },
  finale: { id: 'finale', name: 'The Finale', mode: 'toyrun', night: { name: 'The Finale', line: 'WHOEVER WINS THIS WINS THE SEASON.', ground: '#0d0d10', ink: '#f2b84b', tint: [1.09, 1, 0.84], all: true }, card: 'All five segments. Golden Box last.', say: 'Whoever wins this one wins the season. All five segments, the Golden Box last, and the table decides who starts ahead.',
    rules: (_, top) => ({ rundown: [{ at: 0.05, kind: 'lights' }, { at: 0.24, kind: 'cord' }, { at: 0.42, kind: 'jump' }, { at: 0.61, kind: 'bounty', on: top }], bag: [], last: 'golden', restocks: [] }) },
  // --- from the second season on, these are drawn from as well ---
  golden: { id: 'golden', name: 'Golden Hour', mode: 'toyrun', moved: true, pallets: true, night: { name: 'Golden Hour', line: 'IT IS HEAVY. IT IS WORTH IT.', ground: '#b98a12', ink: '#ffffff', tint: [1.12, 1.01, 0.78] }, card: 'Every segment is a Golden Box.', say: 'Every show segment is a Golden Box. Carry it, or take it off whoever does.',
    rules: () => ({ rundown: [0.05, 0.24, 0.42, 0.61].map(at => ({ at, kind: 'golden' as const })), bag: ['golden'], last: 'golden', restocks: [] }) },
  gunk: { id: 'gunk', name: 'Gunk Night', mode: 'lss', moved: true, night: { name: 'Gunk Night', line: 'LOOK UP. THEN LOOK OUT.', ground: '#3f9b1c', ink: '#101216', tint: [0.93, 1.04, 0.9] }, card: 'Every segment is the Pull Cord.', say: 'Every show segment is the Pull Cord, and there is plenty in the tank.', rules: () => ({ bag: ['cord'] }) },
  samples: { id: 'samples', name: 'Free Sample Day', mode: 'lss', moved: true, night: { name: 'Free Sample Day', line: 'ONE EACH. NOBODY TAKES ONE.', ground: '#0d8a9c', ink: '#ffffff', tint: [0.97, 1.02, 1.02] }, card: 'Everybody walks in armed.', say: 'Everybody gets a toy weapon at the door. It starts early.', rules: () => ({ gear: true }) },
  shift: { id: 'shift', name: 'Night Shift', mode: 'toyrun', moved: true, boards: true, night: { name: 'Night Shift', line: 'THE STORE IS CLOSED. NOBODY TOLD YOU.', ground: '#101830', ink: '#f5c400', tint: [0.84, 0.96, 1.26] }, card: 'After hours. Half the lights are off.', say: 'The store is closed, half the lights are off, and one room is locked up.', rules: () => ({ house: 0.45, bag: ['lights', 'bounty', 'golden'] }) },
};
const FIRST = ['pilot', 'clearance', 'dark', 'stunts', 'rush', 'grudge', 'works', 'finale'];
export const LAST = FIRST.length - 1; // the finale's place
/** The running order of a season. The first is always the same one. After that the pilot and the finale stay where they
 *  are, and the six between them are drawn: four Toy Runs and two Last Shoppers, never two of those in a row. */
function runningOrder(n: number, seed: number): string[] {
  if (n <= 1) return FIRST.slice();
  const r = new Rng(seed ^ 0x5ea50), all = Object.keys(EPISODES).filter(k => k !== 'pilot' && k !== 'finale'), of = (m: 'toyrun' | 'lss', k: number) => r.shuffle(all.filter(e => EPISODES[e].mode === m)).slice(0, k);
  for (;;) { const mid = r.shuffle([...of('toyrun', 4), ...of('lss', 2)]); if (!mid.some((e, i) => i && EPISODES[e].mode === 'lss' && EPISODES[mid[i - 1]].mode === 'lss')) return ['pilot', ...mid, 'finale']; }
}

export const POINTS = [25, 20, 16, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
/** prize boxes for the first eight of the table, in the finale */
export const HEAD = [5, 4, 3, 2, 2, 1, 1, 1];

/** An episode that has been shown: the places, by contestant. */
export interface Shown { id: string; places: number[] }
export interface Season {
  version: 1; n: number; seed: number;
  skill: 0 | 1 | 2; minutes: 5 | 10;
  order: string[];
  past: Shown[]; // what has been shown; the next one is order[past.length]
  takes: number; // episodes started again from the top: every take is another match
  reruns: number; // left
  /** the accounts as they were before the last episode: a rerun takes those back as well */
  before: Memory | null;
  champion: number; // once it is over; -1 until then
}

export function newSeason(n: number, seed: number, skill: 0 | 1 | 2, minutes: 5 | 10): Season {
  return { version: 1, n, seed, skill, minutes, order: runningOrder(n, seed), past: [], takes: 0, reruns: 1, before: null, champion: -1 };
}
export const over = (s: Season) => s.champion >= 0;
export const next = (s: Season): Episode | null => (over(s) ? null : EPISODES[s.order[s.past.length]]);

export interface Line { id: number; points: number; rank: number }
/** The table after the first `n` episodes (all of them, unless said otherwise). The finale is not for points. */
export function table(s: Season, n = s.past.length): Line[] {
  const shown = s.past.slice(0, Math.min(n, LAST));
  const lines = CONTESTANTS.map((_, id) => ({ id, points: shown.reduce((a, e) => a + (POINTS[e.places[id] - 1] ?? 0), 0), rank: 0 }));
  // level on points: whoever did better the last time they were not level in an episode
  const later = (a: number, b: number) => { for (let i = shown.length - 1; i >= 0; i--) { const d = shown[i].places[a] - shown[i].places[b]; if (d) return d; } return a - b; };
  lines.sort((a, b) => b.points - a.points || later(a.id, b.id));
  lines.forEach((l, i) => { l.rank = i + 1; });
  return lines;
}
/** Head starts for the finale, by contestant. */
export function headStart(s: Season): number[] {
  const out = CONTESTANTS.map(() => 0);
  for (const l of table(s)) out[l.id] = HEAD[l.rank - 1] ?? 0;
  return out;
}

const mix = (a: number, b: number) => { let h = Math.imul(a ^ (b * 0x9e3779b1), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return (h ^ (h >>> 16)) >>> 1; };
/** Where the departments are in the episode at this place: as always, or in other places than the time before and than the
 *  time after. */
export function floorOf(s: Season, at = s.past.length): number {
  let floor = 0; const moved = (i: number) => !!EPISODES[s.order[i]]?.moved;
  for (let i = 1; i <= at; i++) floor = moved(i) ? another(floor, mix(s.seed + 5, i), moved(i + 1) ? floor : 0) : 0;
  const e = EPISODES[s.order[at]]; return floor + (e?.boards ? BOARDED : 0) + (e?.pallets ? PALLETS : 0);
}
/** The match that the next episode is. The same season gives the same one, however often it is asked. */
export function episodeOpts(s: Season, m: Memory, skill: number): MatchOpts {
  const e = next(s)!, last = s.past.length === LAST, rules = e.rules?.(m.rival, s.past.length ? table(s)[0].id : -1);
  return {
    mode: e.mode, seed: mix(s.seed, s.past.length + s.takes * 100), duration: e.mode === 'toyrun' ? s.minutes * 60 : 600, shoppers: 16, humans: [0], skill,
    floor: floorOf(s), grudges: grudges(m, 0), ...(last ? { start: headStart(s) } : {}), ...(rules ? { rules } : {}),
  };
}

/** It has been shown: these are the places (0: nobody by that number was in it). Returns whether the season is over. */
export function shown(s: Season, places: number[], before: Memory): boolean {
  const e = next(s); if (!e) return true;
  s.past.push({ id: e.id, places: places.slice() }); s.before = before;
  if (s.past.length > LAST) {
    // (level on boxes in the finale: whoever came into it ahead)
    const t = table(s), firsts = places.map((p, id) => (p === 1 ? id : -1)).filter(id => id >= 0);
    s.champion = firsts.sort((a, b) => t.find(l => l.id === a)!.rank - t.find(l => l.id === b)!.rank)[0] ?? t[0].id;
  }
  return over(s);
}
export const canRerun = (s: Season) => s.reruns > 0 && s.past.length > 0;
/** The last episode never happened, and neither did what was done in it. Returns the accounts as they were. */
export function rerun(s: Season): Memory | null {
  if (!canRerun(s)) return null;
  s.past.pop(); s.reruns--; s.takes++; s.champion = -1;
  const m = s.before; s.before = null; return m;
}
/** The places at the end of a match, or as they would be if it stopped now. By contestant. */
export function placesOf(w: World): number[] {
  const out = w.shoppers.map(s => s.place);
  if (w.ms.phase === 'ended') return out;
  if (w.mode === 'lss') w.shoppers.filter(s => s.state !== 'out').sort((a, b) => b.stat.kos - a.stat.kos || b.comp - a.comp || a.id - b.id).forEach((s, i) => { out[s.id] = i + 1; });
  else standings(w).forEach((s, i) => { out[s.id] = i + 1; });
  return out;
}
/** Everybody else's places as they are, and the player's the last: they have walked out on it. */
export function walkedOut(places: number[], me = 0): number[] {
  const was = places[me];
  return places.map((p, id) => (id === me ? places.length : p > was ? p - 1 : p));
}

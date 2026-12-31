// Who has what on, and what there is to be had. Looks only: nobody runs faster in a wizard hat. Plain logic: the
// models are in gfx/kids (wear.ts), and the actors read DRESS every frame.
import { CONTESTANTS } from '../sim/defs';
import type { Memory } from './rivals';
import type { Season } from './season';
import type { Profile } from './settings';

/** What is on a head: 0 to 15, the hat of that contestant; or one of these. */
export const OWN = -1, PAPER = 16, BARE = 17;
export const hatId = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= OWN && v <= BARE ? v : OWN);

/** by contestant, as in "the cat ears are yours", and the paper crown after them */
export const HATS: { name: string; note: string }[] = [
  { name: 'The Cap', note: 'The one you came in.' },
  { name: 'Red Headband', note: 'Keeps the sweat out of the eyes of a winner.' },
  { name: 'Propeller Beanie', note: 'It does not lift you off the ground. It has been tried.' },
  { name: 'Dinosaur Hood', note: 'Seventy million years out of date.' },
  { name: 'Cat Ears', note: 'You hear a sale from three aisles away.' },
  { name: 'Party Hat', note: 'It is always somebody\'s birthday.' },
  { name: 'Swim Cap', note: 'There is no pool. There never was.' },
  { name: 'Wizard Hat', note: 'Makes boxes vanish.' },
  { name: 'Frog Hat', note: 'Looks two ways at once.' },
  { name: 'Bobble Hat', note: 'The freezer aisle holds no terrors.' },
  { name: 'Space Helmet', note: 'One small step for a shopper.' },
  { name: 'Pirate Hat', note: 'Finders keepers is maritime law.' },
  { name: 'The Crown', note: 'Heavy is the head, but look at it.' },
  { name: 'Chef\'s Hat', note: 'Too many of these in one kitchen.' },
  { name: 'Robot Head', note: 'Runs on batteries. Not included.' },
  { name: 'Unicorn Horn', note: 'Do not run with it. Everybody does.' },
  { name: 'Paper Crown', note: 'For whoever came last. It says TRY AGAIN.' },
];
/** in the middle of a sentence: "the cat ears", "the crown" */
export const theHat = (h: number): string => 'the ' + HATS[h].name.replace(/^The /, '').toLowerCase();
const plural = (h: number) => /ears$/i.test(HATS[h].name);
/** "the cat ears are yours" */
export const yours = (h: number): string => `${theHat(h)} ${plural(h) ? 'are' : 'is'} yours`;

/** A rival's hat is won by settling it with them in a season. The paper crown comes by itself, to whoever is last. */
export const ownsHat = (p: Profile, m: Memory, h: number): boolean => h === OWN || h === 0 || h === BARE || (h === PAPER ? p.paper : m.settled.includes(h));

/** The player was last in the episode that has just been on (walking out of one is being last in it). */
export const cameLast = (s: Season | null): boolean => { const e = s?.past.at(-1); return !!e && e.places[0] === CONTESTANTS.length; };
/** what is on the player's own head */
export function hatOn(p: Profile, m: Memory, s: Season | null): number {
  if (cameLast(s) && !p.took) return PAPER; // (until the next episode, or until they take it off)
  return ownsHat(p, m, p.hat) && p.hat ? p.hat : OWN;
}

export interface Dress { hat: number }
/** What each of the sixteen has on just now. */
export const DRESS: Dress[] = CONTESTANTS.map(() => ({ hat: OWN }));
/** Everybody gets dressed. company: with other people about, everybody is who they are. */
export function dress(p: Profile, m: Memory, s: Season | null, company: boolean) {
  for (const d of DRESS) d.hat = OWN;
  if (company) return;
  const mine = hatOn(p, m, s); DRESS[0].hat = mine;
  // whoever has lost theirs is in a paper crown for the next show, and for as long as the player is wearing it
  if (m.paper > 0) DRESS[m.paper].hat = PAPER;
  if (mine > 0 && mine < PAPER) DRESS[mine].hat = PAPER;
}

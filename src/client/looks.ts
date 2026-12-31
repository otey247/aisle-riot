// Who has what on, and what there is to be had. Looks only: nobody runs faster in a wizard hat. Plain logic: the
// models are in gfx/kids (wear.ts), and the actors read DRESS every frame.
import { CONTESTANTS } from '../sim/defs';
import type { Memory } from './rivals';
import type { Season } from './season';
import { UNLOCKS, isUnlocked, type Profile, type Unlock } from './settings';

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

// What is bolted onto a cart and what hangs on a back (modelled in gfx/gear.ts, in this order) comes with a level or a
// stamp, like the jerseys and the flags: they are in UNLOCKS (settings.ts), by these names.
/** a bit each in what is on a cart */
export const PARTS = ['streamers', 'duck', 'flaps', 'horn', 'lamps', 'bullbar', 'spoiler', 'sail'] as const;
/** 1 to 6 on a back, and 0 is nothing */
export const BACKS = ['balloon', 'wings', 'cone', 'key', 'jet', 'cape'] as const;
export const ALL_PARTS = (1 << PARTS.length) - 1;
export const unlockOf = (id: string): Unlock | undefined => UNLOCKS.find(u => u.id === id);
/** what the player has on their cart, and on their back (what they have won: a save can say anything) */
export const partsOn = (p: Profile): number => PARTS.reduce((n, x, i) => (p.parts.includes(x) && isUnlocked(p, unlockOf('part-' + x)!) ? n | (1 << i) : n), 0);
export const backOn = (p: Profile): number => { const i = BACKS.indexOf(p.back as (typeof BACKS)[number]); return i >= 0 && isUnlocked(p, unlockOf('back-' + p.back)!) ? i + 1 : 0; };

/** hat: as above. back, parts: what is on their back, and on whatever cart is theirs */
export interface Dress { hat: number; back: number; parts: number }
/** What each of the sixteen has on just now. */
export const DRESS: Dress[] = CONTESTANTS.map(() => ({ hat: OWN, back: 0, parts: 0 }));
/** What the player has on, all of it: what the others in a room are told (net/talk.ts). */
export const wearing = (p: Profile, m: Memory, s: Season | null) => ({ outfit: p.outfit, decal: p.decal, hat: hatOn(p, m, s), back: backOn(p), parts: partsOn(p) });
/** Everybody gets dressed. With other people about (company: who is which contestant, and in what), each of them is in what
 *  they have picked, and everybody else is who they always are. */
export function dress(p: Profile, m: Memory, s: Season | null, company: ({ seat: number } & Dress)[] | null) {
  for (const d of DRESS) { d.hat = OWN; d.back = d.parts = 0; }
  if (company) { for (const { seat, hat, back, parts } of company) if (DRESS[seat]) Object.assign(DRESS[seat], { hat, back, parts }); return; }
  const mine = hatOn(p, m, s); Object.assign(DRESS[0], { hat: mine, back: backOn(p), parts: partsOn(p) });
  // whoever has lost theirs is in a paper crown for the next show, and for as long as the player is wearing it
  if (m.paper > 0) DRESS[m.paper].hat = PAPER;
  if (mine > 0 && mine < PAPER) DRESS[mine].hat = PAPER;
}

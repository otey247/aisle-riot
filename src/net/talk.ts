// What a player and a room say to each other before, between and around matches: who is in which seat, who is ready, what
// is being played. Words, sent as text, next to the match itself, which is sent as numbers (sheet.ts, input.ts). It is
// seldom more than a line, so being short matters less here than being easy to follow.
//
// The room believes nothing it is told: `ask` turns whatever came in into one of the things a player can ask for, or
// nothing at all.
import type { World } from '../sim/world';
import { VERSION } from './version';

/** a line-up is sixteen contestants. This many more may look on */
export const SEATS = 16, ONLOOKERS = 8;

export interface Settings { mode: 'toyrun' | 'lss'; /** the Toy Run's clock */ minutes: number; /** the bots: 0 easy, 1 fair, 2 hard */ difficulty: number; /** the departments change places for every match */ mixed?: boolean }
export const MODES: readonly Settings['mode'][] = ['toyrun', 'lss'], MINUTES: readonly number[] = [5, 10], DIFFICULTIES: readonly number[] = [0, 1, 2];
/** What anybody who comes along plays: the shows as they are meant to be, with bots that give a stranger a game */
export const SHOWS: Record<Settings['mode'], Settings> = { toyrun: { mode: 'toyrun', minutes: 10, difficulty: 1, mixed: true }, lss: { mode: 'lss', minutes: 10, difficulty: 1, mixed: true } };
/** What somebody has on. Only what it is called, or its number: whoever draws them knows the wardrobe (src/client/looks.ts),
 *  and it is nobody's business here how they came by it. It is on whichever contestant they are. */
export interface Look { outfit: string; decal: string; /** whose hat, or one of the others; -1 their own */ hat: number; /** 0: nothing */ back: number; /** what is on their cart, a bit each */ parts: number }
/** somebody in what they came in */
export const PLAIN: Look = { outfit: '', decal: '', hat: -1, back: 0, parts: 0 };
export const HAT_IDS = 18, BACK_IDS = 7, PART_BITS = 8;

/** What a player asks of a room. */
export type Ask =
  /** first of all: which build this is (version.ts), what only this player knows (it gets them their place back), and the
   *  contestant they would like to be (-1: whoever is free) */
  | { t: 'join'; v: string; token: string; seat: number } & Look
  /** to be somebody else in the next match, or (-1) only to look on */
  | { t: 'seat'; seat: number }
  | { t: 'look' } & Look
  | { t: 'ready'; on: boolean }
  /** for whoever is host */
  | { t: 'settings' } & Settings
  /** the horn, please. (host.) again: on the same floor as the last one */
  | { t: 'start'; again: boolean }
  | { t: 'leave' }
  /** how the match went on this page: for whoever looks after the server, and about nobody (src/server/tally.ts) */
  | { t: 'report' } & Report
  /** the answer to a ping */
  | { t: 'pong'; n: number };

/** What a page can say about a match it has shown. */
export interface Report {
  /** pictures a second */ fps: number;
  /** times it had to wait for the server, and times it went straight to what was happening */ stops: number; skips: number;
  /** Times this player's own contestant turned out to be more than 10 cm from where they had been shown, with nobody
   *  else to blame for it, and the furthest, centimetres */ jumps: number; far: number;
  /** blows of theirs that were shown to land, and how many of those the match knew nothing of */ blows: number; empty: number;
}
export const REPORT: readonly (keyof Report)[] = ['fps', 'stops', 'skips', 'jumps', 'far', 'blows', 'empty'];

/** How a match came out: by contestant, their place (0: not in the reckoning) and what it was for. */
export interface Outcome extends Settings { places: number[]; /** boxes in a Toy Run, knockouts in Last Shopper Standing */ scores: number[]; winners: number[]; /** who was played by whom, as people were known in the room */ people: { id: number; seat: number }[] }

/** Somebody in the room. */
export interface Person extends Look {
  id: number; /** the contestant they will be, or -1: looking on */ seat: number; ready: boolean;
  /** connected just now: their place is kept for a moment when they are not */ here: boolean;
  /** the contestant they are in the match that is on, or -1 */ playing: number;
}
/** How things stand in a room. Everybody is told whenever anything in it changes. */
export interface RoomView {
  /** it is between whoever comes along (POST /play), and nobody's: it has no host, and starts by itself */ anybody: boolean;
  /** when it does: milliseconds from when this is said. 0: it is not about to */ starts: number;
  code: string; /** which of the people this is told to */ you: number; host: number; settings: Settings; /** a match is on */ playing: boolean; /** The server has been restarted, and the match goes on when this many more are back (0: it is going on) */ waiting: number; people: Person[]; last: Outcome | null }

/** What somebody would like who asks `POST /play` for a match between strangers: which show (null: whichever is on), and the
 *  codes of the rooms they have just been turned away from. The answer is the code of a room to go to. */
export interface Wish { mode: Settings['mode'] | null; avoid: string[] }
export function wish(text: string): Wish | null {
  let m: any; try { m = JSON.parse(text); } catch { return null; }
  if (typeof m !== 'object' || !m || !(m.mode === null || MODES.includes(m.mode)) || !Array.isArray(m.avoid) || m.avoid.length > 8 || !m.avoid.every((c: unknown) => typeof c === 'string' && readCode(c) === c)) return null;
  return { mode: m.mode, avoid: m.avoid };
}

/** What a server with rooms answers to `GET /rooms`. (A page that was put somewhere without them gets something else.) */
export interface Rooms { rooms: true; v: string }

/** Why a connection was ended from the other side, and how the game puts it. */
export const WHY = {
  old: 'The game has been updated since this page was opened. Reload it to join.',
  none: 'There is no room with that code.',
  full: 'That room is full.',
  elsewhere: 'You have come into this room somewhere else.',
  closed: 'The room has closed.',
  silent: 'The connection went quiet.',
  idle: 'You had not touched the controls for a while, so a bot is playing for you.',
  rubbish: 'The room could not make sense of this page. Reload it and come back in.',
  broken: 'Something went wrong in the room, and it had to close. Open a new one.',
  restart: 'The server is restarting. Open a new room in a minute.',
  tries: 'Too many codes that are not anybody\u2019s have been tried from your connection. Wait a minute or two.',
} as const;
export type Why = keyof typeof WHY;

/** What a room says to a player. */
export type Say = { t: 'room' } & RoomView | { t: 'bye'; why: Why; say: string }
  /** trip: how long this player's messages take to get there and back, milliseconds, as far as the room knows (0: not yet) */
  | { t: 'ping'; n: number; trip: number }
  /** They have not touched the controls for a while, and have this many seconds left to before a bot does. 0: they have */
  | { t: 'idle'; secs: number };
/** a round trip longer than this is one the player is told about, milliseconds */
export const SLOW = 250;

const whole = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const seat = (v: unknown) => whole(v, -1, SEATS - 1);
const named = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9-]{0,32}$/.test(v);
/** (those five and nothing else that may have come with them) */
export const lookOf = ({ outfit, decal, hat, back, parts }: Look): Look => ({ outfit, decal, hat, back, parts });
/** what they say that they have on, if there is such a thing */
export const look = (m: any): Look | null => (named(m.outfit) && named(m.decal) && whole(m.hat, -1, HAT_IDS - 1) && whole(m.back, 0, BACK_IDS - 1) && whole(m.parts, 0, (1 << PART_BITS) - 1) ? lookOf(m) : null);
/** what a token may be: enough of it that nobody guesses one */
const secret = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{16,64}$/.test(v);

/** What was asked for, if it was anything. */
export function ask(text: string): Ask | null {
  let m: any;
  try { m = JSON.parse(text); } catch { return null; }
  if (typeof m !== 'object' || !m) return null;
  switch (m.t) {
    // (somebody from another build is told so, whatever else they said)
    case 'join': {
      const l = look(m); // (another build may have another idea of what there is to wear)
      return typeof m.v !== 'string' || !secret(m.token) || !seat(m.seat) || (!l && m.v === VERSION) ? null : { t: 'join', v: m.v, token: m.token, seat: m.seat, ...(l ?? PLAIN) };
    }
    case 'seat': return seat(m.seat) ? { t: 'seat', seat: m.seat } : null;
    case 'look': { const l = look(m); return l && { t: 'look', ...l }; }
    case 'ready': return typeof m.on === 'boolean' ? { t: 'ready', on: m.on } : null;
    case 'settings': return MODES.includes(m.mode) && MINUTES.includes(m.minutes) && DIFFICULTIES.includes(m.difficulty) ? { t: 'settings', mode: m.mode, minutes: m.minutes, difficulty: m.difficulty, mixed: m.mixed === true } : null;
    case 'start': return typeof m.again === 'boolean' ? { t: 'start', again: m.again } : null;
    case 'leave': return { t: 'leave' };
    case 'report': return REPORT.every(k => whole(m[k], 0, 1e6)) ? { t: 'report', ...(Object.fromEntries(REPORT.map(k => [k, m[k]])) as unknown as Report) } : null;
    case 'pong': return whole(m.n, 0, 2 ** 31) ? { t: 'pong', n: m.n } : null;
    default: return null;
  }
}

/** How a match that is over came out. The server's and every player's copy of it say the same. */
export function outcome(w: World): Pick<Outcome, 'places' | 'scores' | 'winners'> {
  return { places: w.shoppers.map(s => (s.gone && w.mode !== 'lss' ? 0 : s.place)), scores: w.shoppers.map(s => (w.mode === 'lss' ? s.stat.kos : s.score)), winners: w.ms.winners.slice() };
}

// ---------- codes ----------
/** No vowels, so that a code is never a word, and nothing that is taken for something else when it is read out or copied
 *  down: not 0 1 2 5 6 8, nor I L O S U Y Z. */
export const LETTERS = '3479BCDFGHJKMNPQRTVWX', CODE = 5;
export const newCode = (rnd: () => number) => Array.from({ length: CODE }, () => LETTERS[Math.floor(rnd() * LETTERS.length)]).join('');
/** A code as somebody typed it, or null if it cannot be one. */
export function readCode(s: string): string | null {
  const c = s.toUpperCase().replace(/%20|[\s-]/g, ''); // (a space in a link comes as %20)
  return c.length === CODE && [...c].every(x => LETTERS.includes(x)) ? c : null;
}

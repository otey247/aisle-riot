// Notices take turns. There are five kinds of thing that can be up at the top and bottom of the screen in play: what
// cannot wait (somebody is taking your cart, the floor is closing), the segment card, the other alerts, the coach, and
// what the host is saying. Never more than two of them are up at once, in that order, except that somebody who is being
// spoken to can always read it. Whatever has to wait comes up when there is room, if it is still true by then.
export const MOST = 2;
/** the host's words, or a line of ours in their place, are on the screen (Captions.tick) */
export const notices = { said: false };

export interface Turns { urgent: number; card: boolean; rest: number; coach: boolean }
/** Who gets a turn: how many of the urgent ones and of the others, and whether the card and the coach do. */
export function turns(urgent: number, card: boolean, rest: number, said: boolean, out: Turns): Turns {
  let room = MOST - (said ? 1 : 0);
  out.urgent = Math.min(urgent, room); room -= out.urgent;
  out.card = card && room > 0; if (out.card) room--;
  // (nothing goes past an urgent one that is still waiting)
  out.rest = Math.min(rest, room); room -= out.rest;
  out.coach = room > 0;
  return out;
}

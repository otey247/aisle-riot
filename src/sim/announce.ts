// What the store PA says about people. A line about a contestant has two wordings: the one the store hears, by name,
// and the one that contestant hears, said to them ("You take the Toy Run"). A line about two of them has one for each.
// Both are written out in full, never patched together from halves, because the hosts have recorded them that way.
import type { SimEvent, Shopper } from './state';

export interface Announcement {
  /** as everybody else hears it */
  s: string;
  /** as the contestants it is about hear it, by id */
  you: Record<number, string>;
}

/** words(to): the line as shopper `to` hears it, or as everybody else does when `to` is null. Called once for each
 *  wording, so it must not draw random numbers. */
export function about(who: Shopper[], words: (to: Shopper | null) => string): Announcement {
  const you: Record<number, string> = {};
  for (const s of who) you[s.id] = words(s);
  return { s: words(null), you };
}

/** An announcement as shopper `id` hears it (-1: somebody who is only watching). */
export const heardBy = (e: SimEvent, id: number) => e.you?.[id] ?? e.s ?? '';

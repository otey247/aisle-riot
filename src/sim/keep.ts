// A match, put away and taken out again: all of it that changes while it is played, as plain things that whoever keeps
// them can write down (both kinds of server have a way to that keeps what refers to what: src/server). Taken out, it goes
// on exactly as it would have.
//
// The store itself is not in it. A match with the same options builds the same one, and only what has been done to it
// since is put back. Whoever adds to a World has nothing to do here: what is left out is named, and the rest is kept.
// `npm run keep` plays whole matches that are put away and taken out every few seconds, and holds them against others that
// never were.
import { World, type MatchOpts } from './world';

/** what a match is made of that is the same in every one or follows from its options, belongs to a connection, or is only used within a step */
const LEFT_OUT = ['map', 'nav', 'far', 'rng', 'past', 'slot', 'tmp', 'events', 'rules', 'red'] as const;

/** A match as it is kept. It shares everything with the match it was made from: write it down before the next step. */
export interface KeptMatch { opts: MatchOpts; rest: Record<string, unknown>; rng: number; was: unknown[]; bays: number[][]; walls: { version: number; ped: Uint8Array; cart: Uint8Array } }

export function putAway(w: World): KeptMatch {
  const rest: Record<string, unknown> = { ...w }; for (const k of LEFT_OUT) delete rest[k];
  const { version, dynPed, dynCart } = w.nav;
  return { opts: w.opts, rest, rng: (w.rng as any).s, was: (w as any).past.was, bays: w.map.bays.map(b => b.items), walls: { version, ped: dynPed, cart: dynCart } };
}

/** The match goes on from here. Nobody who plays over a connection is in it yet (World.far). */
export function takeOut(k: KeptMatch): World {
  const w = new World(k.opts);
  Object.assign(w, k.rest); w.events = [];
  (w.rng as any).s = k.rng; (w as any).past.was.push(...k.was);
  w.map.bays.forEach((b, i) => { b.items = k.bays[i]; });
  w.nav.version = k.walls.version; w.nav.dynPed.set(k.walls.ped); w.nav.dynCart.set(k.walls.cart);
  return w;
}

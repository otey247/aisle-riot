// Fights between people who are not in the same place. Everybody who plays over a connection sees the others a moment
// late, and is heard from a moment late. Two things put that right, and both ask the same question: what was on their
// screen when they did it?
//
//   - A blow is thrown at where somebody was on the screen of whoever threw it, up to REWIND steps ago. Only a punch, a
//     swing of foam and a tackle are: what is thrown or driven has to travel, and is aimed ahead of people by whoever
//     does it.
//   - A guard or a dodge counts if it was up before the blow got to the screen of whoever put it up. The match may not
//     have heard of it yet, so a blow that has touched somebody a long way off (`contact`) waits to be told, LATE steps
//     at the most, before anything comes of it.
//
// Nobody is far away in a match on one machine, or is a bot, and then none of this happens.
import type { World } from './world';
import type { Cmd, Shopper } from './state';

/** Steps back that a blow may be thrown at: 300 ms. Somebody whose messages take 150 ms there and back sees the match some
 *  120 ms late, and what they do about it is used 180 ms after that: 75 on the way, and the rest in line here, so that it
 *  can be used evenly. With any less than all of it they lose (tools/duel-check.ts: at 200 ms, about two fights in three) */
export const REWIND = 18;
/** Steps that a blow waits to hear about a guard, 200 ms at the most: what the same player needs for theirs to count as
 *  often as anybody's. Nearly always it hears sooner */
export const LATE = 12;

/** Somebody who plays over a connection, as far as the match has to know. */
export interface Distant {
  /** the last step of the match that was on their screen when they asked for what they are doing now */
  readonly seen: number;
  /** what else they have asked for that has come in, oldest first, and what was on their screen then */
  readonly coming: readonly { readonly c: Cmd; readonly seen: number }[];
}

export interface Spot { x: number; y: number; z: number }
interface Was extends Spot { dodge: boolean }

export const BLOWS = ['jab', 'haymaker', 'charge', 'bat', 'homer', 'noodle', 'tackle'] as const;
export type Blow = typeof BLOWS[number];
/** A blow that has touched somebody and is waiting to hear what they did about it. */
export interface Owed {
  k: Blow; a: number; b: number;
  /** the step it touched them, which way it was going, how far into a run of blows it was, and whether it came from in front */
  tick: number; ux: number; uy: number; step: number; front: boolean;
}
export type Answer = 'none' | 'guard' | 'dodge';

/** Where everybody has been lately. */
export class Past {
  private readonly was: Was[][] = [];
  /** the step is over */
  keep(w: World) {
    const row = this.was[w.tick % (REWIND + 1)] ??= w.shoppers.map(() => ({ x: 0, y: 0, z: 0, dodge: false }));
    for (const s of w.shoppers) { const o = row[s.id]; o.x = s.x; o.y = s.y; o.z = s.z; o.dodge = s.dodgeT > 0; }
  }
  /** the step that somebody is looking at, as far back as counts */
  private from(w: World, a: Shopper) { return Math.max(w.far[a.id]?.seen ?? w.tick, w.tick - REWIND); }
  /** where `t` was on the screen of `a`. (This step is not over: the last that anybody can have seen is the one before) */
  spot(w: World, a: Shopper, t: Shopper): Spot { const n = this.from(w, a); return (n < w.tick ? this.was[n % (REWIND + 1)]?.[t.id] : null) ?? t; }
  /** `t` has been in a dodge since then: whoever swung could not know, but it is a dodge all the same */
  dodged(w: World, a: Shopper, t: Shopper): boolean {
    for (let n = this.from(w, a); n < w.tick; n++) if (this.was[n % (REWIND + 1)]?.[t.id].dodge) return true;
    return false;
  }
}

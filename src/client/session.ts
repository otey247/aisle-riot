// A match being played, and the only thing that moves it on. The shell (main.ts), the picture, the interface, the sound
// and the hosts read the session's World; none of them makes one or steps one. LocalSession is the match this page plays
// by itself. A match played on a server is another kind behind the same interface (net/remote.ts), with a World that is a
// copy of the server's (docs/multiplayer-plan.md), so nothing that reads it has to know which it is.
import { World, type MatchOpts } from '../sim/world';
import { takeOut, type KeptMatch } from '../sim/keep';
import { MAX_ACTIONS, giveCommand } from '../sim/commands';
import { SKILL } from '../sim/bots';
import { TICK } from '../sim/defs';
import type { Cmd, SimEvent, WheelAction } from '../sim/state';
import type { MatchRequest } from './api';

/** Where something is drawn, whatever its place in the match on the screen. */
export interface Led { of: 'shoppers' | 'carts' | 'rides'; id: number; x: number; y: number; z: number; yaw: number }

/** What is done about each step as it goes by. */
export interface Watcher {
  /** the match is about to move: where everything is now is what the picture blends from */
  before?(): void;
  /** the player's controls have been heard: what was pressed since the last time has gone in */
  heard?(): void;
  /** what the player has just done, ahead of the match saying so (net/ahead.ts): seen and heard now, and not again */
  own?(events: SimEvent[]): void;
  /** it has moved, and everybody and everything is where the match has them: what a recording is made of */
  told?(): void;
  /** it has moved, and `w.events` is what happened. True: no further for now, and this step is shown as it stands
   *  (the blow lands, and the picture holds on it). A match that is not `alone` goes on regardless. */
  after?(): boolean | void;
}

export interface Session {
  readonly w: World;
  /** the contestant played from here, or -1: this one is only being watched */
  readonly me: number;
  /** nobody else is in it, so it waits for this player: it can be paused, held on a blow, slowed down and run ahead.
   *  Otherwise it goes by the clock, whatever this screen is doing. */
  readonly alone: boolean;
  /** how far the clock is on its way from the last step to the next, 0..1: what the picture blends by */
  readonly part: number;
  /** who and what is drawn somewhere else than that, because this page is ahead of the news about them */
  readonly led: readonly Led[];
  /** a menu choice (open this box, unfold that kit): they go in with the next steps, in the order they were made */
  choose(a: WheelAction): void;
  /** the contestant the picture is following: what only a player's own screen is told (what they are pointing at, what
   *  they are waiting for) is theirs once this player is out of it */
  follow(id: number): void;
  /** `dt` seconds have gone by, and `cmd` is what the player's controls ask for (null: nobody is at them). Takes the steps
   *  that are due, `most` of them at the most: a page that cannot keep up slows down rather than falling ever further
   *  behind. Returns how many it took. */
  advance(dt: number, cmd: Cmd | null, on: Watcher, most: number): number;
  /** take `n` steps now, whatever the clock says, unless the watcher stops it. Only for a match that is `alone`. */
  run(n: number, on: Watcher): number;
}

const seed = () => (Math.random() * 1e9) | 0;

export class LocalSession implements Session {
  readonly w: World;
  readonly led: readonly Led[] = [];
  private clock = 0; // seconds on from the last step
  private queue: WheelAction[] = [];

  /** alone: false makes it keep time like a match that other people are in (a stand-in for one, for the checks) */
  constructor(of: MatchOpts | World, readonly me: number, readonly alone = true) { this.w = of instanceof World ? of : new World(of); }

  get part() { return this.clock / TICK; }

  choose(a: WheelAction) { this.queue.push(a); }
  follow() { /* everything about everybody is here already */ }

  advance(dt: number, cmd: Cmd | null, on: Watcher, most: number): number {
    this.clock += dt;
    let n = 0;
    while (this.clock >= TICK && (n < most || !this.alone)) {
      if (cmd) { cmd.actions = this.queue.splice(0, MAX_ACTIONS); giveCommand(this.w, this.me, cmd); on.heard?.(); }
      const stop = this.step(on);
      this.clock -= TICK; n++;
      // (all but the whole way to the next step: the picture shows this one, and the wait for the next is short)
      if (stop && this.alone) { this.clock = TICK * 0.98; break; }
    }
    if (n === most && this.alone) this.clock = 0;
    return n;
  }

  run(n: number, on: Watcher): number {
    let k = 0;
    while (k < n) { k++; if (this.step(on)) break; }
    this.clock = 0;
    return k;
  }

  private step(on: Watcher): boolean {
    on.before?.(); this.w.step(); on.told?.();
    return !!on.after?.();
  }
}

/** What is left of a match that was put away in the middle: it goes on from there. */
export const goOn = (k: KeptMatch): Session => new LocalSession(takeOut(k), k.opts.humans[0]);
/** What a player asked for, as a match is made: one of them against bots. */
export function matchOpts({ mode, minutes, difficulty, seat = 0, grudges, floor }: MatchRequest): MatchOpts {
  return { mode, seed: seed(), duration: mode === 'toyrun' ? (minutes || 10) * 60 : 600, shoppers: mode === 'practice' ? 2 : 16, humans: [seat], skill: SKILL[difficulty] ?? 0.62, grudges, ...(floor ? { floor } : {}) };
}
/** The match a player asked for, against bots. */
export const localMatch = (req: MatchRequest, alone = true): Session => new LocalSession(matchOpts(req), req.seat ?? 0, alone);

/** The match behind the title screen: sixteen bots, and nobody playing. It is in the store as it was left. */
export function demoMatch(floor = 0): Session {
  return new LocalSession({ mode: 'toyrun', seed: seed(), duration: 600, shoppers: 16, humans: [], skill: 0.7, skipIntro: true, floor }, -1);
}

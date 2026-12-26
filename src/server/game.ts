// One match as a server runs it: everybody's commands go in, it takes a step, and the messages for every browser that is
// following come out. Nothing here knows who they are to each other (room.ts) or what carries the messages (keeper.ts).
import { giveCommand } from '../sim/commands';
import { World, type MatchOpts } from '../sim/world';
import { takeOut, type KeptMatch } from '../sim/keep';
import { Caster, type Listener } from '../net/cast';
import { Inbox } from '../net/input';

/** Somebody's place at the match: a contestant they play, or only a view of it (me: -1). */
export interface Seat { readonly me: number; readonly to: Listener; inbox: Inbox }

export class Game {
  readonly w: World;
  private readonly cast: Caster; private readonly seats: Seat[] = [];
  /** `run`: its number, to tell what is meant for it from what was meant for the match before (net/frame.ts). A match between
   *  strangers (MatchOpts.cover) tells nobody where everybody is */
  constructor(from: MatchOpts | World, private readonly run = 0) { this.w = from instanceof World ? from : new World(from); this.cast = new Caster(this.w, run, !!this.w.opts.cover); }
  /** the match that was kept, from where it was */
  static again(k: KeptMatch, run: number) { return new Game(takeOut(k), run); }

  /** Somebody has come in. The first message in `to.out` is how things stand, and an update follows every two steps. */
  join(me: number): Seat { const s: Seat = { me, to: this.cast.join(me), inbox: new Inbox(this.run) }; this.seats.push(s); if (me >= 0) this.w.far[me] = s.inbox; return s; }
  leave(s: Seat) { const i = this.seats.indexOf(s); if (i >= 0) this.seats.splice(i, 1); this.cast.leave(s.to); if (s.me >= 0) this.w.far[s.me] = null; }

  /** The next step. True when there are messages to send. */
  step(): boolean {
    for (const { me, to, inbox } of this.seats) {
      const c = me >= 0 ? inbox.next() : null;
      if (c) giveCommand(this.w, me, c);
      to.used = inbox.used; to.watching = inbox.watch;
    }
    this.w.step();
    return this.cast.step();
  }
}

/** The first match a program makes takes half a second longer than the rest (it works out where ramps can go, and keeps
 *  it). Better while nobody is playing. */
export const warm = () => { new World({ mode: 'toyrun', seed: 1, duration: 600, shoppers: 16, humans: [], skill: 0.5 }); };

// A server in the page, for the checks: the match runs behind a line as bad as you like, and this page plays it as it
// would one on the other side of the world. Only the dev build has it (window.__game.netMatch).
import { TICK } from '../../sim/defs';
import type { MatchOpts } from '../../sim/world';
import { Rng } from '../../sim/util';
import { Line, type Weather } from '../../net/wire';
import { Game, type Seat } from '../../server/game';
import type { Cmd } from '../../sim/state';
import type { Watcher } from '../session';
import { RemoteSession } from './remote';

export class PretendSession extends RemoteSession {
  constructor(readonly server: PageServer) { super(server, server.welcome()); }
  advance(dt: number, cmd: Cmd | null, on: Watcher, most: number) { this.server.run(dt); return super.advance(dt, cmd, on, most); }
}

class PageServer {
  readonly game: Game; readonly seat: Seat; readonly up: Line; readonly down: Line;
  private now = 0; private next = TICK;
  constructor(opts: MatchOpts, me: number, how: Weather) {
    const rng = new Rng(opts.seed ^ 0x5e17), rnd = () => rng.next();
    this.game = new Game(opts); this.up = new Line(how, rnd); this.down = new Line(how, rnd);
    this.seat = this.game.join(me);
  }
  run(dt: number) {
    this.now += dt;
    for (; this.next <= this.now; this.next += TICK) {
      for (const m of this.up.arrived(this.next)) this.seat.inbox.hear(m);
      this.game.step(); this.post();
    }
  }
  private post() { for (const m of this.seat.to.out.splice(0)) this.down.send(m, this.next); }
  /** the match does not start without them: the first thing they hear is how it stands */
  welcome(): Uint8Array { this.post(); for (;;) { const [m] = this.down.arrived(this.now += TICK / 4); if (m) { this.next = this.now + TICK; return m; } } }
  send(m: Uint8Array) { this.up.send(m, this.now); }
  receive() { return this.down.arrived(this.now); }
}
export const pretend = (opts: MatchOpts, me: number, how: Weather) => new PretendSession(new PageServer(opts, me, how));

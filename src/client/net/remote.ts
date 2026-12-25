// A match that is being played somewhere else. What the server says has happened is shown a moment after it comes in, a
// step at a time and evenly, so that a message that is late is not seen to be; and what the controls ask for goes the
// other way, a command for every sixtieth of a second, whatever the picture is doing.
import { TICK } from '../../sim/defs';
import { MAX_ACTIONS } from '../../sim/commands';
import type { Cmd, WheelAction } from '../../sim/state';
import { Mirror } from '../../net/mirror';
import { PER_UPDATE } from '../../net/cast';
import { Outbox } from '../../net/input';
import type { Wire } from '../../net/wire';
import type { Session, Watcher } from '../session';

/** how far behind the best a message may be before the picture no longer waits for it, seconds: a line that is worse than
 *  this now and then is seen to stop, rather than everything being seen late */
const WAIT = 0.15;
/** all but the odd message is waited for. A lost one that had to be sent again is not what the line is like, and does not
 *  count: it holds up everything behind it, so they come in a heap, at least this many more than were due */
const MOST = 0.98, PILE = 2;
/** how many messages back the line is judged by (ten seconds of them), and how often, seconds */
const BACK = 300, LOOK = 0.5;
/** this much further behind than it need be, seconds, and the picture hurries */
const HEAP = 0.2;

export class RemoteSession implements Session {
  readonly alone = false;
  readonly mirror: Mirror; private readonly outbox = new Outbox();
  private readonly queue: WheelAction[] = [];
  private clock = 0; private beat = 0; private watching = -1;
  // when each message came in against the step it is about: how long things take to get here, by this page's own clock
  private now = 0; private readonly late: number[] = []; private heard: number; private looked = 0; private behind = 0; private stuck = false;
  /** for the checks: times the picture has had to wait for the server */
  waits = 0;

  /** `welcome` is the first message that came in on the wire. */
  constructor(private readonly wire: Wire, welcome: Uint8Array) { this.mirror = new Mirror(welcome); this.heard = this.mirror.sheet.tick; }
  get w() { return this.mirror.w; }
  get me() { return this.mirror.me; }
  get part() { return Math.min(1, this.clock / TICK); }

  choose(a: WheelAction) { this.queue.push(a); }
  follow(id: number) { this.watching = id; }

  advance(dt: number, cmd: Cmd | null, on: Watcher, _most: number): number {
    this.now += dt; this.beat += dt;
    const got = this.wire.receive(), pile = got.length >= PILE + 1 + dt / (TICK * PER_UPDATE);
    for (const m of got) { this.mirror.hear(m); this.heard += PER_UPDATE; if (!pile) this.late.push(this.now - this.heard * TICK); }
    for (; this.beat >= TICK; this.beat -= TICK) {
      if (cmd) cmd.actions = this.queue.splice(0, MAX_ACTIONS);
      const m = this.outbox.add(cmd, { seen: this.mirror.sheet.tick, watch: this.watching });
      if (m) this.wire.send(m);
    }
    this.clock += dt * this.pace();
    let n = 0;
    while (this.clock >= TICK) {
      if (!this.mirror.waiting) { this.clock = TICK; if (!this.stuck) this.waits++; this.stuck = true; break; }
      this.stuck = false;
      on.before?.(); this.mirror.step(); on.after?.();
      this.clock -= TICK; n++;
    }
    return n;
  }
  run() { return 0; }

  /** How fast to show it: a few in a hundred faster or slower than life, which nobody can see, so as to be as close behind
   *  the match as the line allows without stopping short. */
  private pace(): number {
    if (this.late.length && this.now - this.looked >= LOOK) {
      this.looked = this.now; this.late.splice(0, this.late.length - BACK);
      const by = this.late.slice().sort((a, b) => a - b);
      this.behind = by[0] + Math.min(WAIT, by[Math.floor((by.length - 1) * MOST)] - by[0]) + TICK * PER_UPDATE;
    }
    const over = this.late.length ? this.now - (this.mirror.sheet.tick - 1 + this.part) * TICK - this.behind : 0;
    return over > HEAP ? 3 : 1 + Math.max(-0.06, Math.min(0.1, over * 0.6));
  }
}

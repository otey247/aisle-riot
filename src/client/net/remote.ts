// A match that is being played somewhere else. What the server says has happened is shown a moment after it comes in, a
// step at a time and evenly, so that a message that is late is not seen to be; and what the controls ask for goes the
// other way, a command for every sixtieth of a second, whatever the picture is doing. This player's own contestant does
// not wait for the news: ahead.ts.
import { frontal } from '../../sim/shopper';
import { TICK } from '../../sim/defs';
import { MAX_ACTIONS } from '../../sim/commands';
import type { Cmd, WheelAction } from '../../sim/state';
import { Mirror } from '../../net/mirror';
import { PER_UPDATE } from '../../net/cast';
import { Outbox, rounded } from '../../net/input';
import { BadMessage } from '../../net/bits';
import type { Report } from '../../net/talk';
import type { Wire } from '../../net/wire';
import type { Led, Session, Watcher } from '../session';
import { Ahead } from './ahead';
import { Felt } from './felt';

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
/** and this much further, and it goes straight to what is happening now: a page that nobody was looking at is not drawn,
 *  and the match does not wait for it */
const SKIP = 1.5;

export class RemoteSession implements Session {
  readonly alone = false;
  readonly mirror: Mirror; private readonly outbox: Outbox;
  private readonly queue: WheelAction[] = [];
  private clock = 0; private beat = 0; private watching = -1;
  // when each message came in against the step it is about: how long things take to get here, by this page's own clock
  private now = 0; private readonly late: number[] = []; private heard: number; private looked = 0; private behind = 0; private stuck = false;
  /** for the checks: times the picture has had to wait for the server */
  waits = 0; private skips = 0; private frames = 0;
  /** the two ends no longer agree, and this is as far as it goes (Wire.broken) */
  private broken = false;
  /** this player's own contestant, ahead of the news. Without it (they are only watching) everybody is shown as the match
   *  has them */
  ahead: Ahead | null; led: readonly Led[] = [];
  private readonly felt: Felt;

  /** `welcome` is the first message that came in on the wire. */
  constructor(private readonly wire: Wire, welcome: Uint8Array) { this.mirror = new Mirror(welcome); this.felt = new Felt(this.mirror.me); this.outbox = new Outbox(this.mirror.run); this.heard = this.mirror.sheet.tick; this.ahead = this.me >= 0 ? new Ahead(this.w, this.me) : null; }
  get w() { return this.mirror.w; }
  get me() { return this.mirror.me; }
  get part() { return Math.min(1, this.clock / TICK); }

  choose(a: WheelAction) { this.queue.push(a); }
  follow(id: number) { this.watching = id; }

  advance(dt: number, cmd: Cmd | null, on: Watcher, _most: number): number {
    this.now += dt; this.beat += dt; this.frames++;
    const got = this.wire.receive(), pile = got.length >= PILE + 1 + dt / (TICK * PER_UPDATE);
    for (const m of got) { this.mirror.hear(m); this.heard += PER_UPDATE; if (!pile) this.late.push(this.now - this.heard * TICK); }
    for (; this.beat >= TICK; this.beat -= TICK) {
      if (cmd) cmd.actions = this.queue.splice(0, MAX_ACTIONS);
      const m = this.outbox.add(cmd, { seen: this.mirror.sheet.tick, watch: this.watching });
      if (m) this.wire.send(m);
      if (!cmd) continue;
      on.heard?.();
      const own = this.ahead?.ask(this.outbox.made, rounded(cmd), this.part);
      if (!own?.length) continue;
      for (const e of own) if (e.type === 'contact') { this.felt.land(e, this.w.tick); this.felt.blows++; }
      on.own?.(own);
    }
    let over = this.over();
    // (a page that draws a few frames a second gets everything in heaps, which say nothing about the line: there it is how
    // much has not been shown yet that tells how far behind it is)
    const unseen = this.mirror.waiting * TICK - WAIT; if (unseen > SKIP) over = Math.max(over, unseen);
    if (over > SKIP) { this.skips++; this.skip(over); over = 0; } // (and there is nothing left to hurry for)
    // a few in a hundred faster or slower than life, which nobody can see, so as to be as close behind the match as the
    // line allows without stopping short
    this.clock += dt * (over > HEAP ? 3 : 1 + Math.max(-0.06, Math.min(0.1, over * 0.6)));
    let n = 0;
    while (this.clock >= TICK) {
      if (this.broken || !this.mirror.waiting) { this.clock = TICK; if (!this.stuck) this.waits++; this.stuck = true; break; }
      this.stuck = false;
      on.before?.(); if (!this.show(on.told)) break; on.after?.();
      this.clock -= TICK; n++;
    }
    this.led = this.ahead?.led(this.beat / TICK, this.part, dt) ?? [];
    return n;
  }
  run() { return 0; }
  /** how it has gone on this page */
  get report(): Report { const n = (x: number) => Math.round(Math.max(0, x)); return { fps: n(this.frames / Math.max(1, this.now)), stops: this.waits, skips: this.skips, jumps: this.ahead?.jumps ?? 0, far: n((this.ahead?.far ?? 0) * 100), blows: this.felt.blows, empty: this.felt.empty }; }

  /** The next step: as the match has it, and then with this player's own contestant where the controls have got them to. */
  private show(told?: () => void): boolean {
    try { if (!this.mirror.step(this.ahead?.ahead)) return false; } catch (e) { if (!(e instanceof BadMessage)) throw e; this.broken = true; this.wire.broken?.(e); return false; }
    told?.();
    const { w, me, ahead } = this;
    // (somebody who is in a dodge on this screen, or has a guard up, has not been hit on it. That they were in time is what the match is waiting to hear)
    if (ahead?.ahead) { const s = ahead.s; w.events = w.events.filter(e => e.type !== 'contact' || e.b !== me || !(s.dodgeT > 0 || (s.brace && frontal(s, e.x!, e.y!, s.yaw)))); }
    if (ahead) w.events = ahead.hear(this.mirror.used, this.beat / TICK);
    w.events = this.felt.read(w.events, w.tick);
    return true;
  }
  /** Go through what there is to catch up with without showing it: nobody saw it, and it is over. */
  private skip(over: number) { for (let n = Math.min(this.mirror.waiting - PER_UPDATE, Math.floor(over / TICK)); n > 0 && this.show(); n--); }

  /** How much further behind the match it is than it need be, seconds. */
  private over(): number {
    if (this.late.length && this.now - this.looked >= LOOK) {
      this.looked = this.now; this.late.splice(0, this.late.length - BACK);
      const by = this.late.slice().sort((a, b) => a - b);
      this.behind = by[0] + Math.min(WAIT, by[Math.floor((by.length - 1) * MOST)] - by[0]) + TICK * PER_UPDATE;
    }
    return this.late.length ? this.now - (this.mirror.sheet.tick - 1 + this.part) * TICK - this.behind : 0;
  }
}

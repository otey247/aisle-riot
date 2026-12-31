// The browser's end: a match of its own that nobody steps, made to say what the server's messages say. Everything that
// draws, sounds or explains a match reads this one as it would any other.
import { TICK, type Mode } from '../sim/defs';
import { World } from '../sim/world';
import { BadMessage, Memory, PLAIN, Reader, plain } from './bits';
import { UPDATE, WELCOME, type Welcome } from './frame';
import { PER_UPDATE } from './cast';
import { OWN_SIZE, OwnSheet, PUBLIC_SIZE, Sheet, ownShow, ownStep, show, step } from './sheet';
import { STEP } from './table';

export class Mirror {
  readonly w: World;
  /** the contestant played from here, or -1 */
  readonly me: number;
  /** which match it is (frame.ts) */
  readonly run: number;
  readonly sheet: Sheet; readonly own = new OwnSheet();
  private readonly all = new Reader(new Memory(PUBLIC_SIZE)); private readonly mine = new Reader(new Memory(OWN_SIZE));
  private readonly queue: Uint8Array[] = [];
  private left = 0; // steps still to be read out of the message that is open

  constructor(message: Uint8Array) {
    if ((message[0] & 3) !== WELCOME) throw new BadMessage('not a welcome');
    const b = new Reader(new Memory(PUBLIC_SIZE + PLAIN)).open(message.subarray(1)), hello = plain(b, PUBLIC_SIZE, null) as unknown as Welcome;
    const { mode, seed, duration, shoppers, names, rules, floor } = hello;
    // (nobody in it is a bot from here: whoever they are, somebody else is doing their thinking)
    const w = this.w = new World({ mode: mode as Mode, seed, duration, shoppers, names, humans: names.map((_, i) => i), skill: 0, rules, floor });
    this.me = hello.me; this.run = hello.run;
    const sh = this.sheet = new Sheet({ shoppers, rides: w.rides.length, stands: w.stands.length }, w.map.startStock);
    sh.tick = hello.tick; sh.now = hello.now;
    step(b, sh, null, true);
    // (added up the way the match did, so that the two clocks agree to the last place)
    w.time = 0; for (let n = sh.now / STEP - (sh.live ? 1 : 0); n > 0; n--) w.time += TICK;
    w.drops = []; show(sh, w); w.events = [];
  }

  /** An update has come in. */
  hear(message: Uint8Array) { this.queue.push(message); }
  /** steps that have come in and not been shown */
  get waiting() { return this.queue.length * PER_UPDATE + this.left; }
  /** the last command of ours that the match had used by the step that is showing */
  get used() { return this.own.used; }

  /** Show the next step, if it has come in. `all`: somebody has been writing over what this player alone is told. */
  step(all = false): boolean {
    if (!this.left) {
      const m = this.queue.shift();
      if (!m) return false;
      if ((m[0] & 3) !== UPDATE) throw new BadMessage('not an update');
      if (m[0] >> 4 !== ((this.sheet.tick + 1) & 15)) throw new BadMessage('an update has gone missing');
      if (m[0] & 4) { this.sheet.forget(); this.all.mem.forget(); }
      const long = m[1] & 128, n = long ? (m[1] & 127) | (m[2] << 7) : m[1], at = long ? 3 : 2;
      this.all.open(m.subarray(at, at + n)); this.mine.open(m.subarray(at + n));
      this.left = PER_UPDATE;
    }
    this.left--;
    step(this.all, this.sheet, null); show(this.sheet, this.w);
    ownStep(this.mine, this.own, this.sheet, null); ownShow(this.own, this.w, this.me, all);
    return true;
  }
}

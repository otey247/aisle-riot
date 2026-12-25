// Out of a Last Shopper Standing early: the rest of the episode can be run ahead to the buzzer instead of watched.
// main.ts feeds this the interact button on every frame the player is out, and runs the same sim ahead while `on`
// (every result is the same either way); the HUD's spectate pill reads it to say what the button does.
//  · only a press made after the knockout arms it: interact is the long-hold verb (sweep, retag, build), and a
//    hold carried through the knockout must not start a skip by itself,
//  · nor one made in the first SKIP_GRACE seconds: the blow that knocks the player out also breaks their sweep,
//    and the reflex is to press and hold again before ELIMINATED has been read (the pill offers the skip after it),
//  · held for SKIP_ARM seconds it starts; with HOLDS LATCH (settings.holdToggle) one press starts the same
//    countdown and a second press inside it cancels,
//  · a press while it runs stops it where it is,
//  · it is paced: whatever is left of the episode takes about SKIP_RUN seconds, long enough to watch the floor
//    empty on the pill's count and to press STOP (flat out it was over in a second or two).
export const SKIP_ARM = 0.8;
export const SKIP_GRACE = 1.5;
export const SKIP_RUN = 3.5;
/**
 * While it runs the picture is a time-lapse of the centre court from one fixed wide shot: a new frame every
 * SKIP_FRAME seconds (about two a second), dimmed under the pill. Followed and drawn every frame it was a different
 * place sixty times a second: a full-screen strobe. With Reduce Motion on the wide shot holds as one still until
 * the buzzer.
 */
export const SKIP_FRAME = 0.45;
/** the slowest it runs, times real time (a knockout in the last minute still visibly runs ahead) */
const SKIP_MIN_RATE = 24;

export class SkipAhead {
  /** running the episode ahead to the buzzer */
  on = false;
  /** seconds into the arming hold (or the latched countdown), or -1 while not armed */
  t = -1;
  /** the last update was in latch mode (HOLDS LATCH) */
  latch = false;
  /** seconds the player has been out, up to SKIP_GRACE (update runs only while they are) */
  private out = 0;
  /** this run's pace, times real time (0: not picked yet), and the fraction of a sim step carried over */
  private rate = 0; private owed = 0; private can = true;
  /** past the grace: a press now arms the skip, and the pill says so */
  get ready() { return this.out >= SKIP_GRACE; }
  /** can: the match may be run ahead at all (nobody else is in it: Session.alone) */
  reset(can = true) { this.can = can; this.on = false; this.t = -1; this.out = 0; this.rate = 0; this.owed = 0; }
  /**
   * Sim steps to run this frame while `on`: `left` is the most sim seconds the episode can still take and `tick`
   * the sim step. The pace is picked when the run starts, so it holds steady to the buzzer.
   */
  steps(dt: number, left: number, tick: number): number {
    if (!this.rate) this.rate = Math.max(SKIP_MIN_RATE, left / SKIP_RUN);
    this.owed += dt * this.rate / tick;
    const n = Math.floor(this.owed);
    this.owed -= n;
    return n;
  }
  update(dt: number, pressed: boolean, down: boolean, latch: boolean) {
    if (!this.can) return;
    this.latch = latch;
    if (this.on) { if (pressed) { this.on = false; this.rate = 0; this.owed = 0; } return; }
    if (this.out < SKIP_GRACE) { this.out += dt; return; }
    if (this.t < 0) { if (pressed) this.t = 0; return; }
    // armed: letting go (hold) or a second press (latch) calls it off
    if (latch ? pressed : !down) { this.t = -1; return; }
    this.t += dt;
    if (this.t >= SKIP_ARM) { this.on = true; this.t = -1; }
  }
}
export const skipAhead = new SkipAhead();

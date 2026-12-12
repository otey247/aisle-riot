// Out of a Last Shopper Standing early: the rest of the episode can be run ahead to the buzzer instead of watched.
// main.ts feeds this the interact button on every frame the player is out, and runs the same sim ahead while `on`
// (every result is the same either way); the HUD's spectate pill reads it to say what the button does.
//  · only a press made after the knockout arms it: interact is the long-hold verb (sweep, retag, build), and a
//    hold carried through the knockout must not start a skip by itself,
//  · nor one made in the first SKIP_GRACE seconds: the blow that knocks the player out also breaks their sweep,
//    and the reflex is to press and hold again before ELIMINATED has been read (the pill offers the skip after it),
//  · held for SKIP_ARM seconds it starts; with HOLDS LATCH (settings.holdToggle) one press starts the same
//    countdown and a second press inside it cancels,
//  · a press while it runs stops it where it is.
export const SKIP_ARM = 0.8;
export const SKIP_GRACE = 1.5;

export class SkipAhead {
  /** running the episode ahead to the buzzer */
  on = false;
  /** seconds into the arming hold (or the latched countdown), or -1 while not armed */
  t = -1;
  /** the last update was in latch mode (HOLDS LATCH) */
  latch = false;
  /** seconds the player has been out, up to SKIP_GRACE (update runs only while they are) */
  private out = 0;
  /** past the grace: a press now arms the skip, and the pill says so */
  get ready() { return this.out >= SKIP_GRACE; }
  reset() { this.on = false; this.t = -1; this.out = 0; }
  update(dt: number, pressed: boolean, down: boolean, latch: boolean) {
    this.latch = latch;
    if (this.on) { if (pressed) this.on = false; return; }
    if (this.out < SKIP_GRACE) { this.out += dt; return; }
    if (this.t < 0) { if (pressed) this.t = 0; return; }
    // armed: letting go (hold) or a second press (latch) calls it off
    if (latch ? pressed : !down) { this.t = -1; return; }
    this.t += dt;
    if (this.t >= SKIP_ARM) { this.on = true; this.t = -1; }
  }
}
export const skipAhead = new SkipAhead();

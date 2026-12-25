// What carries messages between a browser and the server, whatever it is made of: everything sent arrives, in the order
// it was sent, some time later. A WebSocket keeps that promise (step 4 of docs/multiplayer-plan.md). Line is one that
// never leaves the page, with the faults of a real one.
export interface Wire {
  send(m: Uint8Array): void;
  /** what has come in since it was last asked */
  receive(): Uint8Array[];
  /** something came in that makes no sense: the two ends no longer agree, and nothing after it can be read */
  broken?(e: Error): void;
}

/** How bad the line is, all in seconds: the time a message takes, how much more it may take, and the share that are lost.
 *  A lost one is sent again when it is missed, and everything sent after it waits for it. */
export interface Weather { delay: number; jitter: number; loss: number }

/** One direction of a line. `rnd` makes it the same line every time. */
export class Line<M extends Uint8Array | string = Uint8Array> {
  private readonly under: { at: number; m: M }[] = []; private last = 0;
  bytes = 0; messages = 0; lost = 0;
  constructor(readonly how: Weather, private readonly rnd: () => number) {}
  send(m: M, now: number) {
    const { delay, jitter, loss } = this.how;
    let at = now + delay + jitter * this.rnd() ** 2;
    // (it is missed a round trip after it should have been answered, and longer each time)
    for (let wait = Math.max(0.2, delay * 3); this.rnd() < loss; wait *= 2) { at += wait; this.lost++; }
    this.last = Math.max(this.last, at);
    this.under.push({ at: this.last, m }); this.bytes += m.length; this.messages++;
  }
  /** still on their way */
  get waiting() { return this.under.length; }
  arrived(now: number): M[] {
    let n = 0; while (n < this.under.length && this.under[n].at <= now) n++;
    return this.under.splice(0, n).map(u => u.m);
  }
}

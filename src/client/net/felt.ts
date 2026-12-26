// A blow is seen and heard to land before it is known what came of it: at once by whoever threw it (ahead.ts), and by
// everybody else while the match waits to hear whether there was a guard up (sim/distance.ts). That is a `contact`. What
// the match says next about the two of them is marked as felt, so that nothing flashes, smacks or shakes a second time.
import type { SimEvent } from '../../sim/state';

/** steps for the match to have said what came of it: a round trip, the line at the server, and the wait */
const LONG = 60;

/** who hit whom, for everything that can come of a blow */
function pair(e: SimEvent): [number, number] | null {
  switch (e.type) {
    case 'hurt': case 'ko': case 'jabHit': case 'chargeHit': case 'batHit': case 'noodleHit': case 'tackleHit': case 'braceBlock': case 'guardBreak': return [e.a ?? -1, e.b ?? -1];
    case 'knockdown': case 'evade': return [e.b ?? -1, e.a ?? -1];
    default: return null;
  }
}

export class Felt {
  constructor(private readonly me = -1) {}
  private landed: { a: number; b: number; till: number; over: boolean }[] = [];
  /** for the record: blows of this player's own that were shown to land, and those that nothing came of */
  blows = 0; empty = 0;
  /** it has been shown to land */
  land(e: SimEvent, tick: number) { this.landed.push({ a: e.a!, b: e.b!, till: tick + LONG, over: false }); }
  /** What happened in a step, with what came of a blow that has been shown already marked as such. (Copies of those: the
   *  recording of the match has them as they were told) */
  read(events: SimEvent[], tick: number): SimEvent[] {
    if (!this.landed.length && !events.some(e => e.type === 'contact')) return events;
    const out = events.map(e => {
      if (e.type === 'contact') { this.land(e, tick); return e; }
      const p = pair(e), l = p && this.landed.find(l => l.a === p[0] && l.b === p[1]);
      if (!l) return e;
      l.over = true; return { ...e, felt: true as const };
    });
    // (one blow, one answer: all of it comes in the same step)
    this.landed = this.landed.filter(l => { if (!l.over && l.till <= tick && l.a === this.me) this.empty++; return !l.over && l.till > tick; });
    return out;
  }
}

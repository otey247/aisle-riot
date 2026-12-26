// How a match went, in one line, for whoever looks after the server and whoever tunes the fights: was it on time, how far
// away were people, what did they see go wrong. There is nothing in it about who they were: no names, no codes, no
// addresses, not even which contestant.
import type { World } from '../sim/world';
import type { Report, Settings } from '../net/talk';

/** no update should be this late, milliseconds */
const LATE = 100;

/** One match, as it is written down when it is over. */
export interface Note {
  /** which kind of match, how long it went on for, seconds, how many people played it, and whether it got to its end */
  mode: Settings['mode']; bots: number; secs: number; people: number; whole: boolean;
  /** updates sent, how many of them more than a tenth of a second after the one before, the longest gap, and how much time
   *  was let go of because the server could not keep up, all in milliseconds */
  updates: number; late: number; gap: number; lost: number;
  /** connections that went in the middle of it, how many of those came back in time, and times the server did */
  drops: number; back: number; restarts: number;
  /** it was between strangers, and how many of them came in late, and how many a bot took over from because they were not there */
  anybody: boolean; joined: number; dozed: number;
  /** what each page said of it, by the round trip it had */
  pages: (Report & { trip: number })[];
}

export class Tally {
  updates = 0; late = 0; gap = 0; lost = 0; drops = 0; back = 0; restarts = 0; joined = 0; dozed = 0;
  /** (by whom they come from, so that each is counted once: only until the match is over) */
  pages: Record<number, Report & { trip: number }> = {};
  private at = 0;
  constructor(public people = 0, public anybody = false) {}
  /** The server has been away. (How long for is no fault of its timing) */
  static again(t: Tally) { return Object.assign(new Tally(), t, { at: 0, restarts: t.restarts + 1 }); }
  /** an update has gone out */
  update(now: number) { if (this.at) { const g = now - this.at; this.gap = Math.max(this.gap, g); if (g > LATE) this.late++; } this.at = now; this.updates++; }
  page(id: number, r: Report, trip: number) { const { fps, stops, skips, jumps, far, blows, empty } = r; this.pages[id] = { trip: Math.round(trip), fps, stops, skips, jumps, far, blows, empty }; }
  note({ mode, difficulty }: Settings, w: World): Note {
    const { updates, late, gap, lost, drops, back, restarts, people, anybody, joined, dozed } = this;
    return { mode, bots: difficulty, secs: Math.round(w.time), people, whole: w.ms.phase === 'ended', updates, late, gap: Math.round(gap), lost: Math.round(lost), drops, back, restarts, anybody, joined, dozed, pages: Object.values(this.pages).sort((a, b) => a.trip - b.trip) };
  }
}

// Where somebody is sent who only wants to play. Rooms for anybody (room.ts) say here how many more they can take, and
// whoever presses play is given the code of one, or a new one is opened for them. Like a room, this knows nothing of what
// it runs on: a server of one's own has one of these (node.ts), and on Cloudflare there is one to a region (cloudflare.ts).
import type { Settings, Wish } from '../net/talk';

/** What there is in one room for somebody who comes along. */
export interface Vacancy {
  mode: Settings['mode']; people: number; /** how many more may come */ places: number;
  /** they are in line at the doors. (Otherwise the match is on, and there are contestants to be taken over from bots) */ waiting: boolean;
  /** how long this goes on being so if nothing happens, milliseconds */ lasts: number;
}
/** what is known of a room: that, until when, and who has been sent there and has yet to arrive */
interface Known extends Vacancy { till: number; heard: number; sent: number[] }

/** Somebody who has been sent to a room is there within this, or is not coming, milliseconds */
const ARRIVES = 8000;
/** getting there takes about this long, and a room that has gone in by then is no use to them */
const TRAVEL = 1500;
/** Rooms say how they are at least this often, and one that has said nothing for the second is not there any more. (Its
 *  machine went, and took it along) */
export const SAYS = 30_000, FORGOTTEN = 90_000;

export class Lobby {
  private readonly rooms: Map<string, Known>;
  /** `kept`: what an earlier one knew */
  constructor(kept: [string, Known][] = []) { this.rooms = new Map(kept); }
  keep(): [string, Known][] { return [...this.rooms]; }

  /** A room says how it is. (null: it is closed, or has stopped taking people) */
  tell(code: string, v: Vacancy | null, now: number) {
    const was = this.rooms.get(code); if (!v) { this.rooms.delete(code); return; }
    // (as many as have come in are not on their way any more)
    const sent = (was?.sent ?? []).slice(Math.max(0, v.people - (was?.people ?? 0))); this.rooms.set(code, { ...v, till: now + v.lasts, heard: now, sent });
  }

  /** The best room for them there is, which now expects them. Null: there is none, and one should be opened. */
  find({ mode, avoid }: Wish, now: number): string | null {
    let best: string | null = null, most = -Infinity;
    for (const [code, r] of this.rooms) {
      if (now - r.heard > FORGOTTEN) { this.rooms.delete(code); continue; }
      r.sent = r.sent.filter(at => now - at < ARRIVES);
      if ((mode && r.mode !== mode) || avoid.includes(code) || r.places - r.sent.length <= 0 || r.till - now < TRAVEL) continue;
      // a line-up first, and the fullest; then a match that is on, if there is anybody in it
      const people = r.people + r.sent.length, good = r.waiting ? 100 + people : people; if (!people && !r.waiting) continue;
      if (good > most) { most = good; best = code; }
    }
    if (best) this.rooms.get(best)!.sent.push(now);
    return best;
  }
  /** One has been opened for somebody, who is on their way. */
  opened(code: string, mode: Settings['mode'], now: number) { this.rooms.set(code, { mode, people: 0, places: 16, waiting: true, lasts: SAYS, till: now + SAYS, heard: now, sent: [now] }); }
  get size() { return this.rooms.size; }
}

/** Which lobby somebody goes to, and where a room would be near them, as Cloudflare calls both. There are fewer lobbies than
 *  places to run a room: people have to find each other, and across one of these a message takes a tenth of a second */
export function regionOf(continent: unknown, longitude: unknown): { region: string; hint: string } {
  const x = Number(longitude) || 0;
  switch (continent) {
    case 'NA': return { region: 'na', hint: x < -100 ? 'wnam' : 'enam' };
    case 'SA': return { region: 'sa', hint: 'sam' };
    case 'AF': return { region: 'eu', hint: 'afr' };
    case 'AS': return x && x < 63 ? { region: 'eu', hint: 'me' } : { region: 'ap', hint: 'apac' };
    case 'OC': return { region: 'oc', hint: 'oc' };
    default: return { region: 'eu', hint: x > 15 ? 'eeur' : 'weur' };
  }
}

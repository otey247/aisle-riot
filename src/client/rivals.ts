// Who remembers what: an account with each contestant of carts, boxes, falls and knockouts, both ways, that lasts from
// one show to the next. Whoever has the largest one is the player's rival, and stays that until it is settled: by
// finishing above them in a show in which the player also put them on the floor. Plain logic, no screen in it, and it
// stays on this device. (Online nobody remembers anything: the others are people.)
import { CONTESTANTS } from '../sim/defs';
import type { Grudge } from '../sim/world';
import type { SimEvent } from '../sim/state';

/** what somebody did to somebody else */
export interface Deeds { carts: number; boxes: number; downs: number; kos: number }
type Deed = keyof Deeds;
const WORTH: Deeds = { carts: 3, kos: 3, downs: 1, boxes: 0.5 };
const none = (): Deeds => ({ carts: 0, boxes: 0, downs: 0, kos: 0 });
export interface Between { did: Deeds; got: Deeds }

/** What went on between the player and everybody else in one show. (Kept with it, if it is put away in the middle.) */
export class Ledger {
  by: Record<number, Between> = {};
  constructor(readonly me: number, by?: Record<number, Between>) { if (by) this.by = by; }
  private add(a: number, b: number, k: Deed) {
    const { me } = this, o = a === me ? b : b === me ? a : -1;
    if (o < 0 || o === me) return;
    const t = this.by[o] ??= { did: none(), got: none() };
    (a === me ? t.did : t.got)[k]++;
  }
  note(ev: SimEvent) {
    switch (ev.type) {
      case 'retagDone': if (+ev.k! >= 0) this.add(ev.a!, +ev.k!, 'carts'); break;
      case 'snatch': case 'binTake': if (+ev.k! >= 0) this.add(ev.a!, +ev.k!, 'boxes'); break;
      case 'knockdown': if (ev.b! >= 0) this.add(ev.b!, ev.a!, 'downs'); break;
      case 'ko': if (ev.a! >= 0) this.add(ev.a!, ev.b!, 'kos'); break;
    }
  }
  /** the player had them on the floor */
  floored(id: number) { const t = this.by[id]; return !!t && t.did.downs + t.did.kos > 0; }
}

/** the one thing to bring up again: what, how often, whose doing, and when ('in episode 2'; '' is last time) */
export interface Grievance { k: Deed; n: number; mine: boolean; when: string }
export interface Memory {
  version: 1;
  all: Record<number, { size: number; over: Grievance }>;
  rival: number; // -1: nobody yet
  settled: number[]; // whoever it has been settled with, the last of them at the end: their hats are the player's
  paper: number; // whoever that was in the last episode, and comes to the next one in a paper crown; -1: nobody
}
export const freshMemory = (): Memory => ({ version: 1, all: {}, rival: -1, settled: [], paper: -1 });

const FADE = 0.6; // of what is on an account, this much is still there a show later
const ENOUGH = 3; // less than one cart or one knockout is nothing to be anybody's rival about

function largest(m: Memory, except: number[]): number {
  let best = -1, bs = 0;
  for (const [k, a] of Object.entries(m.all)) {
    const id = +k; if (except.includes(id)) continue;
    // (somebody it was settled with once has to have more of a reason than the next one)
    const v = a.size * (m.settled.includes(id) ? 0.5 : 1);
    if (v >= ENOUGH && v > bs) { bs = v; best = id; }
  }
  return best;
}

/** What a show did to the accounts. */
export interface Settling { rival: number; settled: boolean; next: number; over: Grievance | null }

/** The show is over: everything in it goes on the accounts. `above`: the player finished above this contestant. counts:
 *  it can be settled in this one (only a season gives away hats, so quick play does not use a rival up). */
export function remember(m: Memory, l: Ledger, when: string, above: (id: number) => boolean, counts = true): Settling {
  const was = m.rival, settled = counts && was >= 0 && l.floored(was) && above(was);
  for (const k of Object.keys(m.all)) { const a = m.all[+k]; a.size *= FADE; if (a.size < 0.5) delete m.all[+k]; }
  for (const [k, t] of Object.entries(l.by)) {
    let size = 0, top: Grievance | null = null, ts = 0;
    for (const mine of [true, false]) for (const d of Object.keys(WORTH) as Deed[]) {
      const n = (mine ? t.did : t.got)[d], v = n * WORTH[d]; size += v;
      if (v > ts) { ts = v; top = { k: d, n, mine, when }; }
    }
    if (!top) continue;
    const a = m.all[+k];
    // (an old story is told until there is one at least as good)
    m.all[+k] = { size: (a?.size ?? 0) + size, over: a && a.size > size * 2 ? a.over : top };
  }
  if (settled) { delete m.all[was]; m.settled = [...m.settled.filter(i => i !== was), was]; m.rival = -1; }
  if (counts) m.paper = settled ? was : -1;
  if (m.rival < 0) m.rival = largest(m, settled ? [was] : []);
  return { rival: was, settled, next: m.rival, over: m.all[m.rival]?.over ?? null };
}

/** What they come into the next show with: the rival's does not cool down, and two others' does. */
export function grudges(m: Memory, me: number): Grudge[] {
  const out: Grudge[] = [];
  if (m.rival < 0 || m.rival === me) return out;
  out.push({ a: m.rival, b: me, heat: 10, keep: true });
  const two = largest(m, [m.rival]), three = two < 0 ? -1 : largest(m, [m.rival, two]);
  for (const id of [two, three]) if (id >= 0 && id !== me) out.push({ a: id, b: me, heat: 5 });
  return out;
}

/** a new season: what happened in the last one is a while ago */
export function lastSeason(m: Memory) { for (const a of Object.values(m.all)) if (a.over.when) a.over.when = 'last season'; }

const times = (n: number) => (n === 1 ? '' : n === 2 ? ' twice' : ` ${n} times`);
/** "You took their cart twice in episode 2." */
export function say(o: Grievance): string {
  const { k, n, mine } = o, who = mine ? 'You' : 'They', whom = mine ? 'them' : 'you', whose = mine ? 'their' : 'your';
  const did = k === 'carts' ? `${who} took ${whose} cart${times(n)}` : k === 'kos' ? `${who} knocked ${whom} out${times(n)}` : k === 'downs' ? `${who} put ${whom} on the floor${times(n)}`
    : `${who} helped ${mine ? 'yourself' : 'themselves'} to ${n === 1 ? 'one' : n} of ${whose} boxes`;
  return `${did}${o.when ? ' ' + o.when : ' last time'}.`;
}
export const nameOf = (id: number) => CONTESTANTS[id].name;

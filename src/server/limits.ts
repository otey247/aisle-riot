// How much one address may ask for. Two things are worth asking for too often: rooms, which cost the server its time, and
// codes, because whoever tries enough of them walks in on somebody. A room is open to whoever has its code, so the codes
// have to be more trouble to guess than they are worth.
//
// Whoever has a place in a room is let back in whatever others at the same address have been up to (Room.enter).

/** So many at once, and one more every so often. */
export interface Limit { readonly most: number; readonly every: number }
/** rooms opened, and codes tried that nobody has. (An evening's worth of each, and a slip of the finger or two) */
export const OPENING: Limit = { most: 6, every: 30_000 }, WRONG: Limit = { most: 12, every: 15_000 };
/** times to press play. (When there is no match to be had one is opened, and that counts as opening a room as well) */
export const FINDING: Limit = { most: 20, every: 5000 };

/** What is left to one address: how much it had when last looked at, and when that was. */
export interface Left { had: number; at: number }

export const left = (l: Limit, o: Left | undefined, now: number) => (o ? Math.min(l.most, o.had + Math.max(0, now - o.at) / l.every) : l.most);
/** One less. */
export const less = (l: Limit, o: Left | undefined, now: number): Left => ({ had: Math.max(0, left(l, o, now) - 1), at: now });

/** The same for any number of addresses, for a server that has them all to itself. */
export class Allowance {
  private readonly by = new Map<string, Left>(); private swept = 0;
  constructor(private readonly limit: Limit) {}
  /** there is something left */
  may(who: string, now: number) { return left(this.limit, this.by.get(who), now) >= 1; }
  use(who: string, now: number) {
    this.by.set(who, less(this.limit, this.by.get(who), now));
    // whoever has all of it again is forgotten
    if (now - this.swept > this.limit.every) { this.swept = now; for (const [k, o] of this.by) if (left(this.limit, o, now) >= this.limit.most) this.by.delete(k); }
  }
  get size() { return this.by.size; }
}

/** What counts as one address. Whoever has one of the new ones has billions of them, and they all start the same: the first
 *  four parts say whose it is. */
export function addressOf(ip: string): string {
  const v4 = /(?:^|:)(\d+\.\d+\.\d+\.\d+)$/.exec(ip); if (v4) return v4[1];
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('%')[0].split('::'), a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const all = tail === undefined ? a : [...a, ...new Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return all.slice(0, 4).map(x => x.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

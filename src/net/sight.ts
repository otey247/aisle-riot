// What one player can fairly know the place of. Among strangers a browser is not told where everybody is, because it could
// have been altered to show it: only about whoever is near, whoever could be on the screen in a moment, and whoever the
// game itself marks for them. Of anybody else it gets the department.
//
// "Could be on the screen" is about walls. The store is nine rooms with doorways between them, so whether there is a line
// from one place to another is plain arithmetic. It is asked with a good deal to spare on both sides, for the camera, for
// how far everybody gets while the news is on its way, and because somebody told about too late would be seen to appear.
// Shelves do not count: whoever is in the same room is told about.
import { D, STORE, T } from '../sim/defs';
import type { World } from '../sim/world';

/** whoever is this close is told about, whatever is in between: they can be heard, metres */
export const NEAR = 16;
/** How far from where they stand a player may be looking from by the time they see it, and how far whoever they are looking
 *  at may have got: a camera is some 4 m behind, and a cart does 2 m in a quarter of a second */
const REACH = 6.5, STRAY = 2.5;
/** anybody this high up is over the walls, or soon will be */
const HIGH = 1.3;
/** how often it is worked out, steps, and how long somebody who was in sight is still told about */
export const LOOK = 6, LINGER = 45;

/** The doorways along each of the walls between the rooms: every wall has the same three (sim/map.ts) */
const DOORS: readonly (readonly [number, number])[] = [[2.5, 9.5], [37, 47], [74.5, 81.5]], WALLS = [D, D * 2];
/** a doorway is taken to be this much wider each way, for the places in between those that are asked about */
const JAMB = 1;
/** one wall's worth: does the line get through it, crossing at `at`? */
const door = (at: number) => { for (const [a, b] of DOORS) if (at > a - JAMB && at < b + JAMB) return true; return false; };
/** There is nothing but shelves between the two. */
export function open(ax: number, ay: number, bx: number, by: number): boolean {
  for (const w of WALLS) {
    if ((ax - w) * (bx - w) < 0 && !door(ay + ((w - ax) / (bx - ax)) * (by - ay))) return false;
    if ((ay - w) * (by - w) < 0 && !door(ax + ((w - ay) / (by - ay)) * (bx - ax))) return false;
  }
  return true;
}
const WAYS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]] as const;
/** Where somebody at x, y may be in a moment: there, or so much further each way that nothing is in the way of. The first
 *  `n` of the ways are asked about */
function about(x: number, y: number, by: number, out: number[], n: number): number[] {
  out.length = 0;
  for (let k = 0; k < n; k++) { const [i, j] = WAYS[k]; const p = Math.max(-5, Math.min(STORE + 5, x + i * by)), q = Math.max(-5, Math.min(STORE + 5, y + j * by)); if (open(x, y, p, q)) out.push(p, q); }
  return out;
}

const THERE: number[] = [];
/** What the player at one end of the line can fairly know. */
export class Sight {
  /** the last step that each of them was in sight, by number: contestants, carts and cars */
  private readonly people: number[] = []; private readonly carts: number[] = []; private readonly rides: number[] = [];
  private who = -2; private at = 0; private readonly from: number[] = []; private x = 0; private y = 0; private high = false;
  /** there is nothing to hide: the match has not started, or it is over */
  all = true;
  constructor(private readonly w: World) {}

  /** A place is near enough, or there is a line to it. `far`: how far whoever is there may have got by the time it is told */
  place(x: number, y: number, z = 0, far = STRAY): boolean {
    if (this.all || this.high || z > HIGH) return true;
    if ((x - this.x) ** 2 + (y - this.y) ** 2 < NEAR * NEAR) return true;
    const to = about(x, y, far, THERE, 5), { from } = this;
    for (let i = 0; i < from.length; i += 2) for (let j = 0; j < to.length; j += 2) if (open(from[i], from[i + 1], to[j], to[j + 1])) return true;
    return false;
  }
  person(id: number) { return this.all || this.people[id] > this.at; }
  cart(id: number) { return this.all || this.carts[id] > this.at; }
  ride(id: number) { return this.all || this.rides[id] > this.at; }

  /** They have just met, wherever the other one is. */
  meet(id: number) { this.people[id] = Math.max(this.people[id] ?? 0, this.w.tick + LINGER); }

  /** Look about, from where `who` is (a contestant: the player's own, or whoever they are watching). True when what is in
   *  sight may have changed. */
  look(who: number): boolean {
    const { w } = this, me = w.shoppers[who], all = w.ms.phase !== 'play'; this.at = w.tick;
    const jumped = !!me && Math.abs(me.x - this.x) + Math.abs(me.y - this.y) > 3; // (put back on the floor somewhere else)
    if (all !== this.all || who !== this.who) { if (who !== this.who) for (const l of [this.people, this.carts, this.rides]) l.length = 0; this.all = all; this.who = who; } else if (all || (!jumped && (w.tick + who) % LOOK)) return false;
    if (all) return true;
    if (!me) { this.from.length = 0; this.x = this.y = 1e6; this.high = false; return true; }
    this.x = me.x; this.y = me.y; this.high = me.z > HIGH; about(me.x, me.y, REACH, this.from, 9);
    const till = w.tick + LINGER, { seg } = w.ms, lost = me.lostCart >= 0 && w.time - me.lostT < T.robbedTime ? me.lostCart : -1;
    const show = (id: number) => { if (id >= 0) this.people[id] = till; };
    show(who); show(me.rival); if (me.state === 'ko' || w.time - me.lastHurt < 3) show(me.lastAttacker); if (seg && seg.phase !== 'done') show(seg.holder);
    for (const s of w.shoppers) if (this.place(s.x, s.y, s.z)) show(s.id);
    for (const c of w.carts) if (c.id === lost || (c.driver < 0 && this.place(c.x, c.y, c.z))) this.carts[c.id] = till;
    for (const r of w.rides) if (r.driver < 0 && this.place(r.x, r.y, r.z)) this.rides[r.id] = till;
    return true;
  }
  /** Whoever is at the wheel of something is where it is, so both are told about or neither. After every look, and whoever
   *  has been met since. */
  pair() {
    if (this.all) return;
    const { people, carts, rides, w } = this;
    for (const c of w.carts) if (c.owner === this.who && this.who >= 0) carts[c.id] = w.tick + LINGER; // (and their own cart, always)
    for (const c of w.carts) if (c.driver >= 0) people[c.driver] = carts[c.id] = Math.max(people[c.driver] ?? 0, carts[c.id] ?? 0);
    for (const r of w.rides) if (r.driver >= 0) people[r.driver] = rides[r.id] = Math.max(people[r.driver] ?? 0, rides[r.id] ?? 0);
    for (const c of w.carts) if (c.thief >= 0) people[c.thief] = Math.max(people[c.thief] ?? 0, carts[c.id] ?? 0);
  }
}

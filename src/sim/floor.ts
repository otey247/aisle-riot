// The floor plan: which department stands in which room. A room keeps its number, its place, its doorways and its
// entrances; what is in it can change. The four corner rooms trade with each other, and so do the four side rooms, so
// there are 24 × 24 = 576 floors. The Demo Court stays where it is.
//
// Everything the match does goes by rooms: `dept` on a shelf, a contestant or a doorway is the number of a room, as it
// always was. Only what a room is called, and what stands in it, goes through the plan.
import { D, DEPT, DEPT_SHORT, type DeptId } from './defs';

export const FLOORS = 576;
/** What else can be different, added to the number of a plan: a room boarded up for building work, and pallets of stock
 *  left standing on the open floor. A floor of either kind is as good as any other: one number still says all of it. */
export const BOARDED = FLOORS, PALLETS = FLOORS * 2;
/** the room that is boarded up. It is one of the first that close in Last Shopper Standing, so that nobody is ever left
 *  in the room beside it without a way out (the closing times are in modes.ts) */
const SHUT = 1;
const known = (floor: number) => (Number.isInteger(floor) && floor > 0 && floor < FLOORS * 4 ? floor : 0);
export const shutOf = (floor: number): number => (Math.floor(known(floor) / BOARDED) & 1 ? SHUT : -1);
export const palletsOn = (floor: number): boolean => known(floor) >= PALLETS;
const CORNERS = [0, 2, 6, 8], SIDES = [1, 3, 5, 7];

/** the n-th order of four things, 0 being the one they are in */
function order(n: number): number[] {
  const left = [0, 1, 2, 3], out: number[] = [];
  for (const f of [6, 2, 1, 1]) { out.push(left.splice(Math.floor(n / f), 1)[0]); n %= f; }
  return out;
}
/** Which department stands in each room. Floor 0 is the usual one, where they have the same numbers. */
export function planOf(floor: number): DeptId[] {
  const n = known(floor) % FLOORS, plan: number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  order(Math.floor(n / 24)).forEach((k, i) => { plan[CORNERS[i]] = CORNERS[k]; });
  order(n % 24).forEach((k, i) => { plan[SIDES[i]] = SIDES[k]; });
  return plan as DeptId[];
}
/** A floor where nearly everything is in another place than on `from` (and on `next`, when that is known), picked by a number. */
export function another(from: number, pick: number, next = from): number {
  const was = planOf(from), then = planOf(next), far: number[] = [];
  for (let f = 0; f < FLOORS; f++) { const p = planOf(f); if (p.filter((d, r) => d !== was[r]).length >= 7 && p.filter((d, r) => d !== then[r]).length >= 7) far.push(f); }
  return far[pick % far.length];
}
/** What the room is called tonight. */
export const roomShort = (plan: readonly number[], room: number): string => DEPT_SHORT[plan[room]];

const W = D * 3;
type Side = 'n' | 'e' | 's' | 'w';
const side = (room: number): Side => (room === 1 ? 'n' : room === 3 ? 'w' : room === 5 ? 'e' : 's');

/** How a point of the store moves when what stands in room `from` is put in room `to`: mirrored between corners,
 *  mirrored or laid over between sides, so that aisles stay on aisles and what faced a doorway still does. */
export type Carry = (x: number, y: number) => [number, number];
export function carry(from: number, to: number): Carry {
  if (from === to || from === DEPT.court || to === DEPT.court) return (x, y) => [x, y];
  if (CORNERS.includes(from)) {
    const mx = from % 3 !== to % 3, my = Math.floor(from / 3) !== Math.floor(to / 3);
    return (x, y) => [mx ? W - x : x, my ? W - y : y];
  }
  // to the north side first, and out from there
  const a = side(from), b = side(to);
  return (x, y) => {
    const [u, v] = a === 'n' ? [x, y] : a === 's' ? [x, W - y] : a === 'w' ? [y, x] : [y, W - x];
    return b === 'n' ? [u, v] : b === 's' ? [u, W - v] : b === 'w' ? [v, u] : [W - v, u];
  };
}
/** Where the TRY ME stands are in the usual store: one beside every main aisle, two on the Demo Court. They go where
 *  their department goes. */
export const SPOTS: [number, number][] = [
  [16, 8.6], [35, 8.7], [66, 8.8], [13, 39.4], [33.5, 36.2], [50.5, 47.8], [70, 44.6], [14, 75.6], [48.5, 75.8], [67, 66],
];
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
/** the same for a direction: 0 +x, 1 +y, 2 -x, 3 -y */
export function turn(c: Carry, dir: number): 0 | 1 | 2 | 3 {
  const [ox, oy] = c(0, 0), [x, y] = c(DIRS[dir][0], DIRS[dir][1]);
  return DIRS.findIndex(d => d[0] === Math.round(x - ox) && d[1] === Math.round(y - oy)) as 0 | 1 | 2 | 3;
}
/** and for an angle */
export function swing(c: Carry, yaw: number): number {
  const [ox, oy] = c(0, 0), [x, y] = c(Math.cos(yaw), Math.sin(yaw));
  return Math.atan2(y - oy, x - ox);
}
export function carryRect(c: Carry, r: { x0: number; y0: number; x1: number; y1: number }) {
  const [a, b] = c(r.x0, r.y0), [e, f] = c(r.x1, r.y1);
  r.x0 = Math.min(a, e); r.x1 = Math.max(a, e); r.y0 = Math.min(b, f); r.y1 = Math.max(b, f);
}

// TRY ME stands: display springs with an unboxed toy weapon on top. Anyone can snatch one, on foot or on the roll,
// and the store puts another out a little later. They are not boxes: they score nothing and fill no tote.
// The spring gives, so nothing about them blocks a shopper, a cart or a route.
import { T, TICK, GadgetKind, freshGadget } from './defs';
import type { World } from './world';
import type { Shopper, Stand } from './state';
import { deptAt } from './map';
import { carry } from './floor';

// one beside every main aisle, two on the Demo Court. They go where their department goes
const SPOTS: [number, number][] = [
  [16, 8.6], [35, 8.7], [66, 8.8], [13, 39.4], [33.5, 36.2], [50.5, 47.8], [70, 44.6], [14, 75.6], [48.5, 75.8], [67, 66],
];
// what the store has open behind the counter: more things to swing and throw than things to shoot
const BAG: GadgetKind[] = ['bat', 'balls', 'noodle', 'gunk', 'bat', 'balls', 'noodle', 'marbles', 'blaster', 'bat'];

export function initStands(w: World) {
  if (w.mode === 'practice') return; // the lesson brings its own props
  SPOTS.forEach(([x0, y0], id) => { const d = deptAt(x0, y0), [x, y] = carry(d, w.map.plan.indexOf(d))(x0, y0); w.stands.push({ id, x, y, dept: deptAt(x, y), kind: 'bat', drop: -1, t: 0, bump: -9 }); });
  for (const s of w.stands) stock(w, s, false);
}

function nextKind(w: World): GadgetKind {
  if (!w.standBag.length) w.standBag = w.rng.shuffle(BAG.slice());
  return w.standBag.pop()!;
}

function stock(w: World, s: Stand, tell: boolean) {
  s.kind = nextKind(w);
  s.drop = w.dropId++; s.t = 0;
  w.drops.push({ id: s.drop, g: freshGadget(s.kind), x: s.x, y: s.y, alive: true, stand: s.id });
  if (tell) w.emit('standStock', { b: s.id, k: s.kind, x: s.x, y: s.y });
}

/** The weapon on a stand has just gone into somebody's hands. */
export function standTaken(w: World, id: number, by: Shopper) {
  const s = w.stands[id];
  if (!s) return;
  s.drop = -1; s.t = T.standRefill; s.bump = w.time;
  w.emit('standGrab', { a: by.id, b: s.id, k: s.kind, x: s.x, y: s.y });
}

export function stepStands(w: World) {
  for (const s of w.stands) {
    const shut = w.closed[s.dept];
    if (s.drop >= 0) {
      if (shut) { const d = w.drops.find(o => o.id === s.drop); if (d) d.alive = false; s.drop = -1; s.t = 0; }
    } else if (!shut && (s.t -= TICK) <= 0) stock(w, s, true);
    // brushed past: the spring nods
    if (w.time - s.bump > 0.6) for (const o of w.shoppers) {
      if (o.state === 'ko' || o.state === 'out' || o.speed < 1.5) continue;
      const c = o.state === 'cart' ? w.carts[o.cartId] : o, dx = c.x - s.x, dy = c.y - s.y;
      if (dx * dx + dy * dy < 0.5) { s.bump = w.time; w.emit('standBump', { a: o.id, b: s.id, x: s.x, y: s.y, n: o.speed }); break; }
    }
  }
  // spent entries pile up over a ten-minute show
  if (w.drops.length > 60) w.drops = w.drops.filter(d => d.alive);
}

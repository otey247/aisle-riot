// What is different about tonight. A match comes with a set of rules or with none, and without any it is the show as it
// always was. They are written into the match and never into the tuning table (T): one server runs many matches at once,
// and all of them read that.
import { ITEMS, freshGadget, type GadgetKind } from './defs';
import type { World } from './world';
import type { SegKind } from './state';
import { Loc } from './state';
import { course, FOOT, JUMP_DIR, LIP } from './bigjump';
import { Rng } from './util';

export interface Rules {
  /** this many boxes carry a red tag, and count as two */
  red?: number;
  /** what the running order picks from, instead of all five segments. (Empty: only what is promised) */
  bag?: SegKind[];
  /** Promised segments, and when: shares of the match. `on` is who a bounty is on */
  rundown?: { at: number; kind: SegKind; on?: number }[];
  /** what the last minute of a Toy Run has, instead of a bounty */
  last?: SegKind;
  /** when the restocks come, shares of the match */
  restocks?: number[];
  /** the crew's ramps are up in all four doorways of the Demo Court, all night */
  ramps?: boolean;
  /** everybody starts with a kit to build something with */
  kit?: boolean;
  /** everybody starts with a toy weapon */
  gear?: boolean;
  /** how much of the house lights are on. (For the picture, and for whoever writes about it: nobody plays differently) */
  house?: number;
}
export const NONE: Rules = {};

/** The boxes with a red tag: the front ones of shelves all over the store. They follow from the seed, so that everybody
 *  who has the store has them, and they do not touch the match's own dice. */
export function redTags(w: World, n: number): Set<number> {
  const r = new Rng((w.opts.seed ^ 0x5e7a6) >>> 0), out = new Set<number>(), per = new Map<number, number>();
  const most = Math.ceil(n / 9) + 1;
  for (const b of r.shuffle(w.map.bays.slice())) {
    if (out.size >= n) break;
    // (nothing that is used up by using it, and nothing out of reach)
    if (!b.items.length || b.z > 1.5 || ITEMS[b.kind].gadget || (per.get(b.dept) ?? 0) >= most) continue;
    out.add(b.items[b.items.length - 1]); per.set(b.dept, (per.get(b.dept) ?? 0) + 1);
  }
  return out;
}
/** what a pile of boxes counts for */
export function worth(w: World, ids: readonly number[]): number {
  let n = ids.length; if (w.red.size) for (const id of ids) if (w.red.has(id)) n++;
  return n;
}

/** Before the first step of the match: what the crew have put out. */
export function setUp(w: World) {
  const { ramps, kit, gear } = w.rules;
  if (ramps) JUMP_DIR.forEach((_, d) => { const p = course(d, (FOOT + LIP) / 2); w.addPiece('ramp', -1, p.x, p.y, (d + 3) % 4, true); });
  if (kit) for (const s of w.shoppers) {
    // one half has something to keep boxes in, and the other something to fly off
    const bay = w.map.bays.find(b => b.kind === (s.id % 2 ? 'track' : 'tent')); if (!bay) continue;
    const it = w.spawnItemInBay(bay.kind, bay.id); bay.items.splice(bay.items.indexOf(it.id), 1);
    it.loc = Loc.Tote; it.ref = s.id; it.moved = w.time - 9; s.tote.push(it.id);
  }
  if (gear) { const r = new Rng((w.opts.seed ^ 0x6ea4) >>> 0), all: GadgetKind[] = ['bat', 'noodle', 'balls', 'blaster', 'gunk', 'marbles']; let bag: GadgetKind[] = []; for (const s of w.shoppers) { if (!bag.length) bag = r.shuffle(all.slice()); s.gadget = freshGadget(bag.pop()!); } }
}
/** the ramp that stands in this doorway already, or none */
export const standing = (w: World, dir: number) => (w.rules.ramps ? w.pieces.find(p => p.alive && p.show && p.rot === (dir + 3) % 4) ?? null : null);

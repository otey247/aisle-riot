// What must be true of a match at any moment, whoever is playing it (soak.ts, selftest-players.ts). Throws at the first
// thing that is not.
import type { World } from '../src/sim/world';
import { Loc } from '../src/sim/state';

export function check(w: World) {
  // each sealed package occupies exactly one location
  const seen = new Uint8Array(w.items.length);
  const mark = (ids: number[], loc: Loc, ref: number, what: string) => { for (const id of ids) { if (seen[id]) throw new Error('dup item ' + id + ' in ' + what); seen[id] = 1; const it = w.items[id]; if (it.loc !== loc || it.ref !== ref) throw new Error(`loc mismatch item ${id} ${what}: ${it.loc}/${it.ref}`); } };
  w.map.bays.forEach(b => mark(b.items, Loc.Bay, b.id, 'bay'));
  w.shoppers.forEach(s => { mark(s.tote, Loc.Tote, s.id, 'tote'); if (w.bulkOf(s.tote) > 4) throw new Error('tote over'); });
  w.carts.forEach(c => { mark(c.items, Loc.Cart, c.id, 'cart'); if (w.bulkOf(c.items) > 16) throw new Error('cart over'); });
  w.pieces.forEach(p => { mark(p.items, Loc.Bin, p.id, 'bin'); if (w.bulkOf(p.items) > 8) throw new Error('bin over'); });
  for (const it of w.items) { if (!seen[it.id] && it.loc !== Loc.Ground && it.loc !== Loc.Gone) throw new Error('orphan ' + it.id + ' loc ' + it.loc); if (Number.isNaN(it.x + it.y + it.z)) throw new Error('NaN item'); }
  const owners = new Map<number, number>();
  for (const c of w.carts) { if (Number.isNaN(c.x + c.y + c.z + c.yaw)) throw new Error('NaN cart'); if (c.owner >= 0) { if (owners.has(c.owner)) throw new Error('two carts for ' + c.owner); owners.set(c.owner, c.id); if (w.shoppers[c.owner].cartId !== c.id) throw new Error('cartId mismatch'); } if (c.driver >= 0 && (w.shoppers[c.driver].state !== 'cart' || w.shoppers[c.driver].cartId !== c.id)) throw new Error('driver mismatch'); }
  for (const s of w.shoppers) { if (Number.isNaN(s.x + s.y + s.z + s.comp)) throw new Error('NaN shopper ' + s.id); if (s.cartId >= 0 && w.carts[s.cartId].owner !== s.id) throw new Error('owner mismatch ' + s.id); if (s.state === 'cart' && w.carts[s.cartId].driver !== s.id) throw new Error('state cart no driver'); }
}

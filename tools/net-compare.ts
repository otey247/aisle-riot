// Is a mirror the match? Everything a player's browser is told (src/net/table.ts), read straight out of both worlds and
// held side by side. Says what differs, by name.
import type { World } from '../src/sim/world';
import { Loc, type SimEvent } from '../src/sim/state';
import { As, BOX, CART, DROP, HAZARD, HOP, LOOSE, MODE, OWN, PIECE, PROJ, RIDE, SEGMENT, SHOPPER, STAND, TOKEN, WORLD, type Fields } from '../src/net/table';
import { OWN_PARTS, PARTS } from '../src/net/sheet';
import { same } from '../src/net/bits';
import { heardBy } from '../src/sim/announce';

const read = (o: any, path: readonly string[]) => path.reduce((x, k) => x?.[k], o);

// (names are only made up when there is something to say: this runs a few hundred times a step)
function row(f: Fields<any>, name: () => string, a: any, b: any, out: string[]) {
  if (!a || !b) { if (!a !== !b) out.push(`${name()}: ${a ? 'missing' : 'should not be there'}`); return; }
  for (const c of f.cols) {
    // (a field of something that is not there)
    if (c.when >= 0 && !read(a, f.cols[c.when].path)) continue;
    const x = read(a, c.path), y = read(b, c.path);
    if (x === y) continue;
    const what = () => `${name()}.${c.path.join('.')}`;
    if (c.as === As.Flag) { if (!x !== !y) out.push(`${what()}: ${!!x}, not ${!!y}`); }
    else if (c.as === As.One || typeof x !== 'number' || !Number.isFinite(x)) { if (x !== y) out.push(`${what()}: ${String(x)}, not ${String(y)}`); }
    else {
      const most = (c.as === As.Stamp ? 0.5 : (c.fine.sure ? c.fine.step : c.fine.near) + 0.5) / c.fine.unit + 1e-9, d = Math.abs(x - y);
      if (!(d <= most)) out.push(`${what()}: ${x}, not ${y}`);
      if (c.fine.sure && x > 0 !== y > 0) out.push(`${what()}: ${x} against ${y}: one is up and the other is not`);
    }
  }
}
const list = (name: string, i: number, a: readonly number[], b: readonly number[], out: string[]) => { if (a.length !== b.length || a.some((x, k) => x !== b[k])) out.push(`${name} ${i}: [${a}], not [${b}]`); };
function things(f: Fields<any>, name: string, a: any[], b: any[], out: string[]) {
  if (a.length !== b.length) out.push(`${name}: ${a.length} of them, not ${b.length}`);
  a.forEach((x, i) => row(f, () => `${name}[${i}]`, x, b[i], out));
}
const near = (a: number | undefined, b: number | undefined) => a === b || (a !== undefined && b !== undefined && Math.abs(a - b) <= 1 / 256);
function events(a: SimEvent[], b: SimEvent[], me: number, out: string[]) {
  if (a.length !== b.length) { out.push(`${a.length} events, not ${b.length}`); return; }
  a.forEach((e, i) => {
    const o = b[i], as = `event ${e.type}`;
    if (e.type !== o.type || e.a !== o.a || e.b !== o.b || e.k !== o.k || e.s !== o.s) out.push(`${as}: ${JSON.stringify(e)}, not ${JSON.stringify(o)}`);
    if (!near(e.n, o.n) || !near(e.x, o.x) || !near(e.y, o.y) || !near(e.z, o.z)) out.push(`${as}: ${JSON.stringify(e)}, not ${JSON.stringify(o)}`);
    if (heardBy(e, me) !== heardBy(o, me)) out.push(`${as}: heard as "${heardBy(e, me)}", not "${heardBy(o, me)}"`);
  });
}

/** Everything that is not the same for somebody playing `me`, looking on from `who`'s side. */
export function differences(w: World, m: World, me: number, who: number, what: { events?: boolean } = {}): string[] {
  const out: string[] = [];
  if (w.tick !== m.tick || w.time !== m.time) out.push(`tick ${w.tick} at ${w.time}, not ${m.tick} at ${m.time}`);
  row(MODE, () => 'ms', w.ms, m.ms, out); row(WORLD, () => 'world', w, m, out);
  things(CART, 'carts', w.carts, m.carts, out); things(RIDE, 'rides', w.rides, m.rides, out); things(SHOPPER, 'shoppers', w.shoppers, m.shoppers, out); things(STAND, 'stands', w.stands, m.stands, out);
  things(PIECE, 'pieces', w.pieces, m.pieces, out); things(PROJ, 'projs', w.projs, m.projs, out); things(HAZARD, 'hazards', w.hazards, m.hazards, out); things(DROP, 'drops', w.drops, m.drops, out);
  if ([...w.projs, ...w.hazards].some(p => p.dead)) out.push('something over and done with is still in the match at the end of a step');
  w.drops.forEach((d, i) => { if (d.stand !== m.drops[i]?.stand) out.push(`drops[${i}].stand: ${d.stand}, not ${m.drops[i]?.stand}`); });
  row(SEGMENT, () => 'seg', w.ms.seg, m.ms.seg, out);
  if (w.ms.seg && m.ms.seg) things(TOKEN, 'tokens', w.ms.seg.tokens, m.ms.seg.tokens, out);
  for (const p of PARTS) if (!same(p.take(w), p.take(m))) out.push(`${p.name}: ${JSON.stringify(p.take(w))}, not ${JSON.stringify(p.take(m))}`);
  // what pieces are made of besides, and what they are in the way of
  w.pieces.forEach((p, i) => { const q = m.pieces[i]; if (q) for (const k of ['x0', 'y0', 'x1', 'y1', 'top', 'ox', 'oy', 'slope', 'dept'] as const) if (Math.abs(p[k] - q[k]) > 1e-3) out.push(`pieces[${i}].${k}: ${p[k]}, not ${q[k]}`); });
  if (w.dynSlopes.length !== m.dynSlopes.length) out.push('slopes differ');
  w.dynSlopes.forEach((s, i) => { const o = m.dynSlopes[i] as any; if (o) for (const [k, x] of Object.entries(s)) if (typeof x === 'number' ? Math.abs(x - o[k]) > 1e-3 : x !== o[k]) out.push(`slopes[${i}].${k}: ${x}, not ${o[k]}`); });
  // boxes
  if (w.items.length !== m.items.length) out.push(`${w.items.length} boxes, not ${m.items.length}`);
  w.map.bays.forEach((b, i) => list('shelf', i, b.items, m.map.bays[i].items, out));
  w.shoppers.forEach((s, i) => list('tote', i, s.tote, m.shoppers[i].tote, out));
  w.carts.forEach((c, i) => list('cart', i, c.items, m.carts[i].items, out));
  w.pieces.forEach((p, i) => list('bin', i, p.items, m.pieces[i]?.items ?? [], out));
  w.items.forEach((it, i) => {
    const o = m.items[i]; if (!o) return;
    if (it.loc !== o.loc || it.ref !== o.ref || it.rest !== o.rest) out.push(`items[${i}]: in ${it.loc}/${it.ref}, not ${o.loc}/${o.ref}`);
    row(BOX, () => `items[${i}]`, it, o, out);
    if (it.loc === Loc.Ground) row(LOOSE, () => `items[${i}]`, it, o, out);
    if (w.time - it.moved < 0.9) row(HOP, () => `items[${i}]`, it, o, out); else if (m.time - o.moved < 0.89) out.push(`items[${i}] has not just moved`);
  });
  if (who >= 0) {
    row(OWN, () => `shoppers[${who}]`, w.shoppers[who], m.shoppers[who], out);
    for (const p of OWN_PARTS) if (!same(p.take(w, who), p.take(m, who))) out.push(`${p.name} of ${who}: ${JSON.stringify(p.take(w, who))}, not ${JSON.stringify(p.take(m, who))}`);
  }
  if (what.events !== false) events(w.events, m.events, me, out);
  return out;
}

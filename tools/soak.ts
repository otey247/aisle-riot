import { World } from '../src/sim/world';
import { Loc } from '../src/sim/state';
import { ITEMS } from '../src/sim/defs';
const mode = (process.argv[2] || 'toyrun') as any;
const seed = Number(process.argv[3] || 1);
const dur = Number(process.argv[4] || 600);
const w = new World({ mode, seed, duration: dur, shoppers: 16, humans: [], skill: 0.6, skipIntro: true });
const ev: Record<string, number> = {};
const goalT: Record<string, number> = {};
const idle = new Array(16).fill(0);
const t0 = Date.now();
let ticks = 0;
const pas: string[] = [];
function check() {
  // each sealed package occupies exactly one location
  const seen = new Uint8Array(w.items.length);
  const mark = (ids: number[], loc: Loc, ref: number, what: string) => { for (const id of ids) { if (seen[id]) throw new Error('dup item ' + id + ' in ' + what); seen[id] = 1; const it = w.items[id]; if (it.loc !== loc || it.ref !== ref) throw new Error(`loc mismatch item ${id} ${what}: ${it.loc}/${it.ref}`); } };
  w.map.bays.forEach(b => mark(b.items, Loc.Bay, b.id, 'bay'));
  w.shoppers.forEach(s => { mark(s.tote, Loc.Tote, s.id, 'tote'); if (w.bulkOf(s.tote) > 4) throw new Error('tote over'); });
  w.carts.forEach(c => { mark(c.items, Loc.Cart, c.id, 'cart'); if (w.bulkOf(c.items) > 16) throw new Error('cart over'); });
  w.pieces.forEach(p => { mark(p.items, Loc.Bin, p.id, 'bin'); if (w.bulkOf(p.items) > 8) throw new Error('bin over'); });
  for (const it of w.items) { if (!seen[it.id] && it.loc !== Loc.Ground && it.loc !== Loc.Gone) throw new Error('orphan ' + it.id + ' loc ' + it.loc); if (Number.isNaN(it.x + it.y + it.z)) throw new Error('NaN item'); }
  const owners = new Map<number, number>();
  for (const c of w.carts) { if (c.owner >= 0) { if (owners.has(c.owner)) throw new Error('two carts for ' + c.owner); owners.set(c.owner, c.id); if (w.shoppers[c.owner].cartId !== c.id) throw new Error('cartId mismatch'); } if (c.driver >= 0 && (w.shoppers[c.driver].state !== 'cart' || w.shoppers[c.driver].cartId !== c.id)) throw new Error('driver mismatch'); }
  for (const s of w.shoppers) { if (Number.isNaN(s.x + s.y + s.z + s.comp)) throw new Error('NaN shopper ' + s.id); if (s.cartId >= 0 && w.carts[s.cartId].owner !== s.id) throw new Error('owner mismatch ' + s.id); if (s.state === 'cart' && w.carts[s.cartId].driver !== s.id) throw new Error('state cart no driver'); }
}
const snaps: string[] = [];
while (w.ms.phase !== 'ended' && ticks < 60 * 700) {
  w.step(); ticks++;
  for (const e of w.events) { ev[e.type] = (ev[e.type] || 0) + 1; if (e.type === 'pa') pas.push(w.time.toFixed(0) + 's ' + e.s); }
  if (ticks % 30 === 0) check();
  if (w.ms.phase === 'play') for (const s of w.shoppers) { const g = s.brain.goal.k; goalT[g] = (goalT[g] || 0) + 1 / 60; if (s.speed < 0.2 && !s.act && s.state !== 'ko' && s.state !== 'out') idle[s.id] += 1 / 60; }
  if (process.argv[5] && ticks % (60 * 45) === 0) console.log(`--- ${w.time.toFixed(0)}s\n` + w.shoppers.map(s => { const g = s.brain.goal; const b = g.k === 'shop' || g.k === 'gear' ? w.map.bays[g.id] : null; return `${s.id} ${s.state} (${s.x.toFixed(1)},${s.y.toFixed(1)}) ${g.k}#${g.id} t${g.t.toFixed(0)} sc${s.score} ${b ? `bay(${b.x.toFixed(1)},${b.y.toFixed(1)}) n${b.nx},${b.ny} ${b.kind} z${b.z}` : ''} pathOk=${s.brain.pathOk} v=${s.speed.toFixed(1)} tote${s.tote.length} act=${s.act?.kind}`; }).join('\n'));
  if (ticks % (60 * 60) === 0) snaps.push(`${(w.time / 60).toFixed(0)}m: ` + w.shoppers.map(s => s.score).join(' ') + (mode === 'lss' ? ' alive ' + w.aliveCount() : ''));
}
check();
console.log('ticks', ticks, 'ms', Date.now() - t0, 'time', w.time.toFixed(1), 'phase', w.ms.phase);
console.log(snaps.join('\n'));
console.log('events', JSON.stringify(ev));
console.log('goals(s)', Object.entries(goalT).map(([k, v]) => k + ':' + v.toFixed(0)).join(' '));
console.log('idle(s)', idle.map(v => v.toFixed(0)).join(' '));
console.log('final', w.shoppers.map(s => `${s.name}[${s.brain.persona[0]}] ${s.score}(${s.sTote}/${s.sCart}/${s.sBin}) p${s.place} st${s.stat.stolen} ko${s.stat.kos} f${s.stat.falls}${s.cause ? ' ' + s.cause : ''}`).join('\n'));
const left: Record<string, number> = {}; for (const it of w.items) { const k = ['bay','ground','tote','cart','bin','gone'][it.loc]; left[k] = (left[k] || 0) + 1; }
console.log('items', left, 'carts', w.carts.length, 'pieces', w.pieces.filter(p => p.alive).map(p => p.kind).join(','));
console.log(pas.slice(0, 40).join('\n'));

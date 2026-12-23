// How much warning does the player get before a hit lands? For every blow a rival lands on the player's seat: how long
// the attacker had been visibly committed to it, how many rivals were swinging at the player at once, and what floored them.
//   npx esbuild tools/sim-tells.ts --bundle --platform=node --outfile=out/tells.cjs && node out/tells.cjs [seed0] [n] [skill] [toyrun|lss] [ignore|read]
// read: a player who answers the warnings on screen, a quarter of a second after seeing each and four times out of five.
import { World } from '../src/sim/world';
import { CONTESTANTS, T } from '../src/sim/defs';
import { initBot, botThink } from '../src/sim/bots';
import { threatsTo, type Threat } from '../src/sim/threats';
const [seed0 = '80', count = '4', skill = '0.62', mode = 'toyrun', style = 'ignore'] = process.argv.slice(2);
const by: Record<string, { n: number; warn: number[]; down: number; miss?: number }> = {}, list: Threat[] = [], shown: number[] = []; let unshown = 0, evades = 0, blocks = 0, warned = 0; let mins = 0, crowdT = 0, crowd2 = 0, crowd3 = 0, together = 0, blows = 0, dmgAll = 0, kos = 0, downs = 0, blind = 0; let lastBlow = -9, lastBy = -1;
for (let seed = +seed0; seed < +seed0 + +count; seed++) {
  const w = new World({ mode: mode as any, seed, duration: 600, shoppers: 16, humans: [0], skill: +skill, skipIntro: true, names: CONTESTANTS.map(c => c.name) } as any);
  const me = w.shoppers[0]; let t = 0; if (!me.brain) initBot(w, me);
  const seen = w.shoppers.map(() => ({ from: -1, last: -1, ans: '', roll: -2, ok: false }));
  const since = w.shoppers.map(() => -1), shot = new Map<number, number>(), start = new Map<number, number>(); lastBlow = -9;
  while (w.ms.phase !== 'ended' && t++ < 60 * 640 && me.state !== 'out') {
    // (what the player could see going into this tick)
    for (const t of threatsTo(w, me, list)) { const q = seen[t.id]; if (w.time - q.last > 0.25) { q.from = w.time; warned++; } q.last = w.time; q.ans = t.answer; }
    botThink(w, me);
    if (style === 'read' && me.state === 'foot' && me.downT <= 0) for (const t of list) {
      const q = seen[t.id]; if (w.time - q.from < 0.25 || t.eta > 0.3) continue;
      if (q.roll !== q.from) { q.roll = q.from; q.ok = ((t.id * 7 + Math.floor(q.from * 60)) % 5) > 0; }
      if (!q.ok) continue;
      const o = w.shoppers[t.id], a = Math.atan2(o.y - me.y, o.x - me.x);
      if (t.answer === 'guard') { me.cmd.brace = true; me.cmd.attack = false; me.cmd.aimYaw = a; me.cmd.mx = me.cmd.my = 0; me.cmd.sprint = false; me.cmd.interact = false; } else if (me.dodgeCd <= 0 && t.eta < 0.16) { me.cmd.dodge = !me.prevDodge; me.cmd.mx = -Math.sin(a); me.cmd.my = Math.cos(a); }
      break;
    }
    w.step(); mins += 1 / 3600;
    let busy = 0;
    for (const o of w.shoppers) {
      if (o === me) continue;
      const dx = me.x - o.x, dy = me.y - o.y, d = Math.hypot(dx, dy) || 1;
      const c = o.state === 'cart' ? w.carts[o.cartId] : null;
      const tell = o.atkT > 0 || o.charge > 0 || o.tackleT > 0 || ((o as any).tellT ?? 0) > 0 || (c && c.speed > 4.5 && d < 9 && (Math.cos(c.yaw) * dx + Math.sin(c.yaw) * dy) / d > 0.9);
      if (tell) { if (since[o.id] < 0) since[o.id] = w.time; } else if (since[o.id] >= 0 && w.time - since[o.id] > 0 && !(o.atkCd > 0)) since[o.id] = -1;
      if (o.state === 'foot' && d < 3 && (tell || o.atkCd > 0 || o.comboT > 0)) busy++;
    }
    if (busy >= 1) crowdT += 1 / 60; if (busy >= 2) crowd2 += 1 / 60; if (busy >= 3) crowd3 += 1 / 60;
    for (const p of w.projs) if (!shot.has(p.id)) shot.set(p.id, w.time);
    for (const e of w.events) {
      if (e.type === 'swing' || e.type === 'jab' || e.type === 'tackle') start.set(e.a!, w.time);
      if (e.type === 'knockdown' && e.a === 0) { downs++; const r = by[e.k!] ??= { n: 0, warn: [], down: 0 }; r.down++; }
      if (e.type === 'ko' && e.b === 0) kos++;
      if (e.type === 'evade' && e.a === 0) evades++;
      if (e.type === 'braceBlock' && e.b === 0) blocks++;
      if (e.type !== 'hurt' || e.b !== 0 || e.a === undefined || e.a <= 0) continue;
      const k = e.k || '?', o = w.shoppers[e.a], r = by[k] ??= { n: 0, warn: [], down: 0 }; r.n++; dmgAll += e.n ?? 0; blows++;
      const flight = k === 'dart' || k === 'blaster' || k === 'dodgeball' || k === 'gunk' || k === 'ball';
      const warn = flight ? Math.min(0.9, Math.hypot(o.x - me.x, o.y - me.y) / (k === 'dart' || k === 'blaster' ? T.dartSpeed : T.ballSpeed) + (k === 'dart' || k === 'blaster' ? 0 : T.ballWind)) : since[o.id] >= 0 ? w.time - since[o.id] : 0;
      r.warn.push(warn); if (warn < 0.2) blind++;
      if (e.a !== lastBy && w.time - lastBlow < 0.4) together++;
      lastBlow = w.time; lastBy = e.a;
      { const q = seen[e.a]; if (w.time - q.last < 0.25) shown.push(w.time - q.from); else { unshown++; r.miss = (r.miss ?? 0) + 1; } }
    }
  }
}
const med = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0);
const all = Object.values(by).flatMap(r => r.warn);
console.log(`blows on the player ${(blows / mins).toFixed(1)}/min, floored ${(downs / mins).toFixed(1)}/min, knocked out ${(kos / +count).toFixed(1)} a match | median warning ${med(all).toFixed(2)} s, under 0.2 s: ${Math.round(100 * blind / blows)}% | landed within 0.4 s of somebody else's: ${Math.round(100 * together / blows)}%`);
const sh = [...shown, ...Array(unshown).fill(0)];
console.log(`warning on screen: median ${med(sh).toFixed(2)} s, none at all ${Math.round(100 * unshown / blows)}%, a quarter of a second or more ${Math.round(100 * sh.filter(v => v >= 0.25).length / blows)}% | ${(warned / mins).toFixed(1)} warnings/min for ${(blows / mins).toFixed(1)} blows | dodged ${(evades / mins).toFixed(1)}, blocked ${(blocks / mins).toFixed(1)}/min`);
console.log(`rivals at it within 3 m: one or more ${(60 * crowdT / mins / 60).toFixed(1)} s/min, two or more ${(60 * crowd2 / mins / 60).toFixed(1)}, three or more ${(60 * crowd3 / mins / 60).toFixed(1)}`);
for (const [k, r] of Object.entries(by).sort((a, b) => b[1].n - a[1].n)) console.log(`  ${k.padEnd(10)} ${(r.n / +count).toFixed(1).padStart(5)} a match, warning ${med(r.warn).toFixed(2)} s, floors ${(r.down / +count).toFixed(1)}${r.miss ? `, not shown ${(r.miss / +count).toFixed(1)}` : ''}`);

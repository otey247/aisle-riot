// Rules checks for readable fights (src/sim/bots.ts telegraph(), src/sim/threats.ts): a player is always shown what is coming.
//   npx esbuild tools/selftest-tells.ts --bundle --platform=node --outfile=out/selftest-tells.cjs --log-level=error && node out/selftest-tells.cjs
import { World } from '../src/sim/world';
import { CONTESTANTS, T, GadgetKind, freshGadget } from '../src/sim/defs';
import type { SimEvent } from '../src/sim/state';
import { threatsTo, type Threat } from '../src/sim/threats';

let fails = 0;
const ok = (cond: unknown, what: string) => { if (!cond) { fails++; console.log('FAIL', what); } else console.log('ok  ', what); };
const X = 16, Y = 42;
/** The player (0) alone on an empty lane; everybody else idle at the far wall until sent in. */
function stage(skill = 0.62, humans = [0]) {
  const w = new World({ mode: 'toyrun', seed: 11, duration: 600, shoppers: 16, humans, skill, skipIntro: true, names: CONTESTANTS.map(c => c.name) } as any);
  while (w.ms.phase !== 'play') w.step();
  w.ms.segAt = 1e9;
  for (const s of w.shoppers) {
    s.state = 'foot'; s.x = 5 + s.id * 4.6; s.y = 77.4; s.protect = 0; s.cartId = -1;
    if (s.brain) { const b = s.brain as any; b.goal = { k: 'wait', id: -1, x: 9999, y: 0, t: 0, step: 0 }; b.thinkT = 1e9; b.scrapAt = b.ramAt = b.standAt = b.grudgeAt = b.looseAt = 1e9; }
  }
  for (const c of w.carts) { c.driver = -1; c.owner = -1; c.x = 5 + c.id * 4.6; c.y = 80.4; }
  for (const st of w.stands) st.drop = -1e9;
  const me = w.shoppers[0]; me.x = X; me.y = Y; me.yaw = me.aimYaw = me.cmd.aimYaw = 0;
  const seen: (SimEvent & { t: number })[] = [], list: Threat[] = [], shown: { t: number; id: number; kind: string; answer: string }[] = [];
  const run = (n: number, f?: () => void) => { for (let i = 0; i < n; i++) { f?.(); for (const t of threatsTo(w, me, list)) shown.push({ t: w.time, id: t.id, kind: t.kind, answer: t.answer }); w.step(); for (const e of w.events) seen.push({ ...e, t: w.time }); } };
  const send = (id: number, x: number, y: number, kind?: GadgetKind, at = 0) => { const s = w.shoppers[id]; s.x = x; s.y = y; s.yaw = s.aimYaw = Math.PI; if (kind) { s.gadget = freshGadget(kind); s.hands = false; } const b = s.brain as any; b.goal = { k: 'fight', id: at, x: 0, y: 0, t: 0, step: 0 }; b.tackleOk = false; b.strafeT = 1e9; return s; };
  return { w, me, seen, shown, run, send };
}

for (const [level, skill] of [['easy', 0.3], ['normal', 0.62], ['ruthless', 0.95]] as const) for (const kind of [undefined, 'noodle', 'bat'] as const) {
  const g = stage(skill); g.send(1, X + 1.7, Y, kind); g.run(420, () => { g.me.comp = 100; g.me.cmd.aimYaw = 0; });
  const hit = g.seen.find(e => e.type === 'hurt' && e.b === 0), first = g.shown.find(t => t.id === 1), warn = hit && first ? hit.t - first.t : 0;
  ok(hit && first!.answer === 'guard' && warn >= 0.33, `${level}, ${kind ?? 'fists'}: ${warn.toFixed(2)} s from the first sign to the first blow`);
}
{ // no blow, ever, without a sign first
  const g = stage(); for (const id of [1, 2, 3]) g.send(id, X + 2 + id * 0.6, Y - 1.4 + id * 0.7, id === 2 ? 'bat' : undefined);
  let most = 0; const T0 = g.w.time; g.run(60 * 25, () => { g.me.comp = 100; let n = 0; for (const s of g.w.shoppers) if (s.tellK && s.tellT > 0) n++; most = Math.max(most, n); for (const id of [1, 2, 3]) { const b = g.w.shoppers[id].brain as any; if (b.goal.k !== 'fight') { b.goal = { k: 'fight', id: 0, x: 0, y: 0, t: 0, step: 0 }; } } });
  const hits = g.seen.filter(e => e.type === 'hurt' && e.b === 0 && e.a! > 0), bare = hits.filter(e => !g.shown.some(t => t.id === e.a && t.t < e.t - 0.08 && t.t > e.t - 1.2));
  ok(hits.length > 8 && bare.length === 0, `three of them for ${Math.round(g.w.time - T0)} s: ${hits.length} blows, every one of them signalled`);
  ok(most === 1, `and one squares up at a time (most at once: ${most})`);
}
{ // hit them first
  const g = stage(0.3); const s = g.send(1, X + 1.4, Y); let told = false; g.run(200, () => { if (s.tellK && s.tellT > 0.1 && !told) { told = true; g.me.cmd.aimYaw = 0; g.me.cmd.attack = true; } });
  const jab = g.seen.find(e => e.type === 'jabHit' && e.a === 0), theirs = g.seen.find(e => e.type === 'jab' && e.a === 1);
  ok(told && jab && (!theirs || theirs.t > jab.t + 0.2), 'hitting a rival who is squaring up knocks it out of them');
}
{ // rivals do not bother with each other
  const g = stage(); g.send(1, X + 10, Y, undefined, 2); g.send(2, X + 8.6, Y, undefined, 1); g.run(300);
  ok(!g.seen.some(e => e.type === 'tell') && g.seen.some(e => e.type === 'hurt' && e.b !== 0), 'rivals fighting each other just swing');
}
{ // what answers what
  const kinds = (f: (g: ReturnType<typeof stage>) => void, n = 1) => { const g = stage(); f(g); g.shown.length = 0; g.run(n); return g.shown; };
  const say = (l: { kind: string; answer: string }[]) => l.map(t => t.kind + ':' + t.answer).join(' ') || 'nothing';
  const foe = (g: ReturnType<typeof stage>, x: number, y = Y) => { const s = g.w.shoppers[1]; s.x = x; s.y = y; s.yaw = s.aimYaw = s.cmd.aimYaw = Math.PI; return s; };
  let r = kinds(g => { const s = foe(g, X + 1.8); s.charge = 0.3; }); ok(say(r) === 'charge:dodge', `a wound-up punch wants a dodge (${say(r)})`);
  r = kinds(g => { const s = foe(g, X + 1.8); s.gadget = freshGadget('bat'); s.atkKind = 'homer'; s.charge = 0.5; }); ok(say(r) === 'homer:dodge', `so does a home-run swing (${say(r)})`);
  r = kinds(g => { const s = foe(g, X + 3); s.tackleT = 0.3; s.atkKind = 'tackle'; s.ddx = -1; s.ddy = 0; }); ok(say(r) === 'tackle:guard', `a flying tackle wants a guard (${say(r)})`);
  const cart = (y: number) => (g: ReturnType<typeof stage>) => { const s = foe(g, X + 7, y), c = g.w.carts[1]; s.state = 'cart'; s.cartId = 1; c.driver = 1; c.x = X + 6; c.y = y; c.yaw = Math.PI; c.vx = -10; c.vy = 0; c.speed = 10; };
  r = kinds(cart(Y)); ok(say(r) === 'cart:dodge', `a cart on our line wants a dodge (${say(r)})`);
  r = kinds(cart(Y + 2.2)); ok(say(r) === 'nothing', `one that will miss says nothing (${say(r)})`);
  r = kinds(g => { const s = foe(g, X + 1.8); s.yaw = s.aimYaw = 0; s.charge = 0.3; s.cmd.aimYaw = 0; }); ok(say(r) === 'nothing', `nor does a punch aimed at somebody else (${say(r)})`);
  r = kinds(g => { const s = foe(g, X + 3); g.me.gadget = freshGadget('blaster'); s.tackleT = 0.3; s.atkKind = 'tackle'; s.ddx = -1; s.ddy = 0; }); ok(say(r) === 'tackle:dodge', `with a blaster in hand there is no guard: dodge (${say(r)})`);
}
{ // stepping out of the way is noticed, once
  const g = stage(0.62, [0, 1]); const o = g.w.shoppers[1]; o.x = X + 1.4; o.y = Y; o.yaw = o.aimYaw = o.cmd.aimYaw = Math.PI; g.run(2); o.cmd.attack = true; g.run(3); g.me.cmd.dodge = true; g.me.cmd.my = 0; g.me.cmd.mx = 0; g.run(6);
  ok(g.seen.filter(e => e.type === 'evade' && e.a === 0 && e.b === 1).length === 1 && !g.seen.some(e => e.type === 'hurt' && e.b === 0), 'a punch dodged is called as a miss');
}
console.log(fails ? `${fails} FAILED` : 'all readable-fight checks passed');
process.exit(fails ? 1 : 0);

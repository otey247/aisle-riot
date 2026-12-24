// Launch ramps, checked without a screen: how far they throw, what they pay, what a landing does, and that nothing on
// wheels can be thrown somewhere it cannot drive away from.
//   npx esbuild tools/ramp-check.ts --bundle --platform=node --outfile=out/ramp-check.cjs --log-level=error
//   node out/ramp-check.cjs [rules|fuzz] [part/of]     (fuzz 1/2 and fuzz 2/2 can run side by side)
import { World } from '../src/sim/world';
import { rampSites, uphill, type RampSite } from '../src/sim/ramps';
import { T, STORE, DEPT_SHORT } from '../src/sim/defs';
import { deptAt } from '../src/sim/map';
import { Rng } from '../src/sim/util';
import { cartFree } from '../src/sim/interact';
import type { EvType, SimEvent, Shopper } from '../src/sim/state';

let bad = 0, good = 0;
const ok = (name: string, pass: boolean, got: unknown = '') => { if (pass) { good++; console.log('ok   ' + name); } else { bad++; console.log('FAIL ' + name + ' — ' + JSON.stringify(got)); } };

function world(shoppers = 3, mode: 'toyrun' | 'lss' = 'toyrun'): World {
  const w = new World({ mode, seed: 5, duration: 600, shoppers, humans: Array.from({ length: shoppers }, (_, i) => i), skill: 0.5, skipIntro: true });
  for (let i = 0; w.ms.phase !== 'play' && i < 2000; i++) w.step();
  w.ms.segAt = 1e9; // no show segment wandering through the test
  for (const s of w.shoppers) { s.protect = 0; if (s.id) { s.x = 42 + s.id * 1.5; s.y = 78; w.carts[s.cartId].x = 60 + s.id * 2; w.carts[s.cartId].y = 78; } }
  return w;
}
const aim = (q: RampSite) => Math.atan2(q.y - q.ry, q.x - q.rx);
/** put a driver at the start of a run-up, already rolling */
function mount(w: World, s: Shopper, q: RampSite, speed: number, side = 0, skew = 0) {
  const c = w.carts[s.cartId], a = aim(q);
  Object.assign(c, { x: q.rx - Math.sin(a) * side, y: q.ry + Math.cos(a) * side, z: 0, vz: 0, yaw: a + skew, vx: Math.cos(a + skew) * speed, vy: Math.sin(a + skew) * speed, driver: s.id, fly: 0, ramp: -1, air: false });
  Object.assign(s, { state: 'cart', downT: 0, stun: 0, noGrip: 0, protect: 0, downImm: 0 });
  return c;
}
/** drive until the wheels are down again (or time is up), returning everything that happened */
function fly(w: World, s: Shopper, drive: (t: number, fly: number) => void, secs = 5): SimEvent[] {
  const ev: SimEvent[] = []; let up = false;
  for (let i = 0; i < secs * 60; i++) {
    const c = w.carts[s.cartId];
    Object.assign(s.cmd, { throttle: 1, steer: 0, sprint: false, dodge: false, taunt: false, release: false, attack: false });
    drive(i / 60, c.fly); w.step(); ev.push(...w.events);
    if (c.fly > 0) up = true; else if (up) break;
  }
  return ev;
}
const find = (ev: SimEvent[], t: EvType) => ev.find(e => e.type === t);
const count = (ev: SimEvent[], t: EvType) => ev.filter(e => e.type === t).length;

function rules() {
  const w0 = world(), sites = rampSites(w0.map, w0.nav), over = sites.filter(q => q.over && q.dash), flat = sites.filter(q => !q.over && q.dash && deptAt(q.x, q.y) !== 4);
  ok('there is room for a ramp in every department but the court', [0, 1, 2, 3, 5, 6, 7, 8].every(d => sites.some(q => deptAt(q.x, q.y) === d)), DEPT_SHORT.filter((_, d) => !sites.some(q => deptAt(q.x, q.y) === d)));
  const q = flat[Math.floor(flat.length / 2)];
  const jump = (speed: number, sprint: boolean, o: { trickAt?: number; brake?: boolean; site?: RampSite; load?: boolean } = {}) => {
    const w = world(), s = w.shoppers[0], at = o.site ?? q;
    const p = w.addPiece('ramp', 0, at.x, at.y, at.rot);
    if (o.load) for (const it of w.items) { if (cartFree(w, w.carts[0]) <= 0) break; if (it.loc === 0 && w.bulkOf([it.id]) <= cartFree(w, w.carts[0])) w.moveItem(it, 3, 0); }
    mount(w, s, at, speed);
    let peak = 0; const ev = fly(w, s, (t, f) => { s.cmd.sprint = sprint; peak = Math.max(peak, w.carts[0].z); if (f > 0 && o.brake) { s.cmd.throttle = -1; s.cmd.dodge = true; } if (o.trickAt !== undefined && f >= o.trickAt && f < o.trickAt + 0.05) s.cmd.taunt = true; });
    return { w, s, p, ev, peak, dist: (find(ev, 'cartLand')?.n ?? 0) / 10 };
  };
  const jog = jump(3, false), dash = jump(6.5, true), brake = jump(6.5, true, { brake: true }), full = jump(6.5, true, { load: true });
  ok('a jog into the booster carries 7.5 to 10 m', jog.dist >= 7.5 && jog.dist <= 10, jog.dist);
  ok('a dash carries 11.5 to 15 m', dash.dist >= 11.5 && dash.dist <= 15, dash.dist);
  ok('it clears a shelf row (2.2 m) and never a partition (3.8 m)', dash.peak > 2.6 && dash.peak < 3.6, dash.peak);
  ok('a foot out behind brings it down shorter', brake.dist < dash.dist - 1.5, [brake.dist, dash.dist]);
  ok('a full cart does not fly as far', full.dist < dash.dist - 0.8, [full.dist, dash.dist]);
  ok('a jump pays one box and stamps the card', jog.s.prize === 1 && jog.s.flown.length === 1, [jog.s.prize, jog.s.flown]);
  const tr = jump(6.5, true, { trickAt: 0.05 }), late = jump(6.5, true, { trickAt: 0.95 });
  ok('a landed trick doubles it', tr.s.prize === 2 && count(tr.ev, 'trick') === 1 && !find(tr.ev, 'wipeout'), [tr.s.prize, tr.ev.map(e => e.type).filter(t => t === 'trick' || t === 'wipeout')]);
  ok('coming down half way through one is a wipeout: off the cart, no box', late.s.prize === 0 && late.s.state === 'foot' && !!find(late.ev, 'wipeout'), [late.s.prize, late.s.state]);
  { // the same ramp again, then a rival's
    const { w, s } = jump(6.5, true); mount(w, s, q, 6.5); fly(w, s, () => { s.cmd.sprint = true; });
    ok('the same ramp pays once', s.prize === 1 && s.stat.jumps === 2, [s.prize, s.stat.jumps]);
    const o = w.shoppers[1]; mount(w, o, q, 6.5); fly(w, o, () => { o.cmd.sprint = true; });
    ok('it pays a rival too, and its builder gets a cut', o.prize === 1 && s.prize === 2, [o.prize, s.prize]);
    const o2 = w.shoppers[2]; mount(w, o2, q, 6.5); fly(w, o2, () => { o2.cmd.sprint = true; });
    ok('but only one cut', o2.prize === 1 && s.prize === 2, [o2.prize, s.prize]);
  }
  { // a whole card
    const w = world(), s = w.shoppers[0]; const got: number[] = [];
    for (let k = 0; k < 6; k++) { const p = w.addPiece('ramp', 1, q.x, q.y, q.rot); p.paid = true; mount(w, s, q, 6.5); fly(w, s, () => { s.cmd.sprint = true; }); got.push(s.prize); w.removePiece(p, 'dismantle'); }
    ok('four ramps fill the card, with a bonus, and then it stops', got.join() === [1, 2, 3, 4 + T.flyerBonus, 4 + T.flyerBonus, 4 + T.flyerBonus].join(), got);
  }
  { // Last Shopper Standing pays composure
    const w = world(3, 'lss'), s = w.shoppers[0]; w.addPiece('ramp', 0, q.x, q.y, q.rot); s.comp = 40; s.lastHurt = w.time; mount(w, s, q, 6.5); fly(w, s, () => { s.cmd.sprint = true; });
    ok('Last Shopper Standing pays in composure', s.comp >= 40 + T.prizeComp - 1 && s.prize === 0, [s.comp, s.prize]);
  }
  // ---- landings
  const landOn = (setup: (v: Shopper, w: World) => void, each: (v: Shopper, w: World) => void = () => {}) => {
    const w = world(), s = w.shoppers[0], v = w.shoppers[1], a = aim(q); w.addPiece('ramp', 0, q.x, q.y, q.rot);
    v.x = q.x + Math.cos(a) * (1.5 + dash.dist); v.y = q.y + Math.sin(a) * (1.5 + dash.dist); setup(v, w); mount(w, s, q, 6.5);
    return { w, s, v, ev: fly(w, s, () => { s.cmd.sprint = true; each(v, w); }) };
  };
  const hit = landOn(() => {}), dodge = landOn(() => {}, v => { v.dodgeT = 0.2; });
  ok('whoever is under the wheels goes down', !!find(hit.ev, 'slam') && hit.v.downT > 0 && hit.v.comp < T.composure, [hit.v.downT, hit.v.comp]);
  ok('a dodge gets out from under it', !find(dodge.ev, 'slam') && dodge.v.downT <= 0 && !!find(dodge.ev, 'evade'), [dodge.v.downT]);
  { const w = world(), s = w.shoppers[0], a = aim(q); w.addPiece('ramp', 0, q.x, q.y, q.rot);
    for (const k of [1, 2]) { const v = w.shoppers[k]; v.x = q.x + Math.cos(a) * (1.5 + dash.dist) + Math.sin(a) * (k * 2 - 3) * 0.7; v.y = q.y + Math.sin(a) * (1.5 + dash.dist) - Math.cos(a) * (k * 2 - 3) * 0.7; }
    mount(w, s, q, 6.5); const ev = fly(w, s, () => { s.cmd.sprint = true; });
    ok('two at once is a strike', !!find(ev, 'strike') && s.stat.strikes === 1, [count(ev, 'slam'), s.stat.strikes]); }
  { const w = world(), s = w.shoppers[0], a = aim(q); w.addPiece('ramp', 0, q.x, q.y, q.rot);
    const r = (q.rot + 0) % 4, mine = w.addPiece('wall', 0, q.x + Math.cos(a) * 14.6, q.y + Math.sin(a) * 14.6, r), theirs = w.addPiece('wall', 1, q.x + Math.cos(a) * 5, q.y + Math.sin(a) * 5, r);
    mount(w, s, q, 3); const ev = fly(w, s, () => {});
    ok('it goes through a rival wall in the way', !theirs.alive || w.carts[0].hops > 0 || (find(ev, 'cartLand')?.n ?? 0) > 60, [theirs.alive, find(ev, 'cartLand')?.n]);
    ok('and leaves our own alone', mine.alive); }
  { // a ride-on car flies as well
    const w = world(), s = w.shoppers[0], r = w.rides[0], a = aim(q); w.addPiece('ramp', 0, q.x, q.y, q.rot);
    Object.assign(r, { x: q.rx, y: q.ry, yaw: a, vx: Math.cos(a) * 8, vy: Math.sin(a) * 8, driver: 0 }); Object.assign(s, { state: 'ride', rideId: 0 });
    let top = 0; const ev: SimEvent[] = []; for (let i = 0; i < 180; i++) { Object.assign(s.cmd, { throttle: 1, steer: 0 }); w.step(); ev.push(...w.events); top = Math.max(top, r.z); if (find(ev, 'cartLand')) break; }
    ok('a ride-on car flies too', top > 1.8 && s.flown.length === 1 && s.state === 'ride', [top, s.flown, s.state]); }
  { const j = over.length ? jump(6.5, true, { site: over[0] }) : null; ok('the shelf-hopping spots really go over a shelf', !!j && j.dist > 11 && j.s.flown.length === 1, j?.dist); }
  { // backwards up a ramp, and rolling off the side of one, are not jumps
    const w = world(), s = w.shoppers[0], p = w.addPiece('ramp', 0, q.x, q.y, q.rot), u = uphill(p), c = mount(w, s, q, 5);
    Object.assign(c, { x: q.x - u.y * 3, y: q.y + u.x * 3, yaw: Math.atan2(-u.x, u.y), vx: u.y * 6, vy: -u.x * 6 }); const ev = fly(w, s, () => {}, 2);
    ok('driving across the side of a ramp is not a jump', !find(ev, 'launch') && !find(ev, 'bigAir'), ev.map(e => e.type)); }
}

// Every ramp spot in the store, taken at every speed and angle a player might: down within a few seconds, inside the
// store, never left standing in or on something it cannot drive off.
/** everywhere the cart itself fits, found by rolling its real radius out from the main aisle */
function reach(w: World): (x: number, y: number) => boolean {
  const E = 0.125, O = -8, N = Math.round(100 / E), at = new Uint8Array(N * N), st = [Math.round((42 - O) / E) + N * Math.round((78 - O) / E)];
  at[st[0]] = 1;
  while (st.length) { const i = st.pop()!, c = i % N, r = (i - c) / N;
    for (const [p, q] of [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]]) { const j = p + N * q; if (p < 0 || q < 0 || p >= N || q >= N || at[j]) continue; w.collide(O + p * E, O + q * E, T.cartR + 0.02, 0, true); if (!w.hit) { at[j] = 1; st.push(j); } } }
  return (x, y) => { const c = Math.round((x - O) / E), r = Math.round((y - O) / E); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (at[c + a + N * (r + b)]) return true; return false; };
}
function fuzz(part: number, of: number) {
  let w = world(2), s = w.shoppers[0]; const sites = rampSites(w.map, w.nav), rng = new Rng(77 + part), fits = reach(w);
  const N = 1500; let launched = 0, longest = 0, worstAir = 0, hop = 0; const fails: string[] = [];
  for (let k = 0; k < N; k++) {
    if (k % 80 === 79) { w = world(2); s = w.shoppers[0]; } // (before the closing buzzer)
    const q = sites[rng.int(sites.length)], p = w.addPiece('ramp', 0, q.x, q.y, q.rot), boost = rng.chance(0.3), steer = rng.range(-1, 1), sprint = rng.chance(0.6), brake = rng.chance(0.2), trick = rng.chance(0.3) ? rng.range(0, 1) : 9;
    const c = mount(w, s, q, rng.range(1, 10), rng.range(-1.1, 1.1), rng.range(-0.35, 0.35)); s.boostCd = 0; s.comp = T.composure;
    let air = 0;
    const ev = fly(w, s, (t, f) => { s.cmd.sprint = sprint; if (boost && t < 0.1) s.cmd.attack = true; if (f > 0) { air = f; s.cmd.steer = steer; if (brake) s.cmd.dodge = true; if (f > trick) s.cmd.taunt = true; } }, 6);
    for (let i = 0; i < 40; i++) { Object.assign(s.cmd, { throttle: 0, steer: 0, dodge: true, taunt: false, attack: false, sprint: false }); w.step(); }
    if (find(ev, 'launch')) launched++;
    longest = Math.max(longest, (find(ev, 'cartLand')?.n ?? 0) / 10); worstAir = Math.max(worstAir, air); if (count(ev, 'cartCrash')) hop++;
    const why: string[] = [];
    w.removePiece(p, 'dismantle'); for (let i = 0; i < 40; i++) w.step();
    if (!(c.x > -7 && c.y > -7 && c.x < STORE + 7 && c.y < STORE + 7)) why.push('outside');
    if (c.fly > 0) why.push('still flying');
    if (c.z > 0.05 && w.groundAt(c.x, c.y, c.z, true) < c.z - 0.05) why.push('hanging');
    for (const o of w.map.solids) if (!o.walk && c.x > o.x0 + 0.05 && c.x < o.x1 - 0.05 && c.y > o.y0 + 0.05 && c.y < o.y1 - 0.05) { why.push(`inside a fixture (top ${o.top}, z ${c.z.toFixed(2)})`); break; }
    if (air > 4) why.push(`${air.toFixed(1)} s in the air, ${c.hops} hops`);
    // (up on a display stage is fine: it rolls off the edge)
    const stage = c.z > 0.3 && Math.abs(w.groundAt(c.x, c.y, c.z, true) - c.z) < 0.1;
    if (!stage && !fits(c.x, c.y)) why.push(`no way back (z ${c.z.toFixed(2)})`);
    if (why.length) fails.push(`${why.join(', ')} at ${c.x.toFixed(1)},${c.y.toFixed(1)} from ramp ${q.x},${q.y} rot ${q.rot}`);
    if (s.state !== 'cart') { Object.assign(s, { state: 'foot', downT: 0, x: 42, y: 78, z: 0, vz: 0, kx: 0, ky: 0, flyT: 0 }); }
    if (w.events.length > 200) w.events.length = 0;
  }
  console.log(`     fuzz ${part}/${of}: ${N} runs, ${launched} launches, ${hop} clipped something, longest ${longest.toFixed(1)} m, longest in the air ${worstAir.toFixed(2)} s`);
  ok('most runs at a ramp, however crooked, are launches', launched > N * 0.6, launched);
  ok('every cart comes down somewhere it can drive away from', !fails.length, fails.slice(0, 8).concat(String(fails.length)));
}

const what = process.argv[2] ?? 'all', [a, b] = (process.argv[3] ?? '1/1').split('/').map(Number);
if (what !== 'fuzz') rules();
if (what !== 'rules') fuzz(a, b);
console.log(bad ? `${bad} failed, ${good} ok` : `all ${good} ok`);
process.exit(bad ? 1 : 0);

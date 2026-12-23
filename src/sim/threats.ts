// What is about to hit this shopper, from whom, how soon, and what answers it. Read-only: the HUD's warnings, their sounds
// and the measurements in tools/sim-tells.ts all ask here, so what is shown is what is coming.
import { T } from './defs';
import type { World } from './world';
import type { Shopper } from './state';
import { angleDiff, clamp } from './util';

export type Answer = 'guard' | 'dodge' | 'none';
export type ThreatKind = 'jab' | 'haymaker' | 'charge' | 'tackle' | 'bat' | 'homer' | 'noodle' | 'blaster' | 'balls' | 'gunk' | 'cart';
export interface Threat {
  id: number; // who
  kind: ThreatKind;
  answer: Answer;
  eta: number; // seconds until it can land
  k: number; // how far along it is, 0..1
}
// a raised guard stops these; it only softens a bat, so that counts as an answer too. Everything else has to miss.
const GUARDS: Record<ThreatKind, boolean> = { jab: true, haymaker: true, tackle: true, bat: true, noodle: true, blaster: true, balls: true, charge: false, homer: false, gunk: false, cart: false };
export const guardStops = (k: ThreatKind) => GUARDS[k];
const WIND: Record<string, number> = { jab: T.jabWind, haymaker: T.haymakerWind, bat: T.batWind, noodle: T.noodleWind, charge: 0.12, homer: 0.1, balls: T.ballWind, gunk: T.gunkWind };
const REACH: Record<string, number> = { jab: T.jabRange, haymaker: T.jabRange, charge: T.chargeRange, bat: T.batRange, homer: T.batRange, noodle: T.noodleRange };

/** Can they put a guard up at all: on their feet, and not with a throwing or shooting toy (or the golden box) in hand. */
export function canGuard(s: Shopper): boolean {
  const g = s.gadget;
  return s.state === 'foot' && !s.gold && !(g && !s.hands && (g.kind === 'blaster' || g.kind === 'balls' || g.kind === 'gunk'));
}

const pool: Threat[] = [];
/** Everything on its way to `me`, soonest first. The array and its entries are reused by the next call. */
export function threatsTo(w: World, me: Shopper, out: Threat[]): Threat[] {
  out.length = 0;
  if (me.state === 'ko' || me.state === 'out' || me.protect > 0) return out;
  const guard = canGuard(me);
  let n = 0;
  const add = (id: number, kind: ThreatKind, eta: number, k: number) => {
    const t = pool[n] ??= { id: 0, kind: 'jab', answer: 'none', eta: 0, k: 0 }; n++;
    t.id = id; t.kind = kind; t.eta = Math.max(0, eta); t.k = clamp(k, 0, 1);
    t.answer = me.state !== 'foot' ? 'none' : GUARDS[kind] && guard ? 'guard' : 'dodge';
    out.push(t);
  };
  for (const o of w.shoppers) {
    if (o === me || o.state === 'ko' || o.state === 'out' || o.downT > 0 || o.stun > 0.05) continue;
    const dx = me.x - o.x, dy = me.y - o.y, d = Math.hypot(dx, dy) || 1e-6;
    if (d > 17 || Math.abs(o.z - me.z) > 1.4) continue;
    const at = Math.atan2(dy, dx), off = (yaw: number) => Math.abs(angleDiff(yaw, at));
    if (o.state === 'cart' || o.state === 'ride') {
      // on a line that ends here, fast enough to floor somebody
      const v = o.state === 'cart' ? w.carts[o.cartId] : w.rides[o.rideId];
      if (!v || v.speed < T.impactSpeed - 0.6 || d > 11 || (me.state !== 'foot' && me.state !== 'cart')) continue;
      const a = Math.atan2(v.vy, v.vx), miss = Math.sin(off(a)) * d;
      if (off(a) < 1.2 && miss < 1 && d / v.speed < 1.25) add(o.id, 'cart', (d - 0.9) / v.speed, 1 - d / v.speed / 1.25);
      continue;
    }
    if (o.tackleT > 0) { if (d < 5 && off(Math.atan2(o.ddy, o.ddx)) < 0.6) add(o.id, 'tackle', (d - 0.9) / T.tackleSpeed, 1); continue; }
    if (o.charge > 0.12) {
      // held as long as they like once it is ready, so the ring fills to "any moment now"
      const homer = o.atkKind === 'homer';
      if (d < (homer ? T.batRange : T.chargeRange) + 1.6 && off(o.aimYaw) < 0.8) add(o.id, homer ? 'homer' : 'charge', Math.max(0.1, (homer ? T.homerMin : T.chargeMin) - o.charge + 0.1), o.charge / T.chargeMin);
      continue;
    }
    const k = o.atkKind;
    if (o.atkT > 0 && k in WIND) {
      const wind = WIND[k];
      if (k === 'balls' || k === 'gunk') { if (d < 15 && off(o.aimYaw) < 0.2) add(o.id, k, o.atkT + d / T.ballSpeed, 1 - o.atkT / wind); }
      else if (d < REACH[k] + T.shopperR + 0.7 && off(o.aimYaw) < 1.1) add(o.id, k as ThreatKind, o.atkT, 1);
      continue;
    }
    if (o.tellK && o.tellOn === me.id) {
      const tk = o.tellK, melee = tk !== 'tackle' && tk !== 'blaster', wind = melee ? WIND[tk] : tk === 'tackle' ? 0.16 : d / T.dartSpeed;
      if (!melee || d < REACH[tk] + 2.6) add(o.id, tk, Math.max(0, o.tellT) + wind, 1 - Math.max(0, o.tellT) / Math.max(0.01, o.tellD));
      continue;
    }
    // between the punches of a combination, or mid-clip: more of the same
    if (o.combo > 0 && o.combo < 3 && o.comboT > 0 && d < T.noodleRange + 0.5 && off(o.aimYaw) < 0.45) { add(o.id, o.gadget && !o.hands && o.gadget.kind === 'noodle' ? 'noodle' : 'jab', Math.max(0.1, o.atkCd), 1); continue; }
    if (o.fireCd > 0 && o.gadget && o.gadget.kind === 'blaster' && o.gadget.ammo > 0 && off(o.aimYaw) < 0.24) add(o.id, 'blaster', o.fireCd + d / T.dartSpeed, 1);
  }
  for (const p of w.projs) {
    if (p.dead || p.kind !== 'ball' || p.owner < 0 || p.owner === me.id) continue;
    const dx = me.x - p.x, dy = me.y - p.y, d = Math.hypot(dx, dy), v = Math.hypot(p.vx, p.vy);
    if (v < 8 || d > 14 || out.some(t => t.id === p.owner)) continue;
    const a = Math.abs(angleDiff(Math.atan2(p.vy, p.vx), Math.atan2(dy, dx)));
    if (a < 1 && Math.sin(a) * d < 0.8) add(p.owner, 'balls', d / v, 1);
  }
  return out.sort((a, b) => a.eta - b.eta || a.id - b.id);
}

// Floor hazards: gunk puddles (slippery underfoot, no grip for carts) and scattered marbles (trip runners, spin wheels).
import { T, TICK } from './defs';
import type { World } from './world';
import { Hazard, Shopper } from './state';
import { hurt, knockdown, releaseHandle, exitRide } from './shopper';
import { deptAt } from './map';

const dt = TICK;

// A pratfall on a hazard. Returns true if the shopper actually went down.
function slip(w: World, v: Shopper, h: Hazard, down: number, dmg: number): boolean {
  if (dmg > 0) hurt(w, v, dmg, h.owner === v.id ? -1 : h.owner, h.kind, 0, 0, 0.2);
  if (v.state === 'ko' || v.state === 'out') return true;
  const vx = v.vx, vy = v.vy;
  if (!knockdown(w, v, h.owner === v.id ? -1 : h.owner, h.kind, down)) { v.slipImm = 0.6; return false; }
  // feet go out from under them: they keep sliding the way they were heading
  v.kx = vx * 0.9; v.ky = vy * 0.9; v.vx = v.vy = 0;
  v.slipImm = T.slipImmune;
  if (h.owner >= 0 && h.owner !== v.id) w.shoppers[h.owner].stat.slips++;
  w.emit('slip', { a: v.id, b: h.owner, k: h.kind, x: v.x, y: v.y });
  return true;
}

export function stepHazards(w: World) {
  const hs = w.hazards;
  if (!hs.length) return;
  for (let i = 0; i < hs.length; i++) {
    const h = hs[i];
    if (h.dead) continue;
    h.life -= dt;
    if (h.life <= 0 || w.closed[deptAt(h.x, h.y)]) { w.endHazard(h); continue; }
    const r2 = h.r * h.r;
    for (const s of w.shoppers) {
      if (s.state === 'ko' || s.state === 'out' || s.protect > 0) continue;
      const dx = s.x - h.x, dy = s.y - h.y;
      if (dx * dx + dy * dy > r2 || s.z > 0.6) continue;
      if (h.kind === 'gunk') {
        if (s.state !== 'foot' || s.downT > 0) continue;
        // sprint, dodge or dive through it and the floor wins; walk and it only drags at the shoes
        if (s.speed > T.slipSpeed && s.slipImm <= 0 && s.vaultT <= 0) slip(w, s, h, T.slipDown, 0);
        else s.gunkT = Math.max(s.gunkT, 0.3);
      } else {
        if (s.id === h.owner || s.slipImm > 0) continue;
        if (s.state === 'foot') {
          if (s.downT > 0 || s.vaultT > 0 || s.speed <= T.marblesSpeed) continue;
          if (slip(w, s, h, T.marblesDown, T.marblesDmg)) h.uses--;
        } else if (s.state === 'cart') {
          const c = w.carts[s.cartId];
          if (c.speed <= T.marblesCartSpeed || c.air) continue;
          // the casters find the marbles: the cart snaps sideways and sheds speed
          const side = w.rng.chance(0.5) ? 1 : -1;
          c.yawRate += side * 6.5; c.yaw += side * 0.35;
          const fast = c.speed >= T.impactSpeed;
          c.vx *= 0.6; c.vy *= 0.6;
          s.slipImm = T.slipImmune; h.uses--;
          if (h.owner >= 0) w.shoppers[h.owner].stat.slips++;
          w.emit('slip', { a: s.id, b: h.owner, k: 'marbles', x: c.x, y: c.y });
          if (fast) releaseHandle(w, s, true);
        } else if (s.state === 'ride') {
          const r = w.rides[s.rideId];
          if (r.speed <= T.marblesCartSpeed) continue;
          const side = w.rng.chance(0.5) ? 1 : -1;
          r.yaw += side * 1.3; r.vx *= 0.45; r.vy *= 0.45;
          s.slipImm = T.slipImmune; h.uses--;
          if (h.owner >= 0) w.shoppers[h.owner].stat.slips++;
          w.emit('slip', { a: s.id, b: h.owner, k: 'marbles', x: r.x, y: r.y });
          if (r.speed >= 10) exitRide(w, s, true);
        }
      }
      if (h.uses <= 0) break;
    }
    if (h.uses <= 0) w.endHazard(h);
  }
  // compact
  let n = 0;
  for (let i = 0; i < hs.length; i++) if (!hs[i].dead) hs[n++] = hs[i];
  hs.length = n;
}

// The hold on a blow, and the slow motion of somebody going down, in a match that other people are in. That one stops for
// nobody. So it is only the two of them who stop, and only on the picture: they are drawn where they were for as long as
// the blow is held, and then hurried through everything they have done since until they are where the match has them.
// Everybody else, the lens and the controls go on. (A match on one machine really does stop: main.ts.)
import type { World } from '../../sim/world';
import type { Interp } from './interp';

/** how much faster than life they catch up */
const HURRY = 0.9;
/** the pace somebody reels at who has been seen to be hit hard, until the match says what came of it */
const REEL = 0.35;
/** and never further behind than this, seconds */
const MOST = 0.32;
/** in one frame they cannot have come further than this, metres: they are somewhere else altogether, and are shown there */
const JUMP = 2.5;

type Of = 'shoppers' | 'carts' | 'rides';
interface At { t: number; x: number; y: number; z: number; yaw: number }
interface Body { of: Of; id: number; /** whose blow it is: the wheels stop with whoever is on them */ who: number; stop: number; reel: number; lag: number; trail: At[] }

export class Held {
  private now = 0; private bodies: Body[] = [];

  reset() { this.bodies.length = 0; }
  /** `who` is held for this long, seconds, with whatever they are on. From how they are drawn now. Then, if what came of it
   *  is not known yet, they reel for `reel` seconds at most */
  stop(w: World, rs: Interp, who: number, secs: number, reel = 0) {
    const s = w.shoppers[who]; if (!s || !(secs > 0)) return;
    const hold = (of: Of, id: number) => { const b = this.body(rs, of, id, who); b.stop = Math.max(b.stop, secs); b.reel = Math.max(b.reel, reel); };
    hold('shoppers', who); if (s.state === 'cart') hold('carts', s.cartId); else if (s.state === 'ride') hold('rides', s.rideId);
  }
  /** it is known what came of the blow that they were being held for */
  free(who: number) { for (const b of this.bodies) if (b.who === who) b.stop = b.reel = 0; }
  /** how far behind the match somebody is drawn, seconds */
  behind(who: number) { return this.bodies.find(b => b.of === 'shoppers' && b.id === who)?.lag ?? 0; }

  private body(rs: Interp, of: Of, id: number, who: number): Body {
    let b = this.bodies.find(b => b.of === of && b.id === id);
    if (!b) { const p = rs[of][id]; b = { of, id, who, stop: 0, reel: 0, lag: 0, trail: [{ t: this.now, x: p.x, y: p.y, z: p.z, yaw: p.yaw }] }; this.bodies.push(b); }
    b.who = who; return b;
  }

  /** `dt` seconds on. `rs` has everybody where the match has them; whoever is being held is put back where they were.
   *  `slow`: these go at that pace for now, 0..1. */
  step(dt: number, w: World, rs: Interp, slow: readonly number[], pace: number) {
    this.now += dt; rs.pace.fill(1); rs.lag.fill(0);
    if (pace < 1) for (const id of slow) if (w.shoppers[id]) this.body(rs, 'shoppers', id, id);
    if (!this.bodies.length) return;
    this.bodies = this.bodies.filter(b => {
      const p = rs[b.of][b.id], last = b.trail[b.trail.length - 1];
      if (!p || !last || Math.abs(p.x - last.x) + Math.abs(p.y - last.y) > JUMP) return false;
      b.trail.push({ t: this.now, x: p.x, y: p.y, z: p.z, yaw: p.yaw });
      const reeling = b.stop <= 0 && b.reel > 0;
      let k = b.stop > 0 ? 0 : pace < 1 && slow.includes(b.who) ? pace : b.reel > 0 ? REEL : b.lag > 0 ? 1 + HURRY : 1;
      if (b.stop > 0) b.stop = Math.max(0, b.stop - dt); else b.reel = Math.max(0, b.reel - dt);
      if (k < 1 && b.lag >= MOST) k = 1;
      const was = b.lag; b.lag = Math.max(0, Math.min(MOST, b.lag + dt * (1 - k)));
      if (dt > 0) k = 1 - (b.lag - was) / dt; // (as much of it as there was left to do)
      if (b.of === 'shoppers') { rs.pace[b.id] = reeling ? 1 : k; rs.lag[b.id] = b.lag; } // (only where they are going waits: they are rocked back at full speed)
      if (b.lag <= 0) return b.stop > 0 || b.reel > 0 || (pace < 1 && slow.includes(b.who));
      const t = this.now - b.lag; while (b.trail.length > 2 && b.trail[1].t <= t) b.trail.shift();
      const [a, c] = b.trail, u = c.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (c.t - a.t))) : 1;
      p.x = a.x + (c.x - a.x) * u; p.y = a.y + (c.y - a.y) * u; p.z = a.z + (c.z - a.z) * u;
      p.yaw = a.yaw + Math.atan2(Math.sin(c.yaw - a.yaw), Math.cos(c.yaw - a.yaw)) * u;
      return true;
    });
  }
}

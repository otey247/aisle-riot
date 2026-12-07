// Render-rate interpolation between fixed 60 Hz simulation ticks.
import type { World } from '../../sim/world';
import { wrapAngle } from '../../sim/util';

export interface Pose { x: number; y: number; z: number; yaw: number; px: number; py: number; pz: number; pyaw: number; }
const mk = (): Pose => ({ x: 0, y: 0, z: 0, yaw: 0, px: 0, py: 0, pz: 0, pyaw: 0 });

export class Interp {
  shoppers: Pose[] = [];
  carts: Pose[] = [];
  rides: Pose[] = [];
  alpha = 1;

  reset(w: World) {
    this.shoppers = w.shoppers.map(mk); this.carts = w.carts.map(mk); this.rides = w.rides.map(mk);
    this.pre(w); this.blend(w, 1);
  }
  // call immediately before every World.step()
  pre(w: World) {
    for (let i = 0; i < w.shoppers.length; i++) { const s = w.shoppers[i], p = this.shoppers[i]; p.px = s.x; p.py = s.y; p.pz = s.z; p.pyaw = s.yaw; }
    for (let i = 0; i < w.carts.length; i++) { const s = w.carts[i], p = this.carts[i]; p.px = s.x; p.py = s.y; p.pz = s.z; p.pyaw = s.yaw; }
    for (let i = 0; i < w.rides.length; i++) { const s = w.rides[i], p = this.rides[i]; p.px = s.x; p.py = s.y; p.pz = s.z; p.pyaw = s.yaw; }
  }
  blend(w: World, a: number) {
    this.alpha = a;
    const f = (p: Pose, s: { x: number; y: number; z: number; yaw: number }) => {
      if (Math.abs(s.x - p.px) + Math.abs(s.y - p.py) > 2.5) { p.x = s.x; p.y = s.y; p.z = s.z; p.yaw = s.yaw; return; } // teleport
      p.x = p.px + (s.x - p.px) * a; p.y = p.py + (s.y - p.py) * a; p.z = p.pz + (s.z - p.pz) * a;
      p.yaw = p.pyaw + wrapAngle(s.yaw - p.pyaw) * a;
    };
    for (let i = 0; i < w.shoppers.length; i++) f(this.shoppers[i], w.shoppers[i]);
    for (let i = 0; i < w.carts.length; i++) f(this.carts[i], w.carts[i]);
    for (let i = 0; i < w.rides.length; i++) f(this.rides[i], w.rides[i]);
  }
}

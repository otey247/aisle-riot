// Whose name is up. A store of sixteen kids wearing name tags is a wall of text exactly when it matters most, so only the
// few who count right now get one: whoever is about to hit us, whoever we have just traded blows with, whoever has our
// cart or a price on their head, and in quiet moments the nearest faces near the middle of the picture. Tags that would
// sit on top of each other are stacked, and one that cannot be is dropped.
import type * as THREE from 'three';
import type { World } from '../../sim/world';
import type { SimEvent } from '../../sim/state';
import type { Interp } from './interp';

const FIGHT = 5; // seconds a blow keeps the two of them relevant to each other
const HALF_W = 0.52, HALF_H = 0.2, DOWN = 0.05; // half a tag with its health bar under it at scale 1, metres, and how far below the anchor that is centred
export const TAG_MAX = { fight: 3, calm: 4 };
export const tagScale = (near: number) => Math.min(1.5, Math.max(0.12, near / 7.5));

export class TagPicker {
  readonly alpha = new Float32Array(64);
  readonly lift = new Float32Array(64); // metres above the usual height
  private want = new Float32Array(64);
  private rank = new Float32Array(64);
  private blow = new Float32Array(64).fill(-99);
  private order: number[] = [];
  private put: { x: number; y: number; w: number; h: number }[] = [];
  private world: World | null = null;
  fighting = false;

  /** Remember who we have been trading blows with. */
  note(ev: SimEvent, w: World, me: number) {
    if (w !== this.world) this.reset(w);
    if (ev.type !== 'hurt' && ev.type !== 'braceBlock' && ev.type !== 'evade') return;
    const a = ev.a ?? -1, b = ev.b ?? -1;
    if (a === me && b >= 0) this.blow[b] = w.time; else if (b === me && a >= 0) this.blow[a] = w.time;
  }
  private reset(w: World) { this.world = w; this.blow.fill(-99); this.alpha.fill(0); this.lift.fill(0); this.want.fill(0); }

  /**
   * chase: a player's camera (otherwise a broadcast shot, where the nearest few do). top(id): metres from the floor to a
   * tag's usual place. lock: the rival whose name the lock-on panel already shows.
   */
  update(w: World, rs: Interp, cam: THREE.PerspectiveCamera, watch: number, chase: boolean, lock: number, assist: number, threatened: (id: number) => boolean, top: (id: number) => number, dt: number) {
    if (w !== this.world) this.reset(w);
    const n = w.shoppers.length, me = chase && watch >= 0 ? w.shoppers[watch] : null, e = cam.matrixWorldInverse.elements;
    const tan = Math.tan((cam.fov * Math.PI) / 360), asp = cam.aspect;
    this.order.length = 0; this.fighting = false;
    for (let i = 0; i < n; i++) {
      this.want[i] = 0; this.rank[i] = 0;
      const o = w.shoppers[i], p = rs.shoppers[i];
      if (i === watch || i === lock || o.state === 'out' || !p) continue;
      const y = p.z + top(i), vx = e[0] * p.x + e[4] * y + e[8] * p.y + e[12], vz = -(e[2] * p.x + e[6] * y + e[10] * p.y + e[14]);
      if (vz < 0.8 || Math.abs(vx) > vz * tan * asp * 1.05) continue;
      const d = me ? Math.hypot(p.x - rs.shoppers[watch].x, p.y - rs.shoppers[watch].y) : vz;
      let k = 0;
      if (me) {
        const since = w.time - this.blow[i], cart = me.lostCart >= 0 && w.carts[me.lostCart]?.owner === i;
        if (threatened(i)) { k = 90; this.fighting = true; }
        else if (since < FIGHT) { k = 80 - since * 2; this.fighting = this.fighting || since < 3; }
        else if (i === assist && d < 6) k = 62;
        else if (cart && d < 24) k = 60;
        else if ((o.gold || (w.ms.seg && w.ms.seg.holder === i)) && d < 24) k = 58;
      }
      // everybody else: near, and near the middle of the picture
      if (!k && d < 15) k = 40 - d * 1.6 - Math.abs(vx / (vz * tan * asp)) * 14;
      if (k <= 0) continue;
      this.rank[i] = k + (this.alpha[i] > 0.5 ? 5 : 0); // a tag that is up is not dropped for a hair's difference
      this.order.push(i);
    }
    this.order.sort((a, b) => this.rank[b] - this.rank[a]);
    const max = this.fighting ? TAG_MAX.fight : TAG_MAX.calm;
    this.put.length = 0;
    for (const i of this.order) {
      if (this.put.length >= max || (this.fighting && this.rank[i] < 55)) break;
      const p = rs.shoppers[i], y = p.z + top(i);
      const vx = e[0] * p.x + e[4] * y + e[8] * p.y + e[12], vy = e[1] * p.x + e[5] * y + e[9] * p.y + e[13], vz = -(e[2] * p.x + e[6] * y + e[10] * p.y + e[14]);
      const near = Math.hypot(vx, vy, vz), m = 1 / (vz * tan), k = tagScale(near) * m; // metres here → half screens
      const r = { x: vx * m, y: vy * m - DOWN * k, w: HALF_W * k, h: HALF_H * k };
      let up = 0;
      for (let pass = 0; pass < 3; pass++) for (const q of this.put) if (Math.abs(r.x - q.x) < r.w + q.w && Math.abs(r.y + up - q.y) < r.h + q.h) up = q.y + q.h + r.h - r.y + 0.004;
      if (up > r.h * 5) continue;
      r.y += up; this.put.push(r); this.want[i] = 1;
      const l = up / m; this.lift[i] += (l - this.lift[i]) * (this.alpha[i] < 0.05 ? 1 : Math.min(1, dt * 12));
    }
    for (let i = 0; i < n; i++) this.alpha[i] += (this.want[i] - this.alpha[i]) * Math.min(1, dt * (this.want[i] ? 14 : 9));
  }
}

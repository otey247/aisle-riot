// The line-up: sixteen contestants on their numbers in front of the doors, before a match with other people in it.
// Somebody a person has chosen stands and waits, and puts a hand up when they are ready; everybody else is a bot, and
// bots are warming up. The camera is close on whoever this player is choosing, or stands back to see them all.
//
// Like the staged ending it is played by copies on a floor of its own (stage.ts), and nobody here is in a match.
import type { World } from '../sim/world';
import type { View } from './gfx/view';
import { LINE, placeX, placeY, placeZ } from './gfx/doors';
import { clearFloor, ease, mixCam, type Cam } from './stage';

/** What a contestant is doing in the line: a bot warming up, a person choosing, one who is ready, one whose line is down. */
export type Stand = 'bot' | 'here' | 'ready' | 'away';

/** how a bot gets ready for this: a clip, and how fast its owner would seem to be taking it all */
const WARM = ['jog', 'fighting-idle', 'idle-shakeoff', 'dance-simple', 'sprint', 'idle-a', 'fighting-idle', 'jog'];
/** how close the near camera is, metres, and how wide */
const NEAR = 3.9, FOV = 40;

export class Lineup {
  /** what the renderer should draw */
  world: World | null = null;
  readonly ear = { x: LINE.x, y: LINE.y + 3, yaw: -Math.PI / 2 };
  private stands: Stand[] = []; private at = 0; private wide = true;
  private t = 0; private from: Cam | null = null; private moved = 0; private now: Cam | null = null;

  constructor(private view: View, private calm: () => boolean) {}
  get active() { return !!this.world; }

  open(w: World, at: number) {
    const s = this.world = clearFloor(w, (x, y) => x > 27 && x < 57 && y > 35.5 && y < 54), v = this.view;
    s.shoppers.forEach((d, i) => { d.x = placeX(i); d.y = placeY(i); d.z = placeZ(i); d.yaw = d.aimYaw = Math.PI / 2; });
    this.stands = []; this.t = 0; this.at = at; this.wide = true; this.from = null; this.moved = 0; this.now = null;
    v.staged = true; v.doors(true); v.cutTo(s);
  }
  close() { if (!this.world) return; this.world = null; this.view.doors(false); this.view.staged = false; }

  /** Who is what, contestant by contestant. */
  show(all: Stand[]) {
    all.forEach((k, i) => {
      if (this.stands[i] === k) return;
      const v = this.view, first = !this.stands.length || this.stands[i] === undefined;
      this.stands[i] = k;
      if (k === 'ready') v.direct(i, 'idle-a', 'happy', true);
      else if (k === 'here') v.direct(i, 'idle-a', first ? '' : 'happy');
      else if (k === 'away') v.direct(i, 'idle-foldarms', 'sad');
      else v.direct(i, WARM[i % WARM.length], 'effort');
    });
  }
  /** How much of the picture the words have, of its width and of its height from the foot. Nobody stands behind them. */
  room(left: number, foot: number) { this.left = left; this.foot = foot; }
  private left = 0.34; private foot = 0;
  /** Look at this one, or stand back. */
  look(at: number, wide: boolean) {
    if (at === this.at && wide === this.wide) return;
    this.from = this.now ?? this.cam(); this.moved = this.t; this.at = at; this.wide = wide;
  }

  private cam(): Cam {
    const v = this.view, asp = v.width / Math.max(1, v.height), i = Math.max(0, this.at);
    // (the part of the picture that is free, as the lens has it: -1 to 1 across it, and 1 at the top of it)
    const l = -1 + 2 * this.left + 0.04, foot = -1 + 2 * this.foot;
    if (this.wide) {
      // All sixteen, from as far back as the court allows, between its show tables. Of the lens and which way it points,
      // whatever puts the ends of the line at the ends of what is free
      const px = LINE.x - Math.min(1.1, this.left * 3.2), d = 10.9, half = (LINE.n * LINE.gap) / 2 + 0.35, a = Math.atan((LINE.x - half - px) / d), b = Math.atan((LINE.x + half - px) / d);
      let lo = 0.1, hi = 3; for (let n = 0; n < 24; n++) { const T = (lo + hi) / 2, turn = Math.atan(0.97 * T) - b; if (Math.tan(a + turn) / T > l) hi = T; else lo = T; }
      const T = hi, turn = Math.atan(0.97 * T) - b, up = T / asp, pz = 2.3 + this.foot * 2.4;
      // the front row's feet a little over the foot of what is free
      const down = Math.atan(pz / d) - Math.atan(-(foot + 0.16) * up), lz = pz - Math.tan(down) * d;
      return { px, py: LINE.y + d, pz, lx: px - Math.tan(turn) * d, ly: LINE.y, lz, fov: (Math.atan(up) * 360) / Math.PI };
    }
    const x = placeX(i), y = placeY(i), z = placeZ(i), fov = asp < 1 ? 50 : FOV, h = Math.tan((fov * Math.PI) / 360), d = NEAR, off = d * h * asp * (l + 1) * 0.44, lift = d * h * (foot + 1) * 0.5;
    return { px: x - off, py: y + d, pz: z + 1.2, lx: x - off, ly: y, lz: z + 0.94 - lift, fov };
  }

  update(dt: number) {
    const s = this.world, v = this.view; if (!s) return;
    this.t += dt; s.tick++; s.time += dt;
    v.interp.pre(s); v.interp.blend(s, 1);
    const to = this.cam(), k = this.calm() || !this.from ? 1 : ease((this.t - this.moved) / (this.moved < 0.2 ? 1.5 : 0.55)), c = this.now = k >= 1 ? to : mixCam(this.from!, to, k);
    const o = v.still; o.px = c.px; o.py = c.py; o.pz = c.pz; o.lx = c.lx; o.ly = c.ly; o.lz = c.lz; o.fov = c.fov;
    if (!this.calm()) { o.px += Math.sin(this.t * 0.31) * 0.05; o.pz += Math.sin(this.t * 0.23) * 0.03; }
    this.ear.x = c.lx;
  }
}

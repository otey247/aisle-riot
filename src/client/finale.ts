// The staged ending. When the buzzer goes the show does not cut to a table of numbers: it runs the hit of the night
// back in slow motion from two cameras, brings the top three out onto the podium under the rocket and calls them
// third to first, fires the confetti at the winner and the gunk at everybody else, and sends the player home with
// something. Then the receipt.
//
//   beat     the buzzer lands on whatever shot was up
//   replay   the kept tape (replay.ts), a wide camera and a close one; left out when nothing was worth keeping
//   podium   the open, third, second, a drum roll, first
//   you      the player's own place and prize, when they are not on the podium
//   hold     the set stays lit behind the receipt
//
// A press skips ahead one step: the replay, then to the winner, then to the receipt. The simulation is over by the time
// any of this runs; the cast on the set are copies (replay.ts tapeWorld) and the real World is only read.
import type { World } from '../sim/world';
import { Loc } from '../sim/state';
import type { Shopper } from '../sim/state';
import { clamp, wrapAngle } from '../sim/util';
import type { View } from './gfx/view';
import type { AudioCtl } from './api';
import type { Commentary } from './commentary';
import type { FinaleUi } from './ui/finale';
import { mmssFloor } from './ui/dom';
import { Recorder, Tape, tapeWorld, cloneShopper, BLOW, Clip } from './replay';
import { CX, CY, STEPS, stepTop, CANNONS, CANNON_TOP } from './gfx/podium';
import { castCard } from './cast';
import { counted } from '../sim/modes';
import { ordinal } from './settings';
import { grandPrize, consolationPrize } from './sponsors';
import { Felt } from './net/felt';

export interface FinaleHost {
  view: View; ui: FinaleUi; audio: AudioCtl; commentary: Commentary;
  /** the button that skips, as this player's device calls it */
  key(): string;
  calm(): boolean;
  /** the winner may be called: the PA's line and the end stinger, held since the buzzer, go out */
  reveal(): void;
  buzz(strong: number, weak: number, ms: number): void;
  /** lines still waiting from the floor are dropped */
  hush(): void;
  /** over to the receipt */
  finish(): void;
}

type Part = 'off' | 'beat' | 'replay' | 'podium' | 'you' | 'hold';
interface Cam { px: number; py: number; pz: number; lx: number; ly: number; lz: number; fov: number }
interface Shot { from: number; to: number; rate(t: number): number; cam: Cam; close: boolean; name: string }
interface Cue { t: number; fn: () => void }

const BEAT = 1.25;
const ease = (k: number) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const mixCam = (a: Cam, b: Cam, k: number): Cam => ({ px: mix(a.px, b.px, k), py: mix(a.py, b.py, k), pz: mix(a.pz, b.pz, k), lx: mix(a.lx, b.lx, k), ly: mix(a.ly, b.ly, k), lz: mix(a.lz, b.lz, k), fov: mix(a.fov, b.fov, k) });
/** the wide shot of the set, from the south of the court */
const WIDE: Cam = { px: 42, py: 51.6, pz: 2.7, lx: 42, ly: 42, lz: 1.75, fov: 44 };

export class Finale {
  part: Part = 'off';
  /** what the renderer should draw instead of the live floor */
  world: World | null = null;
  /** where the picture is being heard from */
  readonly ear = { x: 42, y: 42, yaw: 0 };
  private w!: World; private me = 0;
  private rec!: Recorder;
  private t = 0; // into the part
  private cutting = false; // a wipe is on its way over
  private called = false; // the winner has been announced
  // replay
  private tape: Tape | null = null; private shots: Shot[] = []; private shot = 0; private slammed = false; private felt = new Felt();
  // podium
  private order: Shopper[] = []; private groups: number[][] = []; private cues: Cue[] = []; private cam: (t: number) => Cam = () => WIDE;
  private winAt = 0; private len = 0; private seat = new Map<number, { x: number; y: number }>();
  private on = new Map<number, { step: number; dx: number }>(); // who stands on which step, and how far from its middle

  constructor(private h: FinaleHost) { h.ui.onSkip = () => this.skip(); }

  get active() { return this.part !== 'off'; }
  /** the player can press on (the shell sends accept / start / a tap here) */
  get live() { return this.part !== 'off' && this.part !== 'hold'; }

  /** quick: the player fast-forwarded to this buzzer, so there is no shot worth holding */
  begin(w: World, me: number, rec: Recorder, quick: boolean) {
    this.w = w; this.me = me; this.rec = rec; this.part = 'beat'; this.t = quick ? BEAT - 0.35 : 0; this.h.view.seal(true);
    this.world = null; this.cutting = false; this.called = false; this.tape = null; this.cues = [];
    this.h.ui.open();
  }
  /** Off the air: a new match, the title, or a shell that went straight to the receipt. */
  stop() {
    if (this.part === 'off') return;
    this.part = 'off'; this.world = null; this.tape = null; this.cues = []; this.cutting = false;
    this.h.ui.close(); this.h.view.podium(false); this.h.view.staged = false; this.h.view.seal(false);
  }
  /** The receipt is up: the set stays lit behind it. */
  hold() {
    if (this.part !== 'off') this.call();
    if (this.part === 'off') return;
    if (this.part === 'beat' || this.part === 'replay') this.openPodium();
    this.world!.ms.phase = 'ended';
    for (const id of this.on.keys()) this.rise(id);
    this.part = 'hold'; this.t = 0; this.cues = []; this.cutting = false;
    this.h.ui.close();
  }

  skip() {
    // the buzzer lands mid-fight, on thumbs that are still going: each part has its moment before a press counts
    if (this.cutting || this.t < (this.part === 'beat' ? 0.9 : 0.7) || (this.part === 'podium' && this.called && this.t < this.winAt + 1.5)) return;
    if (this.part === 'beat' || this.part === 'replay') { this.cut(() => { this.h.hush(); this.openPodium(); }); return; }
    if (this.part === 'podium' && !this.called) { this.t = this.winAt; for (const c of this.cues) if (c.t < this.winAt) c.t = -1; this.cues = this.cues.filter(c => c.t >= 0); return; }
    if (this.part === 'podium' || this.part === 'you') this.h.finish();
  }

  private call() { if (!this.called) { this.called = true; this.h.view.seal(false); this.h.reveal(); } }
  private cut(fn: () => void) {
    this.cutting = true; this.h.audio.show('wipe'); this.h.ui.skip(null, '');
    this.h.ui.wipe(() => { if (this.part === 'off' || this.part === 'hold') return; this.cutting = false; fn(); });
  }

  update(dt: number) {
    const v = this.h.view;
    this.t += dt;
    if (this.part === 'beat') {
      if (this.t > BEAT && !this.cutting) this.cut(() => { this.h.hush(); this.rec.seal(this.w); if (this.rec.best) this.openReplay(this.rec.best); else this.openPodium(); });
      return;
    }
    if (this.part === 'replay') { this.play(dt); return; }
    const s = this.world;
    if (!s) return;
    s.tick++; s.time += dt;
    for (let i = 0; i < this.cues.length; i++) if (this.cues[i].t <= this.t) { const c = this.cues[i]; this.cues.splice(i--, 1); c.fn(); }
    v.interp.pre(s); v.interp.blend(s, 1);
    if (this.part === 'hold') { const a = Math.sin(this.t * 0.11) * 0.42; this.look({ ...WIDE, px: 42 + Math.sin(a) * 9.4, py: 42 + Math.cos(a) * 9.4 }); if (!this.h.calm() && Math.random() < dt * 14) v.rain(CX, CY, 5, 3, 1); return; }
    this.look(this.cam(this.t));
    if (this.called && this.t < this.winAt + 4 && Math.random() < dt * (this.h.calm() ? 12 : 40)) v.rain(CX, CY, 5, 2.4, 1);
    if (this.t > this.len && !this.cutting) {
      if (this.part === 'podium' && !this.on.has(this.me)) this.openYou(); else this.h.finish();
    }
  }
  private look(c: Cam) {
    const s = this.h.view.still, e = this.ear;
    s.px = c.px; s.py = c.py; s.pz = c.pz; s.lx = c.lx; s.ly = c.ly; s.lz = c.lz; s.fov = c.fov;
    e.x = mix(c.px, c.lx, 0.5); e.y = mix(c.py, c.ly, 0.5); e.yaw = Math.atan2(c.ly - c.py, c.lx - c.px);
  }

  // ---------- the replay ----------
  private name(id: number, w = this.w) { return id === this.me ? 'You' : w.shoppers[id].name; }
  private list(ids: number[], max = 3) {
    const n = ids.slice().sort((a, b) => +(b === this.me) - +(a === this.me)).map(i => this.name(i));
    if (n.length > max) n.splice(max - 1, n.length, `${n.length - max + 1} more`);
    return n.length > 1 ? n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1] : n[0];
  }

  private openReplay(clip: Clip) {
    const v = this.h.view, tape = this.tape = new Tape(this.w, clip), b = clip.blow;
    this.world = tape.w; this.part = 'replay'; this.t = 0; this.shot = -1;
    v.staged = true;
    const end = tape.end, dir = Math.atan2(b.uy, b.ux);
    const a0 = Math.max(tape.start, -1.25), a1 = Math.min(end, 0.62), b0 = Math.max(tape.start, -0.34), b1 = Math.min(end, 1.0);
    tape.cue(0); // (carts and crowd stand where they were at the blow while the cameras are chosen)
    const wide = this.pick(tape, a0, a1, [dir + Math.PI / 2, dir - Math.PI / 2], [5.4, 4.4, 3.5], [1.7, 2.7], null);
    const near = this.pick(tape, b0, b1, [dir + 0.55, dir - 0.55], [3.7, 3.1, 2.6], [0.85, 1.4, 2.2], Math.atan2(wide.py - b.y, wide.px - b.x));
    this.shots = [
      // the run-up at speed, easing into the blow
      { from: a0, to: a1, rate: t => (t < -0.4 ? 1 : t < -0.05 ? mix(1, 0.36, ease((t + 0.4) / 0.35)) : t < 0.25 ? 0.36 : mix(0.36, 0.9, ease((t - 0.25) / 0.3))), cam: wide, close: false, name: 'CAMERA 2' },
      // and the blow itself, close and slow
      { from: b0, to: b1, rate: t => (t < 0.16 ? 0.2 : mix(0.2, 0.72, ease((t - 0.16) / 0.5))), cam: near, close: true, name: 'CAMERA 5' },
    ];
    const who = b.a < 0 ? `${this.list(b.victims)} against the floor` : `${this.name(b.a)} on ${this.list(b.victims).replace(/\bYou\b/, 'you')}`;
    this.h.ui.plate({ kick: 'HIT OF THE NIGHT', title: b.kind === 'strike' ? `STRIKE · ${b.victims.length} DOWN` : BLOW[b.kind], sub: `${who}${b.ko ? ', and out for the count' : ''}. ${mmssFloor(b.time)} into the show.` });
    this.h.ui.skip(this.h.key(), 'SKIP REPLAY');
    this.next();
    this.h.commentary.replay(b, this.w, this.me);
  }
  private next() {
    const s = this.shots[++this.shot], tape = this.tape!;
    if (!s) { if (!this.cutting) this.cut(() => this.openPodium()); this.shot--; return; }
    tape.cue(s.from); this.slammed = false; this.felt = new Felt();
    this.h.view.cutTo(tape.w);
    this.h.ui.replay(s.name);
    this.frameShot(s);
  }
  private play(dt: number) {
    const s = this.shots[this.shot], tape = this.tape!, v = this.h.view;
    const r = this.cutting && tape.t >= s.to ? 0 : s.rate(tape.t), b = tape.clip.blow;
    v.rate = r;
    const evs = this.felt.read(tape.seek(Math.min(s.to, tape.t + dt * r)), tape.w.tick);
    v.interp.pre(tape.w); v.interp.blend(tape.w, 1);
    for (const ev of evs) { v.event(ev, tape.w, this.me); if (!s.close && ev.type !== 'hurt') this.h.audio.event(ev, tape.w, -1); }
    if (s.close && !this.slammed && tape.t >= 0) {
      this.slammed = true; this.h.audio.show('slam');
      if (!this.h.calm()) v.feel.addTrauma(0.42);
      if (b.a === this.me || b.b === this.me) this.h.buzz(0.7, 0.5, 260);
    }
    this.frameShot(s);
    if (tape.t >= s.to - 1e-4 && !this.cutting) this.next();
  }
  /** Fixed cameras that pan with the play and tighten on the blow. */
  private frameShot(s: Shot) {
    const tape = this.tape!, b = tape.clip.blow, V = tape.w.shoppers[b.b], A = b.a >= 0 ? tape.w.shoppers[b.a] : V, c = s.cam, t = tape.t;
    const k = 0.5 + 0.35 * ease((t + 0.15) / 0.5);
    const lx = mix(A.x, V.x, k), ly = mix(A.y, V.y, k), lz = 0.88 + mix(A.z, V.z, k) * 0.8 - 0.42 * ease((t - 0.32) / 0.5); // (whoever it was is on the floor by then)
    const sep = Math.abs(wrapAngle(Math.atan2(A.y - c.py, A.x - c.px) - Math.atan2(V.y - c.py, V.x - c.px))) * 57.3;
    const d = Math.hypot(lx - c.px, ly - c.py);
    const size = clamp(2 * Math.atan(1.35 / Math.max(1.6, d)) * 57.3, 26, 62); // a kid head to toe, with air
    const fov = clamp(Math.max(size, sep * 0.78 + 14), 28, 60) * (s.close ? 1 - 0.1 * ease((t + 0.3) / 0.35) : 1);
    this.look({ px: c.px, py: c.py, pz: c.pz, lx, ly, lz, fov });
  }
  /** The camera position that sees both of them best through the play, near one of the angles asked for. */
  private pick(tape: Tape, from: number, to: number, want: number[], dist: number[], high: number[], not: number | null): Cam {
    const v = this.h.view, b = tape.clip.blow, p = { x: 0, y: 0, z: 0 }, N = 7;
    const S: { t: number; vx: number; vy: number; vz: number; ax: number; ay: number; az: number }[] = [];
    for (let i = 0; i < N; i++) {
      const t = mix(from, to, i / (N - 1)); tape.pos(b.b, t, p); const q = { t, vx: p.x, vy: p.y, vz: p.z, ax: p.x, ay: p.y, az: p.z };
      if (b.a >= 0) { tape.pos(b.a, t, p); q.ax = p.x; q.ay = p.y; q.az = p.z; }
      S.push(q);
    }
    let best: Cam | null = null, bs = -1e9;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2, off = Math.min(...want.map(x => Math.abs(wrapAngle(a - x))));
      for (const d of dist) for (const h of high) {
        const px = b.x + Math.cos(a) * d, py = b.y + Math.sin(a) * d;
        if (!v.roomFor(tape.w, px, py, h)) continue;
        let clear = 0, tot = 0, near = 9;
        for (const q of S) {
          const wt = Math.abs(q.t) < 0.3 ? 2 : 1;
          clear += wt * (v.sight(tape.w, px, py, h, q.vx, q.vy, q.vz + 0.9) > 0.97 ? 1 : 0) + 0.7 * wt * (v.sight(tape.w, px, py, h, q.ax, q.ay, q.az + 0.9) > 0.97 ? 1 : 0); tot += 1.7 * wt;
          near = Math.min(near, Math.hypot(q.vx - px, q.vy - py), Math.hypot(q.ax - px, q.ay - py));
        }
        // somebody else standing in the lens, or in the way
        let crowd = 0;
        for (const s of tape.w.shoppers) {
          if (s.id === b.a || s.id === b.b || s.state === 'out') continue;
          const dx = s.x - px, dy = s.y - py, along = (dx * (b.x - px) + dy * (b.y - py)) / (d * d), side = Math.abs(dx * (b.y - py) - dy * (b.x - px)) / d;
          if (along > -0.1 && along < 0.9 && side < 0.7) crowd += along < 0.4 ? 0.4 : 0.2;
        }
        const sc = clear / tot * 1.6 - off / Math.PI * 0.7 - (near < 1.5 ? 0.6 : 0) - Math.min(0.8, crowd) - (dist[0] - d) * 0.05 - (h - high[0]) * 0.07 - (not !== null && Math.abs(wrapAngle(a - not)) < 0.7 ? 0.45 : 0);
        if (sc > bs) { bs = sc; best = { px, py, pz: h, lx: b.x, ly: b.y, lz: 0.9, fov: 45 }; }
      }
    }
    // boxed in on every side: from above
    return best ?? { px: b.x - b.ux * 1.2, py: b.y - b.uy * 1.2, pz: 4.6, lx: b.x, ly: b.y, lz: 0.6, fov: 55 };
  }

  // ---------- the podium ----------
  private openPodium() {
    const { view: v, ui } = this.h, w = this.w, me = this.me, lss = w.mode === 'lss';
    this.part = 'podium'; this.t = 0; this.tape = null; this.cues = [];
    ui.replay(null); ui.plate(null);
    const ord = this.order = w.shoppers.filter(s => !s.gone);
    ord.sort((a, b) => (a.place || 99) - (b.place || 99) || b.score - a.score || a.id - b.id);
    // who is called together: a tie shares its step and its call (three to a step; the player is never the one left off it)
    this.groups = []; this.on.clear();
    for (const s of ord) { const p = this.placeOf(s.id); if (p > 3) break; const g = this.groups[this.groups.length - 1]; if (g && this.placeOf(g[0]) === p) g.push(s.id); else this.groups.push([s.id]); }
    for (const g of this.groups) { g.sort((a, b) => +(b === me) - +(a === me)); const i = this.placeOf(g[0]) - 1, n = Math.min(3, g.length); g.slice(0, 3).forEach((id, k) => this.on.set(id, { step: i, dx: (k - (n - 1) / 2) * (n > 2 ? 0.44 : 0.62) })); }
    this.world = this.dress(ord);
    v.staged = true; v.podium(true);
    v.cutTo(this.world);
    // everybody waits on the floor for their name
    for (const s of this.world.shoppers) v.direct(s.id, '', 'rest');

    const up = [...this.on.keys()];

    const cams: { t: number; f: (t: number) => Cam }[] = [];
    const open = { ...WIDE, px: 38.4, py: 51.2, pz: 3.6, fov: 48 };
    cams.push({ t: 0, f: t => mixCam(open, WIDE, ease(t / 2.4) * 0.8) });
    ui.plate({ kick: lss ? 'LAST SHOPPER STANDING' : 'TOY RUN', title: 'THE RESULTS ARE IN' });
    ui.skip(this.h.key(), 'SKIP TO WINNER');
    let t = 1.35;
    for (let g = this.groups.length - 1; g > 0; g--) {
      const ids = this.groups[g], at = t, on = ids.filter(i => this.on.has(i)), st = this.on.get(on[0])!.step, x = CX + STEPS[st].x, h = stepTop(st);
      const wide = (on.length - 1) * 0.55;
      cams.push({ t: at, f: q => ({ px: x + Math.sign(x - CX || 1) * (0.95 - 0.25 * ease((q - at) / 1.8)), py: CY + 3.5 + wide, pz: h + 0.75, lx: x, ly: CY, lz: h + 0.86, fov: 34 }) });
      this.cues.push({ t: at, fn: () => {
        this.h.audio.show('place'); v.event({ type: 'segEnd', a: on[0], n: 1, k: '' }, this.world!, this.me);
        for (const i of on) { this.rise(i); v.direct(i, 'cheer-two-arms', 'cheer'); }
        for (const o of this.order) if (!on.includes(o.id)) v.direct(o.id, 'clapping', this.on.has(o.id) ? 'happy' : 'rest');
        ui.plate(this.plateFor(ids, false));
      } });
      t += 1.75;
    }
    // the roll, then the winner
    const roll = t, win = this.winAt = t + 1.05, W = this.groups[0].filter(i => this.on.has(i)), wx = CX, wh = stepTop(0);
    const low: Cam = { px: wx + 0.35, py: CY + 3.9 + (W.length - 1) * 0.45, pz: 1.2, lx: wx, ly: CY, lz: wh + 0.74, fov: 37 };
    cams.push({ t: roll, f: q => mixCam({ ...WIDE, py: 48.4, pz: 1.9, lz: 1.6, fov: 42 }, { ...WIDE, py: 47.2, pz: 1.7, lz: 1.7, fov: 40 }, ease((q - roll) / 1.1)) });
    cams.push({ t: win, f: q => (q < win + 1.75 ? { ...low, px: low.px - 0.35 * ease((q - win) / 1.75) } : mixCam({ ...WIDE, py: 49.4, pz: 1.7 }, WIDE, ease((q - win - 1.75) / 2.2))) });
    this.cues.push({ t: roll, fn: () => { this.h.audio.show('roll'); ui.plate({ kick: 'AND THE WINNER IS', title: '. . .' }); for (const o of up) v.direct(o, '', 'effort'); } });
    this.cues.push({ t: win, fn: () => {
      this.call();
      this.world!.ms.phase = 'ended';
      for (const i of up) this.rise(i);
      ui.plate(this.plateFor(this.groups[0], true)); ui.skip(this.h.key(), 'RESULTS');
      W.forEach((i, n) => v.direct(i, n % 2 ? 'victory-fist-pump' : 'victory', 'cheer'));
      for (const o of this.order) if (!W.includes(o.id)) v.direct(o.id, this.on.has(o.id) ? 'clapping' : 'idle-foldarms', this.on.has(o.id) ? 'happy' : 'sad');
      this.h.audio.show('cannon'); for (const c of CANNONS) v.cannon(c.x + c.lean * 0.5, c.y, CANNON_TOP, c.lean, 0);
      for (const i of W) v.event({ type: 'segEnd', a: i, n: 1, k: '' }, this.world!, this.me);
    } });
    this.cues.push({ t: win + 1.9, fn: () => W.forEach((i, n) => v.direct(i, n % 2 ? 'dance-arm-pump' : 'cheer-two-arms', 'cheer')) });
    this.cues.push({ t: win + 2.4, fn: () => { this.h.audio.show('cannon'); for (const c of CANNONS) v.cannon(c.x + c.lean * 0.5, c.y, CANNON_TOP, c.lean, 0, 45); ui.plate({ kick: `${this.list(this.groups[0]).toUpperCase()} ${this.groups[0].length > 1 || this.groups[0][0] === this.me ? 'WIN' : 'WINS'}`, title: 'TONIGHT\'S PRIZE PACKAGE', sub: grandPrize(w.opts.seed) + '.' }); } });
    // everybody else gets what everybody else gets
    const lose = this.order.filter(o => o.id !== this.me && !this.on.has(o.id)).map(o => o.id);
    const spots = this.volley(lose);
    spots.forEach((s, n) => this.dump(s.id, s.x, s.y, win + 1.5 + n * 0.3, s.near));
    this.len = win + 5.4;
    this.cam = q => { let c = cams[0]; for (const k of cams) if (q >= k.t) c = k; return c.f(q); };
    this.look(this.cam(0));
  }
  private placeOf(id: number) { return this.w.shoppers[id].place || this.order.findIndex(o => o.id === id) + 1; }
  private plateFor(ids: number[], first: boolean) {
    const w = this.w, s = w.shoppers[ids[0]], mine = ids.includes(this.me), lss = w.mode === 'lss';
    const did = lss ? (first ? 'LAST SHOPPER STANDING' : s.outAt >= 0 ? `LASTED ${mmssFloor(w.time - (w.tick - s.outAt) / 60)}` : 'STILL STANDING') : `${s.score} ${s.score === 1 ? 'BOX' : 'BOXES'}`;
    const c = castCard(s.id);
    const sub = mine ? (first ? 'Somebody call your parents.' : 'On the box, on television. Wave to your mum.') : ids.length > 1 ? 'Nothing between them.' : `${c.age}. ${c.bio}`;
    return { block: ordinal(this.placeOf(ids[0])).toUpperCase(), gold: first, kick: did, title: this.list(ids).toUpperCase(), sub };
  }
  /** Where to pour so that the most of them get it: up to four of the losers' rows, never next to the player (who has their own coming). */
  private volley(ids: number[]) {
    const out: { id: number; x: number; y: number; near: number[] }[] = [], left = new Set(ids), me = this.seat.get(this.me);
    while (out.length < 4 && left.size) {
      let best = -1, bn: number[] = [];
      for (const i of left) {
        const p = this.seat.get(i)!;
        if (me && Math.hypot(p.x - me.x, p.y - me.y) < 1.5) continue;
        const near = [...left].filter(j => { const q = this.seat.get(j)!; return Math.hypot(p.x - q.x, p.y - q.y) < 1.3; });
        if (near.length > bn.length) { bn = near; best = i; }
      }
      if (best < 0) break;
      const p = this.seat.get(best)!; out.push({ id: best, x: p.x, y: p.y, near: bn }); for (const j of bn) left.delete(j);
    }
    return out;
  }
  private dump(id: number, x: number, y: number, at: number, near: number[]) {
    const v = this.h.view, a = this.h.audio;
    this.cues.push({ t: at, fn: () => { const ev = { type: 'dump', a: -1, b: id, x, y } as const; v.event(ev, this.world!, this.me); a.event(ev, this.world!, this.me); } });
    this.cues.push({ t: at + 1.12, fn: () => {
      a.event({ type: 'dumpHit', a: -1, b: id, x, y }, this.world!, -1);
      for (const j of near) { v.coat(j, 90); v.direct(j, j % 3 ? 'idle-shakeoff' : 'idle-foldarms', 'hurt'); }
    } });
  }

  /** The set's own floor: the real store with the middle of the court cleared, three on the steps, the rest in two rows. */
  private dress(ord: Shopper[]): World {
    const w = this.w, s = tapeWorld(w);
    const inside = (x: number, y: number) => x > 31.5 && x < 52.5 && y > 37 && y < 54;
    s.ms.phase = 'play'; s.ms.seg = null; s.closed = w.closed.map(() => false); s.warn = w.warn.map(() => -1); s.carpetR = Infinity;
    s.projs = []; s.hazards = w.hazards.filter(h => !inside(h.x, h.y)); s.drops = w.drops.map(d => ({ ...d, alive: d.alive && (d.stand !== undefined || !inside(d.x, d.y)) }));
    s.items = w.items.map(it => ({ ...it, loc: it.loc === Loc.Ground && inside(it.x, it.y) ? Loc.Gone : it.loc }));
    s.pieces = w.pieces.map(p => { const gone = p.alive && (!!p.show || inside(p.x, p.y)); if (gone) for (const id of p.items) s.items[id].loc = Loc.Gone; return { ...p, alive: p.alive && !gone }; });
    s.carts = w.carts.map(c => ({ ...c, speed: 0, skid: 0, rattle: 0, yawRate: 0, air: false, driver: -1, loose: -1, z: inside(c.x, c.y) ? -60 : c.z }));
    s.rides = w.rides.map(r => ({ ...r, speed: 0, driver: -1, z: inside(r.x, r.y) ? -60 : r.z }));
    s.shoppers = w.shoppers.map(o => {
      const d = cloneShopper(o);
      Object.assign(d, { state: 'foot', cartId: d.cartId, vx: 0, vy: 0, vz: 0, kx: 0, ky: 0, speed: 0, gadget: null, hands: true, act: null, gold: false, glow: 0, atkT: 0, atkKind: '', charge: 0, comboT: 0, tackleT: 0, downT: 0, gunkT: 0, tauntT: 0, dodgeT: 0,
        stun: 0, koT: 0, protect: 0, brace: false, aiming: false, vaultT: 0, airT: 0, pushT: 0, rattle: 0, flyT: 0, braceT: 0, comp: 100, tellT: 0, tellK: '' });
      if (o.gone) d.z = -60; // whoever left the show is not on the floor for the end of it
      Object.assign(d.cmd, { mx: 0, my: 0, throttle: 0, sprint: false, attack: false, brace: false, interact: false });
      return d;
    });
    this.seat.clear();
    // two rows either side of the steps. A player who will be staying there stands nearest them; whoever is about to be
    // called waits in among the rest, and the steps are empty until they are (rise)
    const rest = ord.filter(o => !this.on.has(o.id)).sort((a, b) => +(b.id === this.me) - +(a.id === this.me));
    [...this.on.keys()].forEach((id, n) => rest.splice(Math.min(rest.length, 3 + n * 3), 0, w.shoppers[id]));
    rest.forEach((o, i) => {
      const d = s.shoppers[o.id], side = i & 1 ? 1 : -1, k = i >> 1;
      d.x = CX + side * (3.85 + k * 0.84); d.y = CY + 0.75 + (k & 1) * 0.28 + k * 0.1; d.z = 0;
      d.yaw = d.aimYaw = Math.atan2(CY + 11 - d.y, CX - d.x); this.seat.set(o.id, { x: d.x, y: d.y });
    });
    return s;
  }

  /** Up onto their step (between two shots: nobody is seen climbing it). */
  private rise(id: number) {
    const p = this.on.get(id)!, d = this.world!.shoppers[id];
    if (d.z > 0) return;
    d.x = CX + STEPS[p.step].x + p.dx; d.y = CY; d.z = stepTop(p.step); d.yaw = d.aimYaw = Math.PI / 2;
    this.seat.set(id, { x: d.x, y: d.y }); this.h.view.moved(id);
  }

  // ---------- the player's own ----------
  private openYou() {
    const { view: v, ui } = this.h, p = this.seat.get(this.me)!, w = this.w, n = counted(w).length;
    this.part = 'you'; this.t = 0; this.cues = []; this.len = 3.6;
    const sx = Math.sign(CX - p.x) || 1;
    // (in the clear between the show tables: they stand 3 m south of the row)
    this.cam = t => { const k = 1 - 0.12 * ease(t / 3); return { px: p.x + sx * 2.05 * k, py: p.y + 2.45 * k, pz: 1.2, lx: p.x + sx * 0.1, ly: p.y, lz: 0.86, fov: 37 }; };
    const d = this.world!.shoppers[this.me]; d.yaw = d.aimYaw = Math.atan2(2.45, sx * 2.05);
    this.look(this.cam(0));
    v.direct(this.me, 'idle-foldarms', 'sad');
    ui.plate({ block: ordinal(this.placeOf(this.me)).toUpperCase(), kick: `OF ${n} SHOPPERS`, title: 'YOU TAKE HOME', sub: cap(consolationPrize(w.opts.seed, this.me)) + '.' });
    this.dump(this.me, p.x, p.y, 0.05, [this.me]);
    this.cues.push({ t: 1.17, fn: () => { this.h.buzz(0.9, 0.6, 380); } });
  }
}
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

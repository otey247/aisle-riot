// Incoming: a badge over every rival about to hit you, saying what answers it. Two shapes, two answers: a white disc with
// a shield is stopped by a guard, a red diamond has to be dodged. The ring runs out as the blow arrives. A rival outside
// the frame gets the same badge on a circle round the reticle, with a pointer to where they are.
// What counts as incoming, and when, comes from sim/threats.ts.
import type { FrameInfo, UiHost } from '../api';
import type { Shopper } from '../../sim/state';
import { threatsTo, type Answer, type Threat } from '../../sim/threats';
import { Attr, Flag, Sty, Txt, Vis, clamp, div, span } from './dom';
import { ico } from './icons';

const MAX = 4, RING = 276.5; // badges at once; ring circumference (r 44)
const TEACH = 7; // times each answer is spelled out, key and all, before the shape speaks for itself
const LINGER = 0.14;
interface Badge {
  id: number; last: number; born: number; answer: Answer | ''; teach: boolean;
  vis: Vis; pos: Sty; kind: Attr; now: Flag; edge: Flag; point: Sty; ring: Attr; word: Vis; keyVis: Vis; key: Txt; lab: Txt; el: HTMLElement; x: number; y: number;
}

export class Tells {
  private badges: Badge[] = [];
  private list: Threat[] = [];
  private taught: Record<string, number> = { guard: 0, dodge: 0 };
  private lastSound = -9; private prj = { x: 0, y: 0 };

  constructor(parent: HTMLElement, private host: UiHost) {
    for (let i = 0; i < MAX; i++) {
      const el = div('tell off', parent);
      const point = div('tell-pt', el);
      const body = div('tell-b', el);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('class', 'tell-r');
      const fg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      for (const [k, v] of [['cx', '50'], ['cy', '50'], ['r', '44'], ['transform', 'rotate(-90 50 50)'], ['stroke-dasharray', String(RING)]]) fg.setAttribute(k, v);
      svg.appendChild(fg); body.appendChild(svg);
      const face = div('tell-f', body);
      ico('shield', 'tell-g', face); ico('sidestep', 'tell-d', face); ico('bang', 'tell-n', face);
      const w = div('tell-w off', el), key = span('key sm', w), lab = span('', w);
      this.badges.push({ id: -1, last: -9, born: -9, answer: '', teach: false, vis: new Vis(el), pos: new Sty(el, 'transform'), kind: new Attr(el, 'data-a'), now: new Flag(el, 'now'), edge: new Flag(el, 'edge'), point: new Sty(point, 'transform'), ring: new Attr(fg, 'stroke-dashoffset'), word: new Vis(w), keyVis: new Vis(key), key: new Txt(key), lab: new Txt(lab), el, x: 0, y: 0 });
    }
  }

  reset() { for (const b of this.badges) { b.id = -1; b.vis.set(false); } this.taught.guard = this.taught.dodge = 0; this.lastSound = -9; }
  /** rivals with a badge up right now (their name tags stay on) */
  has(id: number) { return this.badges.some(b => b.id === id && b.vis.on); }

  update(f: FrameInfo, me: Shopper, on: boolean, now: number) {
    const V = f.view, W = V.width, H = V.height;
    const list = on && this.host.settings.tells ? threatsTo(f.w, me, this.list) : (this.list.length = 0, this.list);
    // one per rival, the soonest first; a badge stays with its rival from the first sign to the blow
    for (const t of list) {
      let b = this.badges.find(q => q.id === t.id);
      if (!b) {
        b = this.badges.find(q => q.id < 0); if (!b) continue;
        b.id = t.id; b.born = now; b.answer = '';
      }
      b.last = now;
      if (b.answer !== t.answer) {
        b.answer = t.answer; b.kind.set(t.answer);
        b.teach = t.answer !== 'none' && this.taught[t.answer] < TEACH;
        if (b.teach) { this.taught[t.answer]++; const g = f.glyph(t.answer === 'guard' ? 'brace' : 'dodge'), l = t.answer === 'guard' ? 'GUARD' : 'DODGE'; b.key.set(g); b.lab.set(l); b.keyVis.set(g.toUpperCase() !== l); } // (a touch button already says so)
        if (!this.host.settings.reduceMotion) b.el.firstElementChild!.nextElementSibling!.animate([{ transform: 'scale(1.7)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 130, easing: 'cubic-bezier(.2,.8,.3,1)' });
        if (now - this.lastSound > 0.3) {
          this.lastSound = now;
          const o = f.w.shoppers[t.id], rel = Math.atan2(o.y - me.y, o.x - me.x) - V.camYaw;
          this.host.warn(t.answer, Math.sin(rel));
        }
      }
      b.word.set(b.teach && t === list[0]); // spelled out for the soonest only
      b.ring.set((RING * clamp(t.k, 0, 1)).toFixed(0));
      b.now.set(t.eta < 0.18);
      this.place(b, f, me, W, H);
    }
    for (const b of this.badges) if (b.id >= 0) { if (now - b.last > LINGER || !on) { b.id = -1; b.vis.set(false); } else b.vis.set(true); }
  }

  private place(b: Badge, f: FrameInfo, me: Shopper, W: number, H: number) {
    const o = f.w.shoppers[b.id], p = this.prj;
    const em = this.em();
    // (just clear of their name, which is drawn smaller the nearer they are to the lens)
    const cp = f.view.camera.position, far = Math.hypot(cp.x - o.x, cp.y - o.z - 1.8, cp.z - o.y);
    const front = f.view.project(o.x, o.y, o.z + 1.75 + 0.55 * clamp(far / 6, 0.15, 1), p);
    // (somebody well behind us, between us and the lens, gets the pointer: over their head would be over the caption)
    const c = Math.cos(f.view.camYaw), sn = Math.sin(f.view.camYaw), ahead = (o.x - me.x) * c + (o.y - me.y) * sn;
    const inside = front && ahead > -1.7 && far > 1.6 && p.x > W * 0.06 && p.x < W * 0.94 && p.y < H * 0.86;
    if (inside) { b.x = p.x; b.y = Math.max(H * 0.2, p.y - em * 2.0); b.edge.set(false); }
    else {
      const a = Math.atan2(o.y - me.y, o.x - me.x) - f.view.camYaw, r = Math.min(H * 0.33, W * 0.3);
      b.x = W / 2 + Math.sin(a) * r * 1.25; b.y = H / 2 - Math.cos(a) * r * 0.86;
      b.edge.set(true); b.point.set(`rotate(${a.toFixed(2)}rad)`);
    }
    // two in the same spot stand side by side
    for (const q of this.badges) {
      if (q === b || q.id < 0 || q.last !== b.last) continue;
      const dx = b.x - q.x, gap = em * 3.5;
      if (Math.abs(dx) < gap && Math.abs(b.y - q.y) < gap) b.x = q.x + (dx >= 0 ? gap : -gap);
    }
    b.pos.set(`translate(${b.x.toFixed(0)}px,${b.y.toFixed(0)}px)`);
  }

  /** Where the badges are, for anything that has to keep off them. */
  rects(out: { x0: number; y0: number; x1: number; y1: number }[]) {
    const r = this.em() * 1.7;
    for (const b of this.badges) if (b.id >= 0) out.push({ x0: b.x - r, y0: b.y - r, x1: b.x + r, y1: b.y + r });
  }

  private emPx = 0; private emAt = 0;
  private em() {
    if (!this.emPx || ++this.emAt > 120) { this.emAt = 0; this.emPx = parseFloat(getComputedStyle(this.badges[0].el).fontSize) || 14; }
    return this.emPx;
  }
}

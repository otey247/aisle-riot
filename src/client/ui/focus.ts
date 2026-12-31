// Where a menu's attention is. One focus model drives mouse, touch, keyboard and gamepad: whatever can be chosen is
// registered here, a press of a direction goes to the nearest thing that way, and a few controls (a choice in a row, a
// slider) take left and right for themselves.
import type { NavKey, UiSound } from '../api';
import { div, span, clamp } from './dom';

export interface NavProps { act?: () => void; adj?: (d: -1 | 1) => void; deny?: boolean; /** it has been picked out */ on?: () => void; }

export abstract class Focus {
  private props = new WeakMap<HTMLElement, NavProps>();
  protected focus: HTMLElement | null = null;
  /** a key is being asked for: nothing else may be chosen until it has come */
  protected capturing = false;
  constructor(protected sound: (id: UiSound) => void) {}
  /** what can be reached just now */
  protected abstract scope(): HTMLElement;

  protected reg<T extends HTMLElement>(e: T, p: NavProps): T {
    e.classList.add('nav');
    this.props.set(e, p);
    e.addEventListener('pointerenter', () => { if (this.focus !== e && !this.capturing) { this.setFocus(e); this.sound('hover'); } });
    e.addEventListener('click', ev => { ev.stopPropagation(); if (this.capturing) return; this.setFocus(e); this.activate(e); });
    return e;
  }
  protected setFocus(e: HTMLElement | null, scroll = false) {
    if (this.focus === e) return;
    if (this.focus) this.focus.classList.remove('is-focus');
    this.focus = e;
    if (e) { this.props.get(e)?.on?.(); e.classList.add('is-focus'); if (scroll) e.scrollIntoView({ block: 'nearest' }); }
  }
  protected activate(e: HTMLElement) {
    const p = this.props.get(e);
    if (!p) return;
    if (p.deny) { this.sound('deny'); return; }
    if (p.act) p.act();
  }
  protected focusables(): HTMLElement[] {
    const out: HTMLElement[] = [];
    this.scope().querySelectorAll<HTMLElement>('.nav').forEach(e => { if (e.offsetParent !== null) out.push(e); });
    return out;
  }
  protected focusFirst(pref?: string) {
    const list = this.focusables();
    const e = (pref ? list.find(x => x.matches(pref)) : null) ?? list[0] ?? null;
    this.setFocus(e, true);
  }
  /** A press that is not 'back' or a tab. False when there is nothing further that way. */
  protected go(k: NavKey): boolean {
    if (!this.focus || !this.focus.isConnected || this.focus.offsetParent === null) { this.focusFirst(); return true; }
    if (k === 'accept') { this.sound('click'); this.activate(this.focus); return true; }
    const p = this.props.get(this.focus);
    if ((k === 'left' || k === 'right') && p && p.adj) { p.adj(k === 'left' ? -1 : 1); return true; }
    // spatial move
    const cur = this.focus.getBoundingClientRect();
    const cx = cur.left + cur.width / 2, cy = cur.top + cur.height / 2;
    let best: HTMLElement | null = null, bs = Infinity;
    for (const e of this.focusables()) {
      if (e === this.focus) continue;
      const r = e.getBoundingClientRect();
      const ex = clamp(cx, r.left, r.right), ey = clamp(cy, r.top, r.bottom);
      const dx = ex - cx, dy = ey - cy;
      let main: number, cross: number;
      if (k === 'up') { main = cur.top - r.bottom + 1; cross = Math.abs(dx); if (r.top + r.height / 2 >= cy) continue; }
      else if (k === 'down') { main = r.top - cur.bottom + 1; cross = Math.abs(dx); if (r.top + r.height / 2 <= cy) continue; }
      else if (k === 'left') { main = cur.left - r.right + 1; cross = Math.abs(dy); if (r.left + r.width / 2 >= cx) continue; }
      else { main = r.left - cur.right + 1; cross = Math.abs(dy); if (r.left + r.width / 2 <= cx) continue; }
      const sc = Math.max(0, main) + cross * 3;
      if (sc < bs) { bs = sc; best = e; }
    }
    if (best) { this.setFocus(best, true); this.sound('hover'); }
    return !!best;
  }

  // ---------- widgets ----------
  protected button(parent: HTMLElement, cls: string, label: string, act: () => void, deny = false): HTMLElement {
    const b = div(cls, parent);
    span('btn-l', b, label);
    return this.reg(b, { act: () => { this.sound(deny ? 'deny' : 'click'); act(); }, deny });
  }
  protected seg<V>(parent: HTMLElement, options: [V, string][], get: () => V, set: (v: V) => void, cls = ''): HTMLElement {
    const s = div('seg ' + cls, parent);
    const cells: HTMLElement[] = [];
    const paint = () => { const v = get(); options.forEach((o, i) => cells[i].classList.toggle('on', o[0] === v)); };
    const choose = (v: V) => { if (v === get()) return; set(v); paint(); this.sound('toggle'); };
    options.forEach(o => { const c = span('seg-o', s, o[1]); c.addEventListener('click', ev => { ev.stopPropagation(); this.setFocus(s); choose(o[0]); }); cells.push(c); });
    paint();
    const step = (d: number) => { const i = options.findIndex(o => o[0] === get()); const n = options[clamp(i + d, 0, options.length - 1)]; choose(n[0]); };
    this.reg(s, { act: () => { const i = options.findIndex(o => o[0] === get()); choose(options[(i + 1) % options.length][0]); }, adj: step });
    return s;
  }
  protected slider(parent: HTMLElement, min: number, max: number, stepV: number, get: () => number, set: (v: number) => void, fmt: (v: number) => string): HTMLElement {
    const s = div('slider', parent);
    const track = div('slider-track', s); const fill = div('slider-fill', track); const thumb = div('slider-thumb', track);
    const val = span('slider-val', s);
    const paint = () => { const v = get(), t = clamp((v - min) / (max - min), 0, 1) * 100; fill.style.width = t + '%'; thumb.style.left = t + '%'; val.textContent = fmt(v); };
    const put = (v: number) => { const q = clamp(Math.round(v / stepV) * stepV, min, max); const r = Math.round(q * 1000) / 1000; if (r === get()) return; set(r); paint(); };
    const fromEvent = (ev: PointerEvent) => { const r = track.getBoundingClientRect(); put(min + clamp((ev.clientX - r.left) / r.width, 0, 1) * (max - min)); };
    let drag = false;
    track.addEventListener('pointerdown', ev => { drag = true; try { track.setPointerCapture(ev.pointerId); } catch { /* fine */ } this.setFocus(s); fromEvent(ev); });
    track.addEventListener('pointermove', ev => { if (drag) fromEvent(ev); });
    const end = () => { if (drag) { drag = false; this.sound('tick'); } };
    track.addEventListener('pointerup', end); track.addEventListener('pointercancel', end);
    paint();
    this.reg(s, { adj: d => { put(get() + d * stepV); this.sound('tick'); } });
    return s;
  }
}

// Gear wheel: hold the gear button, flick toward a box, release to act on it.
import type { World } from '../../sim/world';
import type { WheelAction, Shopper } from '../../sim/state';
import { Loc } from '../../sim/state';
import { ITEMS, PIECES, ItemKind } from '../../sim/defs';
import { usableItems, cartFree, toteFree } from '../../sim/interact';
import type { FrameInfo, UiHost } from '../api';
import { div, span, Vis, Txt } from './dom';
import { ico, setIco } from './icons';

interface Slot {
  icon: string; name: string; meta: string; count: number; src: string;
  primary: WheelAction; primaryLabel: string;
  move: WheelAction | null; moveLabel: string;
  drop: WheelAction | null;
}
const MAX = 12, R_OUT = 46, R_IN = 21.5, DEAD = 34, REACH = 120;
const SVG = 'http://www.w3.org/2000/svg';
const GADGET: Record<string, string> = { bat: 'Foam Bat', blaster: 'Foam Blaster', balls: 'Dodgeballs', noodle: 'Mega Noodle', gunk: 'Gunk Balloons', marbles: 'Bag of Marbles' };

export class Wheel {
  root: HTMLElement; private vis: Vis;
  private svg: SVGSVGElement; private icons: HTMLElement; private knob: HTMLElement;
  private cIc: HTMLElement; private cName: Txt; private cMeta: Txt; private cAct: Txt; private cAlt: HTMLElement; private cEmpty: Vis; private cInfo: Vis; private more: Txt;
  private slots: Slot[] = []; private wedges: SVGPathElement[] = []; private tiles: HTMLElement[] = [];
  private sel = -1; private vx = 0; private vy = 0;
  private sig = '';
  private f: FrameInfo | null = null;
  isOpen = false;

  constructor(parent: HTMLElement, private host: UiHost) {
    const r = this.root = div('wheel off', parent); this.vis = new Vis(r);
    const disc = div('wheel-disc', r);
    this.svg = document.createElementNS(SVG, 'svg') as SVGSVGElement;
    this.svg.setAttribute('viewBox', '-50 -50 100 100'); this.svg.setAttribute('class', 'wheel-svg');
    disc.appendChild(this.svg);
    this.icons = div('wheel-icons', disc);
    const c = div('wheel-c', disc);
    const info = div('wheel-info', c); this.cInfo = new Vis(info);
    this.cIc = ico('tote', 'wheel-cic', info);
    this.cName = new Txt(div('wheel-cn', info)); this.cMeta = new Txt(div('wheel-cm', info));
    const em = div('wheel-empty', c); this.cEmpty = new Vis(em);
    div('wheel-cn', em, 'GEAR'); div('wheel-cm', em, 'FLICK TO PICK');
    this.knob = div('wheel-knob', disc);
    const foot = div('wheel-foot', r);
    this.cAct = new Txt(div('wheel-act', foot)); this.cAlt = div('wheel-alt', foot);
    this.more = new Txt(div('wheel-more', r));
  }

  private build(w: World, s: Shopper) {
    const slots: Slot[] = [];
    const ids = usableItems(w, s);
    const cart = s.cartId >= 0 ? w.carts[s.cartId] : null;
    const cartNear = !!cart && Math.hypot(cart.x - s.x, cart.y - s.y) <= 2.1;
    const groups = new Map<string, { kind: ItemKind; loc: Loc; ids: number[] }>();
    for (const id of ids) {
      const it = w.items[id];
      const k = it.kind + ':' + it.loc;
      let g = groups.get(k); if (!g) { g = { kind: it.kind, loc: it.loc, ids: [] }; groups.set(k, g); }
      g.ids.push(id);
    }
    const list = [...groups.values()];
    // tote first, then kits you can open or build from the cart and bin, then the rest
    const rank = (g: { kind: ItemKind; loc: Loc }) => (g.loc === Loc.Tote ? 0 : ITEMS[g.kind].gadget || ITEMS[g.kind].build ? 1 : 2);
    list.sort((a, b) => rank(a) - rank(b));
    let hidden = 0;
    const fixed = (s.gadget ? 2 : 0) + (s.preview ? 1 : 0);
    for (const g of list) {
      if (slots.length >= MAX - fixed) { hidden += g.ids.length; continue; }
      const def = ITEMS[g.kind], item = g.ids[g.ids.length - 1];
      const inTote = g.loc === Loc.Tote;
      const src = inTote ? 'TOTE' : g.loc === Loc.Cart ? 'CART' : 'BIN';
      const canCart = inTote && cartNear && cartFree(w, cart!) >= def.bulk;
      const canTote = !inTote && toteFree(w, s) >= def.bulk;
      const move: WheelAction | null = canCart ? { a: 'toCart', item } : canTote ? { a: 'toTote', item } : null;
      const drop: WheelAction | null = inTote ? { a: 'drop', item } : null;
      let primary: WheelAction, label: string;
      if (def.gadget) { primary = { a: 'open', item }; label = `OPEN & EQUIP ${GADGET[def.gadget].toUpperCase()}`; }
      else if (def.build) { primary = { a: 'build', item }; label = `BUILD ${PIECES[def.build].name.toUpperCase()}`; }
      else if (inTote && cartNear) { primary = { a: 'toCart', item }; label = canCart ? 'MOVE TO CART' : 'CART FULL'; }
      else if (!inTote) { primary = { a: 'toTote', item }; label = canTote ? 'TAKE TO TOTE' : 'TOTE FULL'; }
      else { primary = { a: 'drop', item }; label = 'DROP ON THE FLOOR'; }
      slots.push({ icon: g.kind, name: def.name.toUpperCase(), meta: `${def.bulk} BULK · ${src}`, count: g.ids.length, src, primary, primaryLabel: label, move, moveLabel: canCart ? 'TO CART' : 'TO TOTE', drop });
    }
    if (s.gadget) {
      const gname = GADGET[s.gadget.kind].toUpperCase();
      slots.push({ icon: s.hands ? s.gadget.kind : 'hands', name: s.hands ? 'DRAW ' + gname : 'EMPTY HANDS', meta: s.hands ? 'GADGET STOWED' : 'STOW ' + gname + ' · JAB AND GUARD', count: 1, src: '', primary: { a: 'hands' }, primaryLabel: s.hands ? 'DRAW GADGET' : 'GO EMPTY-HANDED', move: null, moveLabel: '', drop: null });
      slots.push({ icon: 'cross', name: 'DROP ' + gname, meta: 'LEAVES IT ON THE FLOOR', count: 1, src: '', primary: { a: 'dropGadget' }, primaryLabel: 'DROP GADGET', move: null, moveLabel: '', drop: null });
    }
    if (s.preview) slots.push({ icon: 'cross', name: 'CANCEL BUILD', meta: 'KEEP THE KIT', count: 1, src: '', primary: { a: 'cancel' }, primaryLabel: 'PUT THE KIT AWAY', move: null, moveLabel: '', drop: null });
    this.slots = slots;
    this.more.set(hidden ? `+${hidden} MORE IN YOUR CART — STAND AT THE BASKET AND LOAD FROM THERE` : '');

    // geometry
    while (this.svg.firstChild) this.svg.removeChild(this.svg.firstChild);
    this.icons.textContent = '';
    this.wedges.length = 0; this.tiles.length = 0;
    const n = slots.length;
    if (!n) {
      const ring = document.createElementNS(SVG, 'path');
      ring.setAttribute('d', wedge(0, Math.PI * 2 - 0.0001, R_IN, R_OUT)); ring.setAttribute('class', 'wedge');
      this.svg.appendChild(ring);
      return;
    }
    const step = (Math.PI * 2) / n, gap = n > 1 ? Math.min(0.03, step * 0.08) : 0;
    for (let i = 0; i < n; i++) {
      const a0 = -Math.PI / 2 + (i - 0.5) * step + gap, a1 = -Math.PI / 2 + (i + 0.5) * step - gap;
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('d', n === 1 ? wedge(0, Math.PI * 2 - 0.0001, R_IN, R_OUT) : wedge(a0, a1, R_IN, R_OUT));
      p.setAttribute('class', 'wedge');
      this.svg.appendChild(p); this.wedges.push(p);
      const am = -Math.PI / 2 + i * step, rm = (R_IN + R_OUT) / 2;
      const t = div('wheel-tile', this.icons);
      t.style.left = (50 + Math.cos(am) * rm) + '%'; t.style.top = (50 + Math.sin(am) * rm) + '%';
      ico(slots[i].icon, '', t);
      if (slots[i].count > 1) span('wheel-x', t, '×' + slots[i].count);
      if (slots[i].src) span('wheel-src', t, slots[i].src);
      this.tiles.push(t);
    }
  }

  private signature(w: World, s: Shopper): string {
    const ids = usableItems(w, s);
    return ids.join(',') + '|' + (s.gadget ? s.gadget.kind + (s.hands ? 'h' : '') : '') + '|' + (s.preview ? 'p' : '');
  }

  open(f: FrameInfo) {
    this.f = f;
    const s = f.w.shoppers[f.me];
    this.sig = this.signature(f.w, s);
    this.build(f.w, s);
    this.vx = this.vy = 0; this.sel = -1;
    this.isOpen = true; this.vis.set(true);
    this.knob.classList.remove('on');
    this.root.parentElement?.classList.add('wheel-up');
    this.paint();
  }
  // keep the wheel honest while it is open: boxes can move under it
  frame(f: FrameInfo) {
    if (!this.isOpen) return;
    this.f = f;
    const s = f.w.shoppers[f.me];
    if (s.state === 'ko' || s.state === 'out') { this.close(); return; }
    const sig = this.signature(f.w, s);
    if (sig !== this.sig) {
      const keep = this.sel >= 0 && this.slots[this.sel] ? this.slots[this.sel].icon + this.slots[this.sel].src : '';
      this.sig = sig; this.build(f.w, s);
      this.sel = keep ? this.slots.findIndex(x => x.icon + x.src === keep) : -1;
      this.paint();
    }
  }
  move(dx: number, dy: number) {
    if (!this.isOpen) return;
    this.vx += dx; this.vy += dy;
    const l = Math.hypot(this.vx, this.vy);
    if (l > REACH) { this.vx *= REACH / l; this.vy *= REACH / l; }
    this.pick(l > DEAD);
  }
  aim(x: number, y: number) {
    if (!this.isOpen) return;
    const m = Math.hypot(x, y);
    if (m < 0.45) return; // keep the last pick when the stick relaxes
    this.vx = x * REACH; this.vy = y * REACH;
    this.pick(true);
  }
  private pick(active: boolean) {
    const n = this.slots.length;
    let sel = -1;
    if (active && n) {
      const a = Math.atan2(this.vy, this.vx) + Math.PI / 2;
      sel = ((Math.round(a / ((Math.PI * 2) / n)) % n) + n) % n;
    }
    // the knob rides the gap between the hub and the ring, so it never covers the label
    const l = Math.hypot(this.vx, this.vy);
    this.knob.classList.toggle('on', sel >= 0 && l > 0);
    if (l > 0) this.knob.style.transform = `translate(-50%,-50%) translate(${(this.vx / l * 6.2).toFixed(2)}em,${(this.vy / l * 6.2).toFixed(2)}em)`;
    if (sel !== this.sel) { this.sel = sel; this.paint(); if (sel >= 0) this.host.sound('tick'); }
  }
  private paint() {
    for (let i = 0; i < this.wedges.length; i++) {
      this.wedges[i].setAttribute('class', i === this.sel ? 'wedge on' : 'wedge');
      this.tiles[i].classList.toggle('on', i === this.sel);
    }
    const s = this.sel >= 0 ? this.slots[this.sel] : null;
    this.cInfo.set(!!s); this.cEmpty.set(!s);
    const g = this.f ? this.f.glyph : () => '';
    if (!s) {
      this.cAct.set(this.slots.length ? `RELEASE ${g('gear')} IN THE CENTRE TO CLOSE` : 'NOTHING TO USE — SWEEP A SHELF FIRST');
      this.cAlt.textContent = '';
      return;
    }
    setIco(this.cIc, s.icon);
    this.cName.set(s.name); this.cMeta.set(s.count > 1 ? `${s.meta} · ×${s.count}` : s.meta);
    this.cAct.set(`RELEASE ${g('gear')} — ${s.primaryLabel}`);
    let alt = '';
    if (s.move && s.primary.a !== s.move.a) alt += `<span><span class="key sm">${g('brace')}</span>${s.moveLabel}</span>`;
    if (s.drop && s.primary.a !== 'drop') alt += `<span><span class="key sm">${g('dismantle')}</span>DROP</span>`;
    this.cAlt.innerHTML = alt;
  }
  alt(kind: 'move' | 'drop'): WheelAction | null {
    if (!this.isOpen || this.sel < 0) return null;
    const s = this.slots[this.sel];
    return kind === 'move' ? s.move : s.drop;
  }
  close(): WheelAction | null {
    if (!this.isOpen) return null;
    this.isOpen = false; this.vis.set(false);
    this.root.parentElement?.classList.remove('wheel-up');
    const s = this.sel >= 0 ? this.slots[this.sel] : null;
    return s ? s.primary : null;
  }
}

function wedge(a0: number, a1: number, r0: number, r1: number): string {
  const p = (a: number, r: number) => `${(Math.cos(a) * r).toFixed(3)} ${(Math.sin(a) * r).toFixed(3)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  if (a1 - a0 > Math.PI * 2 - 0.01) {
    // full ring as two halves
    return `M ${p(0, r1)} A ${r1} ${r1} 0 1 1 ${p(Math.PI, r1)} A ${r1} ${r1} 0 1 1 ${p(0, r1)} Z M ${p(0, r0)} A ${r0} ${r0} 0 1 0 ${p(Math.PI, r0)} A ${r0} ${r0} 0 1 0 ${p(0, r0)} Z`;
  }
  return `M ${p(a0, r1)} A ${r1} ${r1} 0 ${large} 1 ${p(a1, r1)} L ${p(a1, r0)} A ${r0} ${r0} 0 ${large} 0 ${p(a0, r0)} Z`;
}

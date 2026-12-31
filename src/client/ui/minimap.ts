// Store schematic drawn on canvas: a compact corner map and the full-store overlay.
// Only information the shopper legitimately has: own position, own cart, own bin, closures, restocks.
import type { World } from '../../sim/world';
import { FOOT, LIP, RUN, course } from '../../sim/bigjump';
import { T, DEPT_HUE, D, STORE } from '../../sim/defs';
import { roomShort } from '../../sim/floor';

const ORG = -7.5, SPAN = 99; // world metres shown
const MINI_NAME = ['GAMES', 'PLUSH', 'WHEELS', 'BUILD', '', 'SPORTS', 'DOLLS', 'TILLS', 'PARTY'];
// labels are baked into a cached canvas, so rebake once the web fonts are really there
let fontEpoch = 0;
if (typeof document !== 'undefined' && document.fonts) {
  void document.fonts.ready.then(() => { fontEpoch++; });
  document.fonts.addEventListener?.('loadingdone', () => { fontEpoch++; });
}
const INK = '#0b0c0f', FLOOR = '#262a31', COURT = '#343943', WALL = '#7b828f', FIX = '#434954', TEXT = '#c9cdd6', YEL = '#f5c400', RED = '#d5202c';

export class StoreMapView {
  canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private base: HTMLCanvasElement | null = null; private fontEpoch = -1;
  private px = 0;
  private builtFor: World | null = null;
  constructor(parent: HTMLElement, private big: boolean) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = big ? 'map-canvas' : 'mini-canvas';
    parent.appendChild(this.canvas);
    this.g = this.canvas.getContext('2d')!;
  }
  private fit(): boolean {
    const r = this.canvas.clientWidth;
    if (r < 8) return false;
    const px = Math.round(r * Math.min(2, window.devicePixelRatio || 1));
    if (px !== this.px) { this.px = px; this.canvas.width = this.canvas.height = px; this.base = null; }
    return true;
  }
  private buildBase(w: World) {
    const c = document.createElement('canvas');
    c.width = c.height = this.px;
    const g = c.getContext('2d')!;
    const k = this.px / SPAN;
    // the corner map is a translucent cut-out of the store; the full overlay keeps its solid sheet
    if (this.big) { g.fillStyle = INK; g.fillRect(0, 0, this.px, this.px); }
    g.save(); g.scale(k, k); g.translate(-ORG, -ORG);
    g.fillStyle = this.big ? FLOOR : 'rgba(13,15,19,0.74)';
    for (const p of w.map.pads) g.fillRect(p.x0, p.y0, p.x1 - p.x0, p.y1 - p.y0);
    g.fillRect(0, 0, STORE, STORE);
    g.fillStyle = this.big ? COURT : 'rgba(70,76,88,0.5)'; g.fillRect(D, D, D, D);
    if (this.big) {
      // marked aisles
      g.fillStyle = '#2f343d';
      for (const l of w.map.lanes) g.fillRect(l.x0, l.y0, l.x1 - l.x0, l.y1 - l.y0);
      g.fillStyle = '#5c1620'; g.beginPath(); g.arc(42, 42, 10, 0, 7); g.fill();
    } else { g.fillStyle = '#4a1a22'; g.beginPath(); g.arc(42, 42, 10, 0, 7); g.fill(); }
    for (const s of w.map.solids) {
      if (s.kind === 'outer' || s.kind === 'partition' || s.kind === 'boards') continue;
      if (!this.big && (s.x1 - s.x0) * (s.y1 - s.y0) < 5) continue;
      g.fillStyle = this.big ? FIX : 'rgba(120,128,142,0.34)'; g.fillRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
    }
    g.fillStyle = this.big ? WALL : '#aab1bd';
    for (const s of w.map.solids) if (s.kind === 'outer' || s.kind === 'partition' || s.kind === 'boards') {
      const pad = this.big ? 0 : 0.25; // keep walls visible at corner-map scale
      g.fillRect(s.x0 - pad, s.y0 - pad, s.x1 - s.x0 + pad * 2, s.y1 - s.y0 + pad * 2);
    }
    // department names
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let d = 0; d < 9; d++) {
      const cx = (d % 3) * D + D / 2, cy = Math.floor(d / 3) * D + (this.big ? 3.4 : D / 2);
      if (this.big) {
        g.font = `600 2.5px "Barlow Condensed", sans-serif`;
        const name = roomShort(w.map.plan, d).toUpperCase();
        const tw = g.measureText(name).width;
        g.fillStyle = INK; g.fillRect(cx - tw / 2 - 2.6, cy - 1.7, tw + 4.2, 3.4);
        g.fillStyle = d === 4 ? RED : `hsl(${DEPT_HUE[w.map.plan[d]]} 80% 55%)`; g.fillRect(cx - tw / 2 - 1.8, cy - 0.7, 1.4, 1.4);
        g.fillStyle = '#fff'; g.fillText(name, cx + 0.8, cy + 0.15);
      } else if (d !== 4) {
        const nm = MINI_NAME[w.map.plan[d]];
        g.font = `700 6.4px "Barlow Condensed", sans-serif`;
        const tw = g.measureText(nm).width, fit = D - 5;
        if (tw > fit) g.font = `700 ${(6.4 * fit / tw).toFixed(2)}px "Barlow Condensed", sans-serif`;
        g.lineWidth = 2.4; g.strokeStyle = 'rgba(13,15,19,0.85)'; g.lineJoin = 'round';
        g.strokeText(nm, cx, cy + 0.4);
        g.fillStyle = '#e4e7ec';
        g.fillText(nm, cx, cy + 0.4);
      }
    }
    g.restore();
    this.base = c; this.builtFor = w; this.fontEpoch = fontEpoch;
  }

  draw(w: World, me: number, watch: number, camYaw: number, now: number) {
    if (!this.fit()) return;
    if (!this.base || this.builtFor !== w || this.fontEpoch !== fontEpoch) this.buildBase(w);
    const g = this.g, k = this.px / SPAN;
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (!this.big) g.clearRect(0, 0, this.px, this.px);
    g.drawImage(this.base!, 0, 0);
    g.setTransform(k, 0, 0, k, -ORG * k, -ORG * k);
    const big = this.big;
    const lw = big ? 0.28 : 0.7;
    // closures
    for (let d = 0; d < 9; d++) {
      const x0 = (d % 3) * D, y0 = Math.floor(d / 3) * D;
      if (w.closed[d]) {
        g.fillStyle = big ? INK : 'rgba(11,12,15,0.9)'; g.fillRect(x0 + 0.5, y0 + 0.5, D - 1, D - 1);
        g.save(); g.beginPath(); g.rect(x0 + 0.5, y0 + 0.5, D - 1, D - 1); g.clip();
        g.strokeStyle = '#3a3f49'; g.lineWidth = big ? 0.5 : 1;
        g.beginPath(); for (let t = -D; t < D; t += big ? 2.4 : 4) { g.moveTo(x0 + t, y0 + D); g.lineTo(x0 + t + D, y0); } g.stroke();
        g.restore();
        lock(g, x0 + D / 2, y0 + D / 2, big ? 5 : 9, '#fff');
      } else if (w.warn[d] > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(now * 6);
        g.strokeStyle = RED; g.lineWidth = lw * (1.6 + pulse * 1.6);
        g.strokeRect(x0 + 1, y0 + 1, D - 2, D - 2);
        // corner map: a solid plate carries the countdown so it never fights the department name
        if (!big) { g.fillStyle = '#a80e19'; g.fillRect(x0 + 1, y0 + 1, D - 2, D - 2); }
        g.fillStyle = big ? RED : '#fff'; g.font = `${big ? 5 : 11}px Anton, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(Math.ceil(w.warn[d])), x0 + D / 2, y0 + D / 2 + 0.6);
      }
    }
    // final carpet
    if (w.carpetR !== Infinity && w.carpetR > 0) { g.strokeStyle = '#fff'; g.lineWidth = lw * 1.4; g.beginPath(); g.arc(42, 42, w.carpetR, 0, 7); g.stroke(); }
    // restock marker
    if (w.ms.restockIn >= 0) {
      const r = (big ? 3 : 5) + Math.sin(now * 5) * 0.6;
      g.fillStyle = YEL; g.beginPath(); g.arc(42, 42, r, 0, 7); g.fill();
      g.fillStyle = '#000'; g.font = `${big ? 3.4 : 6.5}px Anton, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('R', 42, 42.3);
    }
    // the show: a blacked-out room, the glow boxes in it, or one diamond on whatever everybody is running at
    const sg = w.ms.seg;
    if (sg && sg.phase !== 'done') {
      const pulse = 0.5 + 0.5 * Math.sin(now * 5);
      if (sg.kind === 'lights') {
        const x0 = (sg.dept % 3) * D, y0 = Math.floor(sg.dept / 3) * D;
        if (sg.phase === 'live') { g.fillStyle = 'rgba(0,0,0,0.72)'; g.fillRect(x0 + 0.5, y0 + 0.5, D - 1, D - 1); }
        g.strokeStyle = YEL; g.lineWidth = lw * (2 + (sg.phase === 'warn' ? pulse * 2 : 0)); g.strokeRect(x0 + 1.2, y0 + 1.2, D - 2.4, D - 2.4);
        g.fillStyle = '#fff'; const q = big ? 0.8 : 1.7;
        for (const t of sg.tokens) g.fillRect(t.x - q / 2, t.y - q / 2, q, q);
      } else if (sg.jump) {
        // the course: run-up, ramp, and as far as the jump to beat
        const j = sg.jump, a = course(j.dir, RUN + 3), b = course(j.dir, FOOT), c = course(j.dir, LIP), e = course(j.dir, Math.max(LIP + 5, LIP + (j.best || 14)));
        const line = (p: { x: number; y: number }, q: { x: number; y: number }, wd: number, col: string) => { g.strokeStyle = col; g.lineWidth = wd; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke(); };
        const u = big ? 0.55 : 1;
        line(a, b, 3.4 * u, INK); line(a, b, 1.9 * u, '#fff'); line(c, e, 3 * u, INK); line(c, e, 1.5 * u, YEL); line(b, c, 6.2 * u, INK); line(b, c, (4.4 + pulse) * u, YEL);
      } else {
        const r = (big ? 1.9 : 4) + pulse * (big ? 0.5 : 1);
        for (const [c, e] of [[INK, 1.42], [YEL, 1]] as [string, number][]) { const q = r * e; g.fillStyle = c; g.beginPath(); g.moveTo(sg.x, sg.y - q); g.lineTo(sg.x + q, sg.y); g.lineTo(sg.x, sg.y + q); g.lineTo(sg.x - q, sg.y); g.closePath(); g.fill(); }
      }
    }
    // floor hazards: a ring for a gunk puddle, three dots for marbles
    if (w.hazards) for (const h of w.hazards) {
      if (h.dead) continue;
      if (h.kind === 'gunk') {
        const r = Math.max(big ? 1.1 : 2, h.r);
        g.strokeStyle = INK; g.lineWidth = lw * 2.6; g.beginPath(); g.arc(h.x, h.y, r, 0, 7); g.stroke();
        g.strokeStyle = '#cfd3da'; g.lineWidth = lw * 1.2; g.beginPath(); g.arc(h.x, h.y, r, 0, 7); g.stroke();
      } else {
        const r = big ? 0.42 : 0.85, o = big ? 0.8 : 1.5;
        for (let i = 0; i < 3; i++) {
          const a = i * 2.094 + 0.5, x = h.x + Math.cos(a) * o, y = h.y + Math.sin(a) * o;
          g.fillStyle = INK; g.beginPath(); g.arc(x, y, r * 1.6, 0, 7); g.fill();
          g.fillStyle = '#cfd3da'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
        }
      }
    }
    // TRY ME stands with something on them: a short bat, leaning
    if (w.stands) for (const st of w.stands) {
      if (st.drop < 0) continue;
      const r = big ? 0.85 : 1.9;
      for (const [col, wd] of [[INK, 1.5], ['#ffffff', 0.72]] as [string, number][]) {
        g.strokeStyle = col; g.lineCap = 'round'; g.lineWidth = r * wd;
        g.beginPath(); g.moveTo(st.x - r * 0.75, st.y + r * 0.75); g.lineTo(st.x + r * 0.75, st.y - r * 0.75); g.stroke();
      }
      g.lineCap = 'butt';
    }
    const s = w.shoppers[me];
    // own bin
    const bin = w.binOf(me);
    if (bin) { const r = big ? 1.3 : 2.4; g.fillStyle = '#fff'; g.fillRect(bin.x - r, bin.y - r, r * 2, r * 2); g.fillStyle = INK; g.fillRect(bin.x - r * 0.5, bin.y - r * 0.5, r, r); }
    // own cart when it is not in hand
    if (s.cartId >= 0 && s.state !== 'cart') {
      const c = w.carts[s.cartId], r = big ? 1.2 : 2.3;
      g.strokeStyle = INK; g.lineWidth = lw * 3; g.beginPath(); g.arc(c.x, c.y, r, 0, 7); g.stroke();
      g.strokeStyle = '#fff'; g.lineWidth = lw * 1.6; g.beginPath(); g.arc(c.x, c.y, r, 0, 7); g.stroke();
    }
    // the one somebody drove off with
    if (s.lostCart >= 0 && w.mode === 'toyrun' && w.time - s.lostT < T.robbedTime) {
      const c = w.carts[s.lostCart], r = big ? 1.2 : 2.3;
      if (c.owner >= 0 && c.owner !== me && c.items.length) {
        g.strokeStyle = INK; g.lineWidth = lw * 3; g.beginPath(); g.arc(c.x, c.y, r, 0, 7); g.stroke();
        g.strokeStyle = '#ff4136'; g.lineWidth = lw * 1.8; g.beginPath(); g.arc(c.x, c.y, r, 0, 7); g.stroke();
      }
    }
    // camera wedge + self
    const sub = w.shoppers[watch] ?? s;
    if (sub.state !== 'out') {
      const L = big ? 7 : 12;
      g.fillStyle = 'rgba(255,255,255,0.16)';
      g.beginPath(); g.moveTo(sub.x, sub.y); g.arc(sub.x, sub.y, L, camYaw - 0.55, camYaw + 0.55); g.closePath(); g.fill();
      const r = big ? 1.9 : 3.6, a = sub.state === 'cart' || sub.state === 'ride' ? sub.yaw : camYaw;
      g.save(); g.translate(sub.x, sub.y); g.rotate(a);
      g.fillStyle = INK; g.beginPath(); g.moveTo(r * 1.35, 0); g.lineTo(-r * 1.05, r * 1.05); g.lineTo(-r * 0.45, 0); g.lineTo(-r * 1.05, -r * 1.05); g.closePath(); g.fill();
      g.fillStyle = watch === me ? YEL : '#fff'; g.beginPath(); g.moveTo(r, 0); g.lineTo(-r * 0.75, r * 0.72); g.lineTo(-r * 0.3, 0); g.lineTo(-r * 0.75, -r * 0.72); g.closePath(); g.fill();
      g.restore();
    }
  }
}

function lock(g: CanvasRenderingContext2D, x: number, y: number, s: number, col: string) {
  g.save(); g.translate(x - s / 2, y - s / 2); g.scale(s, s);
  g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 0.1; g.lineCap = 'round';
  g.beginPath(); g.arc(0.5, 0.4, 0.19, Math.PI, 0); g.lineTo(0.69, 0.5); g.moveTo(0.31, 0.4); g.lineTo(0.31, 0.5); g.stroke();
  g.beginPath(); g.roundRect(0.2, 0.46, 0.6, 0.42, 0.05); g.fill();
  g.restore();
}

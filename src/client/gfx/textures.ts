// Everything on screen is drawn at boot: box art, floor paint, signage, standees. No external assets.
import * as THREE from 'three';
import { ITEMS, ItemKind, DEPT_HUE, DEPT_NAMES, DEPT_SHORT, CONTESTANTS, STORE, D } from '../../sim/defs';
import type { StoreMap } from '../../sim/map';

export const DISPLAY_FONT = 'Anton, "Arial Narrow", Impact, sans-serif';
export const UI_FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}
function tex(c: HTMLCanvasElement, srgb = true, aniso = 8): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
export const hsl = (h: number, s: number, l: number, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;

// ---------- pictograms (unit box 0..1, centred) ----------
type Ctx = CanvasRenderingContext2D;
function rr(g: Ctx, x: number, y: number, w: number, h: number, r: number) { g.beginPath(); g.roundRect(x, y, w, h, r); }
export function icon(g: Ctx, kind: string, x: number, y: number, s: number, fill: string, cut: string) {
  g.save();
  g.translate(x, y); g.scale(s, s); g.translate(-0.5, -0.5);
  g.fillStyle = fill; g.strokeStyle = fill; g.lineJoin = 'round'; g.lineCap = 'round';
  const C = (cx: number, cy: number, r: number) => { g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill(); };
  switch (kind) {
    case 'game': case 'games':
      rr(g, 0.08, 0.3, 0.84, 0.42, 0.2); g.fill();
      g.fillStyle = cut; g.fillRect(0.2, 0.47, 0.2, 0.07); g.fillRect(0.265, 0.405, 0.07, 0.2); C(0.66, 0.44, 0.05); C(0.76, 0.54, 0.05);
      break;
    case 'surprise':
      g.font = `900 0.9px ${DISPLAY_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', 0.5, 0.54);
      break;
    case 'costume': case 'dolls':
      g.beginPath(); g.moveTo(0.12, 0.72); g.lineTo(0.12, 0.34); g.lineTo(0.31, 0.52); g.lineTo(0.5, 0.26); g.lineTo(0.69, 0.52); g.lineTo(0.88, 0.34); g.lineTo(0.88, 0.72); g.closePath(); g.fill();
      g.fillStyle = cut; C(0.5, 0.6, 0.05); C(0.3, 0.63, 0.035); C(0.7, 0.63, 0.035);
      break;
    case 'plush':
      C(0.5, 0.56, 0.3); C(0.24, 0.3, 0.13); C(0.76, 0.3, 0.13);
      g.fillStyle = cut; C(0.4, 0.5, 0.035); C(0.6, 0.5, 0.035); g.beginPath(); g.ellipse(0.5, 0.64, 0.09, 0.06, 0, 0, 7); g.fill();
      break;
    case 'pillow':
      g.beginPath(); g.moveTo(0.12, 0.2); g.quadraticCurveTo(0.5, 0.3, 0.88, 0.2); g.quadraticCurveTo(0.78, 0.5, 0.88, 0.8); g.quadraticCurveTo(0.5, 0.7, 0.12, 0.8); g.quadraticCurveTo(0.22, 0.5, 0.12, 0.2); g.fill();
      g.fillStyle = cut; C(0.5, 0.5, 0.04);
      break;
    case 'blaster': case 'sports':
      rr(g, 0.06, 0.3, 0.7, 0.22, 0.05); g.fill(); rr(g, 0.74, 0.34, 0.2, 0.12, 0.04); g.fill();
      g.beginPath(); g.moveTo(0.2, 0.5); g.lineTo(0.38, 0.5); g.lineTo(0.3, 0.82); g.lineTo(0.14, 0.82); g.closePath(); g.fill();
      g.fillStyle = cut; g.fillRect(0.44, 0.37, 0.22, 0.06);
      break;
    case 'bat':
      g.lineWidth = 0.16; g.beginPath(); g.moveTo(0.3, 0.7); g.lineTo(0.8, 0.2); g.stroke();
      g.lineWidth = 0.08; g.beginPath(); g.moveTo(0.14, 0.86); g.lineTo(0.3, 0.7); g.stroke();
      break;
    case 'balls':
      C(0.32, 0.6, 0.2); C(0.68, 0.6, 0.2); C(0.5, 0.3, 0.2);
      g.strokeStyle = cut; g.lineWidth = 0.035; g.beginPath(); g.arc(0.5, 0.3, 0.2, 0.4, 2.7); g.stroke();
      break;
    case 'bricks': case 'building':
      rr(g, 0.1, 0.4, 0.8, 0.42, 0.04); g.fill(); rr(g, 0.18, 0.26, 0.2, 0.16, 0.03); g.fill(); rr(g, 0.4, 0.26, 0.2, 0.16, 0.03); g.fill(); rr(g, 0.62, 0.26, 0.2, 0.16, 0.03); g.fill();
      break;
    case 'track': case 'wheels':
      g.lineWidth = 0.14; g.beginPath(); g.ellipse(0.5, 0.52, 0.34, 0.22, 0, 0, 7); g.stroke();
      g.strokeStyle = cut; g.lineWidth = 0.025; g.setLineDash([0.07, 0.07]); g.beginPath(); g.ellipse(0.5, 0.52, 0.34, 0.22, 0, 0, 7); g.stroke();
      break;
    case 'tent': case 'party':
      g.beginPath(); g.moveTo(0.5, 0.14); g.lineTo(0.92, 0.82); g.lineTo(0.08, 0.82); g.closePath(); g.fill();
      g.fillStyle = cut; g.beginPath(); g.moveTo(0.5, 0.42); g.lineTo(0.63, 0.82); g.lineTo(0.37, 0.82); g.closePath(); g.fill();
      break;
    case 'dollhouse': case 'playhouse':
      g.beginPath(); g.moveTo(0.5, 0.1); g.lineTo(0.94, 0.46); g.lineTo(0.82, 0.46); g.lineTo(0.82, 0.86); g.lineTo(0.18, 0.86); g.lineTo(0.18, 0.46); g.lineTo(0.06, 0.46); g.closePath(); g.fill();
      g.fillStyle = cut; g.fillRect(0.42, 0.6, 0.16, 0.26); g.fillRect(0.26, 0.5, 0.12, 0.12); g.fillRect(0.62, 0.5, 0.12, 0.12);
      break;
    case 'court': case 'rocket':
      g.beginPath(); g.moveTo(0.5, 0.04); g.quadraticCurveTo(0.74, 0.3, 0.66, 0.7); g.lineTo(0.34, 0.7); g.quadraticCurveTo(0.26, 0.3, 0.5, 0.04); g.fill();
      g.beginPath(); g.moveTo(0.34, 0.5); g.lineTo(0.14, 0.84); g.lineTo(0.36, 0.72); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(0.66, 0.5); g.lineTo(0.86, 0.84); g.lineTo(0.64, 0.72); g.closePath(); g.fill();
      g.fillStyle = cut; C(0.5, 0.36, 0.08);
      g.fillStyle = fill; g.beginPath(); g.moveTo(0.42, 0.74); g.lineTo(0.5, 0.96); g.lineTo(0.58, 0.74); g.closePath(); g.fill();
      break;
    case 'checkouts':
      rr(g, 0.14, 0.3, 0.72, 0.5, 0.05); g.fill(); rr(g, 0.26, 0.12, 0.3, 0.2, 0.03); g.fill();
      g.fillStyle = cut; g.fillRect(0.24, 0.42, 0.52, 0.08); for (let i = 0; i < 4; i++) g.fillRect(0.26 + i * 0.13, 0.58, 0.08, 0.08);
      break;
    case 'cart':
      g.lineWidth = 0.07; g.beginPath(); g.moveTo(0.06, 0.2); g.lineTo(0.2, 0.2); g.lineTo(0.32, 0.64); g.lineTo(0.8, 0.64); g.lineTo(0.9, 0.3); g.lineTo(0.24, 0.3); g.stroke();
      C(0.38, 0.8, 0.07); C(0.74, 0.8, 0.07);
      break;
    case 'tote':
      rr(g, 0.16, 0.36, 0.68, 0.52, 0.06); g.fill(); g.lineWidth = 0.07; g.beginPath(); g.arc(0.5, 0.38, 0.2, Math.PI, 0); g.stroke();
      break;
    case 'bin':
      g.beginPath(); g.moveTo(0.06, 0.4); g.lineTo(0.5, 0.12); g.lineTo(0.94, 0.4); g.closePath(); g.fill(); g.fillRect(0.16, 0.46, 0.68, 0.4);
      g.fillStyle = cut; g.fillRect(0.26, 0.56, 0.48, 0.3);
      break;
    case 'star':
      g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 0.2 : 0.46; g.lineTo(0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r); } g.closePath(); g.fill();
      break;
    case 'wall':
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { rr(g, 0.08 + c * 0.29 + (r % 2 ? -0.1 : 0), 0.24 + r * 0.2, 0.26, 0.17, 0.02); g.fill(); }
      break;
    case 'ramp':
      g.beginPath(); g.moveTo(0.06, 0.8); g.lineTo(0.94, 0.8); g.lineTo(0.94, 0.3); g.closePath(); g.fill();
      break;
    case 'screen':
      rr(g, 0.14, 0.1, 0.72, 0.8, 0.04); g.fill(); g.fillStyle = cut; g.fillRect(0.24, 0.2, 0.2, 0.2); g.fillRect(0.56, 0.2, 0.2, 0.2); g.fillRect(0.4, 0.6, 0.2, 0.3);
      break;
    case 'hands':
      rr(g, 0.26, 0.4, 0.48, 0.44, 0.1); g.fill(); for (let i = 0; i < 4; i++) { rr(g, 0.26 + i * 0.125, 0.16, 0.1, 0.34, 0.05); g.fill(); } rr(g, 0.1, 0.46, 0.2, 0.12, 0.06); g.fill();
      break;
    default: C(0.5, 0.5, 0.3);
  }
  g.restore();
}

// ---------- box art ----------
export interface BoxTex { front: THREE.Texture; side: THREE.Texture; top: THREE.Texture; }
export function boxArt(kind: ItemKind): BoxTex {
  const def = ITEMS[kind];
  const [w, h] = [def.size[0], def.size[1]];
  const ar = w / h;
  const H = 256, Wd = Math.max(96, Math.round(H * ar / 16) * 16);
  const [c, g] = canvas(Wd, H);
  const hue = def.hue;
  const dark = hsl(hue, 78, 22), main = hsl(hue, 86, 50), light = hsl(hue, 96, 66), pop = hsl((hue + 180) % 360, 96, 58);
  g.fillStyle = main; g.fillRect(0, 0, Wd, H);
  // diagonal energy band
  g.save(); g.translate(Wd / 2, H / 2); g.rotate(-0.42); g.fillStyle = dark; g.fillRect(-Wd * 2, -H * 0.2, Wd * 4, H * 0.5); g.fillStyle = light; g.fillRect(-Wd * 2, H * 0.3, Wd * 4, H * 0.045); g.restore();
  // halftone
  g.fillStyle = 'rgba(255,255,255,0.13)';
  for (let y = 0; y < H; y += 12) for (let x = (y / 12) % 2 ? 6 : 0; x < Wd; x += 12) { const r = 4 * (1 - y / H); if (r > 0.5) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); } }
  const s = Math.min(Wd, H) * 0.62;
  icon(g, kind, Wd / 2 + 3, H * 0.44 + 4, s, 'rgba(0,0,0,0.35)', 'rgba(0,0,0,0)');
  icon(g, kind, Wd / 2, H * 0.44, s, '#fff', dark);
  // title plate
  g.fillStyle = '#111'; g.fillRect(0, H * 0.76, Wd, H * 0.24);
  g.fillStyle = pop; g.fillRect(0, H * 0.76, Wd, 5);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const title = def.name.toUpperCase();
  let fs = 44; g.font = `${fs}px ${DISPLAY_FONT}`;
  while (g.measureText(title).width > Wd - 14 && fs > 12) { fs -= 2; g.font = `${fs}px ${DISPLAY_FONT}`; }
  g.fillText(title, Wd / 2, H * 0.885);
  // corner burst
  g.fillStyle = pop; g.beginPath(); g.arc(Wd - 26, 26, 20, 0, 7); g.fill();
  g.fillStyle = '#111'; g.font = `22px ${DISPLAY_FONT}`; g.fillText(String(def.bulk), Wd - 26, 28);
  g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 4; g.strokeRect(2, 2, Wd - 4, H - 4);

  const [sc, sg] = canvas(64, 128);
  sg.fillStyle = dark; sg.fillRect(0, 0, 64, 128);
  sg.fillStyle = main; sg.fillRect(0, 0, 64, 34);
  sg.fillStyle = '#fff'; for (let i = 0; i < 14; i++) sg.fillRect(10 + i * 3.2, 96, i % 3 ? 1.2 : 2.2, 22);
  sg.fillStyle = pop; sg.fillRect(0, 34, 64, 4);
  const [tc, tg] = canvas(64, 64);
  tg.fillStyle = main; tg.fillRect(0, 0, 64, 64); tg.fillStyle = light; tg.fillRect(0, 26, 64, 12);
  tg.strokeStyle = 'rgba(0,0,0,0.35)'; tg.lineWidth = 3; tg.strokeRect(1.5, 1.5, 61, 61);
  return { front: tex(c), side: tex(sc), top: tex(tc) };
}

export function cardboardTex(): THREE.Texture {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#b58a57'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '60,35,10' : '255,225,180'},${0.03 + Math.random() * 0.05})`; g.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 14, 1); }
  g.fillStyle = 'rgba(205,175,125,0.9)'; g.fillRect(0, 112, 256, 30);
  g.strokeStyle = 'rgba(60,35,10,0.45)'; g.lineWidth = 3; g.strokeRect(2, 2, 252, 252);
  g.fillStyle = 'rgba(40,25,10,0.5)'; g.font = `34px ${DISPLAY_FONT}`; g.fillText('BIG BOX', 20, 80);
  g.fillRect(20, 190, 60, 8); g.fillRect(20, 206, 96, 8);
  return tex(c);
}

// ---------- floor ----------
export function floorTex(map: StoreMap, size: number): { color: THREE.Texture; rough: THREE.Texture } {
  const WORLD = 100, ORG = -8;
  const [c, g] = canvas(size, size);
  const k = size / WORLD;
  g.save(); g.scale(k, k); g.translate(-ORG, -ORG);
  // back-of-house concrete outside, sales floor inside
  g.fillStyle = '#5d5b57'; g.fillRect(ORG, ORG, WORLD, WORLD);
  g.fillStyle = '#e4e0d6'; g.fillRect(0, 0, STORE, STORE);
  // large tiles with a faint tone shift
  for (let y = 0; y < STORE; y += 2) for (let x = 0; x < STORE; x += 2) {
    const v = ((x * 7 + y * 13) % 5) / 5;
    g.fillStyle = `rgba(${v > 0.5 ? '255,255,255' : '120,110,90'},${0.035 + v * 0.03})`;
    g.fillRect(x, y, 2, 2);
  }
  // department fields
  for (let d = 0; d < 9; d++) {
    const cx = (d % 3) * D, cy = Math.floor(d / 3) * D;
    if (d === 4) continue;
    g.fillStyle = hsl(DEPT_HUE[d], 70, 52, 0.12); g.fillRect(cx, cy, D, D);
  }
  // court medallion
  g.fillStyle = '#23252b'; g.fillRect(28, 28, 28, 28);
  for (let y = 28; y < 56; y += 2) for (let x = 28; x < 56; x += 2) if (((x + y) / 2) % 2) { g.fillStyle = 'rgba(255,255,255,0.045)'; g.fillRect(x, y, 2, 2); }
  // contestant alcoves
  for (const p of map.pads) { g.fillStyle = '#3a3c42'; g.fillRect(p.x0, p.y0, p.x1 - p.x0, p.y1 - p.y0); }
  // wheels oval
  g.save();
  g.fillStyle = '#3b3d43'; rr(g, 57.6, 10.4, 16.8, 13.2, 6); g.fill();
  g.fillStyle = '#e4e0d6'; g.fillStyle = hsl(140, 40, 38); rr(g, 61.4, 14.4, 9.2, 5.2, 2.2); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 0.12; rr(g, 57.9, 10.7, 16.2, 12.6, 5.8); g.stroke();
  g.setLineDash([0.9, 0.9]); g.lineWidth = 0.1; rr(g, 59.6, 12.4, 12.8, 9.2, 4); g.stroke(); g.setLineDash([]);
  for (let i = 0; i < 8; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#fff' : '#111'; g.fillRect(65.2 + j * 0.4, 10.6 + i * 0.47, 0.4, 0.47); }
  g.restore();
  // grout
  g.strokeStyle = 'rgba(70,62,50,0.16)'; g.lineWidth = 0.035;
  g.beginPath(); for (let v = 0; v <= STORE; v += 2) { g.moveTo(v, 0); g.lineTo(v, STORE); g.moveTo(0, v); g.lineTo(STORE, v); } g.stroke();
  // main aisles: polished lane with edge lines
  const lane = (x0: number, y0: number, x1: number, y1: number) => {
    g.fillStyle = 'rgba(40,44,52,0.16)'; g.fillRect(x0, y0, x1 - x0, y1 - y0);
  };
  for (const l of map.lanes) lane(l.x0, l.y0, l.x1, l.y1);
  // keep-clear centre marks
  g.strokeStyle = '#f5c400'; g.lineWidth = 0.14; g.setLineDash([1.2, 1.6]);
  g.beginPath();
  g.moveTo(6, 6); g.lineTo(78, 6); g.lineTo(78, 78); g.lineTo(6, 78); g.closePath();
  g.stroke(); g.setLineDash([]);
  g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 0.09;
  for (const l of map.lanes) { if (l.x1 - l.x0 > l.y1 - l.y0) { g.beginPath(); g.moveTo(l.x0, l.y0); g.lineTo(l.x1, l.y0); g.moveTo(l.x0, l.y1); g.lineTo(l.x1, l.y1); g.stroke(); } else { g.beginPath(); g.moveTo(l.x0, l.y0); g.lineTo(l.x0, l.y1); g.moveTo(l.x1, l.y0); g.lineTo(l.x1, l.y1); g.stroke(); } }
  // red stripe to the Court with chevrons
  for (const s of map.stripes) {
    g.fillStyle = '#d5202c'; g.fillRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
    const horiz = s.x1 - s.x0 > s.y1 - s.y0;
    g.fillStyle = '#fff';
    const len = horiz ? s.x1 - s.x0 : s.y1 - s.y0;
    for (let t = 1.5; t < len; t += 3) {
      const px = horiz ? s.x0 + t : 42, py = horiz ? 42 : s.y0 + t;
      const toward = horiz ? Math.sign(42 - px) : Math.sign(42 - py);
      g.save(); g.translate(px, py); if (horiz) g.rotate(toward > 0 ? 0 : Math.PI); else g.rotate(toward > 0 ? Math.PI / 2 : -Math.PI / 2);
      g.beginPath(); g.moveTo(-0.22, -0.22); g.lineTo(0.2, 0); g.lineTo(-0.22, 0.22); g.lineTo(-0.08, 0); g.closePath(); g.fill(); g.restore();
    }
  }
  // red carpet beneath the rocket
  const grad = g.createRadialGradient(42, 42, 1, 42, 42, 10);
  grad.addColorStop(0, '#c81e2b'); grad.addColorStop(1, '#8f1220');
  g.fillStyle = grad; g.beginPath(); g.arc(42, 42, 10, 0, 7); g.fill();
  g.strokeStyle = '#f5c400'; g.lineWidth = 0.3; g.beginPath(); g.arc(42, 42, 9.7, 0, 7); g.stroke();
  g.lineWidth = 0.08; g.beginPath(); g.arc(42, 42, 9.2, 0, 7); g.stroke();
  icon(g, 'star', 42, 42, 5.2, 'rgba(245,196,0,0.9)', '#000');
  icon(g, 'rocket', 42, 42, 2.6, '#8f1220', '#f5c400');
  // contact shadows: fixtures and walls ground themselves on the floor
  g.save();
  g.shadowColor = 'rgba(20,14,6,0.55)'; g.shadowBlur = 0.55 * k; g.fillStyle = 'rgba(30,24,16,0.22)';
  for (const s of map.solids) {
    if (s.base > 0.01) continue;
    if (s.kind === 'outer') { g.fillRect(s.x0 - 0.05, s.y0 - 0.05, s.x1 - s.x0 + 0.1, s.y1 - s.y0 + 0.1); continue; }
    g.fillRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
  }
  g.restore();
  // door thresholds + names
  for (const d of map.doors) {
    g.fillStyle = '#16181c'; g.fillRect(d.x0, d.y0, d.x1 - d.x0, d.y1 - d.y0);
    g.fillStyle = '#f5c400';
    const n = Math.floor((d.axis === 0 ? d.y1 - d.y0 : d.x1 - d.x0) / 0.8);
    for (let i = 0; i < n; i += 2) { if (d.axis === 0) g.fillRect(d.x0 + 0.38, d.y0 + i * 0.8 + 0.2, 0.24, 0.8); else g.fillRect(d.x0 + i * 0.8 + 0.2, d.y0 + 0.38, 0.8, 0.24); }
    // floor lettering either side
    for (const side of [0, 1]) {
      const dept = side ? d.b : d.a;
      const off = side ? -1 : 1;
      g.save();
      g.translate(d.cx + (d.axis === 0 ? off * 2.6 : 0), d.cy + (d.axis === 1 ? off * 2.6 : 0));
      g.rotate(d.axis === 0 ? (side ? Math.PI / 2 : -Math.PI / 2) : (side ? Math.PI : 0));
      g.fillStyle = hsl(DEPT_HUE[dept], dept === 4 ? 0 : 80, dept === 4 ? 95 : 36, 0.85);
      g.font = `1.5px ${DISPLAY_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(DEPT_SHORT[dept].toUpperCase(), 0, 0);
      g.restore();
    }
  }
  // bay markings
  map.spawns.forEach((sp, i) => {
    g.save(); g.translate(sp.x + Math.cos(sp.yaw) * 0, sp.y); g.rotate(sp.yaw - Math.PI / 2);
    g.strokeStyle = '#f5c400'; g.lineWidth = 0.1; g.strokeRect(-0.9, -1.1, 3.2, 2.6);
    // bay code (door letter + slot) so it never reads as a contestant number; faces the shopper walking out
    g.fillStyle = '#f5c400'; g.font = `1.1px ${DISPLAY_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.translate(0.7, 0.9); g.rotate(Math.PI); g.fillText('ABCDEFGH'[i >> 1] + ((i & 1) + 1), 0, 0);
    g.restore();
  });
  // recovery pads
  for (const p of map.recovery) {
    if (Math.hypot(p.x - 42, p.y - 42) < 12) continue;
    g.strokeStyle = 'rgba(20,22,26,0.7)'; g.lineWidth = 0.08; g.setLineDash([0.3, 0.2]); g.strokeRect(p.x - 1, p.y - 1, 2, 2); g.setLineDash([]);
    icon(g, 'cart', p.x, p.y, 1.3, 'rgba(20,22,26,0.6)', '#000');
  }
  g.restore();
  // speckle (terrazzo)
  const sp = size * size / 900;
  for (let i = 0; i < sp; i++) { const v = Math.random(); g.fillStyle = `rgba(${v < 0.5 ? '255,255,255' : '40,30,20'},${0.05 + Math.random() * 0.08})`; g.fillRect(Math.random() * size, Math.random() * size, 1.5, 1.5); }

  // roughness: glossy tiles, duller paint and grout
  const rs = Math.min(1024, size);
  const [rc, rg] = canvas(rs, rs);
  const rk = rs / WORLD;
  rg.fillStyle = '#b0b0b0'; rg.fillRect(0, 0, rs, rs);
  rg.save(); rg.scale(rk, rk); rg.translate(-ORG, -ORG);
  rg.fillStyle = '#3c3c3c'; rg.fillRect(0, 0, STORE, STORE);
  rg.fillStyle = '#262626'; for (const l of map.lanes) rg.fillRect(l.x0, l.y0, l.x1 - l.x0, l.y1 - l.y0);
  rg.fillStyle = '#c8c8c8'; rg.beginPath(); rg.arc(42, 42, 10, 0, 7); rg.fill();
  rg.fillStyle = '#8a8a8a'; rr(rg as Ctx, 57.6, 10.4, 16.8, 13.2, 6); rg.fill();
  rg.strokeStyle = '#8a8a8a'; rg.lineWidth = 0.06; rg.beginPath(); for (let v = 0; v <= STORE; v += 2) { rg.moveTo(v, 0); rg.lineTo(v, STORE); rg.moveTo(0, v); rg.lineTo(STORE, v); } rg.stroke();
  rg.restore();
  const rt = tex(rc, false, 4);
  return { color: tex(c, true, 16), rough: rt };
}

// ---------- signage ----------
export function signTex(dept: number): THREE.Texture {
  const [c, g] = canvas(1024, 256);
  const hue = DEPT_HUE[dept];
  g.fillStyle = dept === 4 ? '#111' : hsl(hue, 82, 44); g.fillRect(0, 0, 1024, 256);
  g.fillStyle = dept === 4 ? '#d5202c' : hsl(hue, 85, 30); g.fillRect(0, 0, 256, 256);
  icon(g, ['games', 'plush', 'wheels', 'building', 'rocket', 'sports', 'dolls', 'checkouts', 'party'][dept], 128, 128, 190, '#fff', dept === 4 ? '#d5202c' : hsl(hue, 85, 30));
  g.fillStyle = '#fff'; g.textBaseline = 'middle';
  const name = DEPT_NAMES[dept].toUpperCase();
  let fs = 150; g.font = `${fs}px ${DISPLAY_FONT}`;
  while (g.measureText(name).width > 720 && fs > 40) { fs -= 4; g.font = `${fs}px ${DISPLAY_FONT}`; }
  g.fillText(name, 290, 136);
  g.fillStyle = '#f5c400'; g.fillRect(0, 244, 1024, 12);
  return tex(c);
}

// Big-format broadcast banners that hang on the dark upper wall, readable over the partitions.
export function muralTex(i: number): THREE.Texture {
  const W = 1536, H = 512;
  const [c, g] = canvas(W, H);
  const INKC = '#14161b', YEL = '#f5c400', REDC = '#d5202c', WHT = '#f4f2ec', BLU = '#1f5fd0';
  const fit = (text: string, maxW: number, size: number) => { let fs = size; g.font = `${fs}px ${DISPLAY_FONT}`; while (g.measureText(text).width > maxW && fs > 40) { fs -= 6; g.font = `${fs}px ${DISPLAY_FONT}`; } return fs; };
  const halftone = (x0: number, x1: number, col: string, flip = false) => {
    g.fillStyle = col;
    for (let y = 16; y < H; y += 32) for (let x = x0; x < x1; x += 32) {
      const k = flip ? 1 - (x - x0) / (x1 - x0) : (x - x0) / (x1 - x0);
      const r = 13 * k * k; if (r < 0.8) continue;
      g.beginPath(); g.arc(x + ((y / 32) & 1) * 16, y, r, 0, 7); g.fill();
    }
  };
  const burst = (x: number, y: number, r: number, col: string, n = 18) => {
    g.fillStyle = col; g.beginPath();
    for (let k = 0; k < n * 2; k++) { const a = (k / (n * 2)) * Math.PI * 2, rr = k & 1 ? r * 0.8 : r; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
    g.closePath(); g.fill();
  };
  g.textBaseline = 'middle';
  switch (i % 6) {
    case 0: { // title card
      g.fillStyle = YEL; g.fillRect(0, 0, W, H);
      halftone(W * 0.55, W, 'rgba(20,22,27,0.9)');
      g.fillStyle = INKC; g.textAlign = 'left';
      fit('AISLE RIOT', 900, 400); g.fillText('AISLE RIOT', 56, H * 0.46);
      g.font = `600 54px ${UI_FONT}`; g.fillText('LIVE FROM THE BIG BOX  ·  STORE 001', 64, H - 64);
      break;
    }
    case 1: {
      g.fillStyle = REDC; g.fillRect(0, 0, W, H);
      halftone(0, W * 0.4, 'rgba(0,0,0,0.28)', true);
      burst(W - 270, H / 2, 230, WHT);
      g.fillStyle = INKC; g.textAlign = 'center'; g.font = `260px ${DISPLAY_FONT}`; g.fillText('16', W - 270, H / 2 - 20);
      g.font = `700 44px ${UI_FONT}`; g.fillText('SHOPPERS', W - 270, H / 2 + 120);
      g.fillStyle = WHT; g.textAlign = 'left'; fit('GRAB IT ALL', 920, 380); g.fillText('GRAB IT ALL', 56, H * 0.52);
      break;
    }
    case 2: {
      g.fillStyle = INKC; g.fillRect(0, 0, W, H);
      halftone(W * 0.5, W, 'rgba(245,196,0,0.5)');
      icon(g, 'cart', 250, H / 2, 380, WHT, INKC);
      g.fillStyle = YEL; g.textAlign = 'left'; fit('TAG YOUR CART', 980, 330); g.fillText('TAG YOUR CART', 480, H * 0.42);
      g.fillStyle = WHT; g.font = `600 56px ${UI_FONT}`; g.fillText('TWO SECONDS MAKES IT THEIRS', 486, H - 96);
      break;
    }
    case 3: {
      g.fillStyle = BLU; g.fillRect(0, 0, W, H);
      halftone(0, W * 0.45, 'rgba(255,255,255,0.22)', true);
      g.fillStyle = WHT; g.textAlign = 'center';
      fit('BUILD  RAID  WIN', W - 140, 360); g.fillText('BUILD  RAID  WIN', W / 2, H * 0.5);
      break;
    }
    case 4: {
      g.fillStyle = WHT; g.fillRect(0, 0, W, H);
      g.fillStyle = INKC; g.fillRect(56, 96, 320, 320);
      g.fillStyle = YEL; g.fillRect(56, 96, 320, 96);
      g.fillStyle = WHT; g.textAlign = 'center'; g.font = `150px ${DISPLAY_FONT}`; g.fillText('BB', 216, 316);
      g.fillStyle = INKC; g.textAlign = 'left'; fit('THE BIG BOX', 1040, 340); g.fillText('THE BIG BOX', 430, H * 0.44);
      g.fillStyle = REDC; g.font = `700 56px ${UI_FONT}`; g.fillText('EVERYTHING MUST GO  ·  YOU FIRST', 436, H - 92);
      break;
    }
    default: {
      g.fillStyle = INKC; g.fillRect(0, 0, W, H);
      g.fillStyle = REDC; g.fillRect(56, 150, 420, 212);
      g.fillStyle = WHT; g.textAlign = 'center'; g.font = `170px ${DISPLAY_FONT}`; g.fillText('LIVE', 266, 262);
      g.textAlign = 'left'; fit('NOBODY PAYS', 940, 300); g.fillText('NOBODY PAYS', 540, H * 0.36);
      g.fillStyle = YEL; fit('EVERYBODY RUNS', 940, 200); g.fillText('EVERYBODY RUNS', 540, H * 0.74);
      break;
    }
  }
  return tex(c);
}

// Tone-on-tone department supergraphic painted on the partition walls.
export function superTex(dept: number): THREE.Texture {
  const [c, g] = canvas(256, 256);
  g.clearRect(0, 0, 256, 256);
  const col = dept === 4 ? 'rgba(30,30,34,0.5)' : hsl(DEPT_HUE[dept], 70, 42, 0.62);
  icon(g, ['games', 'plush', 'wheels', 'building', 'rocket', 'sports', 'dolls', 'checkouts', 'party'][dept], 128, 128, 236, col, 'rgba(0,0,0,0)');
  return tex(c);
}

export function fasciaTex(dept: number): THREE.Texture {
  const [c, g] = canvas(512, 64);
  const hue = DEPT_HUE[dept];
  g.fillStyle = dept === 4 ? '#17181c' : hsl(hue, 78, 40); g.fillRect(0, 0, 512, 64);
  g.fillStyle = 'rgba(255,255,255,0.16)';
  for (let x = -64; x < 512; x += 48) { g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 24, 64); g.lineTo(x + 56, 0); g.lineTo(x + 32, 0); g.closePath(); g.fill(); }
  g.fillStyle = '#f5c400'; g.fillRect(0, 56, 512, 8);
  const t = tex(c); t.wrapS = THREE.RepeatWrapping;
  return t;
}

export function standeeTex(i: number): THREE.Texture {
  const [c, g] = canvas(256, 512);
  const hue = [48, 208, 322, 142][i % 4];
  g.clearRect(0, 0, 256, 512);
  // cut-out mascot silhouette on a starburst
  g.fillStyle = hsl(hue, 90, 52); g.beginPath();
  for (let k = 0; k < 28; k++) { const a = k * Math.PI / 14, r = k % 2 ? 118 : 92; g.lineTo(128 + Math.cos(a) * r, 150 + Math.sin(a) * r * 1.15); }
  g.closePath(); g.fill();
  g.fillStyle = '#111'; rr(g, 34, 250, 188, 250, 16); g.fill();
  icon(g, ['star', 'rocket', 'plush', 'cart'][i % 4], 128, 150, 150, '#111', hsl(hue, 90, 52));
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = `60px ${DISPLAY_FONT}`;
  const lines = [['AISLE', 'RIOT', 'LIVE'], ['GRAB', 'IT', 'ALL'], ['TAG', 'YOUR', 'CART'], ['BUILD', 'RAID', 'WIN']][i % 4];
  lines.forEach((l, k) => { g.fillStyle = k === 1 ? hsl(hue, 90, 56) : '#fff'; g.fillText(l, 128, 330 + k * 66); });
  const t = tex(c);
  return t;
}

export function numberTex(n: number, hue: number, sat: number, lit: number): THREE.Texture {
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#fff'; rr(g, 6, 6, 116, 116, 14); g.fill();
  g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `92px ${DISPLAY_FONT}`;
  g.fillText(String(n).padStart(2, '0'), 64, 70);
  g.fillStyle = hsl(hue, sat, Math.min(lit, 55)); g.fillRect(6, 104, 116, 10);
  return tex(c);
}

export function nameTagTex(name: string, color: string): THREE.Texture {
  const [c, g] = canvas(320, 80);
  g.font = `600 44px ${UI_FONT}`;
  const w = Math.min(300, g.measureText(name.toUpperCase()).width + 64);
  g.fillStyle = 'rgba(12,13,16,0.86)'; rr(g, 160 - w / 2, 10, w, 60, 8); g.fill();
  g.fillStyle = color; g.beginPath(); g.arc(160 - w / 2 + 26, 40, 11, 0, 7); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'left'; g.textBaseline = 'middle';
  g.fillText(name.toUpperCase(), 160 - w / 2 + 46, 42);
  const t = tex(c); t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
  return t;
}

export function flagTex(): THREE.Texture {
  const [c, g] = canvas(128, 96);
  g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 96);
  icon(g, 'cart', 64, 48, 70, 'rgba(0,0,0,0.75)', '#fff');
  return tex(c);
}

export function arrowTex(): THREE.Texture {
  const [c, g] = canvas(256, 128);
  g.clearRect(0, 0, 256, 128);
  g.fillStyle = '#fff';
  for (let i = 0; i < 2; i++) { const x = i * 128; g.beginPath(); g.moveTo(x + 18, 14); g.lineTo(x + 66, 14); g.lineTo(x + 112, 64); g.lineTo(x + 66, 114); g.lineTo(x + 18, 114); g.lineTo(x + 64, 64); g.closePath(); g.fill(); }
  const t = tex(c); t.wrapS = THREE.RepeatWrapping;
  return t;
}

export function softDot(): THREE.Texture {
  const [c, g] = canvas(64, 64);
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return tex(c, true, 1);
}

export function stripeTex(a: string, b: string, n = 8): THREE.Texture {
  const [c, g] = canvas(256, 64);
  for (let i = 0; i < n; i++) { g.fillStyle = i % 2 ? a : b; g.fillRect((i * 256) / n, 0, 256 / n + 1, 64); }
  const t = tex(c); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function shelfBackTex(hue: number): THREE.Texture {
  // perforated back panel with a price rail printed in
  const [c, g] = canvas(128, 128);
  g.fillStyle = hsl(hue, 22, 86); g.fillRect(0, 0, 128, 128);
  g.fillStyle = 'rgba(0,0,0,0.12)';
  for (let y = 6; y < 128; y += 10) for (let x = 6; x < 128; x += 10) { g.beginPath(); g.arc(x, y, 1.4, 0, 7); g.fill(); }
  const t = tex(c); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function contestantColor(i: number) { const c = CONTESTANTS[i % CONTESTANTS.length]; return new THREE.Color().setHSL(c.hue / 360, c.sat / 100, c.lit / 100); }
export function contestantCss(i: number) { const c = CONTESTANTS[i % CONTESTANTS.length]; return hsl(c.hue, c.sat, c.lit); }

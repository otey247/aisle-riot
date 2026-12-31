// Everything on screen is drawn at boot: box art, floor paint, signage, standees. No external assets.
import * as THREE from 'three';
import { ITEMS, ItemKind, DEPT, DEPT_HUE, DEPT_NAMES, DEPT_SHORT, CONTESTANTS, STORE, D } from '../../sim/defs';
import { carry } from '../../sim/floor';
import type { StoreMap } from '../../sim/map';
import { assets } from '../assets';
import { addPatch, inject } from './patch';

export const DISPLAY_FONT = 'Anton, "Arial Narrow", Impact, sans-serif';
export const UI_FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

function canvas(w: number, h: number, read = false): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d', read ? { willReadFrequently: true } : undefined)!];
}
// The canvas's linear mean luminance, kept on the texture (userData.mean): a scanned set that replaces this map takes
// it into the material colour (materials.ts mapMean). Read where the canvas is drawn, on the CPU, not at swap time.
function withMean(t: THREE.Texture, g: CanvasRenderingContext2D, w: number, h: number): THREE.Texture {
  const d = g.getImageData(0, 0, w, h).data, lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s += 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);
  t.userData.mean = s / (w * h);
  return t;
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
    case 'noodle':
      g.lineWidth = 0.15; g.beginPath(); g.moveTo(0.16, 0.84); g.bezierCurveTo(0.2, 0.4, 0.62, 0.66, 0.82, 0.16); g.stroke();
      g.fillStyle = cut; C(0.82, 0.16, 0.035);
      break;
    case 'gunk':
      g.beginPath(); g.moveTo(0.5, 0.86); g.bezierCurveTo(0.1, 0.8, 0.14, 0.22, 0.5, 0.2); g.bezierCurveTo(0.86, 0.22, 0.9, 0.8, 0.5, 0.86); g.fill();
      g.beginPath(); g.moveTo(0.44, 0.22); g.lineTo(0.5, 0.08); g.lineTo(0.56, 0.22); g.closePath(); g.fill();
      g.fillStyle = cut; g.beginPath(); g.ellipse(0.36, 0.42, 0.05, 0.1, 0.5, 0, 7); g.fill();
      break;
    case 'marbles':
      C(0.3, 0.68, 0.17); C(0.68, 0.7, 0.15); C(0.52, 0.36, 0.19);
      g.fillStyle = cut; C(0.25, 0.63, 0.045); C(0.64, 0.66, 0.04); C(0.46, 0.3, 0.05);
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

// ---------- illustrations (unit box 0..1, centred) ----------
// Flat-colour toy drawings with a dark keyline: used on the sealed boxes and on the printed packs that dress the shelves.
export interface Pal { a: string; b: string; d: string; l: string; }
export const ILLUS = ['car', 'game', 'plush', 'blaster', 'bricks', 'drone', 'robot', 'dino', 'rocket', 'balls', 'bat', 'pillow', 'costume', 'surprise', 'track', 'tent', 'dollhouse', 'playhouse', 'duck', 'train', 'boat', 'plane', 'top', 'drum'] as const;
export function illus(g: Ctx, kind: string, x: number, y: number, s: number, p: Pal) {
  g.save();
  g.translate(x, y); g.scale(s, s); g.translate(-0.5, -0.5);
  g.lineJoin = 'round'; g.lineCap = 'round'; g.strokeStyle = p.d; g.lineWidth = 0.028;
  const end = (c: string, o = true) => { g.fillStyle = c; g.fill(); if (o) g.stroke(); };
  const C = (cx: number, cy: number, r: number, c: string, o = true) => { g.beginPath(); g.arc(cx, cy, r, 0, 7); end(c, o); };
  const E = (cx: number, cy: number, rx: number, ry: number, c: string, rot = 0, o = true) => { g.beginPath(); g.ellipse(cx, cy, rx, ry, rot, 0, 7); end(c, o); };
  const R = (rx: number, ry: number, w: number, h: number, r: number, c: string, o = true) => { rr(g, rx, ry, w, h, r); end(c, o); };
  const P = (c: string, pts: number[], o = true) => { g.beginPath(); for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.closePath(); end(c, o); };
  const W = '#ffffff', K = p.d;
  const wheel = (cx: number, cy: number, r: number) => { C(cx, cy, r, '#2a2d34'); C(cx, cy, r * 0.45, p.l, false); };
  const house = (roof: string, wall: string) => {
    R(0.16, 0.44, 0.68, 0.44, 0.02, wall);
    P(roof, [0.5, 0.08, 0.94, 0.47, 0.06, 0.47]);
    R(0.43, 0.6, 0.15, 0.28, 0.02, p.b); R(0.23, 0.53, 0.14, 0.14, 0.02, W); R(0.64, 0.53, 0.14, 0.14, 0.02, W);
    C(0.5, 0.31, 0.055, W);
  };
  switch (kind) {
    case 'car':
      P(p.l, [0.26, 0.5, 0.36, 0.3, 0.64, 0.3, 0.76, 0.5]);
      R(0.06, 0.46, 0.88, 0.24, 0.1, p.a);
      P(W, [0.33, 0.48, 0.4, 0.35, 0.49, 0.35, 0.49, 0.48], false); P(W, [0.53, 0.48, 0.53, 0.35, 0.61, 0.35, 0.69, 0.48], false);
      R(0.82, 0.52, 0.1, 0.07, 0.03, p.b); wheel(0.27, 0.72, 0.115); wheel(0.74, 0.72, 0.115);
      break;
    case 'game': case 'games':
      C(0.24, 0.6, 0.17, p.a); C(0.76, 0.6, 0.17, p.a);
      R(0.12, 0.3, 0.76, 0.36, 0.16, p.a);
      g.fillStyle = K; g.fillRect(0.2, 0.44, 0.19, 0.065); g.fillRect(0.263, 0.378, 0.065, 0.19);
      C(0.66, 0.4, 0.05, p.b); C(0.76, 0.48, 0.05, p.l); C(0.57, 0.49, 0.05, W); C(0.67, 0.57, 0.05, p.b);
      break;
    case 'plush':
      C(0.24, 0.26, 0.12, p.a); C(0.76, 0.26, 0.12, p.a); C(0.24, 0.26, 0.055, p.l, false); C(0.76, 0.26, 0.055, p.l, false);
      E(0.5, 0.8, 0.25, 0.17, p.a);
      C(0.5, 0.47, 0.3, p.a); E(0.5, 0.57, 0.14, 0.11, p.l);
      C(0.39, 0.42, 0.036, K, false); C(0.61, 0.42, 0.036, K, false); E(0.5, 0.53, 0.045, 0.032, K, 0, false);
      break;
    case 'blaster': case 'sports':
      P(p.d, [0.22, 0.5, 0.4, 0.5, 0.33, 0.84, 0.16, 0.84]);
      R(0.06, 0.28, 0.66, 0.26, 0.06, p.a); R(0.7, 0.33, 0.24, 0.14, 0.03, p.b);
      R(0.42, 0.2, 0.2, 0.1, 0.03, p.l); g.fillStyle = W; g.fillRect(0.14, 0.36, 0.3, 0.05);
      R(0.46, 0.5, 0.06, 0.12, 0.02, p.l);
      break;
    case 'bricks': case 'building': {
      const br = (bx: number, by: number, w: number, c: string) => { for (let i = 0; i < Math.round(w / 0.14); i++) R(bx + 0.025 + i * 0.14, by - 0.055, 0.09, 0.07, 0.015, c); R(bx, by, w, 0.2, 0.02, c); };
      br(0.08, 0.64, 0.42, p.a); br(0.5, 0.64, 0.42, p.b); br(0.22, 0.44, 0.56, p.l); br(0.36, 0.24, 0.28, p.a);
      break;
    }
    case 'drone':
      g.lineWidth = 0.06; g.beginPath(); g.moveTo(0.24, 0.34); g.lineTo(0.76, 0.66); g.moveTo(0.76, 0.34); g.lineTo(0.24, 0.66); g.stroke(); g.lineWidth = 0.028;
      for (const [cx, cy] of [[0.22, 0.32], [0.78, 0.32], [0.22, 0.68], [0.78, 0.68]]) { E(cx, cy, 0.16, 0.05, p.l); C(cx, cy, 0.03, K, false); }
      R(0.36, 0.38, 0.28, 0.24, 0.08, p.a); C(0.5, 0.54, 0.05, W);
      break;
    case 'robot':
      g.beginPath(); g.moveTo(0.5, 0.2); g.lineTo(0.5, 0.08); g.stroke(); C(0.5, 0.08, 0.04, p.b);
      R(0.12, 0.56, 0.12, 0.26, 0.05, p.l); R(0.76, 0.56, 0.12, 0.26, 0.05, p.l);
      R(0.26, 0.5, 0.48, 0.4, 0.06, p.a); R(0.3, 0.18, 0.4, 0.3, 0.08, p.a);
      C(0.41, 0.31, 0.055, W); C(0.59, 0.31, 0.055, W); C(0.41, 0.31, 0.022, K, false); C(0.59, 0.31, 0.022, K, false);
      R(0.38, 0.6, 0.24, 0.14, 0.03, p.l); C(0.44, 0.67, 0.025, p.b, false); C(0.56, 0.67, 0.025, W, false);
      break;
    case 'dino':
      P(p.a, [0.08, 0.74, 0.3, 0.52, 0.34, 0.7]);
      R(0.34, 0.66, 0.1, 0.22, 0.04, p.a); R(0.56, 0.66, 0.1, 0.22, 0.04, p.a);
      E(0.46, 0.58, 0.24, 0.17, p.a);
      P(p.a, [0.56, 0.5, 0.64, 0.2, 0.78, 0.2, 0.72, 0.56]);
      R(0.6, 0.12, 0.3, 0.2, 0.08, p.a);
      for (let i = 0; i < 4; i++) P(p.b, [0.26 + i * 0.09, 0.45 - i * 0.012, 0.31 + i * 0.09, 0.33 - i * 0.02, 0.36 + i * 0.09, 0.44 - i * 0.012]);
      C(0.76, 0.2, 0.03, W); C(0.765, 0.2, 0.012, K, false);
      break;
    case 'rocket': case 'court':
      P(p.b, [0.36, 0.52, 0.16, 0.84, 0.38, 0.74]); P(p.b, [0.64, 0.52, 0.84, 0.84, 0.62, 0.74]);
      g.beginPath(); g.moveTo(0.5, 0.04); g.quadraticCurveTo(0.76, 0.3, 0.66, 0.74); g.lineTo(0.34, 0.74); g.quadraticCurveTo(0.24, 0.3, 0.5, 0.04); end(W);
      g.beginPath(); g.moveTo(0.5, 0.04); g.quadraticCurveTo(0.62, 0.14, 0.655, 0.26); g.lineTo(0.345, 0.26); g.quadraticCurveTo(0.38, 0.14, 0.5, 0.04); end(p.a);
      C(0.5, 0.42, 0.085, p.l); P(p.l, [0.42, 0.76, 0.5, 0.97, 0.58, 0.76]);
      break;
    case 'balls':
      C(0.3, 0.64, 0.21, p.a); C(0.7, 0.64, 0.21, p.b); C(0.5, 0.32, 0.21, p.l);
      g.beginPath(); g.arc(0.3, 0.64, 0.21, 0.5, 2.6); g.stroke(); g.beginPath(); g.arc(0.5, 0.32, 0.21, 3.6, 5.8); g.stroke();
      break;
    case 'bat':
      g.save(); g.translate(0.5, 0.5); g.rotate(-0.78);
      R(-0.46, -0.035, 0.3, 0.07, 0.03, p.d); R(-0.2, -0.085, 0.64, 0.17, 0.085, p.a); R(-0.48, -0.06, 0.06, 0.12, 0.02, p.b);
      g.fillStyle = W; g.fillRect(0.02, -0.085, 0.07, 0.17);
      g.restore();
      break;
    case 'noodle': {
      // two crossed foam tubes with hollow ends
      const tube = (x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, c: string) => {
        g.lineWidth = 0.2; g.strokeStyle = K; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx, cy, x1, y1); g.stroke();
        g.lineWidth = 0.15; g.strokeStyle = c; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx, cy, x1, y1); g.stroke();
        g.lineWidth = 0.028; g.strokeStyle = K; C(x1, y1, 0.045, K, false);
        g.lineWidth = 0.03; g.strokeStyle = 'rgba(255,255,255,0.55)'; g.beginPath(); g.moveTo(x0 + (cx - x0) * 0.25, y0 + (cy - y0) * 0.25 - 0.03); g.quadraticCurveTo(cx, cy - 0.04, x0 + (x1 - x0) * 0.8, y0 + (y1 - y0) * 0.8 - 0.02); g.stroke();
        g.lineWidth = 0.028; g.strokeStyle = K;
      };
      tube(0.86, 0.86, 0.72, 0.4, 0.2, 0.16, p.b); tube(0.14, 0.86, 0.3, 0.42, 0.82, 0.16, p.a);
      break;
    }
    case 'gunk': {
      const bal = (cx: number, cy: number, r: number, c: string) => {
        g.beginPath(); g.moveTo(cx, cy + r * 1.1); g.bezierCurveTo(cx - r * 1.35, cy + r, cx - r * 1.2, cy - r, cx, cy - r); g.bezierCurveTo(cx + r * 1.2, cy - r, cx + r * 1.35, cy + r, cx, cy + r * 1.1); end(c);
        P(c, [cx - r * 0.22, cy - r * 0.96, cx, cy - r * 1.38, cx + r * 0.22, cy - r * 0.96]);
        E(cx - r * 0.42, cy - r * 0.3, r * 0.16, r * 0.3, 'rgba(255,255,255,0.7)', 0.5, false);
      };
      bal(0.3, 0.62, 0.2, p.a); bal(0.7, 0.64, 0.19, p.l); bal(0.5, 0.36, 0.22, p.a);
      // drips
      for (const [dx, dy] of [[0.14, 0.9], [0.5, 0.94], [0.86, 0.88]]) { g.beginPath(); g.moveTo(dx, dy - 0.07); g.quadraticCurveTo(dx + 0.05, dy, dx, dy + 0.03); g.quadraticCurveTo(dx - 0.05, dy, dx, dy - 0.07); end(p.a); }
      break;
    }
    case 'marbles':
      // drawstring pouch, marbles spilling out
      g.beginPath(); g.moveTo(0.3, 0.3); g.bezierCurveTo(0.02, 0.5, 0.1, 0.9, 0.42, 0.88); g.bezierCurveTo(0.76, 0.9, 0.78, 0.5, 0.54, 0.3); g.closePath(); end(p.a);
      P(p.a, [0.26, 0.3, 0.2, 0.14, 0.42, 0.2, 0.62, 0.12, 0.58, 0.3]);
      g.lineWidth = 0.04; g.strokeStyle = p.b; g.beginPath(); g.moveTo(0.24, 0.3); g.lineTo(0.6, 0.3); g.stroke(); g.lineWidth = 0.028; g.strokeStyle = K;
      C(0.74, 0.8, 0.1, p.l); C(0.9, 0.62, 0.075, p.b); C(0.6, 0.9, 0.07, W);
      C(0.71, 0.77, 0.03, W, false); C(0.88, 0.6, 0.022, W, false);
      break;
    case 'pillow':
      g.beginPath(); g.moveTo(0.1, 0.18); g.quadraticCurveTo(0.5, 0.3, 0.9, 0.18); g.quadraticCurveTo(0.78, 0.5, 0.9, 0.82); g.quadraticCurveTo(0.5, 0.7, 0.1, 0.82); g.quadraticCurveTo(0.22, 0.5, 0.1, 0.18); end(p.a);
      C(0.5, 0.5, 0.05, p.l); for (const [cx, cy] of [[0.32, 0.38], [0.68, 0.38], [0.32, 0.62], [0.68, 0.62]]) C(cx, cy, 0.03, W, false);
      break;
    case 'costume': case 'dolls':
      P(p.b, [0.14, 0.36, 0.14, 0.12, 0.32, 0.26, 0.5, 0.06, 0.68, 0.26, 0.86, 0.12, 0.86, 0.36]);
      g.beginPath(); g.moveTo(0.06, 0.52); g.quadraticCurveTo(0.5, 0.36, 0.94, 0.52); g.quadraticCurveTo(0.9, 0.84, 0.62, 0.8); g.quadraticCurveTo(0.5, 0.62, 0.38, 0.8); g.quadraticCurveTo(0.1, 0.84, 0.06, 0.52); end(p.a);
      E(0.3, 0.62, 0.11, 0.07, W, -0.2); E(0.7, 0.62, 0.11, 0.07, W, 0.2);
      break;
    case 'surprise':
      for (const [cx, cy, r] of [[0.16, 0.2, 0.06], [0.84, 0.3, 0.05], [0.8, 0.82, 0.06], [0.2, 0.76, 0.045]]) P(p.l, [cx, cy - r * 1.6, cx + r * 0.4, cy - r * 0.4, cx + r * 1.6, cy, cx + r * 0.4, cy + r * 0.4, cx, cy + r * 1.6, cx - r * 0.4, cy + r * 0.4, cx - r * 1.6, cy, cx - r * 0.4, cy - r * 0.4], false);
      g.font = `0.86px ${DISPLAY_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 0.06;
      g.strokeText('?', 0.5, 0.55); g.fillStyle = W; g.fillText('?', 0.5, 0.55);
      break;
    case 'track': case 'wheels':
      g.lineWidth = 0.15; g.strokeStyle = K; g.beginPath(); g.ellipse(0.5, 0.56, 0.36, 0.24, 0, 0, 7); g.stroke();
      g.lineWidth = 0.1; g.strokeStyle = p.a; g.beginPath(); g.ellipse(0.5, 0.56, 0.36, 0.24, 0, 0, 7); g.stroke();
      g.lineWidth = 0.018; g.strokeStyle = W; g.setLineDash([0.06, 0.06]); g.beginPath(); g.ellipse(0.5, 0.56, 0.36, 0.24, 0, 0, 7); g.stroke(); g.setLineDash([]);
      g.strokeStyle = K; g.lineWidth = 0.028; R(0.36, 0.24, 0.28, 0.12, 0.05, p.b); C(0.42, 0.37, 0.04, '#2a2d34'); C(0.58, 0.37, 0.04, '#2a2d34');
      break;
    case 'tent': case 'party':
      g.beginPath(); g.moveTo(0.5, 0.2); g.lineTo(0.5, 0.06); g.stroke(); P(p.b, [0.5, 0.06, 0.66, 0.1, 0.5, 0.15]);
      P(p.a, [0.5, 0.18, 0.94, 0.84, 0.06, 0.84]); P(p.l, [0.5, 0.18, 0.72, 0.84, 0.28, 0.84]); P(K, [0.5, 0.46, 0.62, 0.84, 0.38, 0.84], false);
      break;
    case 'dollhouse': house(p.b, W); break;
    case 'playhouse': house(p.a, p.l); break;
    case 'duck':
      E(0.46, 0.64, 0.32, 0.2, p.a); P(p.a, [0.1, 0.56, 0.2, 0.42, 0.26, 0.6]);
      C(0.68, 0.36, 0.17, p.a); P(p.b, [0.82, 0.34, 0.97, 0.4, 0.82, 0.45]); C(0.72, 0.32, 0.03, K, false); E(0.42, 0.66, 0.15, 0.08, p.l, -0.2);
      break;
    case 'train':
      R(0.5, 0.24, 0.34, 0.42, 0.04, p.b); R(0.1, 0.42, 0.44, 0.26, 0.05, p.a); R(0.18, 0.24, 0.1, 0.2, 0.02, K); R(0.14, 0.18, 0.18, 0.08, 0.03, p.l);
      R(0.58, 0.32, 0.18, 0.16, 0.02, W); R(0.06, 0.66, 0.84, 0.07, 0.03, p.d);
      wheel(0.24, 0.76, 0.1); wheel(0.5, 0.76, 0.1); wheel(0.74, 0.76, 0.1);
      break;
    case 'boat':
      g.beginPath(); g.moveTo(0.5, 0.66); g.lineTo(0.5, 0.1); g.stroke();
      P(W, [0.54, 0.14, 0.86, 0.58, 0.54, 0.58]); P(p.l, [0.46, 0.22, 0.46, 0.58, 0.2, 0.58]);
      P(p.a, [0.08, 0.64, 0.92, 0.64, 0.78, 0.86, 0.22, 0.86]); g.fillStyle = W; g.fillRect(0.2, 0.71, 0.6, 0.04);
      break;
    case 'plane':
      P(p.b, [0.4, 0.5, 0.62, 0.5, 0.5, 0.86, 0.36, 0.86]); P(p.b, [0.4, 0.44, 0.62, 0.44, 0.5, 0.1, 0.36, 0.1]);
      P(p.b, [0.1, 0.4, 0.22, 0.4, 0.26, 0.26, 0.14, 0.26]);
      R(0.06, 0.38, 0.84, 0.2, 0.1, p.a); C(0.78, 0.46, 0.05, W); C(0.92, 0.48, 0.035, K, false);
      break;
    case 'top':
      g.beginPath(); g.moveTo(0.5, 0.3); g.lineTo(0.5, 0.08); g.stroke(); C(0.5, 0.08, 0.04, p.b);
      P(p.a, [0.12, 0.4, 0.88, 0.4, 0.5, 0.92]); E(0.5, 0.4, 0.38, 0.12, p.l); E(0.5, 0.4, 0.2, 0.06, p.b);
      break;
    case 'drum':
      g.lineWidth = 0.05; g.beginPath(); g.moveTo(0.2, 0.06); g.lineTo(0.42, 0.3); g.moveTo(0.8, 0.06); g.lineTo(0.58, 0.3); g.stroke(); g.lineWidth = 0.028;
      R(0.14, 0.34, 0.72, 0.5, 0.05, p.a);
      g.beginPath(); for (let i = 0; i <= 6; i++) g.lineTo(0.14 + i * 0.12, i % 2 ? 0.76 : 0.44); g.stroke();
      E(0.5, 0.34, 0.36, 0.1, W); R(0.14, 0.78, 0.72, 0.08, 0.03, p.b);
      break;
    default: icon(g, kind, 0.5, 0.5, 1, p.a, p.d);
  }
  g.restore();
}

const PACK_WORDS = ['ZOOM', 'BLOX', 'MEGA', 'SNUG', 'POW!', 'WHIZ', 'TURBO', 'ROAR', 'ZAP', 'HOP', 'GLOW', 'DASH', 'BOOP', 'JUMBO', 'ZIP', 'WOW'];
// One printed pack face in a rect. style 0: burst, 1: window box, 2: split, 3: white box with a colour band.
function packFace(g: Ctx, x: number, y: number, w: number, h: number, hue: number, kind: string, style: number, title: string, dim = 1) {
  const L = (l: number) => l * dim;
  const pal: Pal = { a: hsl(hue, 82, L(52)), b: hsl((hue + 150) % 360, 88, L(56)), d: hsl(hue, 60, L(14)), l: hsl((hue + 40) % 360, 90, L(72)) };
  const main = hsl(hue, 78, L(46)), deep = hsl(hue, 74, L(28)), pop = hsl((hue + 180) % 360, 92, L(58)), paper = hsl(hue, 30, L(93));
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  const s = Math.min(w, h * 0.74);
  const ty = y + h * 0.8, th = h * 0.2;
  if (style === 1) {
    g.fillStyle = main; g.fillRect(x, y, w, h);
    const gr = g.createLinearGradient(0, y, 0, y + h * 0.76); gr.addColorStop(0, hsl(hue, 45, L(88))); gr.addColorStop(1, hsl(hue, 55, L(70)));
    g.fillStyle = deep; rr(g, x + w * 0.07, y + h * 0.06, w * 0.86, h * 0.7, s * 0.07); g.fill();
    g.fillStyle = gr; rr(g, x + w * 0.09, y + h * 0.075, w * 0.82, h * 0.67, s * 0.055); g.fill();
    illus(g, kind, x + w / 2, y + h * 0.41, s * 0.78, pal);
    // gloss on the window
    g.fillStyle = 'rgba(255,255,255,0.22)'; g.beginPath(); g.moveTo(x + w * 0.12, y + h * 0.1); g.lineTo(x + w * 0.42, y + h * 0.1); g.lineTo(x + w * 0.2, y + h * 0.5); g.lineTo(x + w * 0.12, y + h * 0.5); g.closePath(); g.fill();
  } else if (style === 2) {
    g.fillStyle = main; g.fillRect(x, y, w, h);
    g.fillStyle = pop; g.beginPath(); g.moveTo(x, y + h * 0.5); g.lineTo(x + w, y + h * 0.12); g.lineTo(x + w, y); g.lineTo(x, y); g.closePath(); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.16)'; for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(x + w * 0.5, y + h * 0.42, s * (0.5 - i * 0.09), 0, 7); g.fill(); }
    illus(g, kind, x + w / 2, y + h * 0.42, s * 0.84, pal);
  } else if (style === 3) {
    g.fillStyle = paper; g.fillRect(x, y, w, h);
    g.fillStyle = main; g.fillRect(x, y, w, h * 0.14);
    g.fillStyle = pop; g.beginPath(); g.arc(x + w / 2, y + h * 0.46, s * 0.42, 0, 7); g.fill();
    illus(g, kind, x + w / 2, y + h * 0.46, s * 0.8, pal);
  } else {
    g.fillStyle = main; g.fillRect(x, y, w, h);
    g.fillStyle = deep; g.beginPath();
    for (let k = 0; k < 28; k++) { const a = (k / 28) * Math.PI * 2, r = s * (k & 1 ? 0.5 : 0.4); g.lineTo(x + w / 2 + Math.cos(a) * r, y + h * 0.42 + Math.sin(a) * r); }
    g.closePath(); g.fill();
    illus(g, kind, x + w / 2, y + h * 0.42, s * 0.8, pal);
  }
  g.restore();
  void ty; void th;
  packPlate(g, x, y, w, h, hue, style, title, dim);
}
// The title plate, pop stripe and border every pack face shares (drawn over procedural art or a printed front).
function packPlate(g: Ctx, x: number, y: number, w: number, h: number, hue: number, style: number, title: string, dim = 1) {
  const L = (l: number) => l * dim;
  const main = hsl(hue, 78, L(46)), pop = hsl((hue + 180) % 360, 92, L(58));
  const s = Math.min(w, h * 0.74), ty = y + h * 0.8, th = h * 0.2;
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.fillStyle = style === 3 ? main : hsl(hue, 40, L(11)); g.fillRect(x, ty, w, th);
  g.fillStyle = pop; g.fillRect(x, ty, w, Math.max(2, h * 0.018));
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let fs = th * 0.7; g.font = `${fs}px ${DISPLAY_FONT}`;
  while (g.measureText(title).width > w * 0.9 && fs > 6) { fs *= 0.92; g.font = `${fs}px ${DISPLAY_FONT}`; }
  g.fillText(title, x + w / 2, ty + th * 0.56);
  g.strokeStyle = 'rgba(0,0,0,0.38)'; g.lineWidth = Math.max(2, s * 0.02); g.strokeRect(x + g.lineWidth / 2, y + g.lineWidth / 2, w - g.lineWidth, h - g.lineWidth);
  g.restore();
}

// ---------- box art ----------
export interface BoxTex { front: THREE.Texture; side: THREE.Texture; top: THREE.Texture; }
// Printed box fronts (assets/packaging/fronts/<kind>.webp, made for this game): art only, 512 px tall at the face's
// aspect, with the bottom fifth left plain for the title plate. Decoded once and shared by every match.
const frontPath = (k: ItemKind) => `packaging/fronts/${k}.webp`;
const fronts = new Map<ItemKind, ImageBitmap>();
const frontWait = new Map<ItemKind, Promise<ImageBitmap | null>>();
function frontFor(k: ItemKind): Promise<ImageBitmap | null> {
  let p = frontWait.get(k);
  if (!p) { p = assets.image(frontPath(k)).then(b => { if (b) fronts.set(k, b); return b; }, () => null); frontWait.set(k, p); }
  return p;
}
/** Decode every box front ahead of the first match (safe without assets: nothing is fetched or drawn). */
export function preloadFronts(): Promise<void> {
  return assets.init().then(() => assets.when('title')).then(() => Promise.all(ITEM_ORDER.filter(k => assets.has(frontPath(k))).map(frontFor))).then(() => undefined, () => undefined);
}
/** The faces of a product box. `H` is the front's height in pixels: 512 on high and ultra, 320 below (a third of the memory). */
export function boxArt(kind: ItemKind, H = 512): BoxTex {
  const def = ITEMS[kind];
  const [w, h] = [def.size[0], def.size[1]];
  const ar = w / h;
  const Wd = Math.max(112, Math.round(H * ar / 16) * 16), u = H / 320;
  const [c, g] = canvas(Wd, H);
  const hue = def.hue;
  const dark = hsl(hue, 78, 22), main = hsl(hue, 84, 50), light = hsl(hue, 96, 66), pop = hsl((hue + 180) % 360, 96, 58);
  const idx = ITEM_ORDER.indexOf(kind), style = [1, 0, 1, 1, 2, 0, 2, 0, 1, 2, 0, 1, 1][idx % 13], title = def.name.toUpperCase();
  const paint = (art: ImageBitmap | null | undefined) => {
    if (art) { g.drawImage(art, 0, 0, Wd, H); packPlate(g, 0, 0, Wd, H, hue, style, title); } else packFace(g, 0, 0, Wd, H, hue, kind, style, title);
    // bulk badge: how much room it takes in a tote or cart
    g.fillStyle = pop; g.beginPath();
    for (let k = 0; k < 20; k++) { const a = (k / 20) * Math.PI * 2, r = (k & 1 ? 30 : 24) * u; g.lineTo(Wd - 32 * u + Math.cos(a) * r, 32 * u + Math.sin(a) * r); }
    g.closePath(); g.fill(); g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 3 * u; g.stroke();
    g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `${30 * u}px ${DISPLAY_FONT}`; g.fillText(String(def.bulk), Wd - 32 * u, 35 * u);
  };
  paint(fronts.get(kind));
  const frontTex = tex(c);
  if (!fronts.has(kind) && assets.has(frontPath(kind))) void frontFor(kind).then(b => { if (b) { paint(b); frontTex.needsUpdate = true; } });

  const [sc, sg] = canvas(64, 128);
  sg.fillStyle = dark; sg.fillRect(0, 0, 64, 128);
  sg.fillStyle = main; sg.fillRect(0, 0, 64, 40);
  sg.fillStyle = '#fff'; sg.fillRect(8, 90, 48, 30); sg.fillStyle = '#111'; for (let i = 0; i < 13; i++) sg.fillRect(11 + i * 3.3, 93, i % 3 ? 1.2 : 2.2, 22);
  sg.fillStyle = pop; sg.fillRect(0, 40, 64, 5);
  sg.fillStyle = light; sg.beginPath(); sg.arc(32, 66, 12, 0, 7); sg.fill();
  const [tc, tg] = canvas(64, 64);
  tg.fillStyle = main; tg.fillRect(0, 0, 64, 64); tg.fillStyle = light; tg.fillRect(0, 24, 64, 16);
  tg.fillStyle = 'rgba(255,255,255,0.35)'; tg.fillRect(0, 30, 64, 4);
  tg.strokeStyle = 'rgba(0,0,0,0.35)'; tg.lineWidth = 3; tg.strokeRect(1.5, 1.5, 61, 61);
  return { front: frontTex, side: tex(sc), top: tex(tc) };
}

// Sponsor posters (assets/packaging/posters, made for this game) packed into one atlas: one material, one draw.
export const POSTERS = ['pocket-blip', 'turbo-laces', 'kapow-discs', 'glorp', 'sugar-orbits', 'foam-fury'];
type Atlas = { tex: THREE.Texture; uv: (i: number) => [number, number, number, number] } | null;
let inHand: Promise<unknown> = Promise.resolve();
/** The posters in a 3 × 2 atlas of 480 × 640 cells (the size they ship at) times `scale`. One at a time: a second store
 *  can want them while the first is still at it, and the first throws the pictures away when it is done. */
export function posterAtlas(scale = 1): Promise<Atlas> { const a = inHand.then(() => drawPosters(scale)); inHand = a.catch(() => null); return a; }
async function drawPosters(scale: number): Promise<Atlas> {
  await assets.init().then(() => assets.when('boot')).catch(() => null);
  const paths = POSTERS.map(p => `packaging/posters/${p}.webp`).filter(p => assets.has(p));
  const got = (await Promise.all(paths.map(p => assets.image(p)))).filter((b): b is ImageBitmap => !!b);
  if (!got.length) return null;
  const CW = Math.round(480 * scale), CH = Math.round(640 * scale), cols = 3, rows = 2;
  const [c, g] = canvas(CW * cols, CH * rows);
  got.forEach((b, j) => g.drawImage(b, (j % cols) * CW, Math.floor(j / cols) * CH, CW, CH));
  // the atlas holds what is needed: the files and their decoded copies go (a later atlas fetches them again)
  for (const p of paths) assets.release(p);
  for (const b of got) b.close();
  const e = 2, n = got.length;
  const uv = (i: number): [number, number, number, number] => {
    const j = i % n, cx = j % cols, cy = Math.floor(j / cols);
    return [(cx * CW + e) / c.width, 1 - ((cy + 1) * CH - e) / c.height, ((cx + 1) * CW - e) / c.width, 1 - (cy * CH + e) / c.height];
  };
  return { tex: tex(c, true, 8), uv };
}
const ITEM_ORDER = Object.keys(ITEMS) as ItemKind[];

// Printed packs for shelf dressing: 8×4 cells. Cell 31 is flat white (box sides), cell 30 is kraft (carton tops).
export const DECOR_COLS = 8, DECOR_ROWS = 4;
export function decorAtlas(): THREE.Texture {
  const CW = 256, CH = 256;
  const [c, g] = canvas(CW * DECOR_COLS, CH * DECOR_ROWS);
  const hues = [208, 356, 48, 142, 28, 268, 322, 190, 18, 96, 232, 4];
  for (let i = 0; i < DECOR_COLS * DECOR_ROWS; i++) {
    const x = (i % DECOR_COLS) * CW, y = Math.floor(i / DECOR_COLS) * CH;
    if (i === 31) { g.fillStyle = '#fff'; g.fillRect(x, y, CW, CH); continue; }
    if (i === 30) { g.fillStyle = '#c59a66'; g.fillRect(x, y, CW, CH); g.fillStyle = 'rgba(255,240,210,0.6)'; g.fillRect(x, y + 108, CW, 40); g.strokeStyle = 'rgba(60,35,10,0.4)'; g.lineWidth = 4; g.strokeRect(x + 4, y + 4, CW - 8, CH - 8); continue; }
    packFace(g, x + 2, y + 2, CW - 4, CH - 4, hues[(i * 5 + 3) % hues.length], ILLUS[(i * 7 + 2) % ILLUS.length], i % 4, PACK_WORDS[(i * 3) % PACK_WORDS.length], 0.92);
    // bleed the border into the gutter so mip levels do not pick up the neighbour
    g.drawImage(c, x + 2, y + 2, CW - 4, 1, x, y, CW, 2); g.drawImage(c, x + 2, y + CH - 3, CW - 4, 1, x, y + CH - 2, CW, 2);
  }
  return tex(c);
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
/** the sales floor's slabs: 14/3 m, so the column bays and the court's edges fall on joints */
const SLAB = 14 / 3, SLABS = Math.round(STORE / SLAB);
const hash2 = (i: number, j: number) => { const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return v - Math.floor(v); };
// Saw-cut control joints between the slabs, worked out in the floor's shader rather than painted into the 2.4 cm
// texels of its map (where filtering smeared a 1-texel line into a soft 2-3 cm band up close): a 1 cm kerf, its
// far lip worn light, both box-filtered over the pixel's footprint, so they stay crisp at the player's feet and fade
// to the same faint line as the painted ones did at a distance. Over the sales floor, not the court (its 2 m tile
// joints are painted). The kerf is dusty: rougher than the polish, so a lamp's streak breaks at each joint.
const JOINT_V = /* glsl */`
varying vec2 vSlabXZ;
`;
const JOINT_F = /* glsl */`
varying vec2 vSlabXZ;
// share of the pixel's footprint [d - w/2, d + w/2] that lies in the band [a, b], per axis
vec2 slabBand( vec2 d, vec2 w, float a, float b ) { return max( min( d + 0.5 * w, vec2( b ) ) - max( d - 0.5 * w, vec2( a ) ), 0.0 ) / w; }
// x: in the kerf, y: on its lip, z: in the kerf's rough band
vec3 slabJoint() {
  vec2 p = vSlabXZ, d = ( fract( p / ${SLAB.toFixed(6)} + 0.5 ) - 0.5 ) * ${SLAB.toFixed(6)}, w = max( fwidth( p ), vec2( 1e-4 ) );
  float on = step( 0.0, min( min( p.x, p.y ), ${STORE.toFixed(1)} - max( p.x, p.y ) ) )
    * ( 1.0 - step( 28.0, min( p.x, p.y ) ) * step( max( p.x, p.y ), 56.0 ) );
  vec2 k = slabBand( d, w, -0.005, 0.005 ), l = slabBand( d, w, 0.005, 0.02 ), r = slabBand( d, w, -0.01, 0.01 );
  return on * ( 1.0 - vec3( ( 1.0 - k.x ) * ( 1.0 - k.y ), ( 1.0 - l.x ) * ( 1.0 - l.y ), ( 1.0 - r.x ) * ( 1.0 - r.y ) ) );
}
`;
/** Draw the slabs' saw-cut joints on the floor's material (see JOINT_F). */
export function floorJoints(mat: THREE.MeshStandardMaterial) {
  addPatch(mat, 'slab-joints', (sh) => {
    sh.vertexShader = inject(inject(sh.vertexShader, '#include <common>', JOINT_V), '#include <project_vertex>', 'vSlabXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;');
    sh.fragmentShader = inject(inject(inject(sh.fragmentShader, '#include <common>', JOINT_F),
      '#include <map_fragment>', 'vec3 slabJ = slabJoint();\ndiffuseColor.rgb *= ( 1.0 - 0.75 * slabJ.x ) * ( 1.0 + 0.1 * slabJ.y );'),
      '#include <roughnessmap_fragment>', 'roughnessFactor = mix( roughnessFactor, 0.6, slabJ.z );');
  });
}
export function floorTex(map: StoreMap, size: number): { color: THREE.Texture; rough: THREE.Texture } {
  const WORLD = 100, ORG = -8;
  const [c, g] = canvas(size, size);
  const k = size / WORLD;
  const go = carry(DEPT.wheels, map.plan.indexOf(DEPT.wheels)), [gx0, gy0] = go(0, 0), [gx1, gy1] = go(1, 0), [gx2, gy2] = go(0, 1);
  const toRoom = (g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => g.transform(gx1 - gx0, gy1 - gy0, gx2 - gx0, gy2 - gy0, gx0, gy0);
  g.save(); g.scale(k, k); g.translate(-ORG, -ORG);
  // back-of-house concrete outside, sales floor inside
  g.fillStyle = '#6b6d71'; g.fillRect(ORG, ORG, WORLD, WORLD);
  g.fillStyle = '#b9b6b0'; g.fillRect(0, 0, STORE, STORE);
  // polished slab, poured a bay at a time: three slabs to a 14 m column bay, each a shade off its neighbours, with a
  // cloud of the grinder's polish somewhere in it (the 2 m tile grid belongs to the court alone)
  for (let j = 0; j < SLABS; j++) for (let i = 0; i < SLABS; i++) {
    const v = hash2(i, j), w = hash2(j + 31, i + 17);
    g.fillStyle = v > 0.5 ? `rgba(255,252,245,${(0.02 + 0.06 * (v - 0.5)).toFixed(3)})` : `rgba(96,88,74,${(0.02 + 0.08 * (0.5 - v)).toFixed(3)})`;
    g.fillRect(i * SLAB, j * SLAB, SLAB, SLAB);
    const gx = (i + 0.2 + 0.6 * w) * SLAB, gy = (j + 0.2 + 0.6 * v) * SLAB, gr = g.createRadialGradient(gx, gy, 0.2, gx, gy, SLAB * 0.8);
    gr.addColorStop(0, `rgba(255,255,255,${(0.035 * w).toFixed(3)})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(i * SLAB, j * SLAB, SLAB, SLAB);
  }
  // department fields
  for (let d = 0; d < 9; d++) {
    const cx = (d % 3) * D, cy = Math.floor(d / 3) * D;
    if (d === 4) continue;
    g.fillStyle = hsl(DEPT_HUE[map.plan[d]], 60, 52, 0.035); g.fillRect(cx, cy, D, D);
  }
  // court medallion
  g.fillStyle = '#c4c5c7'; g.fillRect(28, 28, 28, 28);
  for (let y = 28; y < 56; y += 2) for (let x = 28; x < 56; x += 2) if (((x + y) / 2) % 2) { g.fillStyle = 'rgba(40,52,74,0.10)'; g.fillRect(x, y, 2, 2); }
  g.strokeStyle = '#2452c4'; g.lineWidth = 0.22; g.strokeRect(28.9, 28.9, 26.2, 26.2);
  // contestant alcoves
  for (const p of map.pads) { g.fillStyle = '#7c8088'; g.fillRect(p.x0, p.y0, p.x1 - p.x0, p.y1 - p.y0); }
  // wheels oval, wherever the ride-ons are tonight
  g.save(); toRoom(g);
  g.fillStyle = '#4b4f58'; rr(g, 57.6, 10.4, 16.8, 13.2, 6); g.fill();
  g.fillStyle = '#e4e0d6'; g.fillStyle = hsl(140, 40, 38); rr(g, 61.4, 14.4, 9.2, 5.2, 2.2); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 0.12; rr(g, 57.9, 10.7, 16.2, 12.6, 5.8); g.stroke();
  g.setLineDash([0.9, 0.9]); g.lineWidth = 0.1; rr(g, 59.6, 12.4, 12.8, 9.2, 4); g.stroke(); g.setLineDash([]);
  for (let i = 0; i < 8; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#fff' : '#111'; g.fillRect(65.2 + j * 0.4, 10.6 + i * 0.47, 0.4, 0.47); }
  g.restore();
  // the slabs' saw-cut joints are drawn by the floor's shader (floorJoints); the court's tiles keep their 2 m joints
  g.strokeStyle = 'rgba(70,62,50,0.16)'; g.lineWidth = 0.035;
  g.beginPath(); for (let v = 28; v <= 56; v += 2) { g.moveTo(v, 28); g.lineTo(v, 56); g.moveTo(28, v); g.lineTo(56, v); } g.stroke();
  // main aisles: polished lane with edge lines
  const lane = (x0: number, y0: number, x1: number, y1: number) => {
    g.fillStyle = 'rgba(52,62,80,0.11)'; g.fillRect(x0, y0, x1 - x0, y1 - y0);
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
    g.fillStyle = '#a3172a'; g.fillRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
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
  grad.addColorStop(0, '#8c1424'); grad.addColorStop(1, '#5a0c18');
  g.fillStyle = grad; g.beginPath(); g.arc(42, 42, 10, 0, 7); g.fill();
  g.strokeStyle = '#d9ad1c'; g.lineWidth = 0.3; g.beginPath(); g.arc(42, 42, 9.7, 0, 7); g.stroke();
  g.lineWidth = 0.08; g.beginPath(); g.arc(42, 42, 9.2, 0, 7); g.stroke();
  icon(g, 'star', 42, 42, 5.2, 'rgba(217,173,28,0.9)', '#000');
  icon(g, 'rocket', 42, 42, 2.6, '#5a0c18', '#d9ad1c');
  // door thresholds + names
  for (const d of map.doors) {
    g.fillStyle = '#4a515c'; g.fillRect(d.x0, d.y0, d.x1 - d.x0, d.y1 - d.y0);
    g.fillStyle = '#f5c400';
    const n = Math.floor((d.axis === 0 ? d.y1 - d.y0 : d.x1 - d.x0) / 0.8);
    for (let i = 0; i < n; i += 2) { if (d.axis === 0) g.fillRect(d.x0 + 0.38, d.y0 + i * 0.8 + 0.2, 0.24, 0.8); else g.fillRect(d.x0 + i * 0.8 + 0.2, d.y0 + 0.38, 0.8, 0.24); }
    // floor lettering either side
    for (const side of [0, 1]) {
      const dept = map.plan[side ? d.b : d.a];
      const off = side ? -1 : 1;
      g.save();
      g.translate(d.cx + (d.axis === 0 ? off * 2.6 : 0), d.cy + (d.axis === 1 ? off * 2.6 : 0));
      g.rotate(d.axis === 0 ? (side ? Math.PI / 2 : -Math.PI / 2) : (side ? Math.PI : 0));
      g.fillStyle = dept === 4 ? 'rgba(36,82,196,0.75)' : hsl(DEPT_HUE[dept], 70, 34, 0.7);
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
  // contact occlusion: everything standing on the floor grounds itself, over the paint as well as the concrete.
  // Two layers per footprint: a soft one that reaches further and darker the taller the fixture (the floor beside a
  // 2.4 m gondola sees half the room), and a tight dark line where the kick plate meets the floor. Each is drawn as
  // the blurred shadow of the footprint alone (the shape lands off the canvas), into a mask at half size where
  // overlapping shadows join (coverage 1 - (1 - a)(1 - b)) instead of stacking into dark seams; the mask then
  // darkens the floor.
  {
    const ms = Math.min(2048, size >> 1), mk = ms / WORLD, OFF = 300;
    const [mc, mg] = canvas(ms, ms);
    mg.save(); mg.scale(mk, mk); mg.translate(-ORG, -ORG);
    mg.shadowOffsetX = -OFF * mk; mg.fillStyle = '#000';
    for (const layer of [0, 1]) for (const s of map.solids) {
      if (s.base > 0.01) continue;
      const tall = Math.min(1, s.top / 2.4), e = s.kind === 'outer' ? 0.05 : 0;
      if (layer === 0) { mg.shadowColor = `rgba(18,13,6,${(0.24 + 0.2 * tall).toFixed(3)})`; mg.shadowBlur = (0.35 + 0.75 * tall) * mk; }
      else { mg.shadowColor = 'rgba(14,10,5,0.5)'; mg.shadowBlur = Math.max(1.5, 0.09 * mk); }
      mg.fillRect(s.x0 - e + OFF, s.y0 - e, s.x1 - s.x0 + 2 * e, s.y1 - s.y0 + 2 * e);
    }
    mg.restore();
    g.imageSmoothingQuality = 'high'; g.drawImage(mc, 0, 0, size, size);
  }
  // speckle (terrazzo)
  const sp = size * size / 900;
  for (let i = 0; i < sp; i++) { const v = Math.random(); g.fillStyle = `rgba(${v < 0.5 ? '255,255,255' : '40,30,20'},${0.05 + Math.random() * 0.08})`; g.fillRect(Math.random() * size, Math.random() * size, 1.5, 1.5); }

  // roughness: glossy tiles, duller paint and grout. Roughness lives in G (three reads G); R and B mark the floor
  // zones for the detail pass in materials.ts: R 1 = carpet, R 0.5 = VCT (the court), B 1 = rubber (track, mats).
  const rs = Math.min(1024, size);
  const [rc, rg] = canvas(rs, rs);
  const rk = rs / WORLD;
  rg.fillStyle = '#00b000'; rg.fillRect(0, 0, rs, rs);
  rg.save(); rg.scale(rk, rk); rg.translate(-ORG, -ORG);
  rg.fillStyle = '#003c00'; rg.fillRect(0, 0, STORE, STORE);
  rg.fillStyle = '#002600'; for (const l of map.lanes) rg.fillRect(l.x0, l.y0, l.x1 - l.x0, l.y1 - l.y0);
  rg.fillStyle = '#00c800'; rg.beginPath(); rg.arc(42, 42, 10, 0, 7); rg.fill();
  rg.save(); toRoom(rg); rg.fillStyle = '#008a00'; rr(rg as Ctx, 57.6, 10.4, 16.8, 13.2, 6); rg.fill(); rg.restore();
  rg.strokeStyle = '#008a00'; rg.lineWidth = 0.06;
  rg.beginPath(); for (let v = 28; v <= 56; v += 2) { rg.moveTo(v, 28); rg.lineTo(v, 56); rg.moveTo(28, v); rg.lineTo(56, v); } rg.stroke();
  rg.globalCompositeOperation = 'lighter';
  rg.fillStyle = '#800000'; rg.fillRect(28, 28, 28, 28);
  rg.fillStyle = '#7f0000'; rg.beginPath(); rg.arc(42, 42, 10, 0, 7); rg.fill();
  rg.fillStyle = '#0000ff'; rg.save(); toRoom(rg); rr(rg as Ctx, 57.6, 10.4, 16.8, 13.2, 6); rg.fill(); rg.restore();
  for (const p of map.pads) rg.fillRect(p.x0, p.y0, p.x1 - p.x0, p.y1 - p.y0);
  for (const d of map.doors) rg.fillRect(d.x0, d.y0, d.x1 - d.x0, d.y1 - d.y0);
  rg.globalCompositeOperation = 'source-over';
  rg.restore();
  // B below 0.35: grime against the fixtures and walls (materials.ts floorDetail; the base material reads G only).
  // Each footprint is drawn as its blurred shadow alone (the shape itself lands off the canvas), so where two
  // overlap the coverage saturates instead of adding up into the rubber range; rubber's B = 1 stays 1.
  const [hc, hg] = canvas(rs, rs), OFF = 300;
  hg.save(); hg.scale(rk, rk); hg.translate(-ORG, -ORG);
  hg.shadowColor = 'rgb(0,0,89)'; hg.shadowBlur = 0.6 * rk; hg.shadowOffsetX = -OFF * rk;
  for (const s of map.solids) {
    if (s.base > 0.01) continue;
    const e = 0.12; // the dirt line sits a hand's width out from the kick plate
    hg.fillRect(s.x0 - e + OFF, s.y0 - e, s.x1 - s.x0 + 2 * e, s.y1 - s.y0 + 2 * e);
  }
  hg.restore();
  rg.globalCompositeOperation = 'lighter'; rg.drawImage(hc, 0, 0); rg.globalCompositeOperation = 'source-over';
  const rt = tex(rc, false, 4);
  return { color: tex(c, true, 16), rough: rt };
}

// ---------- signage ----------
export const ROYAL = '#2452c4', ROYAL_DEEP = '#193a94';
export function signTex(dept: number): THREE.Texture {
  const [c, g] = canvas(1024, 256);
  g.fillStyle = ROYAL; g.fillRect(0, 0, 1024, 256);
  g.fillStyle = ROYAL_DEEP; g.fillRect(0, 0, 256, 256);
  // faint sheen so the board is not a flat fill
  const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, 'rgba(255,255,255,0.10)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.12)');
  g.fillStyle = gr; g.fillRect(0, 0, 1024, 256);
  icon(g, ['games', 'plush', 'wheels', 'building', 'rocket', 'sports', 'dolls', 'checkouts', 'party'][dept], 128, 128, 190, '#fff', ROYAL_DEEP);
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'left';
  const name = DEPT_NAMES[dept].toUpperCase();
  let fs = 150; g.font = `${fs}px ${DISPLAY_FONT}`;
  while (g.measureText(name).width > 690 && fs > 40) { fs -= 4; g.font = `${fs}px ${DISPLAY_FONT}`; }
  g.fillText(name, 290, 134);
  // department colour chip for wayfinding
  g.fillStyle = dept === 4 ? '#f5c400' : hsl(DEPT_HUE[dept], 85, 55); g.fillRect(1000, 0, 24, 256);
  g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 6; g.strokeRect(9, 9, 1006, 238);
  return tex(c);
}

// Big-format broadcast banners that hang on the dark upper wall, readable over the partitions.
export function muralTex(i: number): THREE.Texture {
  const W = 1536, H = 512;
  const [c, g] = canvas(W, H);
  const INKC = '#16213a', YEL = '#f5c400', REDC = '#193a94', WHT = '#e9edf3', BLU = '#2452c4';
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
      g.fillStyle = BLU; g.fillRect(0, 0, W, H);
      halftone(W * 0.55, W, 'rgba(255,255,255,0.16)');
      g.fillStyle = YEL; g.fillRect(56, H - 28, W - 112, 8);
      g.fillStyle = WHT; g.textAlign = 'left';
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
      halftone(W * 0.5, W, 'rgba(255,255,255,0.10)');
      icon(g, 'cart', 250, H / 2, 380, WHT, INKC);
      g.fillStyle = WHT; g.textAlign = 'left'; fit('TAG YOUR CART', 980, 330); g.fillText('TAG YOUR CART', 480, H * 0.42);
      g.fillStyle = YEL; g.font = `600 56px ${UI_FONT}`; g.fillText('TWO SECONDS MAKES IT THEIRS', 486, H - 96);
      break;
    }
    case 3: {
      g.fillStyle = WHT; g.fillRect(0, 0, W, H);
      halftone(0, W * 0.45, 'rgba(36,82,196,0.14)', true);
      g.fillStyle = BLU; g.textAlign = 'center';
      fit('BUILD  RAID  WIN', W - 140, 360); g.fillText('BUILD  RAID  WIN', W / 2, H * 0.5);
      break;
    }
    case 4: {
      g.fillStyle = WHT; g.fillRect(0, 0, W, H);
      g.fillStyle = INKC; g.fillRect(56, 96, 320, 320);
      g.fillStyle = YEL; g.fillRect(56, 96, 320, 96);
      g.fillStyle = WHT; g.textAlign = 'center'; g.font = `150px ${DISPLAY_FONT}`; g.fillText('BB', 216, 316);
      g.fillStyle = INKC; g.textAlign = 'left'; fit('THE BIG BOX', 1040, 340); g.fillText('THE BIG BOX', 430, H * 0.44);
      g.fillStyle = BLU; g.font = `700 56px ${UI_FONT}`; g.fillText('EVERYTHING MUST GO  ·  YOU FIRST', 436, H - 92);
      break;
    }
    default: {
      g.fillStyle = INKC; g.fillRect(0, 0, W, H);
      g.fillStyle = '#c4202e'; g.fillRect(56, 150, 420, 212);
      g.fillStyle = WHT; g.textAlign = 'center'; g.font = `170px ${DISPLAY_FONT}`; g.fillText('LIVE', 266, 262);
      g.textAlign = 'left'; fit('NOBODY PAYS', 940, 300); g.fillText('NOBODY PAYS', 540, H * 0.36);
      g.fillStyle = YEL; fit('EVERYBODY RUNS', 940, 200); g.fillText('EVERYBODY RUNS', 540, H * 0.74);
      break;
    }
  }
  return tex(c);
}

/** What an episode is dressed in: its name and what it is about on the banners round the walls, in its own two colors. */
export interface Night { name: string; line: string; ground: string; ink: string; /** and what the light is like: a white that is not quite white */ tint: [number, number, number]; /** all of the banners, and not every third */ all?: boolean }
export function nightTex(n: Night, big: boolean): THREE.Texture {
  const W = 1536, H = 512, [c, g] = canvas(W, H);
  const fit = (text: string, maxW: number, size: number) => { let fs = size; g.font = `${fs}px ${DISPLAY_FONT}`; while (g.measureText(text).width > maxW && fs > 40) { fs -= 6; g.font = `${fs}px ${DISPLAY_FONT}`; } };
  g.fillStyle = n.ground; g.fillRect(0, 0, W, H); g.textBaseline = 'middle'; g.textAlign = 'left';
  // stage lights along the top and bottom
  for (let x = 40; x < W; x += 56) for (const y of [30, H - 30]) { g.fillStyle = (x / 56) & 1 ? n.ink : '#fff'; g.beginPath(); g.arc(x, y, 11, 0, 7); g.fill(); }
  g.fillStyle = n.ink;
  if (big) { fit(n.name.toUpperCase(), W - 160, 330); g.textAlign = 'center'; g.fillText(n.name.toUpperCase(), W / 2, H * 0.52); return tex(c); }
  fit(n.name.toUpperCase(), W - 160, 260); g.fillText(n.name.toUpperCase(), 80, H * 0.42);
  g.fillStyle = '#fff'; let fs = 74; g.font = `700 ${fs}px ${UI_FONT}`; while (g.measureText(n.line).width > W - 170 && fs > 30) { fs -= 4; g.font = `700 ${fs}px ${UI_FONT}`; }
  g.fillText(n.line, 84, H * 0.76);
  return tex(c);
}
/** The boards across a doorway: what is behind them is being worked on. */
export function boardsTex(): THREE.Texture {
  const W = 1024, H = 320, [c, g] = canvas(W, H);
  g.fillStyle = '#f5c400'; g.fillRect(0, 0, W, H);
  g.save(); g.beginPath(); g.rect(0, 0, W, 60); g.rect(0, H - 60, W, 60); g.clip(); g.fillStyle = '#15181e';
  for (let x = -H; x < W + H; x += 96) { g.beginPath(); g.moveTo(x, H); g.lineTo(x + 48, H); g.lineTo(x + 48 + H, 0); g.lineTo(x + H, 0); g.closePath(); g.fill(); }
  g.restore();
  g.fillStyle = '#15181e'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let fs = 170; g.font = `${fs}px ${DISPLAY_FONT}`; while (g.measureText('UNDER CONSTRUCTION').width > W - 90) { fs -= 4; g.font = `${fs}px ${DISPLAY_FONT}`; }
  g.fillText('UNDER CONSTRUCTION', W / 2, H / 2 + 4);
  return tex(c);
}

// Tone-on-tone department supergraphic painted on the partition walls.
export function superTex(dept: number): THREE.Texture {
  const [c, g] = canvas(256, 256);
  g.clearRect(0, 0, 256, 256);
  const col = 'rgba(52,74,118,0.30)';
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
  // store palette only: brand yellow, royal blue, signal red, orange
  const hue = [48, 222, 356, 26][i % 4];
  g.clearRect(0, 0, 256, 512);
  // cut-out mascot silhouette on a starburst
  g.fillStyle = hsl(hue, 90, 52); g.beginPath();
  for (let k = 0; k < 28; k++) { const a = k * Math.PI / 14, r = k % 2 ? 118 : 92; g.lineTo(128 + Math.cos(a) * r, 150 + Math.sin(a) * r * 1.15); }
  g.closePath(); g.fill();
  g.fillStyle = '#131c3d'; rr(g, 34, 250, 188, 250, 16); g.fill();
  icon(g, ['star', 'rocket', 'plush', 'cart'][i % 4], 128, 150, 150, '#131c3d', hsl(hue, 90, 52));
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

// ---------- warehouse shell tiles ----------
function tile(c: HTMLCanvasElement, aniso = 8) { const t = tex(c, true, aniso); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; }
// ribbed wall cladding, 2 m per tile, near-white so the vertex colour carries the paint
export function claddingTex(): THREE.Texture {
  const [c, g] = canvas(256, 256, true);
  g.fillStyle = '#f1f1f1'; g.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 32) { g.fillStyle = 'rgba(0,0,0,0.13)'; g.fillRect(x, 0, 3, 256); g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(x + 3, 0, 3, 256); g.fillStyle = 'rgba(0,0,0,0.04)'; g.fillRect(x + 14, 0, 10, 256); }
  g.fillStyle = 'rgba(0,0,0,0.10)'; g.fillRect(0, 0, 256, 2);
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.03})`; g.fillRect(Math.random() * 256, Math.random() * 256, 2, 10 + Math.random() * 40); }
  return withMean(tile(c), g, 256, 256);
}
// corrugated roof deck seen from below
export function deckTex(): THREE.Texture {
  const [c, g] = canvas(128, 128, true);
  g.fillStyle = '#c9c9c9'; g.fillRect(0, 0, 128, 128);
  for (let x = 0; x < 128; x += 16) { const gr = g.createLinearGradient(x, 0, x + 16, 0); gr.addColorStop(0, 'rgba(0,0,0,0.42)'); gr.addColorStop(0.35, 'rgba(0,0,0,0)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.3)'); gr.addColorStop(1, 'rgba(0,0,0,0.28)'); g.fillStyle = gr; g.fillRect(x, 0, 16, 128); }
  g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, 128, 2);
  return withMean(tile(c, 4), g, 128, 128);
}
// a column of slots down a shelving upright's face: one slot per tile (0.05 m), the strip 0.026 m wide. Only the
// slots are drawn: the rest is clear, so the upright's own face (and its tier's steel) shows round them.
export function slotTex(): THREE.Texture {
  const [c, g] = canvas(16, 32);
  g.fillStyle = 'rgba(10,14,22,0.9)'; rr(g, 5, 8, 6, 16, 2.2); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.32)'; g.fillRect(5.5, 24, 5, 1.2); // the lit lower lip
  const t = tex(c, true, 4);
  t.wrapT = THREE.RepeatWrapping;
  return t;
}
// Endcap toppers: printed promo cards standing on the gondola ends and over the endcaps, 4:1, two across and four
// down. Each is a burst with a word on the left and a headline on the card's colour, in a white border.
export const TOPPER_N = 8;
export function topperAtlas(): { tex: THREE.Texture; uv: (i: number) => [number, number, number, number] } {
  const CW = 512, CH = 128, W = CW * 2, H = CH * 4;
  const [c, g] = canvas(W, H);
  const INKC = '#16213a', YEL = '#f5c400', RED = '#d9262e', WHT = '#ffffff';
  // burst word, headline, card, burst, headline ink, burst ink
  const cards: [string, string, string, string, string, string][] = [
    ['NEW!', 'COLLECT THEM ALL', RED, YEL, WHT, INKC],
    ['HOT!', 'TOY OF THE YEAR', ROYAL, YEL, WHT, RED],
    ['WOW!', 'AS SEEN ON AISLE RIOT', YEL, RED, INKC, WHT],
    ['SALE', 'PRICES SLASHED', INKC, YEL, WHT, RED],
    ['TOP 10', 'BEST SELLERS', '#17924c', YEL, WHT, INKC],
    ['2 FOR 1', 'TWICE THE FUN', '#7a2bc2', YEL, WHT, INKC],
    ['LIMIT', '2 PER KID!', '#f07a00', ROYAL, WHT, WHT],
    ['GO!', 'GRAB IT FAST', '#e02a8a', YEL, WHT, ROYAL_DEEP],
  ];
  const fit = (text: string, maxW: number, size: number, weight = '') => {
    let fs = size; g.font = `${weight}${fs}px ${DISPLAY_FONT}`;
    while (g.measureText(text).width > maxW && fs > 10) { fs -= 2; g.font = `${weight}${fs}px ${DISPLAY_FONT}`; }
  };
  cards.forEach(([word, head, card, burst, ink, bink], i) => {
    const x0 = (i % 2) * CW, y0 = Math.floor(i / 2) * CH;
    g.save(); g.beginPath(); g.rect(x0, y0, CW, CH); g.clip();
    g.fillStyle = WHT; g.fillRect(x0, y0, CW, CH);
    g.fillStyle = card; g.fillRect(x0 + 7, y0 + 7, CW - 14, CH - 14);
    // speed stripes behind the headline
    g.fillStyle = 'rgba(255,255,255,0.13)';
    for (let k = 0; k < 5; k++) { const sx = x0 + 300 + k * 44; g.beginPath(); g.moveTo(sx, y0 + 7); g.lineTo(sx + 22, y0 + 7); g.lineTo(sx - 18, y0 + CH - 7); g.lineTo(sx - 40, y0 + CH - 7); g.closePath(); g.fill(); }
    g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(x0 + 7, y0 + CH - 18, CW - 14, 11);
    // the burst, tipped back, with its word
    const bx = x0 + 70, by = y0 + CH / 2;
    g.save(); g.translate(bx, by); g.rotate(-0.16);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath();
    for (let k = 0; k < 28; k++) { const a = (k / 28) * Math.PI * 2, r = k & 1 ? 46 : 60; g.lineTo(Math.cos(a) * r + 3, Math.sin(a) * r + 4); }
    g.closePath(); g.fill();
    g.fillStyle = burst; g.beginPath();
    for (let k = 0; k < 28; k++) { const a = (k / 28) * Math.PI * 2, r = k & 1 ? 46 : 60; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    g.closePath(); g.fill();
    g.fillStyle = bink; g.textAlign = 'center'; g.textBaseline = 'middle';
    fit(word, 78, 40); g.fillText(word, 0, 2);
    g.restore();
    // headline with a hard drop shadow, and the store's line under it
    g.textAlign = 'left'; g.textBaseline = 'middle';
    fit(head, CW - 168, 62);
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillText(head, x0 + 146 + 3, y0 + 56 + 3);
    g.fillStyle = ink; g.fillText(head, x0 + 146, y0 + 56);
    g.font = `600 17px ${UI_FONT}`; g.globalAlpha = 0.85;
    g.fillText('THE BIG BOX  ·  WHILE SUPPLIES LAST', x0 + 148, y0 + 102);
    g.globalAlpha = 1;
    g.restore();
  });
  const t = tex(c);
  const e = 1.5;
  return { tex: t, uv: (i: number) => { const k = ((i % TOPPER_N) + TOPPER_N) % TOPPER_N, cx = k % 2, cy = Math.floor(k / 2); return [(cx * CW + e) / W, 1 - ((cy + 1) * CH - e) / H, ((cx + 1) * CW - e) / W, 1 - (cy * CH + e) / H]; } };
}
// pegboard, 0.32 m per tile
export function pegTex(): THREE.Texture {
  const [c, g] = canvas(128, 128, true);
  g.fillStyle = '#eef0f3'; g.fillRect(0, 0, 128, 128);
  for (let y = 8; y < 128; y += 16) for (let x = 8; x < 128; x += 16) { g.fillStyle = 'rgba(20,28,44,0.55)'; g.beginPath(); g.arc(x, y, 2.4, 0, 7); g.fill(); g.fillStyle = 'rgba(255,255,255,0.6)'; g.beginPath(); g.arc(x + 0.8, y + 1.2, 2.4, 0.4, 2.4); g.fill(); }
  return withMean(tile(c), g, 128, 128);
}
// numbered checkout lane lights: six cells in a row
export function laneTex(): THREE.Texture {
  const [c, g] = canvas(768, 128);
  for (let i = 0; i < 6; i++) {
    g.fillStyle = ROYAL; g.fillRect(i * 128, 0, 128, 128);
    g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 6; g.strokeRect(i * 128 + 7, 7, 114, 114);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `100px ${DISPLAY_FONT}`; g.fillText(String(i + 1), i * 128 + 64, 70);
  }
  return tex(c);
}
// soft light shaft: bright at the top, gone by the floor, feathered at the sides
export function shaftTex(): THREE.Texture {
  const [c, g] = canvas(64, 256);
  const img = g.createImageData(64, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 64; x++) {
    const u = Math.abs(x / 63 - 0.5) * 2, v = y / 255;
    const a = Math.pow(1 - u, 1.6) * Math.pow(1 - v, 1.3);
    const i = (y * 64 + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255 * a; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return tex(c, true, 1);
}

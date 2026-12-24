// Canvas textures for the television studio: sponsor banners, lit signs, the hanging scoreboard.
// Everything is drawn at boot with the embedded faces (Anton, Barlow Condensed); nothing is loaded.
import * as THREE from 'three';
import { SPONSORS } from '../sponsors';

const ATLAS_W = 2048, ATLAS_H = 2048;
const BAN_W = 1024, BAN_H = 356; // eight banners, two columns by four rows
export type Cell = [number, number, number, number]; // u0, v0, u1, v1

const cellUv = (x: number, y: number, w: number, h: number): Cell => [x / ATLAS_W, 1 - (y + h) / ATLAS_H, (x + w) / ATLAS_W, 1 - y / ATLAS_H];
export const BANNER_CELLS: Cell[] = [];
for (let i = 0; i < 8; i++) BANNER_CELLS.push(cellUv((i % 2) * BAN_W, Math.floor(i / 2) * BAN_H, BAN_W, BAN_H));
export const LOGO_CELL = cellUv(0, 1424, 1024, 256);
export const GUNK_CELL = cellUv(1024, 1424, 512, 256);
export const HOST_CELL = cellUv(1536, 1424, 512, 256);
export const APPLAUSE_CELL = cellUv(0, 1680, 1024, 256);
export const ONAIR_CELL = cellUv(1024, 1680, 1024, 256);

function fit(g: CanvasRenderingContext2D, text: string, font: (px: number) => string, px: number, maxW: number) {
  g.font = font(px);
  const w = g.measureText(text).width;
  if (w > maxW) { px = Math.floor(px * maxW / w); g.font = font(px); }
  return px;
}
const anton = (px: number) => `400 ${px}px Anton, Impact, sans-serif`;
const barlow = (px: number, wt = 700) => `${wt} ${px}px "Barlow Condensed", "Arial Narrow", sans-serif`;

// A printed vinyl banner: flat ground, a block of period geometry, hard-shadow lettering.
function banner(g: CanvasRenderingContext2D, x: number, y: number, i: number) {
  const s = SPONSORS[i % SPONSORS.length];
  const W = BAN_W, H = BAN_H;
  g.save(); g.translate(x, y); g.beginPath(); g.rect(0, 0, W, H); g.clip();
  g.fillStyle = `hsl(${s.hue} 72% 34%)`; g.fillRect(0, 0, W, H);
  // geometry: a slab, stripes and loose shapes, in two accents
  const acc = `hsl(${(s.hue + 150) % 360} 85% 58%)`, acc2 = `hsl(${(s.hue + 48) % 360} 92% 60%)`;
  g.fillStyle = `hsl(${s.hue} 76% 24%)`;
  g.beginPath(); g.moveTo(W * 0.66, 0); g.lineTo(W, 0); g.lineTo(W, H); g.lineTo(W * 0.56, H); g.closePath(); g.fill();
  let seed = (i + 3) * 9973;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let k = 0; k < 9; k++) {
    const px = W * (0.6 + rnd() * 0.38), py = H * (0.08 + rnd() * 0.84), r = 14 + rnd() * 26, t = (rnd() * 4) | 0;
    g.save(); g.translate(px, py); g.rotate(rnd() * Math.PI);
    g.fillStyle = k % 2 ? acc : acc2; g.strokeStyle = k % 2 ? acc2 : acc; g.lineWidth = 7; g.lineCap = 'round';
    if (t === 0) { g.beginPath(); g.moveTo(-r, r * 0.8); g.lineTo(r, r * 0.8); g.lineTo(0, -r); g.closePath(); g.fill(); }
    else if (t === 1) { g.beginPath(); g.arc(0, 0, r * 0.7, 0, Math.PI * 2); g.stroke(); }
    else if (t === 2) { g.beginPath(); for (let q = 0; q < 5; q++) g.lineTo(-r + q * r * 0.5, q % 2 ? -r * 0.35 : r * 0.35); g.stroke(); }
    else g.fillRect(-r * 0.7, -r * 0.2, r * 1.4, r * 0.4);
    g.restore();
  }
  // lettering
  const pad = 44, maxW = W * 0.62 - pad;
  g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  g.font = barlow(26); g.fillStyle = 'rgba(255,255,255,0.86)';
  g.fillText('PROUD SPONSOR OF AISLE RIOT', pad, 58);
  const px = fit(g, s.name, anton, 150, maxW);
  const by = 70 + Math.min(150, px) * 0.98 + (150 - px) * 0.3;
  g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillText(s.name, pad + 7, by + 7);
  g.fillStyle = '#fff'; g.fillText(s.name, pad, by);
  fit(g, s.tag.toUpperCase(), p => barlow(p, 600), 40, W * 0.56 - pad);
  g.fillStyle = acc2; g.fillText(s.tag.toUpperCase(), pad, H - 56);
  g.font = barlow(22, 600); g.fillStyle = 'rgba(255,255,255,0.7)';
  g.fillText(s.kind.toUpperCase(), pad, H - 24);
  g.restore();
}

function litSign(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, text: string, ink: string) {
  g.save(); g.translate(x, y);
  g.fillStyle = '#16181d'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#0b0c0f'; g.fillRect(14, 14, w - 28, h - 28);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  fit(g, text, anton, h * 0.62, w - 110);
  g.shadowColor = ink; g.shadowBlur = 26; g.fillStyle = ink; g.fillText(text, w / 2, h / 2 + h * 0.03);
  g.shadowBlur = 0; g.fillStyle = '#fff'; g.globalAlpha = 0.55; g.fillText(text, w / 2, h / 2 + h * 0.03);
  g.restore();
}

export function studioAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = ATLAS_W; c.height = ATLAS_H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#101216'; g.fillRect(0, 0, ATLAS_W, ATLAS_H);
  for (let i = 0; i < 8; i++) banner(g, (i % 2) * BAN_W, Math.floor(i / 2) * BAN_H, i);
  // desk front: the show's mark
  {
    g.save(); g.translate(0, 1424);
    g.fillStyle = '#0b0c0f'; g.fillRect(0, 0, 1024, 256);
    g.textBaseline = 'middle'; g.textAlign = 'left';
    g.font = anton(190);
    const w1 = g.measureText('AISLE ').width, w2 = g.measureText('RIOT').width, x0 = (1024 - w1 - w2) / 2;
    g.fillStyle = '#fff'; g.fillText('AISLE ', x0, 136);
    g.fillStyle = '#f5c400'; g.fillText('RIOT', x0 + w1, 136);
    g.restore();
  }
  // tank stencil
  {
    g.save(); g.translate(1024, 1424);
    g.fillStyle = '#e9ecef'; g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#111'; for (let k = 0; k < 12; k++) { g.beginPath(); g.moveTo(k * 48 - 10, 0); g.lineTo(k * 48 + 14, 0); g.lineTo(k * 48 - 10, 34); g.lineTo(k * 48 - 34, 34); g.closePath(); g.fill(); }
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = anton(150); g.fillStyle = '#111'; g.fillText('GUNK', 256, 136);
    g.font = barlow(26); g.fillText('400 GAL · DO NOT STAND UNDER', 256, 226);
    g.restore();
  }
  // host's name plate
  {
    g.save(); g.translate(1536, 1424);
    g.fillStyle = '#f5c400'; g.fillRect(0, 0, 512, 256);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#000';
    g.font = barlow(54); g.fillText('YOUR HOST', 256, 70);
    g.font = anton(118); g.fillText('CHIP DANDY', 256, 168);
    g.restore();
  }
  litSign(g, 0, 1680, 1024, 256, 'APPLAUSE', '#ffd21a');
  litSign(g, 1024, 1680, 1024, 256, 'ON AIR', '#ff3b3b');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

// ---------- scoreboard ----------
export interface BoardRow { name: string; score: number | string; hue: number; sat: number; lit: number; }
export class Scoreboard {
  canvas: HTMLCanvasElement; tex: THREE.CanvasTexture;
  private g: CanvasRenderingContext2D; private key = '';
  constructor() {
    this.canvas = document.createElement('canvas'); this.canvas.width = 512; this.canvas.height = 288;
    this.g = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.draw('STAND BY', '', '', []);
  }
  // title: top-left strap, clock: top-right, big: a single headline (when rows are empty), rows: top three
  draw(title: string, clock: string, big: string, rows: BoardRow[]) {
    const key = title + '|' + clock + '|' + big + '|' + rows.map(r => r.name + r.score).join(',');
    if (key === this.key) return;
    this.key = key;
    const g = this.g, W = 512, H = 288;
    g.fillStyle = '#06080d'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#f5c400'; g.fillRect(0, 0, W, 54);
    g.textBaseline = 'middle'; g.fillStyle = '#000';
    g.textAlign = 'left'; g.font = anton(34); g.fillText(title, 16, 29);
    g.textAlign = 'right'; g.font = anton(38); g.fillText(clock, W - 16, 29);
    if (!rows.length) {
      g.textAlign = 'center'; g.fillStyle = '#fff'; fit(g, big, anton, 96, W - 60); g.fillText(big, W / 2, 54 + (H - 54) / 2 + 4);
    } else {
      const rh = (H - 54) / 3;
      rows.slice(0, 3).forEach((r, i) => {
        const y = 54 + rh * i + rh / 2 + 2;
        if (i) { g.fillStyle = '#1b2030'; g.fillRect(16, 54 + rh * i, W - 32, 2); }
        g.textAlign = 'left'; g.fillStyle = i === 0 ? '#f5c400' : '#8f97a6'; g.font = anton(i === 0 ? 50 : 38); g.fillText(String(i + 1), 18, y);
        g.fillStyle = `hsl(${r.hue} ${r.sat}% ${Math.max(46, r.lit)}%)`; g.fillRect(58, y - 15, 12, 30);
        g.fillStyle = '#fff'; fit(g, r.name.toUpperCase(), anton, i === 0 ? 54 : 42, 290); g.fillText(r.name.toUpperCase(), 84, y);
        g.textAlign = 'right'; g.font = anton(i === 0 ? 62 : 46); g.fillStyle = i === 0 ? '#f5c400' : '#fff'; g.fillText(String(r.score), W - 18, y);
      });
    }
    this.tex.needsUpdate = true;
  }
}

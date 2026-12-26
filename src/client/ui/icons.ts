// Pictograms as alpha masks. Each icon is drawn once to a small canvas, converted to a luminance mask and
// published as a CSS custom property (--ic-<name>) so any element can tint it with its own colour.
import { icon as pict } from '../gfx/textures';

type Ctx = CanvasRenderingContext2D;

const PICT = ['game', 'surprise', 'costume', 'plush', 'pillow', 'blaster', 'bat', 'balls', 'bricks', 'track', 'tent', 'dollhouse', 'playhouse',
  'cart', 'tote', 'bin', 'star', 'wall', 'ramp', 'screen', 'hands', 'rocket'];

function extra(g: Ctx, kind: string) {
  // unit box, white = solid, black = cut
  g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineJoin = 'round'; g.lineCap = 'round';
  const C = (x: number, y: number, r: number) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
  switch (kind) {
    case 'prize':
      // a wrapped present
      g.fillRect(0.12, 0.46, 0.76, 0.46); g.fillRect(0.06, 0.28, 0.88, 0.15);
      g.lineWidth = 0.075; g.beginPath(); g.ellipse(0.36, 0.17, 0.13, 0.075, 0.5, 0, 7); g.stroke(); g.beginPath(); g.ellipse(0.64, 0.17, 0.13, 0.075, -0.5, 0, 7); g.stroke();
      g.fillStyle = '#000'; g.fillRect(0.435, 0.28, 0.13, 0.64);
      break;
    case 'bounty':
      // sights on somebody
      g.lineWidth = 0.09; g.beginPath(); g.arc(0.5, 0.5, 0.31, 0, 7); g.stroke(); C(0.5, 0.5, 0.1);
      g.fillRect(0.455, 0.02, 0.09, 0.24); g.fillRect(0.455, 0.74, 0.09, 0.24); g.fillRect(0.02, 0.455, 0.24, 0.09); g.fillRect(0.74, 0.455, 0.24, 0.09);
      break;
    case 'bulb':
      // a bulb, struck out
      C(0.5, 0.4, 0.3); g.fillRect(0.37, 0.6, 0.26, 0.16); g.beginPath(); g.roundRect(0.38, 0.8, 0.24, 0.12, 0.04); g.fill();
      g.strokeStyle = '#000'; g.lineWidth = 0.17; g.beginPath(); g.moveTo(0.1, 0.08); g.lineTo(0.92, 0.88); g.stroke();
      g.strokeStyle = '#fff'; g.lineWidth = 0.08; g.beginPath(); g.moveTo(0.1, 0.08); g.lineTo(0.92, 0.88); g.stroke();
      break;
    case 'cord':
      // a rope and a ring to hang off
      g.fillRect(0.455, 0.02, 0.09, 0.46); g.lineWidth = 0.12; g.beginPath(); g.arc(0.5, 0.7, 0.22, 0, 7); g.stroke();
      break;
    case 'jump':
      // off the end of a ramp and still going
      g.beginPath(); g.moveTo(0.04, 0.94); g.lineTo(0.52, 0.94); g.lineTo(0.52, 0.56); g.closePath(); g.fill();
      g.lineWidth = 0.1; g.beginPath(); g.moveTo(0.56, 0.4); g.quadraticCurveTo(0.72, 0.06, 0.87, 0.46); g.stroke();
      g.beginPath(); g.moveTo(0.7, 0.44); g.lineTo(1.0, 0.38); g.lineTo(0.9, 0.7); g.closePath(); g.fill();
      break;
    case 'sidestep':
      // out to either side
      g.lineWidth = 0.17; g.beginPath(); g.moveTo(0.36, 0.2); g.lineTo(0.1, 0.5); g.lineTo(0.36, 0.8); g.moveTo(0.64, 0.2); g.lineTo(0.9, 0.5); g.lineTo(0.64, 0.8); g.stroke();
      break;
    case 'bang':
      g.beginPath(); g.moveTo(0.38, 0.06); g.lineTo(0.62, 0.06); g.lineTo(0.57, 0.62); g.lineTo(0.43, 0.62); g.closePath(); g.fill(); C(0.5, 0.82, 0.11);
      break;
    case 'fist':
      g.beginPath(); g.roundRect(0.14, 0.3, 0.72, 0.44, 0.12); g.fill(); g.fillRect(0.28, 0.7, 0.44, 0.24);
      for (let i = 0; i < 4; i++) { g.beginPath(); g.roundRect(0.15 + i * 0.178, 0.16, 0.16, 0.34, 0.07); g.fill(); }
      g.strokeStyle = '#000'; g.lineWidth = 0.045; g.beginPath(); g.moveTo(0.2, 0.53); g.lineTo(0.62, 0.53); g.lineTo(0.66, 0.64); g.stroke();
      break;
    case 'lock':
      g.lineWidth = 0.1; g.beginPath(); g.arc(0.5, 0.4, 0.19, Math.PI, 0); g.lineTo(0.69, 0.5); g.moveTo(0.31, 0.4); g.lineTo(0.31, 0.5); g.stroke();
      g.beginPath(); g.roundRect(0.2, 0.46, 0.6, 0.42, 0.05); g.fill();
      g.fillStyle = '#000'; C(0.5, 0.63, 0.06); g.fillRect(0.47, 0.64, 0.06, 0.13);
      break;
    case 'arrow':
      g.beginPath(); g.moveTo(0.5, 0.08); g.lineTo(0.9, 0.86); g.lineTo(0.5, 0.66); g.lineTo(0.1, 0.86); g.closePath(); g.fill();
      break;
    case 'chev':
      g.lineWidth = 0.14; g.beginPath(); g.moveTo(0.34, 0.16); g.lineTo(0.68, 0.5); g.lineTo(0.34, 0.84); g.stroke();
      break;
    case 'shield':
      g.beginPath(); g.moveTo(0.5, 0.08); g.lineTo(0.86, 0.22); g.lineTo(0.86, 0.5); g.quadraticCurveTo(0.84, 0.78, 0.5, 0.94); g.quadraticCurveTo(0.16, 0.78, 0.14, 0.5); g.lineTo(0.14, 0.22); g.closePath(); g.fill();
      break;
    case 'bolt':
      g.beginPath(); g.moveTo(0.6, 0.04); g.lineTo(0.2, 0.56); g.lineTo(0.46, 0.56); g.lineTo(0.38, 0.96); g.lineTo(0.8, 0.42); g.lineTo(0.54, 0.42); g.closePath(); g.fill();
      break;
    case 'eye':
      g.beginPath(); g.moveTo(0.04, 0.5); g.quadraticCurveTo(0.5, 0.02, 0.96, 0.5); g.quadraticCurveTo(0.5, 0.98, 0.04, 0.5); g.fill();
      g.fillStyle = '#000'; C(0.5, 0.5, 0.17); g.fillStyle = '#fff'; C(0.5, 0.5, 0.07);
      break;
    case 'check':
      g.lineWidth = 0.15; g.beginPath(); g.moveTo(0.16, 0.54); g.lineTo(0.4, 0.78); g.lineTo(0.86, 0.24); g.stroke();
      break;
    case 'cross':
      g.lineWidth = 0.15; g.beginPath(); g.moveTo(0.2, 0.2); g.lineTo(0.8, 0.8); g.moveTo(0.8, 0.2); g.lineTo(0.2, 0.8); g.stroke();
      break;
    case 'dash':
      g.beginPath(); g.moveTo(0.42, 0.14); g.lineTo(0.96, 0.5); g.lineTo(0.42, 0.86); g.lineTo(0.56, 0.5); g.closePath(); g.fill();
      g.lineWidth = 0.09; g.beginPath(); g.moveTo(0.06, 0.3); g.lineTo(0.34, 0.3); g.moveTo(0.06, 0.5); g.lineTo(0.4, 0.5); g.moveTo(0.06, 0.7); g.lineTo(0.34, 0.7); g.stroke();
      break;
    case 'clock':
      C(0.5, 0.5, 0.42); g.strokeStyle = '#000'; g.lineWidth = 0.08; g.beginPath(); g.moveTo(0.5, 0.24); g.lineTo(0.5, 0.52); g.lineTo(0.68, 0.62); g.stroke();
      break;
    case 'ko':
      // toppled shopper: star burst with a cut cross
      g.beginPath(); for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, r = i % 2 ? 0.28 : 0.46; g.lineTo(0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r); } g.closePath(); g.fill();
      g.strokeStyle = '#000'; g.lineWidth = 0.08; g.beginPath(); g.moveTo(0.38, 0.38); g.lineTo(0.62, 0.62); g.moveTo(0.62, 0.38); g.lineTo(0.38, 0.62); g.stroke();
      break;
    case 'pad':
      g.beginPath(); g.roundRect(0.06, 0.3, 0.88, 0.44, 0.2); g.fill();
      g.fillStyle = '#000'; g.fillRect(0.2, 0.48, 0.2, 0.07); g.fillRect(0.265, 0.415, 0.07, 0.2); C(0.66, 0.46, 0.05); C(0.77, 0.56, 0.05);
      break;
    case 'keys':
      g.beginPath(); g.roundRect(0.04, 0.26, 0.92, 0.5, 0.06); g.fill();
      g.fillStyle = '#000'; for (let r = 0; r < 2; r++) for (let c = 0; c < 6; c++) g.fillRect(0.12 + c * 0.135, 0.34 + r * 0.12, 0.085, 0.07); g.fillRect(0.26, 0.6, 0.48, 0.07);
      break;
    case 'heart':
      g.beginPath(); g.moveTo(0.5, 0.9); g.bezierCurveTo(0.02, 0.56, 0.06, 0.14, 0.32, 0.14); g.bezierCurveTo(0.42, 0.14, 0.48, 0.2, 0.5, 0.28); g.bezierCurveTo(0.52, 0.2, 0.58, 0.14, 0.68, 0.14); g.bezierCurveTo(0.94, 0.14, 0.98, 0.56, 0.5, 0.9); g.fill();
      break;
    case 'door':
      g.beginPath(); g.roundRect(0.22, 0.08, 0.56, 0.84, 0.03); g.fill(); g.fillStyle = '#000'; C(0.66, 0.52, 0.05);
      break;
    case 'crown':
      g.beginPath(); g.moveTo(0.1, 0.78); g.lineTo(0.1, 0.3); g.lineTo(0.31, 0.5); g.lineTo(0.5, 0.2); g.lineTo(0.69, 0.5); g.lineTo(0.9, 0.3); g.lineTo(0.9, 0.78); g.closePath(); g.fill();
      break;
    case 'jersey':
      g.beginPath(); g.moveTo(0.3, 0.1); g.lineTo(0.06, 0.26); g.lineTo(0.16, 0.46); g.lineTo(0.27, 0.4); g.lineTo(0.27, 0.9); g.lineTo(0.73, 0.9); g.lineTo(0.73, 0.4); g.lineTo(0.84, 0.46); g.lineTo(0.94, 0.26); g.lineTo(0.7, 0.1); g.quadraticCurveTo(0.5, 0.26, 0.3, 0.1); g.fill();
      break;
    case 'flag':
      g.fillRect(0.16, 0.06, 0.07, 0.9); g.beginPath(); g.moveTo(0.23, 0.1); g.lineTo(0.88, 0.1); g.lineTo(0.74, 0.3); g.lineTo(0.88, 0.5); g.lineTo(0.23, 0.5); g.closePath(); g.fill();
      break;
    case 'person':
      C(0.5, 0.27, 0.19);
      g.beginPath(); g.moveTo(0.14, 0.94); g.quadraticCurveTo(0.14, 0.52, 0.5, 0.52); g.quadraticCurveTo(0.86, 0.52, 0.86, 0.94); g.closePath(); g.fill();
      break;
    case 'noodle':
      // a bendy foam tube
      g.lineWidth = 0.17; g.beginPath(); g.moveTo(0.2, 0.9); g.bezierCurveTo(0.2, 0.5, 0.55, 0.62, 0.52, 0.34); g.bezierCurveTo(0.5, 0.18, 0.68, 0.1, 0.84, 0.14); g.stroke();
      g.fillStyle = '#000'; C(0.84, 0.14, 0.035);
      break;
    case 'gunk':
      // a filled balloon with a drip
      g.beginPath(); g.moveTo(0.5, 0.08); g.bezierCurveTo(0.82, 0.08, 0.86, 0.46, 0.58, 0.66); g.lineTo(0.64, 0.78); g.lineTo(0.36, 0.78); g.lineTo(0.42, 0.66); g.bezierCurveTo(0.14, 0.46, 0.18, 0.08, 0.5, 0.08); g.fill();
      C(0.3, 0.9, 0.06); C(0.5, 0.92, 0.045); C(0.72, 0.9, 0.055);
      g.fillStyle = '#000'; g.beginPath(); g.ellipse(0.39, 0.28, 0.05, 0.09, -0.5, 0, 7); g.fill();
      break;
    case 'marbles':
      // a drawstring bag spilling three marbles
      g.beginPath(); g.moveTo(0.3, 0.3); g.lineTo(0.62, 0.3); g.quadraticCurveTo(0.84, 0.6, 0.62, 0.8); g.lineTo(0.3, 0.8); g.quadraticCurveTo(0.08, 0.6, 0.3, 0.3); g.fill();
      g.beginPath(); g.moveTo(0.28, 0.3); g.lineTo(0.2, 0.12); g.lineTo(0.46, 0.2); g.lineTo(0.72, 0.12); g.lineTo(0.64, 0.3); g.closePath(); g.fill();
      g.fillStyle = '#000'; g.fillRect(0.27, 0.27, 0.38, 0.045);
      g.fillStyle = '#fff'; C(0.84, 0.86, 0.085); C(0.66, 0.92, 0.06); C(0.93, 0.68, 0.055);
      break;
    case 'turn':
      // a phone on its side, and the way round to it
      g.lineWidth = 0.07; g.beginPath(); g.roundRect(0.08, 0.5, 0.84, 0.4, 0.06); g.stroke(); C(0.8, 0.7, 0.04);
      g.beginPath(); g.arc(0.5, 0.44, 0.33, -2.75, -0.75); g.stroke();
      g.beginPath(); g.moveTo(0.86, 0.36); g.lineTo(0.62, 0.3); g.lineTo(0.84, 0.09); g.closePath(); g.fill();
      break;
    case 'signal':
      // four bars, the last two hollow: a line that is not what it should be
      g.fillRect(0.08, 0.66, 0.15, 0.24); g.fillRect(0.31, 0.48, 0.15, 0.42);
      g.lineWidth = 0.05; g.lineJoin = 'miter'; g.strokeRect(0.565, 0.305, 0.1, 0.57); g.strokeRect(0.795, 0.125, 0.1, 0.75);
      break;
    case 'speaker':
      g.beginPath(); g.moveTo(0.08, 0.38); g.lineTo(0.28, 0.38); g.lineTo(0.52, 0.16); g.lineTo(0.52, 0.84); g.lineTo(0.28, 0.62); g.lineTo(0.08, 0.62); g.closePath(); g.fill();
      g.lineWidth = 0.07; g.beginPath(); g.arc(0.56, 0.5, 0.16, -0.9, 0.9); g.stroke(); g.beginPath(); g.arc(0.56, 0.5, 0.3, -0.9, 0.9); g.stroke();
      break;
  }
}
const EXTRA = ['turn', 'signal', 'lock', 'arrow', 'chev', 'shield', 'bolt', 'eye', 'check', 'cross', 'dash', 'clock', 'ko', 'pad', 'keys', 'heart', 'door', 'crown', 'jersey', 'flag', 'speaker', 'person', 'noodle', 'gunk', 'marbles', 'prize', 'bounty', 'bulb', 'cord', 'jump', 'fist', 'sidestep', 'bang'];

function render(name: string, size: number): string {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  if (PICT.includes(name)) pict(g, name, size / 2, size / 2, size, '#fff', '#000');
  else { g.save(); g.scale(size, size); extra(g, name); g.restore(); }
  const img = g.getImageData(0, 0, size, size), d = img.data;
  for (let i = 0; i < d.length; i += 4) { d[i + 3] = (d[i + 3] * d[i]) / 255; d[i] = d[i + 1] = d[i + 2] = 255; }
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

export const ICON_NAMES = [...PICT, ...EXTRA];
const urls: Record<string, string> = {};

// Publish every icon as a CSS variable on the given root. Call again once fonts are ready (the '?' glyph).
export function publishIcons(root: HTMLElement) {
  for (const n of ICON_NAMES) {
    try { urls[n] = render(n, 96); root.style.setProperty('--ic-' + n, `url(${urls[n]})`); } catch { /* canvas unavailable */ }
  }
}
// An element that shows an icon tinted with currentColor.
export function ico(name: string, cls = '', parent?: HTMLElement | null): HTMLElement {
  const e = document.createElement('i');
  e.className = 'ic ' + cls;
  e.style.setProperty('--m', `var(--ic-${name})`);
  if (parent) parent.appendChild(e);
  return e;
}
export function setIco(e: HTMLElement, name: string) { e.style.setProperty('--m', `var(--ic-${name})`); }

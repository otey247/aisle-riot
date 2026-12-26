// The set the line-up stands in front of (lineup.ts): the contestants' doors. Eight pairs of sliding glass, the store lit
// behind them, a sign over the top with a row of bulbs under it, and sixteen numbers to stand on. Like the
// podium it is built the first time it is wanted and stays out of the picture otherwise. Render space (x east, y up,
// z south); the doors face south, where the cameras are.
import * as THREE from 'three';
import { Batch } from './batch';
import { Kit, stamp, toyMaterial } from './toys';
import { DISPLAY_FONT, UI_FONT, contestantCss } from './textures';
import { CONTESTANTS } from '../../sim/defs';

const ROYAL = 0x2452c4, ROYAL_DK = 0x1b3a8f, WHITE = 0xf4f2ec, INK = 0x16181e, YELLOW = 0xf5c400, STEEL = 0xb4bcc8, DARK = 0x2a2e37;
/** Where they stand, metres: the odd numbers on the floor and the even ones between them on a step behind, so that all
 *  sixteen fit between the court's show tables as a camera sees them, and near enough to be told apart. */
export const LINE = { x: 42, y: 41.6, back: 40.4, step: 0.42, n: 16, gap: 0.54 }, DOOR_Y = 39.35;
/** place i, left to right as they are seen */
export const placeX = (i: number) => LINE.x + (i - (LINE.n - 1) / 2) * LINE.gap, placeY = (i: number) => (i & 1 ? LINE.back : LINE.y), placeZ = (i: number) => (i & 1 ? LINE.step : 0);
const W = 17.2, BAYS = 8, H = 2.35, HEAD = 1.0, FRONT = LINE.y - DOOR_Y, EDGE = 40.92 - DOOR_Y, SPAN = LINE.n * LINE.gap + 0.7;

function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
/** the sign, the length of the doors */
const signTex = () => canvas(2048, 112, g => {
  g.fillStyle = '#2452c4'; g.fillRect(0, 0, 2048, 112);
  g.textBaseline = 'middle'; g.fillStyle = '#ffffff';
  g.font = `84px ${DISPLAY_FONT}`; g.textAlign = 'center'; (g as any).letterSpacing = '6px'; g.fillText('TONIGHT\u2019S CONTESTANTS', 1024, 61);
  g.font = `700 40px ${UI_FONT}`; (g as any).letterSpacing = '10px'; g.fillStyle = '#f5c400';
  for (const x of [330, 1718]) g.fillText('THE BIG BOX', x, 59);
});
/** the numbers they stand on, sixteen in a row */
const floorTex = () => canvas(2048, 128, g => {
  g.clearRect(0, 0, 2048, 128); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `62px ${DISPLAY_FONT}`;
  for (let i = 0; i < LINE.n; i++) {
    const x = i * 128 + 64, c = CONTESTANTS[i];
    g.fillStyle = '#0c0d10'; g.beginPath(); g.arc(x, 64, 58, 0, 7); g.fill();
    g.fillStyle = contestantCss(i); g.beginPath(); g.arc(x, 64, 50, 0, 7); g.fill();
    g.fillStyle = c.lit >= 56 || (c.hue >= 40 && c.hue <= 190 && c.lit >= 42) ? '#000' : '#fff'; g.fillText(String(i + 1).padStart(2, '0'), x, 68);
  }
});

export class Doors {
  readonly group = new THREE.Group();
  private junk: { dispose(): void }[] = [];
  private bulbs: THREE.MeshBasicMaterial;

  constructor() {
    const keep = <T extends { dispose(): void }>(t: T) => { this.junk.push(t); return t; };
    const add = (g: THREE.BufferGeometry, m: THREE.Material, shadow = false) => { const e = new THREE.Mesh(keep(g), m); e.castShadow = shadow; e.receiveShadow = true; this.group.add(e); return e; };
    const k = new Kit(2), half = W / 2, bay = W / BAYS;
    // the threshold: a dark mat the whole line stands on, with a painted edge
    k.box(0, 0.012, 1.6, W + 0.5, 0.024, 3.4, INK, 0, 0, 0, 0.005);
    k.box(0, 0.014, 3.35, W + 0.5, 0.028, 0.09, YELLOW, 0, 0, 0, 0.005);
    // the step the back row is on
    k.box(0, LINE.step / 2, EDGE / 2 + 0.1, SPAN, LINE.step, EDGE - 0.2, ROYAL_DK, 0, 0, 0, 0.02);
    k.box(0, LINE.step - 0.02, EDGE + 0.005, SPAN + 0.02, 0.05, 0.05, YELLOW, 0, 0, 0, 0.012);
    // posts, and a pair of leaves standing a hand open in each bay
    for (let i = 0; i <= BAYS; i++) k.box(-half + i * bay, H / 2, 0, 0.13, H, 0.2, STEEL, 0, 0, 0, 0.015);
    for (let i = 0; i < BAYS; i++) {
      const x = -half + (i + 0.5) * bay;
      for (const s of [-1, 1]) {
        const w = bay / 2 - 0.12, c = x + s * (w / 2 + 0.035);
        for (const e of [-1, 1]) k.box(c + e * (w / 2 - 0.025), H / 2, 0, 0.05, H - 0.02, 0.06, DARK, 0, 0, 0, 0.008);
        k.box(c, 0.09, 0, w, 0.16, 0.06, DARK, 0, 0, 0, 0.008); k.box(c, H - 0.05, 0, w, 0.07, 0.06, DARK, 0, 0, 0, 0.008);
        k.box(c, 1.02, 0.055, w - 0.1, 0.075, 0.04, WHITE, 0, 0, 0, 0.012);
      }
    }
    // the head over them
    k.box(0, H + HEAD / 2, 0, W + 0.36, HEAD, 0.56, ROYAL, 0, 0, 0, 0.03);
    k.box(0, H + HEAD + 0.03, 0, W + 0.5, 0.09, 0.7, WHITE, 0, 0, 0, 0.02);
    k.box(0, H + 0.02, 0, W + 0.44, 0.1, 0.64, ROYAL_DK, 0, 0, 0, 0.02);
    // four lamps on arms, aimed at the line
    for (const x of [-6.4, -2.2, 2.2, 6.4]) {
      k.rod(x, H + HEAD + 0.05, 0, x, H + HEAD + 0.42, 0.7, 0.035, DARK);
      k.group(x, H + HEAD + 0.42, 0.78, 0.95, 0, 0, () => { k.cyl(0, 0, 0, 0.13, 0.2, 0.34, INK, Math.PI / 2, 0, 0, 20); });
    }
    const b = new Batch();
    stamp(b, { pos: new Float32Array(k.pos), nor: new Float32Array(k.nor), col: new Float32Array(k.col), idx: new Uint32Array(k.idx), w: 0, h: 0, d: 0 }, 0, 0, 0, 0, 1);
    add(b.geometry(), keep(toyMaterial()), true);

    const sign = keep(signTex());
    add(new THREE.PlaneGeometry(W * 0.985, W * 0.985 * 112 / 2048).translate(0, H + HEAD / 2 + 0.03, 0.286), keep(new THREE.MeshStandardMaterial({ map: sign, roughness: 0.55, emissive: 0xffffff, emissiveMap: sign, emissiveIntensity: 0.55 })));
    const glass = add(new THREE.PlaneGeometry(W, H - 0.16).translate(0, H / 2 + 0.08, 0.004), keep(new THREE.MeshStandardMaterial({ color: 0xbcd4ea, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.16, depthWrite: false })));
    glass.receiveShadow = false; glass.renderOrder = 2;
    // the numbers: on the floor before the front row, and on the face of the step under the back one
    const numbers = keep(floorTex());
    const pos: number[] = [], uv: number[] = [], idx: number[] = [], nor: number[] = [];
    for (let i = 0; i < LINE.n; i++) {
      const x = placeX(i) - LINE.x, z = FRONT + 0.66, o = i * 4;
      if (i & 1) { const r = 0.17, y = LINE.step / 2 - 0.02, f = EDGE + 0.012; pos.push(x - r, y + r, f, x + r, y + r, f, x - r, y - r, f, x + r, y - r, f); nor.push(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1); }
      else { const r = 0.36; pos.push(x - r, 0.03, z - r, x + r, 0.03, z - r, x - r, 0.03, z + r, x + r, 0.03, z + r); nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0); }
      uv.push(i / 16, 1, (i + 1) / 16, 1, i / 16, 0, (i + 1) / 16, 0); idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    add(g, keep(new THREE.MeshStandardMaterial({ map: numbers, roughness: 0.7, transparent: true, depthWrite: false }))).renderOrder = 1;

    // the bulbs under the sign
    this.bulbs = keep(new THREE.MeshBasicMaterial({ color: 0xffe2a0 }));
    const n = 58, row = new THREE.InstancedMesh(keep(new THREE.SphereGeometry(0.05, 12, 8)), this.bulbs, n), m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) row.setMatrixAt(i, m.makeTranslation(-half + 0.1 + (i * (W - 0.2)) / (n - 1), H + 0.03, 0.34));
    this.group.add(row); keep(row);
    this.group.position.set(LINE.x, 0, DOOR_Y);
    this.group.visible = false;
  }
  dispose() { for (const j of this.junk) j.dispose(); this.group.removeFromParent(); }
}

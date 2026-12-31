// The Big Box: shell, fixtures, signage and the pieces of set that react to the match
// (shutters, lockdown lighting, exit arrows, the rocket over the Demo Court).
import * as THREE from 'three';
import { Batch, placed, quarterTurns, applyCutout } from './batch';
import type { StoreMap, Solid, Slope } from '../../sim/map';
import { deptAt } from '../../sim/map';
import { carry, carryRect, type Carry } from '../../sim/floor';
import { DEPT, DEPT_HUE, STORE, D, ITEMS } from '../../sim/defs';
import type { World } from '../../sim/world';
import * as TX from './textures';
import type { FloorMirror, Occluder } from './mirror';
import * as MT from './materials';
import { copyPatches } from './patch';
import { ToyBox } from './toybox';
import { toy } from './toys';
import { setFixtureBars, alcoveBars, FIX_SIGNS } from './lighting';
import { PropsGfx, type RackSpot } from './props';
import { prewarmPackaging } from './items';

export const CEIL = 13;
// Objects the blurred floor reflection skips. The store fills it; later set dressing (the studio rig) may add to it.
export const MIRROR_HIDE: THREE.Object3D[] = [];
const hslc = (h: number, s: number, l: number) => new THREE.Color().setHSL(h / 360, s / 100, l / 100);
const deptColor = (d: number, l = 46, s = 70) => (d === 4 ? hslc(222, 60, l > 40 ? 40 : 28) : hslc(DEPT_HUE[d], s, l));

// steel blue-grey structure, royal blue trim, yellow only as an accent
const INK = 0x343b47, STEEL = 0x6f7b8c, STEEL_LT = 0xb7c0cb, STEEL_DK = 0x4a5463, WHITE = 0xdfe3e9, PANEL = 0xc6cdd7, YELLOW = 0xf5c400, RED = 0xc4202e, RAIL_OFF = 0x8d96a3;
const ROYAL = 0x2452c4, ROYAL_DK = 0x1c3f9a, WALL_LO = 0xc2cad5, WALL_HI = 0xa7b2c1, WOOD = 0xb38d5e;

// sim rect + height range → render-space box
function bx(b: Batch, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, color: THREE.ColorRepresentation, o?: { bottom?: boolean; shade?: number; uvScale?: number }) {
  if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4 || z1 - z0 < 1e-4) return;
  b.box(x0, z0, y0, x1, z1, y1, color, o);
}
// a straight member between two render-space points
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _X = new THREE.Vector3(1, 0, 0), _qq = new THREE.Quaternion(), _one = new THREE.Vector3(1, 1, 1), _mm = new THREE.Matrix4();
function beam(b: Batch, ax: number, ay: number, az: number, bx_: number, by: number, bz: number, t: number, color: THREE.ColorRepresentation, t2 = t) {
  _a.set(ax, ay, az); _b.set(bx_, by, bz); _d.subVectors(_b, _a);
  const len = _d.length(); if (len < 1e-4) return;
  _qq.setFromUnitVectors(_X, _d.multiplyScalar(1 / len));
  _mm.compose(_a.add(_b).multiplyScalar(0.5), _qq, _one);
  b.add(new THREE.BoxGeometry(len, t, t2), _mm, color);
}

interface Entry { x: number; y: number; nx: number; ny: number; len: number; z: number; levels: number; depth: number; stock: boolean; }
const dirOf = (nx: number, ny: number) => (nx > 0.5 ? 0 : ny > 0.5 ? 1 : nx < -0.5 ? 2 : 3);

function rnd(seed: number) { let a = seed | 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export interface StoreGfx {
  group: THREE.Group;
  update(w: World | null, time: number, dt: number): void;
  setShadows(on: boolean): void;
  mirrorHide: THREE.Object3D[];
  /** resolves when the texture sets and props for the current tier have arrived and been swapped in (or failed) */
  ready(): Promise<void>;
  dispose(): void;
  /** the banners round the walls say what tonight is; nothing: the usual ones */
  night(n: TX.Night | null): void;
  /** it is on its way out: the heavy part goes at once (geometry, the floor's paint), the rest with dispose() */
  thin(): void;
}

const STANDEE_GEO = new THREE.PlaneGeometry(1.1, 2.2);
const OCULUS = 8.2; // radius of the skylight drum over the Demo Court
const TRUSS = 1.7; // truss depth below the deck
/** a floor plan's move, as a matrix in render space */
const planMatrix = (c: Carry) => { const [x, y] = c(0, 0), [ax, ay] = c(1, 0), [bx, by] = c(0, 1); return new THREE.Matrix4().set(ax - x, 0, bx - x, x, 0, 1, 0, 0, ay - y, 0, by - y, y, 0, 0, 0, 1); };
const onPerimeter = (s: Solid) => s.x0 < 1.2 || s.y0 < 1.2 || s.x1 > STORE - 1.2 || s.y1 > STORE - 1.2;

/** the doorway headers: slabs over the partitions' openings, from HEADER.y0 to HEADER.y1 above the floor, `lip` proud of the wall */
export const HEADER = { y0: 3.0, y1: 4.8, lip: 0.08 };
/**
 * The doorway headers in plan (world x, z), for the floor's worked-out lamp reflections (FloorMirror.setHeaders):
 * storeOccluders leaves them out, so the floor tests a lamp's ray against each slab itself.
 */
export function storeHeaders(map: StoreMap): { x0: number; z0: number; x1: number; z1: number }[] {
  return map.doors.map(d => d.axis === 0
    ? { x0: d.x0 - HEADER.lip, z0: d.y0, x1: d.x1 + HEADER.lip, z1: d.y1 }
    : { x0: d.x0, z0: d.y0 - HEADER.lip, x1: d.x1, z1: d.y1 + HEADER.lip });
}
/**
 * What stands on the sales floor as the floor's worked-out lamp reflections see it (FloorMirror.setOccluders): each
 * fixture a box from the floor to the top of what buildStore puts on it, in world x, z. Loose things count at a
 * typical height: the overstock cartons on a gondola (up to 0.85 m over 60% of its top) as 0.45 m, the pallets in the
 * perimeter racking as 5.3 m, a cardboard standee (cut out, with gaps between) as 1.7 m. Things that hang (signs, the
 * doorway headers) are left out: a box from the floor would close the doorway under them (storeHeaders).
 */
export function storeOccluders(map: StoreMap): Occluder[] {
  const out: Occluder[] = [];
  const box = (x0: number, y0: number, x1: number, y1: number, top: number) => { if (x1 > x0 && y1 > y0) out.push({ x0, z0: y0, x1, z1: y1, top }); };
  for (const s of map.solids) {
    const t = s.top, cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2;
    switch (s.kind) {
      case 'outer': box(s.x0, s.y0, s.x1, s.y1, CEIL); break;
      case 'partition': box(s.x0 - 0.05, s.y0 - 0.05, s.x1 + 0.05, s.y1 + 0.05, 3.9); break;
      case 'gondola': case 'endcap': box(s.x0, s.y0, s.x1, s.y1, t + 0.45); break;
      case 'wallshelf': box(s.x0, s.y0, s.x1, s.y1, onPerimeter(s) ? 5.3 : t + 0.45); break;
      case 'tower':
        box(s.x0, s.y0, s.x1, s.y1, t); box(s.x0 + 0.25, s.y0 + 0.25, s.x1 - 0.25, s.y1 - 0.25, t + 0.5);
        box(cx - 0.3, cy - 0.3, cx + 0.3, cy + 0.3, CEIL);
        break;
      case 'house': box(s.x0, s.y0, s.x1, s.y1, t + 0.3); break; // the gable, on average
      case 'season':
        box(s.x0, s.y0, s.x1, s.y1, t); box(s.x0 + 1.1, s.y0 + 0.9, s.x1 - 1.1, s.y1 - 0.9, t + 0.35);
        box(s.x0 + 1.6, s.y0 + 1.15, s.x1 - 1.6, s.y1 - 1.15, t + 1.0);
        break;
      case 'table': box(s.x0, s.y0, s.x1, s.y1, t); box(s.x0 + 0.95, s.y0 + 0.95, s.x1 - 0.95, s.y1 - 0.95, t + 0.56); break;
      case 'softbin': box(cx - 0.89, cy - 0.89, cx + 0.89, cy + 0.89, t); break; // the square of the bin's area
      case 'boards': box(s.x0, s.y0, s.x1, s.y1, 3.06); break;
      case 'standee': box(s.x0, s.y0, s.x1, s.y1, 1.7); break;
      case 'rack': box(s.x0, s.y0, s.x1, s.y1, 1.0); break; // the corral's rails are open above the bed
      case 'kiosk': box(s.x0, s.y0, s.x1, s.y1, t + 0.2); break; // register and pole display
      case 'island': box(s.x0, s.y0, s.x1, s.y1, t + 0.15); break;
      default: box(s.x0, s.y0, s.x1, s.y1, t); // lowrack, counter, platform, pedestal, belt
    }
  }
  // a contestant alcove's mouth: the wall carries on over it (buildStore), and nothing in the alcove is a lamp
  for (const p of map.pads) {
    if (p.y0 < -0.5) box(p.x0, -1, p.x1, 0, CEIL);
    else if (p.y1 > STORE + 0.5) box(p.x0, STORE, p.x1, STORE + 1, CEIL);
    else if (p.x0 < -0.5) box(-1, p.y0, 0, p.y1, CEIL);
    else box(STORE, p.y0, STORE + 1, p.y1, CEIL);
  }
  return out;
}

export function buildStore(map: StoreMap, maxAniso: number, floorSize: number, mirror: FloorMirror | null): StoreGfx {
  const group = new THREE.Group();
  const fix = new Batch(1); // fixtures (cut-out when between camera and player); UVs in metres for the powder-coat detail
  const wall = new Batch(1); // painted steel structure (UVs in metres)
  const cmu = new Batch(1); // painted block: outer walls and partitions
  const fur = new Batch(1); // the plush landmark's fur
  const clad = new Batch(); // ribbed upper walls
  const dress = new Batch(); // plain cartons
  const glow = new Batch(); // emissive panels
  const peg = new Batch(); // pegboard back panels
  const decor = new Batch(); // printed packs: flat facings behind live stock, boxed dressing behind retaining bars
  const prop = new Batch(); // big toys and landmarks (smooth shaded)
  const lane = new Batch(); // numbered checkout lights
  const shaft = new Batch(); // light shafts under the skylights
  const topB = new Batch(); // printed topper cards on the gondola ends and over the endcaps
  const slotB = new Batch(); // slot columns down the shelving uprights' faces
  const steelB = new Batch(); // stainless steel (a metal, so not the painted fixtures' material): the checkouts' lip guards and scanner beds
  const signB = new Map<number, Batch>();
  const signFor = (d: number) => { let b = signB.get(d); if (!b) signB.set(d, b = new Batch()); return b; };
  const texPlanes: THREE.Mesh[] = [];
  // the banners round the walls, and what they say on a night with a name
  const murals: { i: number; mat: THREE.MeshStandardMaterial; own: THREE.Texture }[] = []; let nightT: THREE.Texture[] = [];
  const posterSpots: { x: number; y: number; nx: number; ny: number; w: number; top: number }[] = [];
  const topperSpots: { x: number; y: number; nx: number; ny: number; w: number; z: number }[] = [];
  const slotSeen = new Set<string>();
  const rackSpots: RackSpot[] = [];
  const ownExtra: { dispose(): void }[] = []; // upgrades made here (posters, printed decor), freed with the store
  const mA = new THREE.Matrix4(), mB = new THREE.Matrix4();
  const toys = new ToyBox(wall, CEIL, map.plan);
  // rooms keep their numbers; what is painted, hung and shown in them goes by the department that is in there tonight
  const plan = map.plan, standsIn = (d: number) => plan.indexOf(d as (typeof plan)[number]);
  /** a fixture drawn by its designed shape rather than by its box: as it stood in its own department's room */
  const asDesigned = (s: Solid, draw: (s: Solid) => void) => {
    const home = plan[s.dept]; if (home === s.dept) { draw(s); return; }
    const h = { ...s }; carryRect(carry(s.dept, home), h); h.axis = h.x1 - h.x0 >= h.y1 - h.y0 ? 0 : 1;
    placed(planMatrix(carry(home, s.dept)), () => draw(h));
  };
  /** a landmark turns with its wall and is never mirrored: how many quarter turns from its own room, and the turn */
  const turned = (d: number) => { const ring = [0, 0, 1, 3, 0, 1, 3, 2, 2]; return (ring[standsIn(d)] - ring[d] + 4) % 4; };
  const landmark = (d: number, draw: () => void) => { const k = turned(d); placed(k ? quarterTurns(k) : null, draw); };

  // powder-coated and painted steel is a dielectric: metalness 0 (the old 0.12 only greyed the colour)
  const fixMat = applyCutout(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0 }));
  const wallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0 });
  const cmuMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
  const furMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });
  const cladT = TX.claddingTex(); cladT.anisotropy = Math.min(8, maxAniso);
  const cladMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: cladT, roughness: 0.78, metalness: 0.08 });
  const kraft = makeKraft();
  const dressMat = applyCutout(new THREE.MeshStandardMaterial({ vertexColors: true, map: kraft, roughness: 0.82 }));
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false });
  const pegT = TX.pegTex(); pegT.anisotropy = Math.min(8, maxAniso);
  const pegMat = applyCutout(new THREE.MeshStandardMaterial({ vertexColors: true, map: pegT, roughness: 0.7 }));
  const decorT = TX.decorAtlas(); decorT.anisotropy = maxAniso;
  const decorMat = applyCutout(new THREE.MeshStandardMaterial({ vertexColors: true, map: decorT, roughness: 0.55 }));
  const propMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0 });
  const cell = (i: number): [number, number, number, number] => { const c = i % TX.DECOR_COLS, r = Math.floor(i / TX.DECOR_COLS), e = 0.004; return [c / TX.DECOR_COLS + e, 1 - (r + 1) / TX.DECOR_ROWS + e, (c + 1) / TX.DECOR_COLS - e, 1 - r / TX.DECOR_ROWS - e]; };
  const FLAT = cell(31);

  // ---------- floor ----------
  const ft = TX.floorTex(map, floorSize);
  ft.color.anisotropy = maxAniso; ft.rough.anisotropy = Math.min(4, maxAniso);
  const floorMat = new THREE.MeshStandardMaterial({ map: ft.color, roughnessMap: ft.rough, roughness: 1, metalness: 0, envMapIntensity: 0.5 });
  TX.floorJoints(floorMat);
  if (mirror) mirror.patch(floorMat);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), floorMat);
  floor.rotation.x = -Math.PI / 2; floor.position.set(42, 0, 42); floor.receiveShadow = true;
  floor.matrixAutoUpdate = false; floor.updateMatrix();
  group.add(floor);
  MT.setMaxAnisotropy(maxAniso);
  const owner = {}; // this store's swap jobs (dispose cancels them, and only them)
  const slots: MT.Slot[] = [];
  // polished concrete under the paint, with grime and scuffs: 1K on medium and high; ultra adds the 2K scan and the
  // carpet, VCT and rubber zones
  slots.push(MT.slot([floor], floorMat, lvl => (lvl >= 3 ? ['concrete', 'carpet', 'vct', 'rubber', 'wear'] : ['concrete', 'wear']),
    (lvl, s) => MT.floorDetail(floorMat, lvl, s, to => { copyPatches(floorMat, to); mirror?.follow(to); }), { owner }));

  // ---------- shell ----------
  const splitAt = (a: number, b: number) => { const cuts = [a]; for (const c of [0, D, 2 * D, STORE]) if (c > a + 0.01 && c < b - 0.01) cuts.push(c); cuts.push(b); return cuts; };
  for (const s of map.solids) {
    if (s.kind === 'outer') {
      bx(cmu, s.x0, s.y0, s.x1, s.y1, 0, 0.32, INK);
      bx(cmu, s.x0, s.y0, s.x1, s.y1, 0.32, 4.3, WALL_LO);
      bx(cmu, s.x0, s.y0, s.x1, s.y1, 4.3, 5.0, ROYAL_DK);
      bx(clad, s.x0, s.y0, s.x1, s.y1, 5.0, CEIL, WALL_HI, { uvScale: 0.5 });
    } else if (s.kind === 'partition') {
      bx(cmu, s.x0, s.y0, s.x1, s.y1, 0, 0.26, INK);
      bx(cmu, s.x0, s.y0, s.x1, s.y1, 0.26, 2.82, 0xcbd2dc);
      bx(cmu, s.x0 - 0.02, s.y0 - 0.02, s.x1 + 0.02, s.y1 + 0.02, 2.9, 3.8, ROYAL_DK);
      // a slim strip under the band takes the colour of the department each face looks into
      if (s.axis === 1) { // runs along y, faces ±x
        const xm = (s.x0 + s.x1) / 2, runs = splitAt(s.y0, s.y1);
        for (let i = 0; i + 1 < runs.length; i++) {
          const ym = (runs[i] + runs[i + 1]) / 2;
          bx(cmu, s.x0 - 0.03, runs[i], xm, runs[i + 1], 2.82, 2.9, deptColor(plan[deptAt(s.x0 - 1, ym)], 50));
          bx(cmu, xm, runs[i], s.x1 + 0.03, runs[i + 1], 2.82, 2.9, deptColor(plan[deptAt(s.x1 + 1, ym)], 50));
        }
      } else {
        const ym = (s.y0 + s.y1) / 2, runs = splitAt(s.x0, s.x1);
        for (let i = 0; i + 1 < runs.length; i++) {
          const xm = (runs[i] + runs[i + 1]) / 2;
          bx(cmu, runs[i], s.y0 - 0.03, runs[i + 1], ym, 2.82, 2.9, deptColor(plan[deptAt(xm, s.y0 - 1)], 50));
          bx(cmu, runs[i], ym, runs[i + 1], s.y1 + 0.03, 2.82, 2.9, deptColor(plan[deptAt(xm, s.y1 + 1)], 50));
        }
      }
      bx(cmu, s.x0 - 0.05, s.y0 - 0.05, s.x1 + 0.05, s.y1 + 0.05, 3.8, 3.9, STEEL);
    }
  }
  // the wall carries on above each contestant alcove
  for (const p of map.pads) {
    if (p.y0 < -0.5) bx(clad, p.x0, -1, p.x1, 0, 4.3, CEIL, WALL_HI, { uvScale: 0.5, bottom: true });
    else if (p.y1 > STORE + 0.5) bx(clad, p.x0, STORE, p.x1, STORE + 1, 4.3, CEIL, WALL_HI, { uvScale: 0.5, bottom: true });
    else if (p.x0 < -0.5) bx(clad, -1, p.y0, 0, p.y1, 4.3, CEIL, WALL_HI, { uvScale: 0.5, bottom: true });
    else bx(clad, STORE, p.y0, STORE + 1, p.y1, 4.3, CEIL, WALL_HI, { uvScale: 0.5, bottom: true });
  }

  // structural columns: on the partition lines and in the perimeter wall, never in walkable floor
  {
    const col = (x: number, y: number, z0: number, w = 0.56, c: THREE.ColorRepresentation = ROYAL) => {
      bx(wall, x - w / 2, y - w / 2, x + w / 2, y + w / 2, z0, CEIL - TRUSS + 0.1, c);
      bx(wall, x - w / 2 - 0.08, y - w / 2 - 0.08, x + w / 2 + 0.08, y + w / 2 + 0.08, CEIL - TRUSS - 0.12, CEIL - TRUSS + 0.1, STEEL_DK, { bottom: true });
    };
    for (const g of [D, 2 * D]) {
      for (const v of [14, 70]) { col(g, v, 3.9); col(v, g, 3.9); }
      for (const v of [D, 2 * D]) if (g <= v) { col(g, v, 3.9); if (g !== v) col(v, g, 3.9); }
      // perimeter, a hand's width proud of the wall
      col(g, -0.22, 0); col(g, STORE + 0.22, 0); col(-0.22, g, 0); col(STORE + 0.22, g, 0);
    }
    for (const [x, y] of [[-0.22, -0.22], [STORE + 0.22, -0.22], [-0.22, STORE + 0.22], [STORE + 0.22, STORE + 0.22]]) col(x, y, 0);
    // lighter wind posts between them on the upper wall
    for (const v of [7, 35, 49, 77]) for (const [x, y] of [[v, -0.1], [v, STORE + 0.1], [-0.1, v], [STORE + 0.1, v]]) col(x, y, 5.0, 0.26, STEEL);
  }

  // big-format banners on the upper walls: two a side, the rest of the cladding stays quiet
  {
    const batches = [0, 1, 2, 3, 4, 5].map(() => new Batch());
    const spots: [number, number][] = [[21, 11], [63, 11]];
    const mm = new THREE.Matrix4(), rot = new THREE.Matrix4();
    let n = 0;
    for (let side = 0; side < 4; side++) for (const [at, len] of spots) {
      const b = batches[(n * 5 + side * 2) % 6]; n++;
      const y = 8.3;
      const geo = new THREE.PlaneGeometry(len, len / 3);
      if (side === 0) mm.makeTranslation(at, y, 0.05);
      else if (side === 1) mm.makeTranslation(STORE - 0.05, y, at).multiply(rot.makeRotationY(-Math.PI / 2));
      else if (side === 2) mm.makeTranslation(STORE - at, y, STORE - 0.05).multiply(rot.makeRotationY(Math.PI));
      else mm.makeTranslation(0.05, y, STORE - at).multiply(rot.makeRotationY(Math.PI / 2));
      b.add(geo, mm, 0xffffff);
      // frame
      const hw = len / 2 + 0.14, hh = len / 6 + 0.14;
      if (side === 0) bx(wall, at - hw, 0, at + hw, 0.04, y - hh, y + hh, STEEL_DK);
      else if (side === 1) bx(wall, STORE - 0.04, at - hw, STORE, at + hw, y - hh, y + hh, STEEL_DK);
      else if (side === 2) bx(wall, STORE - at - hw, STORE - 0.04, STORE - at + hw, STORE, y - hh, y + hh, STEEL_DK);
      else bx(wall, 0, STORE - at - hw, 0.04, STORE - at + hw, y - hh, y + hh, STEEL_DK);
    }
    batches.forEach((b, i) => {
      if (b.empty) return;
      const t = TX.muralTex(i); t.anisotropy = maxAniso;
      const mat = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.18, roughness: 0.8 }), m = b.mesh(mat, false);
      texPlanes.push(m); murals.push({ i, mat, own: t });
    });
  }
  // department supergraphics on bare partition faces, tone on tone
  {
    const batches = new Map<number, Batch>();
    const forDept = (d: number) => { let b = batches.get(d); if (!b) { b = new Batch(); batches.set(d, b); } return b; };
    const mm = new THREE.Matrix4(), rot = new THREE.Matrix4();
    const blocked = (x: number, y: number) => {
      for (const o of map.solids) { if (o.kind === 'partition' || o.kind === 'outer' || o.kind === 'boards' || o.base > 0.5) continue; if (x > o.x0 - 1.3 && x < o.x1 + 1.3 && y > o.y0 - 1.3 && y < o.y1 + 1.3) return true; }
      for (const d of map.doors) if (x > d.x0 - 2.4 && x < d.x1 + 2.4 && y > d.y0 - 2.4 && y < d.y1 + 2.4) return true;
      return false;
    };
    for (const s of map.solids) {
      if (s.kind !== 'partition') continue;
      const alongY = s.axis === 1, a0 = alongY ? s.y0 : s.x0, a1 = alongY ? s.y1 : s.x1;
      for (let a = a0 + 2.6; a <= a1 - 2.6; a += 5.2) for (const f of [-1, 1]) {
        const off = f < 0 ? (alongY ? s.x0 : s.y0) - 0.012 : (alongY ? s.x1 : s.y1) + 0.012;
        const x = alongY ? off : a, y = alongY ? a : off;
        const px = alongY ? off + f * 0.7 : a, py = alongY ? a : off + f * 0.7;
        if (px < 0.5 || py < 0.5 || px > STORE - 0.5 || py > STORE - 0.5 || blocked(px, py)) continue;
        mm.makeTranslation(x, 1.52, y).multiply(rot.makeRotationY(alongY ? (f > 0 ? Math.PI / 2 : -Math.PI / 2) : (f > 0 ? 0 : Math.PI)));
        forDept(plan[deptAt(px, py)]).add(new THREE.PlaneGeometry(2.1, 2.1), mm, 0xffffff);
      }
    }
    for (const [d, b] of batches) {
      const m = b.mesh(new THREE.MeshStandardMaterial({ map: TX.superTex(d), transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }), false);
      m.receiveShadow = true; texPlanes.push(m);
    }
  }

  // ---------- roof: corrugated deck, trusses, skylights, high-bay lamps ----------
  const overOculus = (x: number, y: number, r = OCULUS + 0.5) => Math.abs(x - 42) < r && Math.abs(y - 42) < r;
  let shaftMesh: THREE.Mesh | null = null;
  const roofB = new Batch(1);
  let deckMesh: THREE.Mesh | null = null;
  {
    const wall = roofB; // roof steel is its own mesh so the floor mirror can skip it
    const shape = new THREE.Shape();
    shape.moveTo(-52, -52); shape.lineTo(52, -52); shape.lineTo(52, 52); shape.lineTo(-52, 52); shape.closePath();
    const hole = new THREE.Path(); hole.absarc(0, 0, OCULUS, 0, Math.PI * 2, true); shape.holes.push(hole);
    const dt = TX.deckTex(); dt.repeat.set(0.5, 0.5);
    const deck = new THREE.Mesh(new THREE.ShapeGeometry(shape, 48), new THREE.MeshStandardMaterial({ color: 0x66717f, map: dt, roughness: 0.85, metalness: 0.1 }));
    deck.rotation.x = Math.PI / 2; deck.position.set(42, CEIL, 42); deck.matrixAutoUpdate = false; deck.updateMatrix();
    deckMesh = deck;
    group.add(deck);
    // skylight drum over the court: a lit well with a glazed top
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(OCULUS, OCULUS, 2.8, 48, 1, true), new THREE.MeshStandardMaterial({ color: 0xc9d3df, emissive: 0x8fa6c6, emissiveIntensity: 0.55, roughness: 0.9, side: THREE.BackSide }));
    drum.position.set(42, CEIL + 1.4, 42); drum.matrixAutoUpdate = false; drum.updateMatrix(); group.add(drum);
    const sky = new THREE.Color(1.22, 1.4, 1.68);
    glow.add(new THREE.CircleGeometry(OCULUS, 48).rotateX(Math.PI / 2), mA.makeTranslation(42, CEIL + 2.8, 42), sky);
    for (let k = 0; k < 8; k++) { const a = k * Math.PI / 8; beam(wall, 42 - Math.cos(a) * OCULUS, CEIL + 2.6, 42 - Math.sin(a) * OCULUS, 42 + Math.cos(a) * OCULUS, CEIL + 2.6, 42 + Math.sin(a) * OCULUS, 0.14, STEEL_DK, 0.1); }
    wall.add(new THREE.TorusGeometry(OCULUS, 0.16, 8, 48).rotateX(Math.PI / 2), mA.makeTranslation(42, CEIL - 0.05, 42), STEEL);
    wall.add(new THREE.TorusGeometry(3.2, 0.07, 6, 32).rotateX(Math.PI / 2), mA.makeTranslation(42, CEIL + 2.6, 42), STEEL_DK);

    // trusses: top and bottom chords with a zig-zag web; main lines every 14 m, girders on the column lines
    const yT = CEIL - 0.22, yB = CEIL - TRUSS, PAN = 3.5;
    const truss = (alongX: boolean, at: number, heavy: boolean) => {
      const t = heavy ? 0.2 : 0.15, c = heavy ? STEEL : 0x7a8696;
      let k = 0;
      for (let v = -1; v < STORE + 1 - 0.01; v += PAN, k++) {
        const v1 = Math.min(STORE + 1, v + PAN), mid = (v + v1) / 2;
        if (overOculus(alongX ? mid : at, alongX ? at : mid)) continue;
        const P = (u: number, h: number): [number, number, number] => (alongX ? [u, h, at] : [at, h, u]);
        beam(wall, ...P(v, yT), ...P(v1, yT), t, c); beam(wall, ...P(v, yB), ...P(v1, yB), t, c);
        beam(wall, ...P(v, yB), ...P(v, yT), t * 0.7, c);
        if (k % 2) beam(wall, ...P(v, yT), ...P(v1, yB), t * 0.6, c); else beam(wall, ...P(v, yB), ...P(v1, yT), t * 0.6, c);
      }
    };
    for (let v = 0; v <= STORE; v += 14) truss(true, v, v % 28 === 0);
    for (const v of [0, D, 2 * D, STORE]) truss(false, v, true);
    // purlins under the deck
    for (let v = 3.5; v < STORE; v += 3.5) {
      if (v % 14 === 0) continue;
      if (Math.abs(v - 42) < OCULUS + 0.6) { bx(wall, v - 0.06, -1, v + 0.06, 42 - OCULUS - 0.5, CEIL - 0.3, CEIL - 0.06, 0x7a8696, { bottom: true }); bx(wall, v - 0.06, 42 + OCULUS + 0.5, v + 0.06, STORE + 1, CEIL - 0.3, CEIL - 0.06, 0x7a8696, { bottom: true }); }
      else bx(wall, v - 0.06, -1, v + 0.06, STORE + 1, CEIL - 0.3, CEIL - 0.06, 0x7a8696, { bottom: true });
    }
    // air ducts
    for (const y of [24.5, 59.5]) wall.add(new THREE.CylinderGeometry(0.55, 0.55, STORE + 2, 14, 1, true).rotateZ(Math.PI / 2), mA.makeTranslation(42, CEIL - TRUSS - 0.75, y), 0x9aa5b2);

    // skylights between the trusses
    const sunX = 1.6; // how far a shaft leans by the time it reaches the floor
    let sk = 0;
    for (let y = 7; y < STORE; y += 14) for (let x = 7; x < STORE; x += 14, sk++) {
      if (overOculus(x, y, OCULUS + 4)) continue;
      glow.box(x - 2.6, CEIL - 0.06, y - 1.25, x + 2.6, CEIL - 0.02, y + 1.25, sky, { bottom: true, shade: 1 });
      bx(wall, x - 2.75, y - 1.4, x - 2.6, y + 1.4, CEIL - 0.34, CEIL - 0.04, STEEL_DK, { bottom: true }); bx(wall, x + 2.6, y - 1.4, x + 2.75, y + 1.4, CEIL - 0.34, CEIL - 0.04, STEEL_DK, { bottom: true });
      bx(wall, x - 2.75, y - 1.4, x + 2.75, y - 1.25, CEIL - 0.34, CEIL - 0.04, STEEL_DK, { bottom: true }); bx(wall, x - 2.75, y + 1.25, x + 2.75, y + 1.4, CEIL - 0.34, CEIL - 0.04, STEEL_DK, { bottom: true });
      bx(wall, x - 0.04, y - 1.25, x + 0.04, y + 1.25, CEIL - 0.2, CEIL - 0.08, STEEL_DK, { bottom: true });
      if (sk % 3 === 0) {
        const c = new THREE.Color(0.075, 0.085, 0.1);
        shaft.plane([x - 2.6 + sunX, 0.2, y], [x + 2.6 + sunX, 0.2, y], [x + 2.6, CEIL - 0.1, y], [x - 2.6, CEIL - 0.1, y], c);
        shaft.plane([x + sunX, 0.2, y - 1.25], [x + sunX, 0.2, y + 1.25], [x, CEIL - 0.1, y + 1.25], [x, CEIL - 0.1, y - 1.25], c);
      }
    }
    shaft.add(new THREE.CylinderGeometry(OCULUS - 0.4, OCULUS + 2.4, CEIL - 0.3, 40, 1, true), mA.makeTranslation(42, (CEIL + 0.3) / 2, 42), new THREE.Color(0.06, 0.068, 0.08));
    shaftMesh = shaft.mesh(new THREE.MeshBasicMaterial({ vertexColors: true, map: TX.shaftTex(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false, toneMapped: false, side: THREE.DoubleSide }), false);
    shaftMesh.receiveShadow = false; shaftMesh.renderOrder = 4;

    // high-bay lamps on drop rods
    const lit = new THREE.Color(1.75, 1.66, 1.48), LZ = 9.3;
    for (let y = 3.5; y < STORE; y += 7) for (let x = 7; x < STORE; x += 14) {
      if (overOculus(x, y, OCULUS + 1)) continue;
      glow.box(x - 1.7, LZ - 0.03, y - 0.16, x + 1.7, LZ, y + 0.16, lit, { bottom: true, shade: 1 });
      bx(wall, x - 1.8, y - 0.24, x + 1.8, y + 0.24, LZ, LZ + 0.14, 0x59626f);
      for (const o of [-1.3, 1.3]) bx(wall, x + o - 0.015, y - 0.015, x + o + 0.015, y + 0.015, LZ + 0.14, CEIL - TRUSS, 0x7f8a98);
    }
    // contestant alcoves: bay plates, and a light bar over each rack whose downward diffuser lights the alcove
    map.spawns.forEach((sp, i) => {
      const fx = Math.cos(sp.yaw), fy = Math.sin(sp.yaw);
      const px = sp.rackX - fx * 0.33, py = sp.rackY - fy * 0.33; // just proud of the back wall
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), new THREE.MeshStandardMaterial({ map: TX.numberTex(i + 1, 48, 100, 50), roughness: 0.6 }));
      m.position.set(px, 2.5, py); m.rotation.y = Math.atan2(fx, fy); m.matrixAutoUpdate = false; m.updateMatrix();
      texPlanes.push(m);
    });
    const bars = alcoveBars(map.spawns);
    for (const b of bars) glow.box(b.x0, b.y, b.z0, b.x1, b.y + 0.12, b.z1, new THREE.Color(1.9, 1.7, 1.1), { bottom: true, shade: 1 });
    setFixtureBars(bars); // and the fixture field is baked
  }

  // ---------- fixtures ----------
  const entries = new Map<number, Entry[]>();
  const push = (solid: number, e: Entry) => { let l = entries.get(solid); if (!l) entries.set(solid, l = []); l.push(e); };
  for (const b of map.bays) push(b.solid, { x: b.x, y: b.y, nx: b.nx, ny: b.ny, len: b.len, z: b.z, levels: b.levels, depth: b.depth, stock: true });
  for (const d of map.dress) push(d.solid, { x: d.x, y: d.y, nx: d.nx, ny: d.ny, len: d.len, z: d.z, levels: d.levels, depth: d.depth, stock: false });

  // a point on a shelf face: t along the face (positive = left as seen from the aisle), d into the fixture, z up → render space
  const onFace = (e: Entry, t: number, d: number, z: number): [number, number, number] => [e.x - e.ny * t - e.nx * d, z, e.y + e.nx * t - e.ny * d];
  const packHue = (i: number) => [208, 356, 48, 142, 28, 268, 322, 190, 18, 96, 232, 4][(i * 5 + 3) % 12];
  // a printed face on the back panel (flat) or a boxed pack standing on the shelf
  function pack(e: Entry, t0: number, w: number, z: number, h: number, inset: number, depth: number, ci: number, tint: number) {
    const col = new THREE.Color(tint, tint, tint), uv = cell(ci);
    decor.plane(onFace(e, t0 + w, inset, z), onFace(e, t0, inset, z), onFace(e, t0, inset, z + h), onFace(e, t0 + w, inset, z + h), col, uv);
    if (depth <= 0) return;
    const side = hslc(packHue(ci), 62, 30).multiplyScalar(tint), top = hslc(packHue(ci), 66, 40).multiplyScalar(tint);
    decor.plane(onFace(e, t0 + w, inset, z + h), onFace(e, t0, inset, z + h), onFace(e, t0, inset + depth, z + h), onFace(e, t0 + w, inset + depth, z + h), top, FLAT);
    decor.plane(onFace(e, t0 + w, inset + depth, z), onFace(e, t0 + w, inset, z), onFace(e, t0 + w, inset, z + h), onFace(e, t0 + w, inset + depth, z + h), side, FLAT);
    decor.plane(onFace(e, t0, inset, z), onFace(e, t0, inset + depth, z), onFace(e, t0, inset + depth, z + h), onFace(e, t0, inset, z + h), side, FLAT);
  }

  function shelving(s: Solid, o: { body?: THREE.ColorRepresentation; header?: THREE.ColorRepresentation; headerH?: number; overstock?: boolean } = {}) {
    const list = (entries.get(s.id) ?? []).filter(e => (e.nx || e.ny) && e.z < s.top - 0.05);
    const depth = [0, 0, 0, 0];
    let zMin = 9, zTop = 0;
    for (const e of list) { const d = dirOf(e.nx, e.ny); depth[d] = Math.max(depth[d], e.depth + 0.03); zMin = Math.min(zMin, e.z); zTop = Math.max(zTop, e.z + (e.levels - 1) * 0.78); }
    if (!list.length) { bx(fix, s.x0, s.y0, s.x1, s.y1, s.base, s.top, o.body ?? PANEL); return; }
    let cx0 = s.x0 + depth[2], cx1 = s.x1 - depth[0], cy0 = s.y0 + depth[3], cy1 = s.y1 - depth[1];
    if (cx1 - cx0 < 0.06) { const m = (cx0 + cx1) / 2; cx0 = m - 0.03; cx1 = m + 0.03; }
    if (cy1 - cy0 < 0.06) { const m = (cy0 + cy1) / 2; cy0 = m - 0.03; cy1 = m + 0.03; }
    const head = s.top - zTop;
    const openTop = head < 0.8 && head > 0.1; // tall stock stands proud of a low fixture
    const capTop = head <= 0.1 ? zTop : s.top;
    // toe-kick plinth and core
    bx(fix, s.x0 + 0.03, s.y0 + 0.03, s.x1 - 0.03, s.y1 - 0.03, 0, zMin - 0.025, INK);
    bx(fix, cx0, cy0, cx1, cy1, zMin - 0.025, capTop - (openTop ? 0 : 0.06), o.body ?? PANEL);
    // cap + header beam
    if (!openTop && head > 0.1) {
      bx(fix, s.x0, s.y0, s.x1, s.y1, capTop - 0.06, capTop, STEEL_LT, { bottom: true });
      if (o.header !== undefined) { const hh = o.headerH ?? 0.2; bx(fix, s.x0 - 0.025, s.y0 - 0.025, s.x1 + 0.025, s.y1 + 0.025, capTop - hh, capTop + 0.02, o.header, { bottom: true }); }
    } else if (openTop && o.header !== undefined) bx(fix, cx0 - 0.02, cy0 - 0.02, cx1 + 0.02, cy1 + 0.02, capTop - 0.16, capTop + 0.02, o.header);
    // a printed topper card stands on the header band over each end of a gondola, and over an endcap's shelves
    if ((s.kind === 'gondola' || s.kind === 'endcap') && !openTop && head > 0.1 && o.header !== undefined) {
      for (let d = 0; d < 4; d++) {
        if (s.kind === 'endcap' ? !depth[d] : s.axis === 0 ? d % 2 : !(d % 2)) continue;
        const nx = d === 0 ? 1 : d === 2 ? -1 : 0, ny = d === 1 ? 1 : d === 3 ? -1 : 0, fw = nx ? s.y1 - s.y0 : s.x1 - s.x0;
        if (fw < 0.9) continue;
        topperSpots.push({ x: nx > 0 ? s.x1 : nx < 0 ? s.x0 : (s.x0 + s.x1) / 2, y: ny > 0 ? s.y1 : ny < 0 ? s.y0 : (s.y0 + s.y1) / 2, nx, ny, w: Math.min(1.12, fw - 0.12), z: capTop + 0.02 });
      }
    }
    // end panels on faces without shelves (gondola and endcap ends also take sponsor posters). Each stands EP proud
    // of the fixture's end and ES past its sides: the core, the shelf boards and the end uprights all stop at the
    // fixture's end, and a panel flush with them z-fought them in bands that crawled as the camera moved.
    const upTop = openTop ? zTop + 0.42 : capTop - 0.06, EP = 0.005, ES = 0.003, PO = EP + 0.006;
    if (s.kind === 'gondola' || s.kind === 'endcap') {
      const cxm = (s.x0 + s.x1) / 2, cym = (s.y0 + s.y1) / 2;
      if (!depth[0] && (depth[1] || depth[3])) posterSpots.push({ x: s.x1 + PO, y: cym, nx: 1, ny: 0, w: s.y1 - s.y0, top: upTop });
      if (!depth[2] && (depth[1] || depth[3])) posterSpots.push({ x: s.x0 - PO, y: cym, nx: -1, ny: 0, w: s.y1 - s.y0, top: upTop });
      if (!depth[1] && (depth[0] || depth[2])) posterSpots.push({ x: cxm, y: s.y1 + PO, nx: 0, ny: 1, w: s.x1 - s.x0, top: upTop });
      if (!depth[3] && (depth[0] || depth[2])) posterSpots.push({ x: cxm, y: s.y0 - PO, nx: 0, ny: -1, w: s.x1 - s.x0, top: upTop });
    }
    if (!depth[0] && (depth[1] || depth[3])) bx(fix, s.x1 - 0.04, s.y0 - ES, s.x1 + EP, s.y1 + ES, 0, upTop, STEEL);
    if (!depth[2] && (depth[1] || depth[3])) bx(fix, s.x0 - EP, s.y0 - ES, s.x0 + 0.04, s.y1 + ES, 0, upTop, STEEL);
    if (!depth[1] && (depth[0] || depth[2])) bx(fix, s.x0 - ES, s.y1 - 0.04, s.x1 + ES, s.y1 + EP, 0, upTop, STEEL);
    if (!depth[3] && (depth[0] || depth[2])) bx(fix, s.x0 - ES, s.y0 - EP, s.x1 + ES, s.y0 + 0.04, 0, upTop, STEEL);
    for (const e of list) {
      const tx = -e.ny, ty = e.nx, h = e.len / 2;
      const ax = e.x - tx * h, ay = e.y - ty * h, bxx = e.x + tx * h, byy = e.y + ty * h; // face segment ends
      const ix = -e.nx * e.depth, iy = -e.ny * e.depth; // inward
      const x0 = Math.min(ax, bxx, ax + ix, bxx + ix), x1 = Math.max(ax, bxx, ax + ix, bxx + ix);
      const y0 = Math.min(ay, byy, ay + iy, byy + iy), y1 = Math.max(ay, byy, ay + iy, byy + iy);
      const r = rnd(Math.round(e.x * 131 + e.y * 977 + e.nx * 7 + e.ny * 13));
      for (let L = 0; L < e.levels; L++) {
        const z = e.z + L * 0.78;
        bx(fix, x0, y0, x1, y1, z - 0.03, z, STEEL_LT, { bottom: L > 0 });
        // price strip on the front lip: yellow marks live stock, grey marks dressing
        const rx0 = Math.min(ax, bxx) + e.nx * 0.012 - Math.abs(e.nx) * 0.012, rx1 = Math.max(ax, bxx) + e.nx * 0.012 + Math.abs(e.nx) * 0.012;
        const ry0 = Math.min(ay, byy) + e.ny * 0.012 - Math.abs(e.ny) * 0.012, ry1 = Math.max(ay, byy) + e.ny * 0.012 + Math.abs(e.ny) * 0.012;
        bx(fix, rx0, ry0, rx1, ry1, z - 0.06, z + 0.004, e.stock ? YELLOW : RAIL_OFF, { bottom: true });
        const room = Math.min(0.78, upTop - z) - 0.05;
        if (room < 0.3) continue;
        if (e.stock) {
          // faded printed facings on the back panel: the shelf never looks bare, nothing printed looks takeable
          const rows = room > 0.62 ? 2 : 1, rh = (room - 0.05) / rows;
          for (let q = 0; q < rows; q++) {
            let t = -h + 0.05;
            while (t < h - 0.2) {
              const w = Math.min(h - 0.04 - t, 0.25 + r() * 0.11);
              if (w < 0.18) break;
              const ci = (r() * 30) | 0, run = 1 + ((r() * 2.4) | 0);
              for (let k = 0; k < run && t + w <= h - 0.03; k++) { pack(e, t, w - 0.014, z + 0.02 + q * rh, rh - 0.02, e.depth + 0.018, 0, ci, 0.46); t += w; }
            }
          }
        } else {
          // boxed dressing, set back behind a retaining bar and a shade darker than live stock
          let t = -h + 0.06;
          const bz = z + Math.min(0.2, room * 0.4);
          const fa = onFace(e, -h, 0.035, bz), fb = onFace(e, h, 0.035, bz);
          bx(fix, Math.min(fa[0], fb[0]) - 0.008, Math.min(fa[2], fb[2]) - 0.008, Math.max(fa[0], fb[0]) + 0.008, Math.max(fa[2], fb[2]) + 0.008, bz - 0.012, bz + 0.012, STEEL, { bottom: true });
          while (t < h - 0.25) {
            const ci = (r() * 30) | 0, run = 1 + ((r() * 3) | 0);
            const w = 0.26 + r() * 0.2, hh = Math.min(room - 0.03, w * (0.9 + r() * 0.5)), dd = Math.min(e.depth - 0.14, 0.2 + r() * 0.12);
            if (r() < 0.07) { t += w * 0.8; continue; }
            // some runs are the toy itself, out of its box
            if (r() < 0.3) {
              const kind = toys.next(plan[s.dept]), k = Math.min(1, toys.fit(kind, 0.5, e.depth - 0.15, room - 0.06)), tw = toy(kind, 0).w * k + 0.05;
              const yaw = Math.atan2(e.nx, e.ny);
              for (let q = 0; q < Math.min(run, 3) && t + tw < h - 0.03; q++) { const p = onFace(e, t + tw / 2, 0.07 + (e.depth - 0.1) / 2, z); toys.put('loose', kind, p[0], p[1], p[2], yaw + (r() - 0.5) * 0.5, k, 0.84); t += tw; }
              if (t + 0.3 > h) break;
              continue;
            }
            for (let k = 0; k < run && t + w < h - 0.03; k++) { pack(e, t, w - 0.012, z, hh, 0.09 + r() * 0.012, dd, ci, 0.8); t += w; }
            if (t + 0.3 > h) break;
          }
        }
      }
      // pegboard back panel
      {
        const d = e.depth + 0.024, z0 = e.z, z1 = upTop, k = 1 / 0.32;
        peg.plane(onFace(e, h, d, z0), onFace(e, -h, d, z0), onFace(e, -h, d, z1), onFace(e, h, d, z1), 0xe9edf2, [0, z0 * k, e.len * k, z1 * k]);
      }
      // uprights at both ends of the segment
      for (const [ex, ey] of [[ax, ay], [bxx, byy]]) {
        const ux0 = Math.min(ex, ex + ix) - Math.abs(tx) * 0.02, ux1 = Math.max(ex, ex + ix) + Math.abs(tx) * 0.02;
        const uy0 = Math.min(ey, ey + iy) - Math.abs(ty) * 0.02, uy1 = Math.max(ey, ey + iy) + Math.abs(ty) * 0.02;
        bx(fix, Math.max(ux0, s.x0), Math.max(uy0, s.y0), Math.min(ux1, s.x1), Math.min(uy1, s.y1), e.z - 0.03, upTop, STEEL);
        // the column of slots the shelf brackets hook into, once where two segments share an upright
        const key = `${Math.round(ex * 100)},${Math.round(ey * 100)},${e.nx},${e.ny}`;
        if (slotSeen.has(key)) continue;
        slotSeen.add(key);
        const sx = ex + e.nx * 0.0015, sy = ey + e.ny * 0.0015, rx = e.ny * 0.013, rz = -e.nx * 0.013, z0 = e.z + 0.02, z1 = upTop - 0.03;
        if (z1 - z0 > 0.2) slotB.plane([sx - rx, z0, sy - rz], [sx + rx, z0, sy + rz], [sx + rx, z1, sy + rz], [sx - rx, z1, sy - rz], 0xffffff, [0, z0 / 0.05, 1, z1 / 0.05]);
      }
    }
    if (o.overstock && !openTop) overstock(s.x0 + 0.08, s.y0 + 0.08, s.x1 - 0.08, s.y1 - 0.08, capTop + 0.02, 0.85, 0.72, s.id, plan[s.dept]);
  }
  function bigPack(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, ci: number) {
    const uv = cell(ci), W = 0xf2f2f2, S = 0xd9d9d9, top = hslc(packHue(ci), 66, 42);
    decor.plane([x0, z0, y1], [x1, z0, y1], [x1, z1, y1], [x0, z1, y1], W, uv); decor.plane([x1, z0, y0], [x0, z0, y0], [x0, z1, y0], [x1, z1, y0], W, uv);
    decor.plane([x1, z0, y1], [x1, z0, y0], [x1, z1, y0], [x1, z1, y1], S, uv); decor.plane([x0, z0, y0], [x0, z0, y1], [x0, z1, y1], [x0, z1, y0], S, uv);
    decor.plane([x0, z1, y1], [x1, z1, y1], [x1, z1, y0], [x0, z1, y0], top, FLAT);
  }
  // shipping cartons live up top only: overstock above the selling height
  // (and most of what is up there is what the place sells: toys on show and big printed packs, among the plain cartons)
  function overstock(x0: number, y0: number, x1: number, y1: number, z: number, maxH: number, fill: number, seed: number, dept: number, toward = 0) {
    const r = rnd(seed * 7919 + 17);
    const alongX = x1 - x0 >= y1 - y0, len = alongX ? x1 - x0 : y1 - y0, dep = alongX ? y1 - y0 : x1 - x0;
    const tones = [0xc9a26f, 0xbd9460, 0xd3b184, 0xc4a070, 0xcfc7b6];
    let t = 0;
    while (t < len - 0.3) {
      const w = Math.min(len - t, 0.42 + r() * 0.5);
      if (w < 0.3) break;
      if (r() > fill) { t += w; continue; }
      const d = Math.min(dep, 0.4 + r() * 0.4), off = (dep - d) * r();
      const what = r();
      if (what < (toward ? 0.34 : 0.5)) {
        // a display model facing out: into the store from the racking, to either side from the top of an aisle
        const kind = toys.next(dept), wide = Math.min(len - t, Math.max(w, 0.62)), k = Math.min(1.05, toys.fit(kind, wide, dep, maxH)), side = toward || (r() < 0.5 ? -1 : 1);
        const u = t + wide / 2, v = dep / 2;
        toys.put('top', kind, alongX ? x0 + u : x0 + v, z, alongX ? y0 + v : y0 + u, (alongX ? (side > 0 ? 0 : Math.PI) : side * Math.PI / 2) + (r() - 0.5) * 0.4, k);
        t += wide; continue;
      }
      if (what < (toward ? 0.72 : 0.85)) {
        // an outer the size of a crate, printed like what is in it
        const hgt = Math.min(maxH, w * (0.8 + r() * 0.3)), ci = (r() * 30) | 0;
        if (alongX) bigPack(x0 + t, y0 + off, x0 + t + w - 0.03, y0 + off + d, z, z + hgt, ci); else bigPack(x0 + off, y0 + t, x0 + off + d, y0 + t + w - 0.03, z, z + hgt, ci);
        t += w; continue;
      }
      let zz = z;
      const stack = r() < 0.4 ? 2 : 1;
      for (let k = 0; k < stack; k++) {
        const hgt = Math.min(maxH - (zz - z), 0.26 + r() * 0.3);
        if (hgt < 0.16) break;
        const sh = k ? 0.04 : 0;
        if (alongX) dress.box(x0 + t + sh, zz, y0 + off + sh, x0 + t + w - 0.03 - sh, zz + hgt, y0 + off + d - sh, tones[(r() * tones.length) | 0], { shade: 0.9 });
        else dress.box(x0 + off + sh, zz, y0 + t + sh, x0 + off + d - sh, zz + hgt, y0 + t + w - 0.03 - sh, tones[(r() * tones.length) | 0], { shade: 0.9 });
        zz += hgt;
      }
      t += w;
    }
  }
  // pallet racking on the upper perimeter wall, above the selling shelves
  function racking(s: Solid) {
    const onX = s.x1 - s.x0 >= s.y1 - s.y0; // runs along x (north / south wall)
    const a0 = onX ? s.x0 : s.y0, a1 = onX ? s.x1 : s.y1;
    const lo = onX ? s.y0 : s.x0, hi = onX ? s.y1 : s.x1;
    const B = (u0: number, u1: number, z0: number, z1: number, c: number, v0 = lo, v1 = hi, o?: { bottom?: boolean }) => (onX ? bx(fix, u0, v0, u1, v1, z0, z1, c, o) : bx(fix, v0, u0, v1, u1, z0, z1, c, o));
    const n = Math.max(1, Math.round((a1 - a0) / 2.7)), step = (a1 - a0) / n;
    const Z2 = 3.72, TOP = 5.0;
    for (let i = 0; i <= n; i++) {
      const u = a0 + i * step;
      B(u - 0.05, u + 0.05, s.top, TOP, ROYAL, lo, lo + 0.09); B(u - 0.05, u + 0.05, s.top, TOP, ROYAL, hi - 0.09, hi);
      beamBrace(u, s.top + 0.25, Z2 - 0.2); beamBrace(u, Z2 + 0.2, TOP - 0.1);
    }
    function beamBrace(u: number, z0: number, z1: number) { if (onX) beam(fix, u, z0, lo + 0.05, u, z1, hi - 0.05, 0.03, ROYAL_DK); else beam(fix, lo + 0.05, z0, u, hi - 0.05, z1, u, 0.03, ROYAL_DK); }
    for (let i = 0; i < n; i++) {
      const u0 = a0 + i * step, u1 = u0 + step, um = (u0 + u1) / 2;
      const skip = (onX ? Math.abs(um - 42) < 3.6 : Math.abs(um - 42) < 3.6) && (onX ? (s.y0 < 1 || s.y1 > STORE - 1) : (s.x0 < 1 || s.x1 > STORE - 1));
      // load beams, front and back
      for (const z of [Z2]) { B(u0, u1, z - 0.12, z, YELLOW, lo, lo + 0.05, { bottom: true }); B(u0, u1, z - 0.12, z, YELLOW, hi - 0.05, hi, { bottom: true }); }
      if (skip) continue;
      const r = rnd(s.id * 131 + i * 17 + 5);
      for (const z of [s.top + 0.02, Z2]) {
        for (let k = 0; k < 2; k++) {
          if (r() < 0.22) {
            // an empty bay: props.ts may park crates, a hand truck or a ladder here (out of reach above the shelf)
            const cc = u0 + step * (0.27 + k * 0.46), inX = onX ? 0 : (s.x0 < 1 ? 1 : -1), inY = onX ? (s.y0 < 1 ? 1 : -1) : 0;
            rackSpots.push({ x: onX ? cc : (lo + hi) / 2, y: onX ? (lo + hi) / 2 : cc, z, w: Math.min(1.15, step / 2 - 0.12), d: hi - lo - 0.08, h: (z > 3 ? TOP + 0.5 : Z2 - 0.14) - z, nx: inX, ny: inY });
            continue;
          }
          const pw = Math.min(1.15, step / 2 - 0.12), c = u0 + step * (0.27 + k * 0.46);
          const p0 = c - pw / 2, p1 = c + pw / 2, v0 = lo + 0.03, v1 = hi - 0.03;
          // pallet: deck boards on three bearers
          const PB = (u0: number, u1: number, z0: number, z1: number, col: number) => (onX ? dress.box(u0, z0, v0, u1, z1, v1, col, { bottom: true, shade: 0.9 }) : dress.box(v0, z0, u0, v1, z1, u1, col, { bottom: true, shade: 0.9 }));
          PB(p0, p1, z + 0.1, z + 0.14, WOOD);
          for (const q of [p0, p1 - 0.1]) PB(q, q + 0.1, z, z + 0.1, 0x9a784c);
          const maxH = (z > 3 ? TOP + 0.55 : Z2 - 0.14) - (z + 0.14);
          if (onX) overstock(p0 + 0.03, v0 + 0.03, p1 - 0.03, v1 - 0.03, z + 0.14, maxH, 0.95, s.id * 31 + i * 7 + k + (z > 3 ? 100 : 0), plan[s.dept], s.y0 < 1 ? 1 : -1);
          else overstock(v0 + 0.03, p0 + 0.03, v1 - 0.03, p1 - 0.03, z + 0.14, maxH, 0.95, s.id * 31 + i * 7 + k + (z > 3 ? 100 : 0), plan[s.dept], s.x0 < 1 ? 1 : -1);
        }
      }
    }
  }

  let standeeN = 0, beltN = 0;
  let boardsT: THREE.Texture | null = null;
  const kiosks = map.solids.filter(s => s.kind === 'kiosk').sort((a, b) => a.id - b.id);
  for (const s of map.solids) {
    const own = plan[s.dept], dc = deptColor(own, 46), dcDark = deptColor(own, 32), dcLight = deptColor(own, 62, 80);
    switch (s.kind) {
      case 'gondola': case 'endcap': shelving(s, { header: ROYAL, overstock: true }); break;
      case 'wallshelf': shelving(s, { header: ROYAL, headerH: 0.26, overstock: !onPerimeter(s) }); if (onPerimeter(s)) racking(s); break;
      case 'tower': {
        shelving(s, { header: ROYAL, body: STEEL_DK, headerH: 0.3 });
        const cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2;
        bx(fix, s.x0 + 0.25, s.y0 + 0.25, s.x1 - 0.25, s.y1 - 0.25, s.top, s.top + 0.4, ROYAL_DK);
        bx(fix, s.x0 + 0.42, s.y0 + 0.42, s.x1 - 0.42, s.y1 - 0.42, s.top + 0.4, s.top + 0.5, YELLOW);
        // the shelving wraps a structural column
        bx(fix, cx - 0.3, cy - 0.3, cx + 0.3, cy + 0.3, s.top + 0.5, CEIL - TRUSS + 0.1, ROYAL);
        break;
      }
      case 'kiosk': {
        shelving(s, { body: STEEL_DK, header: ROYAL_DK });
        asDesigned(s, s => {
        const cx = (s.x0 + s.x1) / 2, n = kiosks.findIndex(k => k.id === s.id);
        // numbered lane light on a pole
        bx(fix, cx - 0.035, s.y0 + 0.1, cx + 0.035, s.y0 + 0.17, s.top, 3.05, STEEL);
        const u0 = n / 6 + 0.004, u1 = (n + 1) / 6 - 0.004, L0 = 3.05, L1 = 3.5, hw = 0.225, cy = s.y0 + 0.135;
        const UV: [number, number, number, number] = [u0, 0.01, u1, 0.99], BLU: [number, number, number, number] = [u0 + 0.01, 0.02, u0 + 0.02, 0.04];
        lane.plane([cx - hw, L0, cy + hw], [cx + hw, L0, cy + hw], [cx + hw, L1, cy + hw], [cx - hw, L1, cy + hw], 0xffffff, UV);
        lane.plane([cx + hw, L0, cy - hw], [cx - hw, L0, cy - hw], [cx - hw, L1, cy - hw], [cx + hw, L1, cy - hw], 0xffffff, UV);
        lane.plane([cx + hw, L0, cy + hw], [cx + hw, L0, cy - hw], [cx + hw, L1, cy - hw], [cx + hw, L1, cy + hw], 0xffffff, UV);
        lane.plane([cx - hw, L0, cy - hw], [cx - hw, L0, cy + hw], [cx - hw, L1, cy + hw], [cx - hw, L1, cy - hw], 0xffffff, UV);
        lane.plane([cx - hw, L1, cy + hw], [cx + hw, L1, cy + hw], [cx + hw, L1, cy - hw], [cx - hw, L1, cy - hw], 0xffffff, BLU);
        lane.plane([cx - hw, L0, cy - hw], [cx + hw, L0, cy - hw], [cx + hw, L0, cy + hw], [cx - hw, L0, cy + hw], 0xffffff, BLU);
        // early-90s checkout: a pole display facing the belt, a putty cash register (each lane's set down a little
        // differently) and a card terminal
        const r = (k: number) => { const v = Math.sin(n * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
        bx(prop, cx - 0.018, s.y0 + 0.02, cx + 0.018, s.y0 + 0.056, s.top, s.top + 0.34, POS_DARK);
        bx(prop, cx - 0.17, s.y0 - 0.01, cx + 0.17, s.y0 + 0.08, s.top + 0.33, s.top + 0.45, POS_DARK);
        glow.box(cx - 0.15, s.top + 0.355, s.y0 - 0.016, cx + 0.15, s.top + 0.425, s.y0 - 0.01, VFD, { shade: 1 });
        cashRegister(prop, glow, cx + 0.2 + (r(1) - 0.5) * 0.12, s.y0 + 0.66 + (r(2) - 0.5) * 0.08, s.top, (r(3) - 0.5) * 0.35);
        bx(prop, cx - 0.5, s.y0 + 0.2, cx - 0.36, s.y0 + 0.34, s.top, s.top + 0.06, PUTTY);
        bx(prop, cx - 0.48, s.y0 + 0.215, cx - 0.38, s.y0 + 0.262, s.top + 0.06, s.top + 0.066, POS_DARK);
        });
        break;
      }
      case 'house': {
        shelving(s, { body: deptColor(own, 84, 45), header: undefined });
        // gable roof and trim
        const alongX = s.x1 - s.x0 >= s.y1 - s.y0;
        fix.roof(s.x0 - 0.12, s.top, s.y0 - 0.12, s.x1 + 0.12, s.top + (alongX ? 0.55 : 0.5), s.y1 + 0.12, alongX, dcDark);
        bx(fix, s.x0 - 0.04, s.y0 - 0.04, s.x1 + 0.04, s.y1 + 0.04, s.top - 0.1, s.top, WHITE, { bottom: true });
        break;
      }
      case 'season': {
        shelving(s, { body: dc, header: YELLOW });
        asDesigned(s, s => {
        // stepped crown with a bunch of balloons
        bx(fix, s.x0 + 1.1, s.y0 + 0.9, s.x1 - 1.1, s.y1 - 0.9, s.top, s.top + 0.35, WHITE);
        const cx = s.x0 + 1.5, cy = (s.y0 + s.y1) / 2, r = rnd(s.id * 53 + 9);
        const hues = [356, 48, 208, 142, 268, 28, 322];
        for (let k = 0; k < 7; k++) {
          const a = k * 0.9 + r() * 0.5, rad = k ? 0.42 + r() * 0.3 : 0, hgt = s.top + 2.3 + r() * 1.1 + (k ? 0 : 0.5);
          const bxp = cx + Math.cos(a) * rad, byp = cy + Math.sin(a) * rad;
          prop.add(new THREE.SphereGeometry(0.3, 14, 10), mA.makeTranslation(bxp, hgt, byp).multiply(mB.makeScale(1, 1.18, 1)), hslc(hues[(k + s.id) % 7], 82, 54));
          beam(prop, cx, s.top + 0.35, cy, bxp, hgt - 0.34, byp, 0.012, 0xdfe3e9);
        }
        });
        break;
      }
      case 'lowrack': shelving(s, { body: PANEL }); break;
      case 'counter':
        bx(fix, s.x0 + 0.04, s.y0 + 0.04, s.x1 - 0.04, s.y1 - 0.04, 0, 0.1, INK);
        bx(fix, s.x0 + 0.02, s.y0 + 0.02, s.x1 - 0.02, s.y1 - 0.02, 0.1, s.top - 0.06, ROYAL_DK);
        bx(fix, s.x0 + 0.02, s.y0 + 0.02, s.x1 - 0.02, s.y1 - 0.02, s.top - 0.26, s.top - 0.2, YELLOW);
        bx(fix, s.x0 - 0.03, s.y0 - 0.03, s.x1 + 0.03, s.y1 + 0.03, s.top - 0.06, s.top, WHITE, { bottom: true });
        break;
      case 'softbin': {
        const cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2;
        const m = new THREE.Matrix4();
        fix.add(new THREE.CylinderGeometry(1.0, 0.86, s.top - 0.02, 28, 1, true), m.makeTranslation(cx, (s.top - 0.02) / 2, cy), dc);
        fix.add(new THREE.CylinderGeometry(0.97, 0.97, 0.04, 28), m.makeTranslation(cx, s.top - 0.02, cy), dcDark);
        fix.add(new THREE.TorusGeometry(1.0, 0.07, 8, 28).rotateX(Math.PI / 2), m.makeTranslation(cx, s.top - 0.03, cy), WHITE);
        fix.add(new THREE.TorusGeometry(0.94, 0.03, 6, 28).rotateX(Math.PI / 2), m.makeTranslation(cx, 0.36, cy), dcLight);
        break;
      }
      case 'pallet': {
        // a wooden deck, cartons strapped down in two layers, and a sheet of board on top for the display boxes
        const long = Math.max(s.x1 - s.x0, s.y1 - s.y0) > 1.8, onX = s.axis === 0, r = rnd(s.id * 131 + 5), WOOD = [0xb58a58, 0xa97e4d, 0xc09764];
        for (let k = 0; k < 3; k++) { const t = k * 0.5; if (onX) bx(fix, s.x0, s.y0 + 0.04 + t * 1.02, s.x1, s.y0 + 0.14 + t * 1.02, 0, 0.1, WOOD[k]); else bx(fix, s.x0 + 0.04 + t * 1.02, s.y0, s.x0 + 0.14 + t * 1.02, s.y1, 0, 0.1, WOOD[k]); }
        for (let u = 0; u < (long ? 12 : 6); u++) { const a = u * 0.2 + 0.02; if (onX) bx(fix, s.x0 + a, s.y0, s.x0 + a + 0.15, s.y1, 0.1, 0.13, WOOD[u % 3]); else bx(fix, s.x0, s.y0 + a, s.x1, s.y0 + a + 0.15, 0.1, 0.13, WOOD[u % 3]); }
        const tones = [0xc9a26f, 0xbd9460, 0xd3b184, 0xc4a070], nx = Math.round((s.x1 - s.x0) / 0.6), ny = Math.round((s.y1 - s.y0) / 0.6), h = (s.top - 0.17) / 2;
        for (let l = 0; l < 2; l++) for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
          const x = s.x0 + i * 0.6 + 0.015 + r() * 0.02, y = s.y0 + j * 0.6 + 0.015 + r() * 0.02, z = 0.13 + l * h;
          bx(fix, x, y, x + 0.55, y + 0.55, z, z + h - 0.012, tones[Math.floor(r() * 4)]);
          bx(fix, onX ? x - 0.003 : x + 0.25, onX ? y + 0.25 : y - 0.003, onX ? x + 0.553 : x + 0.3, onX ? y + 0.3 : y + 0.553, z + h * 0.35, z + h - 0.008, 0xe3cfa6); // tape
        }
        for (const e of long ? [0.3, 0.9, 1.5, 2.1] : [0.3, 0.9]) { if (onX) bx(fix, s.x0 + e - 0.025, s.y0 - 0.006, s.x0 + e + 0.025, s.y1 + 0.006, 0.13, s.top - 0.03, YELLOW); else bx(fix, s.x0 - 0.006, s.y0 + e - 0.025, s.x1 + 0.006, s.y0 + e + 0.025, 0.13, s.top - 0.03, YELLOW); }
        bx(fix, s.x0 - 0.01, s.y0 - 0.01, s.x1 + 0.01, s.y1 + 0.01, s.top - 0.035, s.top, ROYAL_DK, { bottom: true });
        break;
      }
      case 'boards': {
        // sheets of board on battens, not quite in line, and one long sign on each side
        const onX = s.axis === 0, a0 = onX ? s.x0 : s.y0, a1 = onX ? s.x1 : s.y1, c0 = onX ? (s.y0 + s.y1) / 2 : (s.x0 + s.x1) / 2, r = rnd(s.id * 77 + 3), n = Math.round((a1 - a0) / 1.2), w = (a1 - a0) / n, PLY = [0xc8a571, 0xbd9863, 0xd2b07d, 0xb38d59];
        const slab = (p0: number, p1: number, v0: number, v1: number, z0: number, z1: number, col: number) => (onX ? bx(fix, p0, v0, p1, v1, z0, z1, col) : bx(fix, v0, p0, v1, p1, z0, z1, col));
        for (let k = 0; k < n; k++) { const t = (r() - 0.5) * 0.05; slab(a0 + k * w + 0.008, a0 + (k + 1) * w - 0.008, c0 - 0.07 + t, c0 + 0.07 + t, 0.02, 2.96 + r() * 0.08, PLY[(k + Math.floor(r() * 2)) % 4]); }
        for (const z of [0.35, 1.05, 2.72]) slab(a0, a1, c0 - 0.14, c0 + 0.14, z, z + 0.12, 0x8d6b41);
        for (let k = 0; k <= n; k++) for (const z of [0.41, 1.11, 2.78]) slab(Math.min(a1 - 0.06, Math.max(a0 + 0.02, a0 + k * w - 0.02)), Math.min(a1 - 0.02, Math.max(a0 + 0.06, a0 + k * w + 0.02)), c0 - 0.15, c0 + 0.15, z - 0.02, z + 0.02, 0x39424f);
        const len = Math.min(a1 - a0 - 0.6, 6), sign = new Batch(); boardsT ??= TX.boardsTex(); boardsT.anisotropy = maxAniso;
        for (const f of [-1, 1]) sign.add(new THREE.PlaneGeometry(len, len * 0.3125 * 0.7), onX ? mA.makeTranslation((a0 + a1) / 2, 1.95, c0 + f * 0.16).multiply(mB.makeRotationY(f > 0 ? 0 : Math.PI)) : mA.makeTranslation(c0 + f * 0.16, 1.95, (a0 + a1) / 2).multiply(mB.makeRotationY(f > 0 ? Math.PI / 2 : -Math.PI / 2)), 0xffffff);
        const m = sign.mesh(new THREE.MeshStandardMaterial({ map: boardsT, roughness: 0.7 }), false); m.receiveShadow = true; texPlanes.push(m);
        break;
      }
      case 'platform':
        asDesigned(s, s => {
        bx(fix, s.x0, s.y0, s.x1, s.y1, 0, s.top - 0.08, STEEL_DK);
        bx(fix, s.x0 - 0.02, s.y0 - 0.02, s.x1 + 0.02, s.y1 + 0.02, s.top - 0.08, s.top - 0.02, YELLOW);
        bx(fix, s.x0, s.y0, s.x1, s.y1, s.top - 0.02, s.top, 0x566176);
        for (let x = s.x0 + 0.6; x < s.x1 - 0.3; x += 1.2) glow.box(x - 0.2, 0.28, s.y0 - 0.012, x + 0.2, 0.36, s.y1 + 0.012, new THREE.Color(1.3, 1.05, 0.3), { shade: 1 });
        });
        break;
      case 'pedestal':
        bx(fix, s.x0 + 0.08, s.y0 + 0.08, s.x1 - 0.08, s.y1 - 0.08, s.base, s.top - 0.08, WHITE);
        bx(fix, s.x0, s.y0, s.x1, s.y1, s.top - 0.08, s.top, YELLOW, { bottom: true });
        bx(fix, s.x0, s.y0, s.x1, s.y1, s.base, s.base + 0.08, INK);
        break;
      case 'belt': {
        asDesigned(s, s => {
        bx(fix, s.x0, s.y0, s.x1, s.y1, 0, 0.12, INK);
        bx(fix, s.x0 + 0.03, s.y0, s.x1 - 0.03, s.y1, 0.12, s.top - 0.12, ROYAL);
        bx(fix, s.x0 + 0.03, s.y0, s.x1 - 0.03, s.y1, 0.12, 0.3, ROYAL_DK);
        bx(fix, s.x0, s.y0, s.x1, s.y1, s.top - 0.12, s.top - 0.03, STEEL_LT, { bottom: true });
        bx(fix, s.x0 + 0.07, s.y0 + 0.1, s.x1 - 0.07, s.y1 - 0.1, s.top - 0.03, s.top, 0x2a2e36);
        for (let y = s.y0 + 0.5; y < s.y1 - 1.4; y += 0.6) bx(fix, s.x0 + 0.07, y, s.x1 - 0.07, y + 0.03, s.top - 0.03, s.top + 0.002, 0x3d434d);
        bx(fix, s.x0, s.y0 - 0.04, s.x1, s.y0, 0, s.top, STEEL);
        // bagging shelf and divider rail at the far end
        bx(fix, s.x0 - 0.02, s.y1 - 0.9, s.x1 + 0.02, s.y1, s.top - 0.03, s.top + 0.06, STEEL, { bottom: true });
        // stainless lip guards along the belt, the scanner's bed before the bagging shelf (a red laser cross under its
        // glass) and a divider bar left lying on the belt, each lane's a little differently
        const cx = (s.x0 + s.x1) / 2, ys = s.y1 - 1.36, n = beltN++;
        for (const [a0, a1] of [[s.x0 - 0.012, s.x0 + 0.07], [s.x1 - 0.07, s.x1 + 0.012]]) bx(steelB, a0, s.y0 + 0.02, a1, ys, s.top - 0.03, s.top + 0.024, CHROME, { bottom: true });
        bx(steelB, s.x0 - 0.012, ys, s.x1 + 0.012, s.y1 - 0.9, s.top - 0.03, s.top + 0.012, CHROME, { bottom: true });
        bx(fix, cx - 0.17, ys + 0.08, cx + 0.17, ys + 0.38, s.top + 0.012, s.top + 0.0145, 0x18221f);
        bx(glow, cx - 0.12, ys + 0.224, cx + 0.12, ys + 0.236, s.top + 0.015, s.top + 0.0158, LASER, { shade: 1 });
        bx(glow, cx - 0.006, ys + 0.12, cx + 0.006, ys + 0.34, s.top + 0.015, s.top + 0.0158, LASER, { shade: 1 });
        const dy = s.y0 + 0.9 + ((n * 0.37) % 1) * 1.6;
        // a three-sided prism across the belt, lying on a face (its foot 2 mm clear of the belt)
        fix.add(new THREE.CylinderGeometry(0.034, 0.034, s.x1 - s.x0 - 0.24, 3).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2), mA.makeRotationY((n % 3 - 1) * 0.05).premultiply(mB.makeTranslation(cx, s.top + 0.019, dy)), 0x2b3038);
        });
        break;
      }
      case 'standee': {
        const alongX = s.axis === 0;
        const len = alongX ? s.x1 - s.x0 : s.y1 - s.y0, cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2;
        bx(fix, s.x0, s.y0, s.x1, s.y1, 0, 0.14, INK);
        const n = Math.max(1, Math.floor(len / 1.3));
        for (let i = 0; i < n; i++) {
          const off = (i - (n - 1) / 2) * (len / n);
          const mat = applyCutout(new THREE.MeshStandardMaterial({ map: TX.standeeTex(standeeN++), alphaTest: 0.5, roughness: 0.75 }));
          for (let f = 0; f < 2; f++) {
            const m = new THREE.Mesh(STANDEE_GEO, mat);
            m.position.set(cx + (alongX ? off : 0), 1.22, cy + (alongX ? 0 : off)); m.rotation.y = (alongX ? 0 : Math.PI / 2) + f * Math.PI;
            m.castShadow = f === 0; m.matrixAutoUpdate = false; m.updateMatrix();
            texPlanes.push(m);
          }
        }
        break;
      }
      case 'table':
        bx(fix, s.x0 + 0.12, s.y0 + 0.12, s.x1 - 0.12, s.y1 - 0.12, 0, s.top - 0.07, ROYAL_DK);
        bx(fix, s.x0 + 0.1, s.y0 + 0.1, s.x1 - 0.1, s.y1 - 0.1, 0, 0.1, INK);
        bx(fix, s.x0, s.y0, s.x1, s.y1, s.top - 0.07, s.top, WHITE, { bottom: true });
        bx(fix, s.x0 + 0.95, s.y0 + 0.95, s.x1 - 0.95, s.y1 - 0.95, s.top, s.top + 0.5, STEEL_DK);
        bx(fix, s.x0 + 0.9, s.y0 + 0.9, s.x1 - 0.9, s.y1 - 0.9, s.top + 0.5, s.top + 0.56, YELLOW, { bottom: true });
        break;
      case 'island': {
        asDesigned(s, s => {
        bx(fix, s.x0 + 0.05, s.y0 + 0.05, s.x1 - 0.05, s.y1 - 0.05, 0, 0.12, INK);
        bx(fix, s.x0, s.y0, s.x1, s.y1, 0.12, s.top - 0.08, STEEL_DK);
        bx(fix, s.x0, s.y0, s.x1, s.y1, 0.5, 0.62, YELLOW);
        bx(fix, s.x0 - 0.03, s.y0 - 0.03, s.x1 + 0.03, s.y1 + 0.03, s.top - 0.08, s.top, WHITE, { bottom: true });
        // demo track down the spine with a loop at each end, and a ride-on buggy on a turntable between them
        const cy = (s.y0 + s.y1) / 2, cx = (s.x0 + s.x1) / 2, m = new THREE.Matrix4();
        bx(fix, s.x0 + 0.5, cy - 0.5, s.x1 - 0.5, cy + 0.5, s.top, s.top + 0.1, 0x2c3038);
        for (const lx of [s.x0 + 1.5, s.x1 - 1.5]) {
          fix.add(new THREE.TorusGeometry(0.7, 0.09, 8, 28), m.makeTranslation(lx, s.top + 0.8, cy), deptColor(own, 48));
          fix.add(new THREE.TorusGeometry(0.7, 0.03, 6, 28), m.makeTranslation(lx, s.top + 0.8, cy + 0.11), YELLOW);
        }
        fix.add(new THREE.CylinderGeometry(1.15, 1.2, 0.16, 32), m.makeTranslation(cx, s.top + 0.18, cy), STEEL_LT);
        fix.add(new THREE.CylinderGeometry(1.2, 1.2, 0.05, 32), m.makeTranslation(cx, s.top + 0.115, cy), YELLOW);
        buggy(cx, s.top + 0.26, cy, 0.5, 1.15, RED);
        });
        break;
      }
      case 'rack': {
        // cart return corral
        const alongX = s.x1 - s.x0 >= s.y1 - s.y0;
        const post = (x: number, y: number) => bx(fix, x - 0.035, y - 0.035, x + 0.035, y + 0.035, 0, s.top, STEEL);
        post(s.x0 + 0.05, s.y0 + 0.05); post(s.x1 - 0.05, s.y0 + 0.05); post(s.x0 + 0.05, s.y1 - 0.05); post(s.x1 - 0.05, s.y1 - 0.05);
        if (alongX) { for (const y of [s.y0 + 0.05, s.y1 - 0.05]) for (const z of [0.55, s.top - 0.03]) bx(fix, s.x0, y - 0.03, s.x1, y + 0.03, z - 0.03, z + 0.03, STEEL, { bottom: true }); }
        else { for (const x of [s.x0 + 0.05, s.x1 - 0.05]) for (const z of [0.55, s.top - 0.03]) bx(fix, x - 0.03, s.y0, x + 0.03, s.y1, z - 0.03, z + 0.03, STEEL, { bottom: true }); }
        bx(fix, s.x0 + 0.12, s.y0 + 0.12, s.x1 - 0.12, s.y1 - 0.12, 0.2, 0.9, 0x7e8794, { shade: 0.8 });
        bx(fix, s.x0 + 0.1, s.y0 + 0.1, s.x1 - 0.1, s.y1 - 0.1, 0.9, 1.0, YELLOW, { bottom: true });
        break;
      }
    }
  }
  // stairs
  for (const sl of map.slopes) stairs(fix, sl);

  // a chunky ride-on buggy (render-space centre, facing yaw about Y)
  function buggy(x: number, y: number, z: number, yaw: number, k: number, body: THREE.ColorRepresentation) {
    const T = new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeRotationY(yaw)).multiply(new THREE.Matrix4().makeScale(k, k, k));
    const add = (g: THREE.BufferGeometry, lx: number, ly: number, lz: number, c: THREE.ColorRepresentation, rot?: THREE.Matrix4) => { const m = T.clone().multiply(new THREE.Matrix4().makeTranslation(lx, ly, lz)); if (rot) m.multiply(rot); prop.add(g, m, c); };
    const rx = new THREE.Matrix4().makeRotationX(Math.PI / 2);
    for (const [wx, wz] of [[0.55, 0.42], [-0.55, 0.42], [0.55, -0.42], [-0.55, -0.42]]) { add(new THREE.CylinderGeometry(0.26, 0.26, 0.2, 18), wx, 0.26, wz, 0x2a2e36, rx); add(new THREE.CylinderGeometry(0.12, 0.12, 0.22, 12), wx, 0.26, wz, YELLOW, rx); }
    add(new THREE.BoxGeometry(1.5, 0.3, 0.74), 0, 0.42, 0, body);
    add(new THREE.SphereGeometry(0.4, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), 0.42, 0.52, 0, body, new THREE.Matrix4().makeScale(1.1, 0.7, 0.92));
    add(new THREE.BoxGeometry(0.5, 0.36, 0.66), -0.42, 0.66, 0, body);
    add(new THREE.BoxGeometry(0.44, 0.1, 0.56), -0.1, 0.56, 0, 0x2a2e36);
    add(new THREE.TorusGeometry(0.16, 0.03, 8, 16), 0.16, 0.78, 0, 0x2a2e36, new THREE.Matrix4().makeRotationY(Math.PI / 2).multiply(new THREE.Matrix4().makeRotationX(-0.5)));
    add(new THREE.CylinderGeometry(0.025, 0.025, 0.3, 8), 0.24, 0.66, 0, 0x2a2e36, new THREE.Matrix4().makeRotationZ(-0.5));
    add(new THREE.BoxGeometry(0.06, 0.34, 0.8), -0.72, 0.92, 0, 0x2a2e36);
    add(new THREE.BoxGeometry(0.3, 0.05, 0.84), -0.76, 1.1, 0, YELLOW);
    for (const wz of [0.26, -0.26]) add(new THREE.SphereGeometry(0.09, 10, 8), 0.8, 0.5, wz, 0xfff3c4);
    add(new THREE.BoxGeometry(0.08, 0.1, 0.8), 0.8, 0.32, 0, 0xdfe3e9);
  }

  // ---------- doorway headers with destination signs ----------
  const shutters: { mesh: THREE.Mesh; a: number; b: number; k: number; beacon: THREE.Mesh[] }[] = [];
  const shutT = shutterTex('AISLE CLOSED'); shutT.anisotropy = Math.min(8, maxAniso);
  const shutterMat = new THREE.MeshStandardMaterial({ map: shutT, roughness: 0.45, metalness: 0.4 });
  const beaconGeo = new THREE.SphereGeometry(0.1, 10, 6);
  const arrowT = TX.arrowTex();
  const arrows: { mesh: THREE.Mesh; from: number; to: number; tex: THREE.Texture }[] = [];
  const bollard = (x: number, y: number, h = 1.05) => {
    fix.add(new THREE.CylinderGeometry(0.085, 0.085, h, 8, 1, true), mA.makeTranslation(x, h / 2, y), YELLOW);
    fix.add(new THREE.SphereGeometry(0.085, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2), mA.makeTranslation(x, h, y), YELLOW);
    fix.add(new THREE.CylinderGeometry(0.089, 0.089, 0.1, 8, 1, true), mA.makeTranslation(x, h - 0.2, y), 0x2a2e36);
  };
  for (const d of map.doors) {
    const alongY = d.axis === 0; // partition runs along y; the door spans y
    const len = alongY ? d.y1 - d.y0 : d.x1 - d.x0;
    bx(wall, d.x0 - (alongY ? HEADER.lip : 0), d.y0 - (alongY ? 0 : HEADER.lip), d.x1 + (alongY ? HEADER.lip : 0), d.y1 + (alongY ? 0 : HEADER.lip), HEADER.y0, HEADER.y1 - 0.1, ROYAL_DK, { bottom: true });
    bx(wall, d.x0 - (alongY ? 0.1 : 0), d.y0 - (alongY ? 0 : 0.1), d.x1 + (alongY ? 0.1 : 0), d.y1 + (alongY ? 0 : 0.1), HEADER.y1 - 0.1, HEADER.y1, STEEL);
    for (const o of [-1, 1]) {
      if (alongY) bx(wall, d.cx + o * 0.59 - 0.02, d.y0, d.cx + o * 0.59 + 0.02, d.y1, 2.98, 3.06, YELLOW, { bottom: true });
      else bx(wall, d.x0, d.cy + o * 0.59 - 0.02, d.x1, d.cy + o * 0.59 + 0.02, 2.98, 3.06, YELLOW, { bottom: true });
    }
    const sw = Math.min(len - 0.6, 6.2), sh = sw / 4;
    for (const side of [0, 1]) {
      // side 0 is seen from department a and names department b
      const dept = side === 0 ? d.b : d.a;
      const off = (side === 0 ? -1 : 1) * 0.59;
      if (alongY) mA.makeTranslation(d.cx + off, 3.86, d.cy).multiply(mB.makeRotationY(side === 0 ? -Math.PI / 2 : Math.PI / 2));
      else mA.makeTranslation(d.cx, 3.86, d.cy + off).multiply(mB.makeRotationY(side === 0 ? Math.PI : 0));
      signFor(plan[dept]).add(new THREE.PlaneGeometry(sw, sh), mA, 0xffffff);
    }
    // yellow guard posts tucked against each jamb
    for (const end of [0, 1]) for (const side of [-1, 1]) {
      if (alongY) bollard((d.x0 + d.x1) / 2 + side * 0.64, end ? d.y1 + 0.16 : d.y0 - 0.16);
      else bollard(end ? d.x1 + 0.16 : d.x0 - 0.16, (d.y0 + d.y1) / 2 + side * 0.64);
    }
    if (d.a === map.shut || d.b === map.shut) continue; // (boarded up: nothing comes down in it, and nothing lights up over it)
    const sm = new THREE.Mesh(new THREE.BoxGeometry(alongY ? 0.16 : len, 3.0, alongY ? len : 0.16), shutterMat);
    { // ribs run across the opening on both faces: tile the slats along the door, once over the height
      const uv = sm.geometry.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * Math.max(1, Math.round(len / 3)));
    }
    sm.position.set(d.cx, 3.0, d.cy); sm.visible = false; sm.castShadow = true;
    group.add(sm);
    const beacon: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      const bb = new Batch();
      for (const end of [-1, 1]) {
        const e = end * (len / 2 - 0.4);
        bb.add(beaconGeo, mA.makeTranslation(d.cx + (alongY ? side * 0.62 : e), 2.86, d.cy + (alongY ? e : side * 0.62)), 0xffffff);
        bx(wall, d.cx + (alongY ? side * 0.62 : e) - 0.09, d.cy + (alongY ? e : side * 0.62) - 0.09, d.cx + (alongY ? side * 0.62 : e) + 0.09, d.cy + (alongY ? e : side * 0.62) + 0.09, 2.92, 3.0, 0x39424f, { bottom: true });
      }
      const bm = bb.mesh(new THREE.MeshBasicMaterial({ color: 0x401010, toneMapped: false }), false);
      bm.receiveShadow = false; bm.userData.side = side < 0 ? d.a : d.b;
      group.add(bm); beacon.push(bm);
    }
    shutters.push({ mesh: sm, a: d.a, b: d.b, k: 0, beacon });
    // exit arrows on the floor, one strip each way
    for (const side of [0, 1]) {
      const from = side === 0 ? d.a : d.b, to = side === 0 ? d.b : d.a;
      const t = arrowT.clone(); t.needsUpdate = true; t.repeat.set(4, 1);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.1), new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0, color: 0xff3b30, depthWrite: false, toneMapped: false }));
      m.rotation.x = -Math.PI / 2;
      const dir = side === 0 ? 1 : -1; // a is the lower-coordinate side
      if (alongY) { m.position.set(d.cx - dir * 4.6, 0.03, d.cy); m.rotation.z = dir > 0 ? 0 : Math.PI; }
      else { m.position.set(d.cx, 0.03, d.cy - dir * 4.6); m.rotation.z = dir > 0 ? -Math.PI / 2 : Math.PI / 2; }
      m.visible = false; m.renderOrder = 2;
      group.add(m);
      arrows.push({ mesh: m, from, to, tex: t });
    }
  }

  // ---------- hanging department signs ----------
  for (let dpt = 0; dpt < 9; dpt++) {
    if (dpt === FIX_SIGNS.skip) continue;
    const cx = (dpt % 3) * D + D / 2, cy = Math.floor(dpt / 3) * D + D / 2;
    const W = FIX_SIGNS.w, H = FIX_SIGNS.h, y = FIX_SIGNS.y; // the floor's lamp reflections pass behind them (mirror.ts signsClear)
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2;
      signFor(plan[dpt]).add(new THREE.PlaneGeometry(W, H), mA.makeTranslation(cx + Math.sin(a) * W / 2, y, cy + Math.cos(a) * W / 2).multiply(mB.makeRotationY(a)), 0xffffff);
    }
    // open square frame: rails top and bottom, a dark liner inside, four rods up to the trusses
    const q = W / 2;
    for (const [z0, z1] of [[y + H / 2, y + H / 2 + FIX_SIGNS.rail], [y - H / 2 - FIX_SIGNS.rail, y - H / 2]]) for (const o of [-1, 1]) {
      bx(wall, cx - q - 0.05, cy + o * q - 0.05, cx + q + 0.05, cy + o * q + 0.05, z0, z1, ROYAL_DK, { bottom: true });
      bx(wall, cx + o * q - 0.05, cy - q - 0.05, cx + o * q + 0.05, cy + q + 0.05, z0, z1, ROYAL_DK, { bottom: true });
    }
    for (const o of [-1, 1]) {
      wall.plane([cx - q, y - H / 2, cy + o * (q - 0.02)], [cx + q, y - H / 2, cy + o * (q - 0.02)], [cx + q, y + H / 2, cy + o * (q - 0.02)], [cx - q, y + H / 2, cy + o * (q - 0.02)], 0x16327c);
      wall.plane([cx + q, y - H / 2, cy + o * (q - 0.02)], [cx - q, y - H / 2, cy + o * (q - 0.02)], [cx - q, y + H / 2, cy + o * (q - 0.02)], [cx + q, y + H / 2, cy + o * (q - 0.02)], 0x16327c);
      wall.plane([cx + o * (q - 0.02), y - H / 2, cy - q], [cx + o * (q - 0.02), y - H / 2, cy + q], [cx + o * (q - 0.02), y + H / 2, cy + q], [cx + o * (q - 0.02), y + H / 2, cy - q], 0x16327c);
      wall.plane([cx + o * (q - 0.02), y - H / 2, cy + q], [cx + o * (q - 0.02), y - H / 2, cy - q], [cx + o * (q - 0.02), y + H / 2, cy - q], [cx + o * (q - 0.02), y + H / 2, cy + q], 0x16327c);
    }
    for (const [ox, oy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bx(wall, cx + ox * q - 0.02, cy + oy * q - 0.02, cx + ox * q + 0.02, cy + oy * q + 0.02, y + H / 2, CEIL - TRUSS, 0x7f8a98);
    const lamp = new THREE.Color(1.3, 1.25, 1.15);
    for (const o of [-1, 1]) {
      glow.box(cx - W / 2 + 0.2, y - H / 2 - 0.125, cy + o * (W / 2 - 0.02) - 0.03, cx + W / 2 - 0.2, y - H / 2 - 0.1, cy + o * (W / 2 - 0.02) + 0.03, lamp, { bottom: true, shade: 1 });
      glow.box(cx + o * (W / 2 - 0.02) - 0.03, y - H / 2 - 0.125, cy - W / 2 + 0.2, cx + o * (W / 2 - 0.02) + 0.03, y - H / 2 - 0.1, cy + W / 2 - 0.2, lamp, { bottom: true, shade: 1 });
    }
  }

  // ---------- the rocket ----------
  const rocket = new THREE.Group();
  const ROCKET_Y = 8.7;
  {
    const body = new Batch(), m = new THREE.Matrix4();
    const prof: [number, number][] = [[0.0, 2.9], [0.12, 2.82], [0.3, 2.5], [0.52, 2.0], [0.7, 1.3], [0.8, 0.6], [0.83, 0.0], [0.8, -0.7], [0.7, -1.3], [0.56, -1.7], [0.44, -1.9]];
    const pts = prof.map(([r, y]) => new THREE.Vector2(r, y));
    body.add(new THREE.LatheGeometry(pts.slice(3), 32), m.identity(), 0xeef0f3);
    body.add(new THREE.LatheGeometry(pts.slice(0, 4), 32), m.identity(), RED);
    body.add(new THREE.CylinderGeometry(0.845, 0.835, 0.26, 32, 1, true), m.makeTranslation(0, 0.1, 0), ROYAL);
    body.add(new THREE.CylinderGeometry(0.815, 0.76, 0.18, 32, 1, true), m.makeTranslation(0, -0.86, 0), YELLOW);
    body.add(new THREE.CylinderGeometry(0.47, 0.34, 0.5, 24, 1, true), m.makeTranslation(0, -2.12, 0), 0x4a5463);
    body.add(new THREE.TorusGeometry(0.34, 0.05, 8, 24).rotateX(Math.PI / 2), m.makeTranslation(0, -2.37, 0), 0x39424f);
    for (let k = 0; k < 3; k++) {
      const a = k * Math.PI * 2 / 3;
      const fin = new THREE.Shape(); fin.moveTo(0.62, -0.3); fin.quadraticCurveTo(1.5, -1.2, 1.62, -2.4); fin.lineTo(1.42, -1.55); fin.lineTo(0.66, -1.6); fin.closePath();
      const g = new THREE.ExtrudeGeometry(fin, { depth: 0.12, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 1 }).translate(0, 0, -0.06);
      body.add(g, m.makeRotationY(a), RED);
      // porthole
      const pm = new THREE.Matrix4().makeRotationY(a + Math.PI / 3).multiply(new THREE.Matrix4().makeTranslation(0, 1.0, 0.73)).multiply(new THREE.Matrix4().makeRotationX(-0.1));
      body.add(new THREE.TorusGeometry(0.27, 0.065, 10, 24), pm, YELLOW);
      body.add(new THREE.SphereGeometry(0.25, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.35), pm, 0x35507f);
    }
    const mesh = body.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.12 }));
    rocket.add(mesh);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.34, 1.3, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.2, 0.28), toneMapped: false, fog: false }));
    flame.rotation.x = Math.PI; flame.position.y = -2.95; flame.name = 'flame';
    rocket.add(flame);
    rocket.scale.setScalar(1.3);
    rocket.position.set(42, ROCKET_Y, 42);
    group.add(rocket);
    // three cables up to the hub of the skylight
    for (let k = 0; k < 3; k++) { const a = k * Math.PI * 2 / 3 + 0.5; beam(wall, 42 + Math.cos(a) * 0.3, ROCKET_Y + 3.2, 42 + Math.sin(a) * 0.3, 42 + Math.cos(a) * 3.2, CEIL + 2.6, 42 + Math.sin(a) * 3.2, 0.03, 0x7f8a98); }
    // ring truss with spotlights over the court, hung from the roof
    const RR = 9.6, RY = 9.0;
    wall.add(new THREE.TorusGeometry(RR, 0.1, 8, 64).rotateX(Math.PI / 2), mA.makeTranslation(42, RY, 42), STEEL_DK);
    wall.add(new THREE.TorusGeometry(RR, 0.1, 8, 64).rotateX(Math.PI / 2), mA.makeTranslation(42, RY + 0.7, 42), STEEL_DK);
    for (let k = 0; k < 24; k++) {
      const a = k * Math.PI / 12, a2 = (k + 1) * Math.PI / 12;
      beam(wall, 42 + Math.cos(a) * RR, RY, 42 + Math.sin(a) * RR, 42 + Math.cos(a2) * RR, RY + 0.7, 42 + Math.sin(a2) * RR, 0.05, STEEL_DK);
      if (k % 2 === 0) glow.box(42 + Math.cos(a) * RR - 0.16, RY - 0.26, 42 + Math.sin(a) * RR - 0.16, 42 + Math.cos(a) * RR + 0.16, RY - 0.14, 42 + Math.sin(a) * RR + 0.16, k % 4 ? new THREE.Color(2.0, 1.6, 0.6) : new THREE.Color(1.9, 1.9, 1.9), { bottom: true, shade: 1 });
      if (k % 3 === 0) bx(wall, 42 + Math.cos(a) * RR - 0.02, 42 + Math.sin(a) * RR - 0.02, 42 + Math.cos(a) * RR + 0.02, 42 + Math.sin(a) * RR + 0.02, RY + 0.7, CEIL - 0.2, 0x7f8a98);
    }
  }

  // ---------- landmarks: one big toy per court-side department, on the far wall above the shelving ----------
  {
    const S = (r: number, w = 16, h = 10) => new THREE.SphereGeometry(r, w, h);
    const ell = (x: number, y: number, z: number, sx: number, sy: number, sz: number, c: THREE.ColorRepresentation, rot?: THREE.Matrix4, b: Batch = prop) => { mA.makeTranslation(x, y, z); if (rot) mA.multiply(rot); mA.multiply(mB.makeScale(sx, sy, sz)); b.add(S(1), mA, c); };
    const plinth = (x0: number, y0: number, x1: number, y1: number, z: number) => {
      bx(wall, x0, y0, x1, y1, z - 0.3, z, ROYAL, { bottom: true });
      bx(wall, x0 - 0.03, y0 - 0.03, x1 + 0.03, y1 + 0.03, z - 0.06, z + 0.02, YELLOW, { bottom: true });
    };
    // Plush Parade: a giant bear sitting on the north wall, looking down the stripe at the court
    landmark(1, () => {
      const X = 42, Z = 2.95, Y = 1.35; // render: x, height of the seat, distance out from the wall
      plinth(X - 2.5, 0.0, X + 2.5, 2.6, Z);
      // (short brackets: they stay over the shelf, out of the way of heads and of the camera behind them)
      for (const o of [-2.2, 2.2]) beam(wall, X + o, Z - 0.3, 1.5, X + o, Z - 1.25, 0.3, 0.1, ROYAL_DK);
      const furC = 0xc98a3c, cream = 0xf0dcb4, dark = 0x3a2a1e, pad = 0xe7b98a;
      ell(X, Z + 1.2, Y, 1.3, 1.25, 1.12, furC, undefined, fur); ell(X, Z + 1.1, Y + 0.62, 0.86, 0.9, 0.62, cream, undefined, fur);
      ell(X, Z + 3.0, Y + 0.1, 1.02, 0.95, 0.95, furC, undefined, fur);
      for (const o of [-1, 1]) {
        ell(X + o * 0.78, Z + 3.82, Y, 0.36, 0.36, 0.2, furC, undefined, fur); ell(X + o * 0.78, Z + 3.82, Y + 0.1, 0.2, 0.2, 0.14, cream, undefined, fur);
        ell(X + o * 0.36, Z + 3.18, Y + 0.98, 0.1, 0.12, 0.06, dark); // eyes
        ell(X + o * 1.38, Z + 1.5, Y + 0.3, 0.42, 0.78, 0.44, furC, new THREE.Matrix4().makeRotationZ(o * 0.5), fur); // arms
        ell(X + o * 0.72, Z + 0.36, Y + 1.15, 0.46, 0.42, 0.78, furC, new THREE.Matrix4().makeRotationY(o * 0.22), fur); // legs
        ell(X + o * 0.86, Z + 0.4, Y + 1.86, 0.32, 0.32, 0.1, pad, undefined, fur);
      }
      ell(X, Z + 2.82, Y + 0.9, 0.44, 0.34, 0.36, cream, undefined, fur); ell(X, Z + 2.96, Y + 1.2, 0.14, 0.1, 0.1, dark);
      // scarf
      prop.add(new THREE.TorusGeometry(0.78, 0.2, 10, 28).rotateX(Math.PI / 2), mA.makeTranslation(X, Z + 2.22, Y + 0.08), ROYAL);
      prop.add(new THREE.BoxGeometry(0.4, 0.9, 0.12), mA.makeTranslation(X + 0.5, Z + 1.75, Y + 0.95).multiply(mB.makeRotationZ(-0.12)), ROYAL);
    });
    // Building Yard: a brick-built robot on the west wall
    landmark(3, () => {
      const X = 1.15, Y = 42, Z = 3.6;
      plinth(0.0, Y - 2.4, 2.3, Y + 2.4, Z);
      for (const o of [-2.1, 2.1]) beam(wall, 2.2, Z - 0.3, Y + o, 0.3, Z - 1.7, Y + o, 0.1, ROYAL_DK);
      const brick = (x0: number, z0: number, y0: number, x1: number, z1: number, y1: number, c: number, studs = true) => {
        prop.box(x0, z0, y0, x1, z1, y1, c, { bottom: true, shade: 0.84 });
        if (!studs) return;
        const nx = Math.max(1, Math.round((x1 - x0) / 0.42)), ny = Math.max(1, Math.round((y1 - y0) / 0.42));
        for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) prop.add(new THREE.CylinderGeometry(0.12, 0.12, 0.09, 10), mA.makeTranslation(x0 + (i + 0.5) * (x1 - x0) / nx, z1 + 0.045, y0 + (j + 0.5) * (y1 - y0) / ny), c);
      };
      const R = 0xd3262f, B = 0x2a5fd0, Yl = 0xf2bf10, G = 0x2f9e4a, W = 0xe6e8ec;
      for (const o of [-1, 1]) { brick(X - 0.42, Z, Y + o * 0.55 - 0.4, X + 0.42, Z + 0.42, Y + o * 0.55 + 0.4, B); brick(X - 0.42, Z + 0.42, Y + o * 0.55 - 0.4, X + 0.42, Z + 0.84, Y + o * 0.55 + 0.4, Yl, false); }
      brick(X - 0.42, Z + 0.84, Y - 1.05, X + 0.42, Z + 1.26, Y + 1.05, R, false);
      brick(X - 0.42, Z + 1.26, Y - 1.05, X + 0.42, Z + 1.68, Y + 1.05, Yl, false);
      brick(X - 0.42, Z + 1.68, Y - 1.05, X + 0.42, Z + 2.1, Y + 1.05, R, false);
      brick(X - 0.42, Z + 2.1, Y - 1.47, X + 0.42, Z + 2.52, Y + 1.47, B);
      for (const o of [-1, 1]) { brick(X - 0.3, Z + 1.26, Y + o * 1.52 - 0.21, X + 0.3, Z + 2.1, Y + o * 1.52 + 0.21, G, false); brick(X - 0.3, Z + 0.9, Y + o * 1.52 - 0.21, X + 0.72, Z + 1.26, Y + o * 1.52 + 0.21, Yl, false); }
      brick(X - 0.42, Z + 2.52, Y - 0.63, X + 0.42, Z + 2.94, Y + 0.63, W, false);
      brick(X - 0.42, Z + 2.94, Y - 0.63, X + 0.42, Z + 3.36, Y + 0.63, W);
      // face on the +x side
      for (const o of [-1, 1]) prop.box(X + 0.42, Z + 2.9, Y + o * 0.3 - 0.13, X + 0.47, Z + 3.16, Y + o * 0.3 + 0.13, 0x202a3c, { shade: 1 });
      prop.box(X + 0.42, Z + 2.62, Y - 0.34, X + 0.47, Z + 2.72, Y + 0.34, 0x202a3c, { shade: 1 });
      prop.box(X + 0.42, Z + 1.3, Y - 0.5, X + 0.47, Z + 1.95, Y + 0.5, 0x202a3c, { shade: 1 });
      glow.box(X + 0.47, Z + 1.42, Y - 0.38, X + 0.475, Z + 1.56, Y - 0.1, new THREE.Color(0.4, 1.5, 0.6), { shade: 1 });
      glow.box(X + 0.47, Z + 1.42, Y + 0.1, X + 0.475, Z + 1.56, Y + 0.38, new THREE.Color(1.6, 1.2, 0.3), { shade: 1 });
      prop.add(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 8), mA.makeTranslation(X, Z + 3.7, Y), 0x4a5463);
      prop.add(S(0.11, 12, 8), mA.makeTranslation(X, Z + 3.98, Y), R);
    });
    // Sports & Foam: a giant target with foam darts stuck in it on the east wall
    landmark(5, () => {
      const X = STORE - 0.12, Y = 42, Z = 6.0;
      const rings: [number, number][] = [[2.3, 0xe6e8ec], [1.85, 0xc4202e], [1.4, 0xe6e8ec], [0.95, 0x2452c4], [0.5, 0xf5c400]];
      rings.forEach(([r, c], i) => prop.add(new THREE.CylinderGeometry(r, r, 0.12 + i * 0.03, 40).rotateZ(Math.PI / 2), mA.makeTranslation(X - 0.06 - i * 0.015, Z, Y), c));
      prop.add(new THREE.TorusGeometry(2.3, 0.1, 8, 40).rotateY(Math.PI / 2), mA.makeTranslation(X - 0.1, Z, Y), 0x39424f);
      for (const [dy, dz, tilt] of [[0.25, 0.2, 0.25], [-1.1, -0.7, -0.3], [0.9, 1.25, 0.1]]) {
        const base = new THREE.Matrix4().makeTranslation(X - 0.2, Z + dz, Y + dy).multiply(new THREE.Matrix4().makeRotationY(tilt)).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2 + 0.12));
        prop.add(new THREE.CylinderGeometry(0.2, 0.26, 0.14, 14), base.clone().multiply(mB.makeTranslation(0, -0.02, 0)), 0xf07a1a);
        prop.add(new THREE.CylinderGeometry(0.11, 0.11, 1.3, 12), base.clone().multiply(mB.makeTranslation(0, 0.7, 0)), 0x2a8fe0);
        prop.add(new THREE.CylinderGeometry(0.13, 0.13, 0.2, 12), base.clone().multiply(mB.makeTranslation(0, 1.42, 0)), 0xf07a1a);
      }
    });
    const dockT = shutterTex('STOCK ROOM'); dockT.anisotropy = Math.min(8, maxAniso);
    const dockMat = new THREE.MeshStandardMaterial({ map: dockT, roughness: 0.45, metalness: 0.4 });
    // loading doors on the free stretch of the Building Yard's and the sports department's walls, under the landmarks
    for (const east of [false, true]) landmark(east ? DEPT.sports : DEPT.building, () => {
      const x = east ? STORE - 0.06 : 0.06;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 3.2), dockMat);
      m.position.set(x, 1.6, 42); m.rotation.y = east ? -Math.PI / 2 : Math.PI / 2; m.matrixAutoUpdate = false; m.updateMatrix(); m.matrix.premultiply(quarterTurns(turned(east ? DEPT.sports : DEPT.building))); texPlanes.push(m);
      const fx0 = east ? STORE - 0.14 : 0, fx1 = east ? STORE : 0.14;
      bx(wall, fx0, 42 - 2.3, fx1, 42 - 2.1, 0, 3.4, STEEL_DK); bx(wall, fx0, 42 + 2.1, fx1, 42 + 2.3, 0, 3.4, STEEL_DK);
      bx(wall, fx0 - (east ? 0.1 : 0), 42 - 2.3, fx1 + (east ? 0 : 0.1), 42 + 2.3, 3.2, 3.55, STEEL_DK, { bottom: true });
      for (const o of [-2.0, -0.67, 0.67, 2.0]) bollard(east ? STORE - 0.2 : 0.2, 42 + o);
    });
    // Games & Gadgets: an oversized controller on the north wall
    landmark(0, () => {
      const X = 7, Z = 7.4, Yw = 0.5;
      const body = 0x39424f;
      prop.add(new THREE.BoxGeometry(3.4, 1.5, 0.5), mA.makeTranslation(X, Z, Yw), body);
      for (const o of [-1, 1]) {
        prop.add(new THREE.CylinderGeometry(0.95, 0.95, 0.5, 28).rotateX(Math.PI / 2), mA.makeTranslation(X + o * 1.7, Z - 0.1, Yw), body);
        prop.add(new THREE.CylinderGeometry(0.5, 0.42, 1.1, 20), mA.makeTranslation(X + o * 2.0, Z - 0.9, Yw).multiply(mB.makeRotationZ(o * 0.3)), body);
        prop.add(new THREE.CylinderGeometry(0.3, 0.3, 0.2, 20).rotateX(Math.PI / 2), mA.makeTranslation(X + o * 0.75, Z - 0.42, Yw + 0.3), 0x202632);
        prop.add(S(0.24, 14, 10), mA.makeTranslation(X + o * 0.75, Z - 0.42, Yw + 0.42).multiply(mB.makeScale(1, 1, 0.5)), 0x6f7b8c);
      }
      prop.add(new THREE.BoxGeometry(0.9, 0.28, 0.14), mA.makeTranslation(X - 1.75, Z + 0.12, Yw + 0.3), 0xdfe3e9); prop.add(new THREE.BoxGeometry(0.28, 0.9, 0.14), mA.makeTranslation(X - 1.75, Z + 0.12, Yw + 0.3), 0xdfe3e9);
      const bc = [0xf5c400, 0xc4202e, 0x2f9e4a, 0x2a8fe0];
      [[0, 0.36], [0.36, 0], [0, -0.36], [-0.36, 0]].forEach(([dx, dz], i) => prop.add(new THREE.CylinderGeometry(0.19, 0.19, 0.16, 18).rotateX(Math.PI / 2), mA.makeTranslation(X + 1.75 + dx, Z + 0.12 + dz, Yw + 0.3), bc[i]));
      glow.box(X - 0.5, Z + 0.3, Yw + 0.25, X + 0.5, Z + 0.42, Yw + 0.262, new THREE.Color(0.5, 1.2, 1.9), { shade: 1 });
    });
  }

  // ---------- lockdown tint + carpet ring ----------
  const lockMat: THREE.MeshBasicMaterial[] = [];
  for (let dpt = 0; dpt < 9; dpt++) {
    const mat = new THREE.MeshBasicMaterial({ color: 0x1a0306, transparent: true, opacity: 0, depthWrite: false });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(D, D), mat);
    m.rotation.x = -Math.PI / 2; m.position.set((dpt % 3) * D + D / 2, 0.02, Math.floor(dpt / 3) * D + D / 2); m.visible = false; m.renderOrder = 1;
    group.add(m); lockMat.push(mat); (mat as any)._mesh = m;
  }
  const carpet = new THREE.Mesh(new THREE.RingGeometry(0.985, 1, 96), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.2, 0.4), toneMapped: false, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false }));
  carpet.rotation.x = -Math.PI / 2; carpet.position.set(42, 0.035, 42); carpet.visible = false; carpet.renderOrder = 3;
  const carpetOut = new THREE.Mesh(new THREE.RingGeometry(1, 6, 96, 1), new THREE.MeshBasicMaterial({ color: 0x14080a, transparent: true, opacity: 0.55, depthWrite: false }));
  carpetOut.rotation.x = -Math.PI / 2; carpetOut.position.set(42, 0.03, 42); carpetOut.visible = false; carpetOut.renderOrder = 2;
  group.add(carpet, carpetOut);

  // ---------- toys out of their boxes, and the railway (toybox.ts) ----------
  toys.dressMap(map);

  // ---------- topper cards: printed both sides, in a steel frame on two legs ----------
  const topT = topperSpots.length ? TX.topperAtlas() : null;
  if (topT) {
    topT.tex.anisotropy = maxAniso;
    topperSpots.forEach((sp, i) => {
      const w = sp.w, h = w / 4, zb = sp.z + 0.07, zt = zb + h, x = sp.x - sp.nx * 0.03, y = sp.y - sp.ny * 0.03;
      const rx = sp.ny * w / 2, rz = -sp.nx * w / 2, fx = sp.nx * 0.008, fy = sp.ny * 0.008; // render right = (ny, 0, -nx)
      const uv = topT.uv(i * 5 + 3);
      topB.plane([x + fx - rx, zb, y + fy - rz], [x + fx + rx, zb, y + fy + rz], [x + fx + rx, zt, y + fy + rz], [x + fx - rx, zt, y + fy - rz], 0xffffff, uv);
      topB.plane([x - fx + rx, zb, y - fy + rz], [x - fx - rx, zb, y - fy - rz], [x - fx - rx, zt, y - fy - rz], [x - fx + rx, zt, y - fy + rz], 0xffffff, uv);
      // a box across the card's plane: a0..a1 along the card from its centre, t either side of it, z0..z1
      const rail = (a0: number, a1: number, t: number, z0: number, z1: number) => (sp.nx
        ? bx(fix, x - t, y + a0, x + t, y + a1, z0, z1, STEEL_DK, { bottom: true })
        : bx(fix, x + a0, y - t, x + a1, y + t, z0, z1, STEEL_DK, { bottom: true }));
      const e = 0.014;
      rail(-w / 2 - e, w / 2 + e, 0.012, zb - e, zb); rail(-w / 2 - e, w / 2 + e, 0.012, zt, zt + e);
      rail(-w / 2 - e, -w / 2, 0.012, zb, zt); rail(w / 2, w / 2 + e, 0.012, zb, zt);
      for (const a of [-w / 2 + 0.12, w / 2 - 0.12]) rail(a - 0.01, a + 0.01, 0.01, sp.z, zb - e);
    });
  }

  // sponsor posters blown up on the cladding, two either side of each wall's landmark, between it and the banners
  const huge: { x: number; y: number; nx: number; ny: number; pw: number; z0: number }[] = [];
  for (const [i, a] of [31.4, 35.4, 48.6, 52.6].entries()) for (let side = 0; side < 4; side++) {
    const nx = side === 1 ? -1 : side === 3 ? 1 : 0, ny = side === 0 ? 1 : side === 2 ? -1 : 0, u = side > 1 ? STORE - a : a, e = 0.05;
    huge[side * 4 + i] = { x: nx ? (nx > 0 ? e : STORE - e) : u, y: ny ? (ny > 0 ? e : STORE - e) : u, nx, ny, pw: 2.9, z0: 6.35 };
    const w = 1.45 + 0.1, z0 = 6.25, z1 = 6.35 + 2.9 * 4 / 3 + 0.1;
    if (nx) bx(wall, nx > 0 ? 0 : STORE - 0.04, u - w, nx > 0 ? 0.04 : STORE, u + w, z0, z1, STEEL_DK); else bx(wall, u - w, ny > 0 ? 0 : STORE - 0.04, u + w, ny > 0 ? 0.04 : STORE, z0, z1, STEEL_DK);
  }

  // ---------- assemble ----------
  const fixMesh = fix.mesh(fixMat); group.add(fixMesh);
  const wallMesh = wall.mesh(wallMat, false); group.add(wallMesh);
  if (!steelB.empty) {
    // brushed stainless shows what it mirrors (the lamps and the ceiling in the probe), not a paint colour: as a
    // dielectric in the fixtures' material it read as light grey paint. It is cut out with the checkout it sits on
    const m = applyCutout(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 1 }));
    const sm = steelB.mesh(m, false); sm.name = 'stainless'; group.add(sm); ownExtra.push(m);
  }
  const cmuMesh = cmu.mesh(cmuMat, false); group.add(cmuMesh);
  const furMesh = fur.mesh(furMat); group.add(furMesh);
  const cladMesh = clad.mesh(cladMat, false); group.add(cladMesh);
  const roofMesh = roofB.mesh(wallMat, false); group.add(roofMesh);
  const dressMesh = dress.mesh(dressMat, false); group.add(dressMesh);
  const pegMesh = peg.mesh(pegMat, false); group.add(pegMesh);
  const decorMesh = decor.mesh(decorMat, false); group.add(decorMesh);
  const propMesh = prop.mesh(propMat); group.add(propMesh);
  toys.build(); group.add(toys.group);
  const glowMesh = glow.mesh(glowMat, false); glowMesh.receiveShadow = false; group.add(glowMesh);
  if (topT) {
    const m = applyCutout(new THREE.MeshStandardMaterial({ map: topT.tex, roughness: 0.42, metalness: 0 }));
    group.add(topB.mesh(m, false)); ownExtra.push(m, topT.tex);
  }
  if (!slotB.empty) {
    // drawn over the uprights' faces: clear but for the slots, so every tier's steel shows round them
    const st = TX.slotTex();
    const m = applyCutout(new THREE.MeshStandardMaterial({ map: st, transparent: true, depthWrite: false, roughness: 0.6, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
    const sm = slotB.mesh(m, false); sm.name = 'slots'; group.add(sm); ownExtra.push(m, st);
  }
  if (!lane.empty) {
    const lt = TX.laneTex(); lt.anisotropy = Math.min(8, maxAniso);
    const lm = lane.mesh(new THREE.MeshStandardMaterial({ map: lt, emissiveMap: lt, emissive: 0xffffff, emissiveIntensity: 0.75, roughness: 0.4 }), false);
    group.add(lm);
  }
  for (const [d, b] of signB) {
    const t = TX.signTex(d); t.anisotropy = maxAniso;
    const m = b.mesh(new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.22, roughness: 0.5 }), false);
    group.add(m);
  }
  const shaftG = new THREE.Group(); if (shaftMesh) shaftG.add(shaftMesh); group.add(shaftG);
  for (const m of texPlanes) group.add(m);

  // ---------- physical materials: texture sets swap in by tier (materials.ts); the procedural look stays for low ----------
  const baseTint = new Map<THREE.Material, THREE.Color>();
  type Extra = (m: THREE.MeshStandardMaterial, s: Partial<Record<MT.SetName, MT.SetMaps>>, lvl: MT.Level) => THREE.Texture[] | void;
  const up = (meshes: THREE.Mesh[], baseM: THREE.MeshStandardMaterial, set: MT.SetName, o: Parameters<typeof MT.applySet>[2] = {}, more?: Extra, also: MT.SetName[] = []) =>
    slots.push(MT.slot(meshes, baseM, () => [set, ...also], (lvl, s) => {
      const sm = s[set];
      if (!sm) return null;
      const m = baseM.clone(); copyPatches(baseM, m);
      // keep the procedural colour on average: the base colour times what its canvas map contributed
      const tint = baseTint.get(baseM) ?? baseTint.set(baseM, baseM.color.clone().multiplyScalar(MT.mapMean(baseM.map))).get(baseM)!;
      const own = MT.applySet(m, sm, { tint, ...o });
      const extra = more?.(m, s, lvl); if (extra) own.push(...extra);
      return { mat: m, own };
    }, { owner, freeBase: baseM.map ? [baseM.map] : [] }));
  // grime and scuffs on the toe kicks and the base course
  const kick: Extra = (m, s) => { const w = s.wear?.albedo; if (!w) return; const own: THREE.Texture[] = []; MT.kickWear(m, w, own); return own; };
  up([fixMesh], fixMat, 'steel', { rough: 0.5 }, kick, ['wear']); // powder-coated gondolas, uprights, decks and rails
  up([wallMesh, roofMesh], wallMat, 'steel', { rough: 0.7 }); // painted structural steel
  // painted block walls and partitions: soft tooled joints, a tone per block, a scuffed base course
  up([cmuMesh], cmuMat, 'cmu', { rough: 0.82, ao: 0.45, normal: 0.6 }, (m, s, lvl) => { MT.blockTone(m); return kick(m, s, lvl); }, ['wear']);
  up([cladMesh], cladMat, 'insul', { uvMetres: 2, rough: 0.78, normal: 0.8 }); // vinyl-faced insulation on the upper walls
  up([pegMesh], pegMat, 'peg', { uvMetres: 0.32, rough: 0.6 }); // perforated board behind the stock
  if (deckMesh) {
    const dm = deckMesh.material as THREE.MeshStandardMaterial;
    // the painted deck seen from 13 m: ribs span between the purlins, so they run along x
    up([deckMesh], dm, 'deck', { rough: 0.62, normal: 0.9 }, m => { for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) { t.center.set(0.5, 0.5); t.rotation = Math.PI / 2; } });
  }
  // cartons: the kraft print (tape, stencils) redrawn over the cardboard scan, with its relief and roughness
  slots.push(MT.slot([dressMesh], dressMat, () => ['card'], (lvl, s) => {
    const sm = s.card;
    if (!sm || !sm.albedo) return null;
    const m = dressMat.clone(); copyPatches(dressMat, m);
    const own = MT.applySet(m, sm, { uvMetres: sm.spec.tile[0], rough: 0.82, albedo: false });
    const k = kraftOver(sm.albedo.image as CanvasImageSource); m.map = k; own.push(k);
    return { mat: m, own };
  }, { owner }));
  // the bear's fur: the fur scan on medium and up, physical sheen on ultra
  slots.push(MT.slot([furMesh], furMat, () => ['fur'], (lvl, s) => {
    const sm = s.fur;
    if (!sm) return null;
    const m = lvl >= 3
      ? new THREE.MeshPhysicalMaterial({ vertexColors: true, sheen: 1, sheenRoughness: 0.5, sheenColor: new THREE.Color(0xe8c99a) })
      : new THREE.MeshStandardMaterial({ vertexColors: true });
    return { mat: m, own: MT.applySet(m, sm, { rough: 0.86 }) };
  }, { owner, key: lvl => (lvl >= 3 ? 'sheen' : '') }));

  // ---------- packaging art: the printed decor atlas replaces the procedural one on medium and up ----------
  // (low keeps the procedural atlas; the printed one's GPU copy replaces it rather than adding to it)
  void TX.preloadFronts();
  slots.push(MT.slot([decorMesh], decorMat, () => ['decor'], (_lvl, s) => {
    const sm = s.decor;
    if (!sm?.albedo) return null;
    const m = decorMat.clone(); copyPatches(decorMat, m);
    const t = MT.tiled(sm.albedo, 1); // its own handle on the shared upload
    m.map = t; m.roughness = 0.42;
    return { mat: m, own: [t] };
  }, { owner, freeBase: [decorT] }));

  // ---------- sponsor posters: gondola ends and bare partition faces, 3:4 prints (medium and up) ----------
  let gone = false;
  const posterMesh = new THREE.Mesh(undefined, undefined);
  let unPosters = () => {};
  {
    const pb = new Batch();
    type Spot = { x: number; y: number; nx: number; ny: number; pw: number; z0: number };
    const spots: Spot[] = [], walls: Spot[] = [];
    const nearCourt = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - 42, a.y - 42) - Math.hypot(b.x - 42, b.y - 42);
    // gondola and endcap ends, nearest the court first (the ends that face the main lanes)
    for (const sp of [...posterSpots].sort(nearCourt)) {
      if (sp.w < 0.95 || sp.top < 1.9) continue;
      const pw = Math.min(1.05, sp.w - 0.16);
      spots.push({ x: sp.x, y: sp.y, nx: sp.nx, ny: sp.ny, pw, z0: Math.max(0.5, Math.min(0.62, sp.top - 0.1 - pw * 4 / 3)) });
    }
    // partition faces halfway between the supergraphics, where nothing stands in front
    const clear = (x: number, y: number) => {
      for (const o of map.solids) { if (o.kind === 'partition' || o.kind === 'outer' || o.kind === 'boards' || o.base > 0.5) continue; if (x > o.x0 - 1.1 && x < o.x1 + 1.1 && y > o.y0 - 1.1 && y < o.y1 + 1.1) return false; }
      for (const d of map.doors) if (x > d.x0 - 2.0 && x < d.x1 + 2.0 && y > d.y0 - 2.0 && y < d.y1 + 2.0) return false;
      return x > 1 && y > 1 && x < STORE - 1 && y < STORE - 1;
    };
    for (const s of map.solids) {
      if (s.kind !== 'partition') continue;
      const alongY = s.axis === 1, a0 = alongY ? s.y0 : s.x0, a1 = alongY ? s.y1 : s.x1;
      for (let a = a0 + 5.2; a <= a1 - 2.6; a += 5.2) for (const f of [-1, 1]) {
        const off = f < 0 ? (alongY ? s.x0 : s.y0) - 0.014 : (alongY ? s.x1 : s.y1) + 0.014;
        const x = alongY ? off : a, y = alongY ? a : off;
        if (!clear(alongY ? off + f * 0.6 : a, alongY ? a : off + f * 0.6)) continue;
        // hung high on the block, clear of the base course scuffs and the eye line of the shelves
        walls.push({ x, y, nx: alongY ? f : 0, ny: alongY ? 0 : f, pw: 1.05, z0: 1.3 });
      }
    }
    // ten on fixture ends, eight on department walls: each of the six prints shows three times
    const onWalls: Spot[] = [];
    for (const w of walls.sort(nearCourt)) if (onWalls.length < 8 && onWalls.every(o => Math.hypot(o.x - w.x, o.y - w.y) > 9)) onWalls.push(w);
    const use = [...spots.slice(0, 10), ...onWalls, ...huge];
    let n = 0;
    const place = (uv: (i: number) => [number, number, number, number]) => {
      for (const sp of use) {
        const ph = sp.pw * 4 / 3, rx = sp.ny * sp.pw / 2, rz = -sp.nx * sp.pw / 2; // render right = (ny, 0, -nx)
        const z0 = sp.z0, z1 = sp.z0 + ph;
        pb.plane([sp.x - rx, z0, sp.y - rz], [sp.x + rx, z0, sp.y + rz], [sp.x + rx, z1, sp.y + rz], [sp.x - rx, z1, sp.y - rz], 0xffffff, uv(n++));
      }
    };
    // printed when the tier first allows it, at that tier's size (medium: half), and again at full size if the tier
    // goes up; low hides them and frees the upload (three uploads it again if they come back)
    let tex: THREE.Texture | null = null, built = 0, busy = false;
    posterMesh.matrixAutoUpdate = false; posterMesh.name = 'posters'; posterMesh.receiveShadow = true;
    unPosters = MT.onTier(q => {
      const lvl = MT.levelOf(q), want = lvl >= 2 ? 1 : lvl >= 1 ? 0.5 : 0;
      posterMesh.visible = want > 0;
      if (!want) { tex?.dispose(); return; }
      if (want <= built || busy || !use.length) return;
      busy = true;
      void TX.posterAtlas(want).then(atl => {
        busy = false;
        if (!atl || gone) { atl?.tex.dispose(); return; }
        if (!built) { place(atl.uv); posterMesh.geometry = pb.geometry(); ownExtra.push(posterMesh.geometry); }
        built = want;
        const m = applyCutout(new THREE.MeshStandardMaterial({ map: atl.tex, roughness: 0.36, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
        ownExtra.push(m, atl.tex);
        MT.swapWhenReady([posterMesh], m, [atl.tex], { owner }).promise.then(ok => {
          if (!ok || gone) return;
          if (tex && tex !== atl.tex) tex.dispose();
          tex = atl.tex;
          if (!posterMesh.parent) group.add(posterMesh);
        });
      });
    });
  }

  // ---------- props: CC0 models on fixtures, walls and the studio rig, out of anyone's way (props.ts) ----------
  const props = new PropsGfx(map, rackSpots);
  group.add(props.group);
  const unwarm = prewarmPackaging();

  const _col = new THREE.Color();
  return {
    group,
    update(w, time) {
      props.update(); toys.update(time);
      rocket.rotation.y = time * 0.25;
      rocket.position.y = ROCKET_Y + Math.sin(time * 0.8) * 0.08;
      const fl = rocket.getObjectByName('flame')!; fl.scale.set(1 + Math.sin(time * 31) * 0.12, 1 + Math.sin(time * 23) * 0.2, 1 + Math.sin(time * 31) * 0.12);
      const pulse = 0.5 + 0.5 * Math.sin(time * 9);
      for (const s of shutters) {
        const ca = !!w && w.closed[s.a], cb = !!w && w.closed[s.b];
        const down = ca || cb;
        s.k += ((down ? 1 : 0) - s.k) * 0.14;
        s.mesh.visible = s.k > 0.01;
        s.mesh.scale.y = Math.max(0.001, s.k); s.mesh.position.y = 3.0 - 1.5 * s.k;
        for (const b of s.beacon) {
          const dp = b.userData.side as number;
          const warn = !!w && (w.warn[dp] >= 0 || w.closed[dp]);
          (b.material as THREE.MeshBasicMaterial).color.copy(warn ? _col.setRGB(0.3 + 3.4 * pulse, 0.05, 0.03) : _col.setRGB(0.3, 0.07, 0.06));
        }
      }
      for (const a of arrows) {
        const on = !!w && w.warn[a.from] >= 0 && !w.closed[a.from] && !w.closed[a.to];
        const mat = a.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity += ((on ? 0.92 : 0) - mat.opacity) * 0.12;
        a.mesh.visible = mat.opacity > 0.02;
        if (a.mesh.visible) a.tex.offset.x = -(time * 1.4) % 1;
      }
      for (let d = 0; d < 9; d++) {
        const mat = lockMat[d], target = w && w.closed[d] ? 0.62 : w && w.warn[d] >= 0 ? 0.1 + 0.1 * pulse : 0;
        mat.opacity += (target - mat.opacity) * 0.08;
        if (w && w.warn[d] >= 0 && !w.closed[d]) mat.color.setHex(0x8a0d16); else mat.color.setHex(0x12090b);
        (mat as any)._mesh.visible = mat.opacity > 0.01;
      }
      const cr = w ? w.carpetR : Infinity;
      const showCarpet = isFinite(cr) && cr < 60;
      carpet.visible = carpetOut.visible = showCarpet;
      if (showCarpet) { carpet.scale.setScalar(cr); carpetOut.scale.setScalar(cr); (carpet.material as THREE.MeshBasicMaterial).opacity = 0.75 + 0.25 * pulse; }
    },
    // the blurred floor reflection does not need roof steel, pegboard, cartons, props or shafts
    mirrorHide: (MIRROR_HIDE.length = 0, MIRROR_HIDE.push(floor, carpet, carpetOut, roofMesh, pegMesh, dressMesh, propMesh, furMesh, props.group, toys.group, ...(shaftMesh ? [shaftMesh] : [])), MIRROR_HIDE),
    // shadows are off on the low tier: the light shafts go with them
    setShadows(on) { fixMesh.castShadow = on; propMesh.castShadow = on; furMesh.castShadow = on; props.setShadows(on); toys.setShadows(on); shaftG.visible = on; },
    ready: () => MT.settledAll().then(() => props.ready()),
    night(n) {
      for (const t of nightT) t.dispose(); nightT = [];
      const small = n ? TX.nightTex(n, false) : null, big = n ? TX.nightTex(n, true) : null;
      for (const t of [small, big]) if (t) { t.anisotropy = maxAniso; nightT.push(t); }
      for (const u of murals) { const t = n && (u.i === 5 || u.i === 2 || n.all) ? (u.i === 5 || u.i === 1 || u.i === 3 ? small! : big!) : u.own; u.mat.map = t; u.mat.emissiveMap = t; }
    },
    thin() { group.traverse(o => (o as THREE.Mesh).geometry?.dispose()); ft.color.dispose(); ft.rough.dispose(); },
    dispose() { gone = true; unwarm(); unPosters(); for (const s of slots) s.dispose(); props.dispose(); toys.dispose(); MT.cancelSwaps(owner); for (const o of ownExtra) o.dispose(); group.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); }); },
  };
}

// ---------- checkout hardware ----------
const PUTTY = 0xcdc3a9, POS_DARK = 0x2c2f35, VFD = new THREE.Color(0.14, 0.62, 0.46), CHROME = 0xd5dbe3, LASER = new THREE.Color(2.4, 0.16, 0.1);
const _box = new THREE.BoxGeometry(1, 1, 1), _pm = new THREE.Matrix4(), _pr = new THREE.Matrix4(), _ps = new THREE.Matrix4(), _pq = new THREE.Matrix4();
/**
 * An electronic cash register of the period, at sim (x, y) on a counter at height z, front (keyboard) toward
 * sim -y turned by yaw: cash drawer, keyboard sloping to the front, printer housing with the operator readout.
 */
function cashRegister(b: Batch, glow: Batch, x: number, y: number, z: number, yaw: number) {
  _pr.makeRotationY(yaw).setPosition(x, z, y);
  // part: a box of size (w, h, d) centred at (px, py, pz) in the register's frame (render axes, front -z), tilted by tilt about x
  const part = (bb: Batch, w: number, h: number, d: number, px: number, py: number, pz: number, tilt: number, color: THREE.ColorRepresentation) => {
    _pm.copy(_pr).multiply(_pq.makeTranslation(px, py, pz)).multiply(_pq.makeRotationX(tilt)).multiply(_ps.makeScale(w, h, d));
    bb.add(_box, _pm, color);
  };
  // the keyboard deck slopes down to the front: a point v along it and lift above it, as (y, z)
  const t = -0.3, on = (v: number, lift: number): [number, number] => [0.14 - v * Math.sin(t) + lift * Math.cos(t), -0.06 + v * Math.cos(t) + lift * Math.sin(t)];
  part(b, 0.42, 0.11, 0.44, 0, 0.055, 0, 0, PUTTY); // drawer
  part(b, 0.38, 0.012, 0.004, 0, 0.07, -0.221, 0, POS_DARK); // drawer seam
  part(b, 0.4, 0.05, 0.27, 0, 0.14, -0.06, t, 0xc4baa0); // keyboard deck
  part(b, 0.33, 0.012, 0.2, 0, ...on(0, 0.03), t, POS_DARK); // keys
  part(b, 0.06, 0.014, 0.05, 0.12, ...on(-0.07, 0.037), t, 0x9c2a22); // total key
  part(b, 0.42, 0.12, 0.16, 0, 0.17, 0.14, 0, PUTTY); // printer housing
  part(b, 0.2, 0.07, 0.05, -0.06, 0.265, 0.12, 0, POS_DARK); // readout
  part(b, 0.07, 0.05, 0.004, 0.13, 0.255, 0.16, 0, 0xf1efe6); // receipt
  part(glow, 0.17, 0.035, 0.004, -0.06, 0.268, 0.0935, 0, VFD);
}

function stairs(b: Batch, s: Slope) {
  if (s.piece >= 0) return;
  const n = 5, h = s.h1 - s.h0;
  for (let i = 0; i < n; i++) {
    const t0 = i / n;
    let x0 = s.x0, x1 = s.x1, y0 = s.y0, y1 = s.y1;
    if (s.dir === 0) x0 = s.x0 + (s.x1 - s.x0) * t0;
    else if (s.dir === 2) x1 = s.x1 - (s.x1 - s.x0) * t0;
    else if (s.dir === 1) y0 = s.y0 + (s.y1 - s.y0) * t0;
    else y1 = s.y1 - (s.y1 - s.y0) * t0;
    const z0 = s.h0 + (h * i) / n, z1 = s.h0 + (h * (i + 1)) / n;
    bx(b, x0, y0, x1, y1, z0, z1 - 0.03, STEEL_DK);
    bx(b, x0, y0, x1, y1, z1 - 0.03, z1, i === n - 1 ? 0x566176 : YELLOW);
  }
}

function makeKraft(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${0.02 + Math.random() * 0.05})`; g.fillRect(Math.random() * 128, Math.random() * 128, 2 + Math.random() * 12, 1); }
  g.fillStyle = 'rgba(255,255,255,0.75)'; g.fillRect(0, 54, 128, 18); // tape
  g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, 125, 125);
  g.fillStyle = 'rgba(0,0,0,0.42)'; g.fillRect(12, 92, 30, 5); g.fillRect(12, 102, 48, 5); g.fillRect(92, 14, 22, 22);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
// The carton print over the corrugated-board scan: the scan becomes a near-white neutral detail (the carton
// tones are vertex colours), then the tape and stencils go on top as in makeKraft.
function kraftOver(scan: CanvasImageSource): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#efefef'; g.fillRect(0, 0, 256, 256);
  g.filter = 'grayscale(1) brightness(1.7) contrast(0.7)';
  try { g.drawImage(scan, 0, 0, 256, 256); } catch { /* a stand-in map (materials.ts compiles ahead with 1x1 data) */ }
  g.filter = 'none';
  g.fillStyle = 'rgba(255,255,255,0.72)'; g.fillRect(0, 108, 256, 36); // tape
  g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 6; g.strokeRect(3, 3, 250, 250);
  g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(24, 184, 60, 10); g.fillRect(24, 204, 96, 10); g.fillRect(184, 28, 44, 44);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function shutterTex(label: string): THREE.Texture {
  // ribbed roller door: one tile is 3 m wide and the full 3 m height
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#8b96a4'; g.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 20) {
    const gr = g.createLinearGradient(0, y, 0, y + 20);
    gr.addColorStop(0, 'rgba(255,255,255,0.28)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.02)'); gr.addColorStop(0.8, 'rgba(0,0,0,0.26)'); gr.addColorStop(1, 'rgba(0,0,0,0.5)');
    g.fillStyle = gr; g.fillRect(0, y, 512, 20);
  }
  // guide shadows at the tile edges, hazard rail at the foot
  const eg = g.createLinearGradient(0, 0, 512, 0); eg.addColorStop(0, 'rgba(0,0,0,0.25)'); eg.addColorStop(0.04, 'rgba(0,0,0,0)'); eg.addColorStop(0.96, 'rgba(0,0,0,0)'); eg.addColorStop(1, 'rgba(0,0,0,0.25)');
  g.fillStyle = eg; g.fillRect(0, 0, 512, 512);
  g.fillStyle = '#f5c400'; g.fillRect(0, 462, 512, 50);
  g.fillStyle = '#1d222b'; for (let x = -50; x < 512; x += 64) { g.beginPath(); g.moveTo(x, 512); g.lineTo(x + 32, 512); g.lineTo(x + 82, 462); g.lineTo(x + 50, 462); g.closePath(); g.fill(); }
  g.fillStyle = '#1c3f9a'; g.fillRect(116, 200, 280, 76);
  g.fillStyle = '#fff'; g.font = '700 50px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, 256, 240, 250);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.wrapS = THREE.RepeatWrapping;
  return t;
}
void ITEMS;

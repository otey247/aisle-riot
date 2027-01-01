// Map 01 / The Big Box — one public floor, eight departments looping around the Demo Court.
import { D, STORE, ITEMS, ItemKind, DeptId, DEPT } from './defs';
import { Rng } from './util';
import { SPOTS, carry, carryRect, palletsOn, planOf, shutOf, swing, turn } from './floor';

export type FixKind =
  | 'outer' | 'partition' | 'gondola' | 'wallshelf' | 'lowrack' | 'counter' | 'softbin' | 'pallet' | 'boards' | 'platform'
  | 'pedestal' | 'house' | 'belt' | 'kiosk' | 'standee' | 'table' | 'tower' | 'island' | 'endcap' | 'season' | 'rack';

export interface Solid {
  id: number;
  x0: number; y0: number; x1: number; y1: number;
  top: number;
  base: number; // floor height the fixture stands on (pedestals on platforms)
  kind: FixKind;
  walk: boolean; // can stand on top
  vault: boolean; // pedestrians can scramble over / onto
  tall: boolean; // blocks shots and sightlines
  dept: DeptId;
  axis: 0 | 1; // long axis: 0 = x, 1 = y
  face?: number; // for one-sided fixtures: outward dir index 0:+x 1:+y 2:-x 3:-y
}
export interface Slope {
  x0: number; y0: number; x1: number; y1: number;
  dir: 0 | 1 | 2 | 3; // rises toward +x, +y, -x, -y
  h0: number; h1: number;
  cart: boolean; // carts may use it (ramps) or treat it as a wall (stairs)
  piece: number; // owning build piece id or -1
}
export interface Bay {
  id: number;
  x: number; y: number; // shelf face centre
  nx: number; ny: number; // outward normal; 0,0 = reachable from all sides
  len: number; // face length
  z: number; // lowest shelf height
  levels: number;
  depth: number; // usable shelf depth
  kind: ItemKind;
  cap: number;
  items: number[];
  dept: DeptId;
  solid: number;
  ax: number; ay: number; // stand point for sweeping
  px: number; py: number; cartOk: boolean; // where a cart parks for this bay, and whether it can sweep from there
  feature: boolean;
}
export interface Dress { x: number; y: number; nx: number; ny: number; len: number; z: number; levels: number; depth: number; solid: number; }
export interface Door { id: number; x0: number; y0: number; x1: number; y1: number; a: DeptId; b: DeptId; axis: 0 | 1; court: boolean; cx: number; cy: number; }
export interface SpawnBay { id: number; x: number; y: number; yaw: number; cartX: number; cartY: number; rackX: number; rackY: number; dept: DeptId; door: number; }
export interface Rect { x0: number; y0: number; x1: number; y1: number; }

export interface StoreMap {
  solids: Solid[];
  slopes: Slope[];
  bays: Bay[];
  doors: Door[];
  spawns: SpawnBay[];
  lanes: Rect[]; // marked aisle centres: keep clear
  doorZones: Rect[];
  pads: Rect[]; // spawn and return pads
  rideSpots: { x: number; y: number; yaw: number }[];
  recovery: { x: number; y: number }[]; // per dept
  hash: Int32Array[]; // spatial hash of solid indices
  startStock: { kind: ItemKind; bay: number }[];
  stripes: Rect[]; // red floor stripe to the Court
  dress: Dress[];
  /** which floor this is, and which department stands in each room (floor.ts). `dept` everywhere is the room */
  floor: number; plan: DeptId[];
  /** the room that is boarded up tonight, or -1 */
  shut: number;
}

export const HASH_CELL = 2;
export const HASH_ORG = -10;
export const HASH_N = 52;

export function deptAt(x: number, y: number): DeptId {
  const c = x < D ? 0 : x < 2 * D ? 1 : 2;
  const r = y < D ? 0 : y < 2 * D ? 1 : 2;
  return (r * 3 + c) as DeptId;
}
export function deptRect(d: number): Rect {
  const c = d % 3, r = (d / 3) | 0;
  return { x0: c * D, y0: r * D, x1: (c + 1) * D, y1: (r + 1) * D };
}
export function deptCenter(d: number) { const r = deptRect(d); return { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 }; }

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];

/** what stands about on pallets: the big boxes */
const PALLET: ItemKind[] = ['plush', 'pillow', 'bricks', 'dollhouse', 'playhouse'];

export function buildMap(floor = 0): StoreMap {
  const solids: Solid[] = [];
  const slopes: Slope[] = [];
  const bays: Bay[] = [];
  const doors: Door[] = [];
  const spawns: SpawnBay[] = [];
  const lanes: Rect[] = [];
  const doorZones: Rect[] = [];
  const pads: Rect[] = [];
  const stripes: Rect[] = [];
  const startStock: { kind: ItemKind; bay: number }[] = [];
  const dress: Dress[] = [];

  function solid(x0: number, y0: number, x1: number, y1: number, top: number, kind: FixKind, o: Partial<Solid> = {}): Solid {
    const s: Solid = {
      id: solids.length, x0, y0, x1, y1, top, base: 0, kind,
      walk: false, vault: false, tall: top >= 1.4,
      dept: deptAt((x0 + x1) / 2, (y0 + y1) / 2),
      axis: x1 - x0 >= y1 - y0 ? 0 : 1, ...o,
    };
    s.id = solids.length;
    solids.push(s);
    return s;
  }
  // A row of bays along a face running from (x0,y0) to (x1,y1) with outward normal dir.
  // A null kind leaves that segment as set dressing (plain shipping cartons, not stock).
  type K = ItemKind | null;
  let smallN = 0;
  function face(s: Solid, x0: number, y0: number, x1: number, y1: number, dir: number, kinds: K[], o: { seg?: number; n?: number; z?: number; levels?: number; depth?: number; feature?: boolean; keep?: boolean } = {}) {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.round(len / (o.seg ?? 2)));
    const [nx, ny] = DIRS[dir];
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      let kind = kinds[i % kinds.length];
      // small boxes are the premium stock: only some facings carry them, the rest is dressing
      if (kind && ITEMS[kind].bulk === 1 && !ITEMS[kind].gadget && !o.keep && !o.feature && o.n === undefined) { smallN++; if (smallN % 5 !== 0 && smallN % 5 !== 3) kind = null; }
      const z = o.z ?? (s.top > 1.8 ? 0.42 : s.top), levels = o.levels ?? (s.top > 1.8 ? 2 : 1), depth = o.depth ?? 0.5;
      const bx = x0 + (x1 - x0) * t, by = y0 + (y1 - y0) * t;
      if (!kind) { dress.push({ x: bx, y: by, nx, ny, len: len / n, z, levels, depth, solid: s.id }); continue; }
      const def = ITEMS[kind];
      const b: Bay = {
        id: bays.length, x: bx, y: by, nx, ny, len: len / n, z, levels, depth,
        kind, cap: def.cap, items: [], dept: s.dept, solid: s.id, ax: 0, ay: 0, px: 0, py: 0, cartOk: false, feature: !!o.feature,
      };
      b.ax = b.x + nx * 0.85; b.ay = b.y + ny * 0.85;
      bays.push(b);
      const count = o.n ?? (def.gadget ? 2 : def.bulk === 1 ? (o.keep ? 2 : 3) : def.bulk === 2 ? 2 : 1);
      for (let k = 0; k < count; k++) startStock.push({ kind, bay: b.id });
    }
  }
  const mix = (...k: K[]) => k;
  const _ = null;

  // Double-sided tall gondola, 1.2 deep.
  function gondola(x0: number, y0: number, x1: number, y1: number, a: K[], b: K[], o: { ends?: K[]; top?: number; kind?: FixKind } = {}) {
    const s = solid(x0, y0, x1, y1, o.top ?? 2.2, o.kind ?? 'gondola');
    const fo = { depth: 0.5 };
    if (s.axis === 0) {
      face(s, x0, y0, x1, y0, 3, a, fo); face(s, x0, y1, x1, y1, 1, b, fo);
      if (o.ends) { face(s, x0, y0, x0, y1, 2, [o.ends[0]], fo); face(s, x1, y0, x1, y1, 0, [o.ends[1 % o.ends.length]], fo); }
    } else {
      face(s, x0, y0, x0, y1, 2, a, fo); face(s, x1, y0, x1, y1, 0, b, fo);
      if (o.ends) { face(s, x0, y0, x1, y0, 3, [o.ends[0]], fo); face(s, x0, y1, x1, y1, 1, [o.ends[1 % o.ends.length]], fo); }
    }
    return s;
  }
  // Single-sided shelving against a wall.
  function wallShelf(x0: number, y0: number, x1: number, y1: number, dir: number, kinds: K[], seg = 2) {
    const s = solid(x0, y0, x1, y1, 2.4, 'wallshelf', { face: dir });
    // the two-bay shelves flanking a contestant door are the opening assortment: always stocked
    const o = { seg, keep: Math.max(x1 - x0, y1 - y0) <= 4.01 };
    if (dir === 1) face(s, x0, y1, x1, y1, 1, kinds, o);
    else if (dir === 3) face(s, x0, y0, x1, y0, 3, kinds, o);
    else if (dir === 0) face(s, x1, y0, x1, y1, 0, kinds, o);
    else face(s, x0, y0, x0, y1, 2, kinds, o);
    return s;
  }
  function lowRack(x0: number, y0: number, x1: number, y1: number, a: K[], b: K[], kind: FixKind = 'lowrack', top = 1.2) {
    const s = solid(x0, y0, x1, y1, top, kind);
    const fo = top <= 1.0 ? { z: top, levels: 1, depth: 0.5 } : { z: 0.38, levels: 2, depth: 0.42 };
    if (s.axis === 0) { face(s, x0, y0, x1, y0, 3, a, fo); face(s, x0, y1, x1, y1, 1, b, fo); }
    else { face(s, x0, y0, x0, y1, 2, a, fo); face(s, x1, y0, x1, y1, 0, b, fo); }
    return s;
  }
  function omni(s: Solid, kind: ItemKind, n?: number, feature = false) {
    const def = ITEMS[kind];
    const cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2;
    const b: Bay = {
      id: bays.length, x: cx, y: cy, nx: 0, ny: 0, len: Math.min(s.x1 - s.x0, s.y1 - s.y0) - 0.3,
      z: s.top, levels: 1, depth: Math.min(s.x1 - s.x0, s.y1 - s.y0) - 0.3, kind, cap: def.cap, items: [],
      dept: s.dept, solid: s.id, ax: cx, ay: s.y1 + 0.6, px: 0, py: 0, cartOk: false, feature,
    };
    bays.push(b);
    const count = n ?? (def.bulk === 1 ? 3 : def.bulk === 2 ? 2 : 1);
    for (let k = 0; k < count; k++) startStock.push({ kind, bay: b.id });
    return b;
  }

  // ---------- Shell: outer walls with recessed contestant doors ----------
  const W = 1; // wall thickness
  const H = 5.2;
  const alcoves: { side: number; a: number; dept: DeptId }[] = [
    { side: 3, a: 13, dept: DEPT.games }, { side: 2, a: 13, dept: DEPT.games },
    { side: 3, a: 63, dept: DEPT.wheels }, { side: 0, a: 13, dept: DEPT.wheels },
    { side: 2, a: 63, dept: DEPT.dolls }, { side: 1, a: 13, dept: DEPT.dolls },
    { side: 0, a: 63, dept: DEPT.party }, { side: 1, a: 63, dept: DEPT.party },
  ];
  // side: 3 = north wall (y<0), 1 = south, 2 = west, 0 = east
  function outerRun(side: number) {
    const cuts = alcoves.filter(a => a.side === side).map(a => a.a).sort((p, q) => p - q);
    let from = -W;
    const segs: [number, number][] = [];
    for (const c of cuts) { segs.push([from, c]); from = c + 8; }
    segs.push([from, STORE + W]);
    for (const [a, b] of segs) {
      if (side === 3) solid(a, -W, b, 0, H, 'outer', { face: 1 });
      else if (side === 1) solid(a, STORE, b, STORE + W, H, 'outer', { face: 3 });
      else if (side === 2) solid(-W, a, 0, b, H, 'outer', { face: 0 });
      else solid(STORE, a, STORE + W, b, H, 'outer', { face: 2 });
    }
  }
  for (let s = 0; s < 4; s++) outerRun(s);
  alcoves.forEach((al, door) => {
    const a = al.a, dp = 5;
    // map local (u along wall, v outward depth) to world
    const P = (u: number, v: number): [number, number] =>
      al.side === 3 ? [u, -v] : al.side === 1 ? [u, STORE + v] : al.side === 2 ? [-v, u] : [STORE + v, u];
    const box = (u0: number, v0: number, u1: number, v1: number, o: Partial<Solid> = {}) => {
      const [xa, ya] = P(u0, v0), [xb, yb] = P(u1, v1);
      return solid(Math.min(xa, xb), Math.min(ya, yb), Math.max(xa, xb), Math.max(ya, yb), H, 'outer', { dept: al.dept, ...o });
    };
    box(a - W, 0, a, dp + W); box(a + 8, 0, a + 8 + W, dp + W); box(a, dp, a + 8, dp + W);
    const inward = al.side === 3 ? Math.PI / 2 : al.side === 1 ? -Math.PI / 2 : al.side === 2 ? 0 : Math.PI;
    for (let k = 0; k < 2; k++) {
      const u = a + 2 + k * 4;
      const [sx, sy] = P(u - 0.75, 2.5), [cx, cy] = P(u + 0.55, 2.2), [rx, ry] = P(u, dp - 0.35);
      spawns.push({ id: spawns.length, x: sx, y: sy, yaw: inward, cartX: cx, cartY: cy, rackX: rx, rackY: ry, dept: al.dept, door });
      const [r0x, r0y] = P(u - 0.8, dp - 1.1), [r1x, r1y] = P(u + 0.8, dp);
      const rk = solid(Math.min(r0x, r1x), Math.min(r0y, r1y), Math.max(r0x, r1x), Math.max(r0y, r1y), 1.3, 'rack', { dept: al.dept, tall: false });
      rk.face = (al.side + 2) % 4;
    }
    const [p0x, p0y] = P(a, -1.5), [p1x, p1y] = P(a + 8, dp);
    pads.push({ x0: Math.min(p0x, p1x), y0: Math.min(p0y, p1y), x1: Math.max(p0x, p1x), y1: Math.max(p0y, p1y) });
    // connector lane from the door mouth to the perimeter line
    const [l0x, l0y] = P(a + 4 - 1.2, 0), [l1x, l1y] = P(a + 4 + 1.2, -6);
    lanes.push({ x0: Math.min(l0x, l1x), y0: Math.min(l0y, l1y), x1: Math.max(l0x, l1x), y1: Math.max(l0y, l1y) });
  });

  // ---------- Partitions and doorways ----------
  const PH = 3.8;
  function partition(axis: 0 | 1, at: number, cuts: { a: number; b: number; da: DeptId; db: DeptId; court: boolean }[]) {
    let from = 0;
    for (const c of cuts) {
      if (axis === 0) solid(at - 0.5, from, at + 0.5, c.a, PH, 'partition'); else solid(from, at - 0.5, c.a, at + 0.5, PH, 'partition');
      const d: Door = axis === 0
        ? { id: doors.length, x0: at - 0.5, y0: c.a, x1: at + 0.5, y1: c.b, a: c.da, b: c.db, axis: 0, court: c.court, cx: at, cy: (c.a + c.b) / 2 }
        : { id: doors.length, x0: c.a, y0: at - 0.5, x1: c.b, y1: at + 0.5, a: c.da, b: c.db, axis: 1, court: c.court, cx: (c.a + c.b) / 2, cy: at };
      doors.push(d);
      doorZones.push(axis === 0 ? { x0: at - 2, y0: c.a, x1: at + 2, y1: c.b } : { x0: c.a, y0: at - 2, x1: c.b, y1: at + 2 });
      from = c.b;
    }
    if (axis === 0) solid(at - 0.5, from, at + 0.5, STORE, PH, 'partition'); else solid(from, at - 0.5, STORE, at + 0.5, PH, 'partition');
  }
  const P0 = 2.5, P1 = 9.5, Q0 = 74.5, Q1 = 81.5, C0 = 37, C1 = 47;
  partition(0, 28, [
    { a: P0, b: P1, da: DEPT.games, db: DEPT.plush, court: false },
    { a: C0, b: C1, da: DEPT.building, db: DEPT.court, court: true },
    { a: Q0, b: Q1, da: DEPT.dolls, db: DEPT.checkouts, court: false },
  ]);
  partition(0, 56, [
    { a: P0, b: P1, da: DEPT.plush, db: DEPT.wheels, court: false },
    { a: C0, b: C1, da: DEPT.court, db: DEPT.sports, court: true },
    { a: Q0, b: Q1, da: DEPT.checkouts, db: DEPT.party, court: false },
  ]);
  partition(1, 28, [
    { a: P0, b: P1, da: DEPT.games, db: DEPT.building, court: false },
    { a: C0, b: C1, da: DEPT.plush, db: DEPT.court, court: true },
    { a: Q0, b: Q1, da: DEPT.wheels, db: DEPT.sports, court: false },
  ]);
  partition(1, 56, [
    { a: P0, b: P1, da: DEPT.building, db: DEPT.dolls, court: false },
    { a: C0, b: C1, da: DEPT.court, db: DEPT.checkouts, court: true },
    { a: Q0, b: Q1, da: DEPT.sports, db: DEPT.party, court: false },
  ]);

  // ---------- Marked aisles ----------
  const L = 1.2;
  lanes.push({ x0: 6 - L, y0: 6 - L, x1: 78 + L, y1: 6 + L }, { x0: 6 - L, y0: 78 - L, x1: 78 + L, y1: 78 + L });
  lanes.push({ x0: 6 - L, y0: 6 - L, x1: 6 + L, y1: 78 + L }, { x0: 78 - L, y0: 6 - L, x1: 78 + L, y1: 78 + L });
  lanes.push({ x0: 42 - L, y0: 6, x1: 42 + L, y1: 78 }, { x0: 6, y0: 42 - L, x1: 78, y1: 42 + L });
  stripes.push({ x0: 41.7, y0: 6, x1: 42.3, y1: 30 }, { x0: 41.7, y0: 54, x1: 42.3, y1: 78 }, { x0: 6, y0: 41.7, x1: 30, y1: 42.3 }, { x0: 54, y0: 41.7, x1: 78, y1: 42.3 });

  const G: ItemKind = 'game', S: ItemKind = 'surprise';

  // ---------- Games & Gadgets (NW) ----------
  wallShelf(1, 0, 9, 0.8, 1, mix(G, _, S, _));
  wallShelf(9, 0, 13, 0.8, 1, mix(G, 'bricks'));
  wallShelf(21, 0, 25, 0.8, 1, mix('blaster', S));
  wallShelf(0, 1, 0.8, 9, 0, mix(_, G, _, G));
  wallShelf(0, 9, 0.8, 13, 0, mix(G, 'track'));
  wallShelf(0, 21, 0.8, 25, 0, mix('noodle', S));
  lowRack(9.5, 10.5, 15.5, 11.7, mix(G, _, S), mix(_, G, _), 'counter', 1.0);
  lowRack(20.5, 10.5, 26.5, 11.7, mix(_, G, _), mix(S, _, G), 'counter', 1.0);
  solid(10, 16, 13.05, 19.5, 0.9, 'platform', { walk: true, vault: true, tall: false });
  const gp = solid(14, 16, 27.5, 19.5, 0.9, 'platform', { walk: true, vault: true, tall: false });
  slopes.push({ x0: 17, y0: 13.6, x1: 20, y1: 16, dir: 1, h0: 0, h1: 0.9, cart: false, piece: -1 });
  slopes.push({ x0: 17, y0: 19.5, x1: 20, y1: 21.9, dir: 3, h0: 0, h1: 0.9, cart: false, piece: -1 });
  for (const [px, k] of [[15.6, 'blaster'], [22.5, G], [25.5, S]] as [number, ItemKind][]) {
    const p = solid(px - 0.5, 17.25, px + 0.5, 18.25, 1.75, 'pedestal', { base: 0.9, tall: false, dept: gp.dept });
    omni(p, k, k === 'blaster' ? 1 : 4);
  }
  gondola(9.5, 23.3, 15.5, 24.5, mix(G, _, _), mix(_, S, _), { ends: ['blaster', _] });
  gondola(21, 23.3, 26.5, 24.5, mix(_, G, _), mix(G, _, _), { ends: ['marbles', 'bat'] });
  wallShelf(11, 26.7, 27, 27.5, 3, mix(_, G, _, S, _, G, _, _));

  // ---------- Plush Parade (N) ----------
  wallShelf(29.5, 0, 54.5, 0.8, 1, mix(_, 'plush', _, 'pillow', _, S, _, 'plush', _, 'pillow', _, 'plush'), 25 / 12);
  for (const mir of [0, 1]) {
    const X = (x: number) => (mir ? 84 - x : x);
    const bin = (x: number, y: number, k: ItemKind) => { const s = solid(X(x) - 1, y - 1, X(x) + 1, y + 1, 0.9, 'softbin', { tall: false }); omni(s, k, 2); };
    bin(31, 11.5, 'plush'); bin(35.5, 11.5, 'pillow');
    bin(33.25, 16, 'plush'); bin(37.75, 16, 'plush');
    bin(31, 20.5, 'pillow'); bin(35.5, 20.5, 'plush');
    const a = Math.min(X(29.5), X(36.5)), b = Math.max(X(29.5), X(36.5));
    wallShelf(a, 26.7, b, 27.5, 3, mir ? mix('plush', _, S, _) : mix(_, 'pillow', _, 'plush'), 1.75);
  }

  // ---------- Wheels & Rides (NE) ----------
  wallShelf(59, 0, 63, 0.8, 1, mix(G, 'track'));
  wallShelf(71, 0, 75, 0.8, 1, mix('blaster', S));
  wallShelf(75, 0, 83, 0.8, 1, mix(_, 'track', _, G));
  wallShelf(83.2, 1, 84, 9, 2, mix('track', _, S, _));
  wallShelf(83.2, 9, 84, 13, 2, mix(S, 'bricks'));
  wallShelf(83.2, 21, 84, 25, 2, mix('marbles', G));
  { const isl = solid(62, 15, 70, 19, 1.1, 'island', { tall: false });
    face(isl, 62, 15, 70, 15, 3, mix('track', _, G, _), { z: 1.1, levels: 1, depth: 0.7 });
    face(isl, 62, 19, 70, 19, 1, mix(_, 'track', _, S), { z: 1.1, levels: 1, depth: 0.7 }); }
  gondola(58.5, 24.3, 73.5, 25.5, mix('track', _, _, G, _, 'track', _), mix(_, S, _, 'track', _, G, _));
  wallShelf(58.5, 26.7, 73.5, 27.5, 3, mix(_, 'track', _, S, _, _, G));

  // ---------- Building Yard (W) ----------
  wallShelf(0, 29.5, 0.8, 39.5, 0, mix('bricks', _, 'playhouse', _, 'track'));
  wallShelf(0, 44.5, 0.8, 54.5, 0, mix('track', _, 'tent', _, 'bricks'));
  wallShelf(11, 28.5, 27, 29.3, 1, mix('bricks', _, 'playhouse', _, 'track', _, 'bricks', 'tent'));
  solid(11, 32.5, 14.05, 36, 0.9, 'platform', { walk: true, vault: true, tall: false });
  const bp = solid(15, 32.5, 27.5, 36, 0.9, 'platform', { walk: true, vault: true, tall: false });
  slopes.push({ x0: 8.6, y0: 33.1, x1: 11, y1: 35.4, dir: 0, h0: 0, h1: 0.9, cart: false, piece: -1 });
  slopes.push({ x0: 18, y0: 36, x1: 21, y1: 38.4, dir: 3, h0: 0, h1: 0.9, cart: false, piece: -1 });
  for (const [px, k] of [[17, 'playhouse'], [23, 'bricks'], [26, G]] as [number, ItemKind][]) {
    const p = solid(px - 0.5, 33.75, px + 0.5, 34.75, 1.75, 'pedestal', { base: 0.9, tall: false, dept: bp.dept });
    omni(p, k);
  }
  gondola(11, 46, 12.2, 53.5, mix('bricks', _, 'track', _), mix(_, 'bricks', _, 'tent'));
  gondola(15.6, 46, 16.8, 53.5, mix(_, 'playhouse', _, 'bricks'), mix('track', _, 'bricks', _));
  gondola(20.2, 46, 21.4, 53.5, mix('track', _, 'tent', _), mix(_, 'bricks', _, S));
  gondola(24.8, 46, 26, 53.5, mix(_, 'playhouse', _, 'bricks'), mix('bricks', _, 'track', _));

  // ---------- Demo Court (centre) ----------
  const featureKinds: K[][] = [[S, G, 'dollhouse', _], [G, _, 'blaster', S], [_, 'bat', G, S], [S, G, _, 'playhouse']];
  [[37.5, 37.5], [46.5, 37.5], [37.5, 46.5], [46.5, 46.5]].forEach(([cx, cy], i) => {
    const t = solid(cx - 1.5, cy - 1.5, cx + 1.5, cy + 1.5, 0.8, 'table', { tall: false });
    const fo = { n: undefined as number | undefined, z: 0.8, levels: 1, depth: 1.1, seg: 3, feature: true };
    const f = (x0: number, y0: number, x1: number, y1: number, dir: number, k: K) => face(t, x0, y0, x1, y1, dir, [k ?? S], { ...fo, n: k ? (ITEMS[k].bulk === 1 ? 2 : 1) : 0 });
    f(cx - 1.5, cy - 1.5, cx + 1.5, cy - 1.5, 3, featureKinds[i][0]);
    f(cx + 1.5, cy - 1.5, cx + 1.5, cy + 1.5, 0, featureKinds[i][1]);
    f(cx - 1.5, cy + 1.5, cx + 1.5, cy + 1.5, 1, featureKinds[i][2]);
    f(cx - 1.5, cy - 1.5, cx - 1.5, cy + 1.5, 2, featureKinds[i][3]);
  });
  for (const mx of [0, 1]) for (const my of [0, 1]) {
    const X = (x: number) => (mx ? 84 - x : x), Y = (y: number) => (my ? 84 - y : y);
    const bx = (x0: number, y0: number, x1: number, y1: number, top: number, kind: FixKind) =>
      solid(Math.min(X(x0), X(x1)), Math.min(Y(y0), Y(y1)), Math.max(X(x0), X(x1)), Math.max(Y(y0), Y(y1)), top, kind);
    bx(30.2, 33.6, 33.4, 33.85, 2.3, 'standee');
    bx(34.3, 30.2, 34.55, 33.0, 2.3, 'standee');
    const tw = bx(29, 29, 30.7, 30.7, 3.0, 'tower');
    const dirX = mx ? 2 : 0, dirY = my ? 3 : 1;
    const k: ItemKind[] = [['balls', 'tent'], ['bricks', 'gunk'], ['track', 'noodle'], ['pillow', 'blaster']][mx * 2 + my] as ItemKind[];
    face(tw, mx ? tw.x0 : tw.x1, tw.y0, mx ? tw.x0 : tw.x1, tw.y1, dirX, [k[0]], { seg: 1.7, n: 1 });
    face(tw, tw.x0, my ? tw.y0 : tw.y1, tw.x1, my ? tw.y0 : tw.y1, dirY, [k[1]], { seg: 1.7, n: 1 });
  }

  // ---------- Sports & Foam (E) ----------
  wallShelf(83.2, 29.5, 84, 39.5, 2, mix('bat', 'noodle', 'balls', _, 'blaster'));
  wallShelf(83.2, 44.5, 84, 54.5, 2, mix('balls', 'gunk', 'blaster', _, 'bat'));
  for (const [ry, ka, kb] of [[31, 'bat', 'noodle'], [35.5, 'blaster', 'gunk'], [47.5, 'balls', 'marbles'], [52, 'noodle', 'balls']] as [number, ItemKind, ItemKind][]) {
    const e1 = solid(58, ry - 0.1, 59.2, ry + 1.1, 2.2, 'endcap'); face(e1, 58, ry - 0.1, 58, ry + 1.1, 2, [kb], { seg: 1.2 });
    lowRack(59.2, ry, 65, ry + 1, mix(ka, _, _), mix(_, kb, _));
    const e2 = solid(65, ry - 0.1, 66.2, ry + 1.1, 2.2, 'endcap'); face(e2, 66.2, ry - 0.1, 66.2, ry + 1.1, 0, [_], { seg: 1.2 });
    lowRack(67.8, ry, 73.6, ry + 1, mix(_, _, G), mix(_, ka, _));
    const e3 = solid(73.6, ry - 0.1, 74.8, ry + 1.1, 2.2, 'endcap'); face(e3, 74.8, ry - 0.1, 74.8, ry + 1.1, 0, [ka], { seg: 1.2 });
  }

  // ---------- Dolls & Dress-Up (SW) ----------
  wallShelf(0, 59, 0.8, 63, 0, mix('costume', 'bricks'));
  wallShelf(0, 71, 0.8, 75, 0, mix('noodle', S));
  wallShelf(0, 75, 0.8, 83, 0, mix(_, 'costume', _, 'plush'));
  wallShelf(1, 83.2, 9, 84, 3, mix('costume', _, S, _));
  wallShelf(9, 83.2, 13, 84, 3, mix(S, 'track'));
  wallShelf(21, 83.2, 25, 84, 3, mix('blaster', 'costume'));
  function houseU(x0: number, yBack: number, open: 1 | -1, k1: K, k2: K, k3: K, k4: K) {
    // back wall at yBack, pocket opens toward +y (open=1) or -y (open=-1)
    const b0 = open === 1 ? yBack : yBack - 1, b1 = open === 1 ? yBack + 1 : yBack;
    const back = solid(x0, b0, x0 + 5, b1, 3.2, 'house');
    face(back, x0, open === 1 ? b0 : b1, x0 + 5, open === 1 ? b0 : b1, open === 1 ? 3 : 1, [k1, k2], { seg: 2.5 });
    const s0 = open === 1 ? b1 : b0 - 3, s1 = open === 1 ? b1 + 3 : b0;
    const sl = solid(x0, s0, x0 + 0.8, s1, 3.2, 'house'); face(sl, x0, s0, x0, s1, 2, [k3], { seg: 3 });
    const sr = solid(x0 + 4.2, s0, x0 + 5, s1, 3.2, 'house'); face(sr, x0 + 5, s0, x0 + 5, s1, 0, [k4], { seg: 3 });
  }
  houseU(10, 58.5, 1, 'dollhouse', _, 'costume', _); houseU(20, 58.5, 1, _, 'dollhouse', _, 'costume');
  houseU(10, 73.5, -1, _, 'dollhouse', 'costume', _); houseU(20, 73.5, -1, 'dollhouse', _, _, 'costume');
  gondola(13.5, 65.4, 21.5, 66.6, mix('costume', _, 'dollhouse', _), mix(_, 'plush', _, 'costume'), { ends: [S, 'dollhouse'] });

  // ---------- Checkouts (S) ----------
  for (const xc of [30.5, 33.5, 36.5, 47.5, 50.5, 53.5]) {
    solid(xc - 0.45, 59, xc + 0.45, 63.5, 0.95, 'belt', { vault: true, tall: false });
    const k = solid(xc - 0.6, 63.5, xc + 0.6, 64.7, 1.5, 'kiosk');
    face(k, xc - 0.6, 64.7, xc + 0.6, 64.7, 1, [Math.floor(xc) % 2 ? S : G], { n: 2, seg: 1.2, z: 0.5, levels: 2, depth: 0.3 });
  }
  for (const [x0, x1, f] of [[29.5, 38.5, 0], [45.5, 54.5, 1]]) {
    lowRack(x0, 68, x1, 69, f ? mix(G, _, _, S) : mix(_, S, _, G), f ? mix(_, G, _, _) : mix(S, _, _, G));
    lowRack(x0, 72, x1, 73, f ? mix(_, S, G, _) : mix(G, _, S, _), f ? mix(_, _, S, _) : mix(_, G, _, _));
  }
  wallShelf(29.5, 83.2, 54.5, 84, 3, mix(_, S, _, G, _, _, S, _, G, _, S, _), 25 / 12);

  // ---------- Party & Play (SE) ----------
  wallShelf(83.2, 59, 84, 63, 2, mix(S, 'tent'));
  wallShelf(83.2, 71, 84, 75, 2, mix('gunk', G));
  wallShelf(83.2, 75, 84, 83, 2, mix(_, 'plush', _, 'tent'));
  wallShelf(59, 83.2, 63, 84, 3, mix(G, 'bricks'));
  wallShelf(71, 83.2, 75, 84, 3, mix('blaster', S));
  wallShelf(75, 83.2, 83, 84, 3, mix(_, 'pillow', 'marbles', 'balls'));
  for (const [x0, y0, ka, kb] of [[59, 59, 'tent', 'plush'], [68, 59, 'gunk', 'pillow'], [59, 70, 'plush', 'tent'], [68, 70, 'pillow', 'balls']] as [number, number, ItemKind, ItemKind][]) {
    const s = solid(x0, y0, x0 + 5, y0 + 3, 1.6, 'season');
    const fo = { z: 0.45, levels: 2, depth: 0.5, seg: 2.5 };
    face(s, x0, y0, x0 + 5, y0, 3, [ka, _], fo); face(s, x0, y0 + 3, x0 + 5, y0 + 3, 1, [_, kb], fo);
    face(s, x0, y0, x0, y0 + 3, 2, [x0 < 60 ? S : _], { ...fo, seg: 3 }); face(s, x0 + 5, y0, x0 + 5, y0 + 3, 0, [x0 > 60 ? S : _], { ...fo, seg: 3 });
  }
  wallShelf(56.5, 60, 57.3, 72, 0, mix(_, 'plush', _, S, _, 'tent'));

  // ---------- Getaway cars on the oval ----------
  const rideSpots = [
    { x: 60, y: 12.6, yaw: 0 }, { x: 72, y: 12.6, yaw: Math.PI / 2 },
    { x: 72, y: 21.4, yaw: Math.PI }, { x: 60, y: 21.4, yaw: -Math.PI / 2 },
  ];
  const recovery = [
    { x: 6, y: 6 }, { x: 42, y: 6 }, { x: 78, y: 6 },
    { x: 6, y: 42 }, { x: 42, y: 34 }, { x: 78, y: 42 },
    { x: 6, y: 78 }, { x: 42, y: 78 }, { x: 78, y: 78 },
  ];

  // ---------- The floor plan: each department goes to the room it has tonight ----------
  const plan = planOf(floor), to: number[] = [];
  plan.forEach((d, room) => { to[d] = room; });
  if (plan.some((d, room) => d !== room)) {
    const stays = new Set<FixKind>(['outer', 'partition', 'rack']);
    const go = to.map((room, d) => carry(d, room)), moves = solids.map(s => !stays.has(s.kind) && s.dept !== DEPT.court);
    const dirOf = (nx: number, ny: number) => DIRS.findIndex(d => d[0] === nx && d[1] === ny);
    const face2 = (o: Dress | Bay, c: ReturnType<typeof carry>) => { [o.x, o.y] = c(o.x, o.y); if (o.nx || o.ny) [o.nx, o.ny] = DIRS[turn(c, dirOf(o.nx, o.ny))]; };
    for (const o of dress) if (moves[o.solid]) face2(o, go[solids[o.solid].dept]);
    for (const b of bays) if (moves[b.solid]) {
      const c = go[b.dept], stand = b.ay - b.y; // (a bin is reached from its south side: world.ts looks for a better one)
      face2(b, c); b.dept = to[b.dept] as DeptId;
      if (b.nx || b.ny) { b.ax = b.x + b.nx * 0.85; b.ay = b.y + b.ny * 0.85; } else { b.ax = b.x; b.ay = b.y + stand; }
    }
    for (const s of slopes) { const c = go[deptAt((s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2)]; carryRect(c, s); s.dir = turn(c, s.dir); }
    for (const r of rideSpots) { const c = go[DEPT.wheels]; r.yaw = swing(c, r.yaw); [r.x, r.y] = c(r.x, r.y); }
    solids.forEach((s, i) => {
      if (!moves[i]) return;
      const c = go[s.dept]; carryRect(c, s); if (s.face !== undefined) s.face = turn(c, s.face);
      s.axis = s.x1 - s.x0 >= s.y1 - s.y0 ? 0 : 1; s.dept = to[s.dept] as DeptId;
    });
  }

  // ---------- A room shut off for building work: boards across its doorways, and nothing on its shelves ----------
  const shut = shutOf(floor);
  if (shut >= 0) {
    for (const d of doors) if (d.a === shut || d.b === shut) solid(d.x0 + (d.axis ? 0 : 0.35), d.y0 + (d.axis ? 0.35 : 0), d.x1 - (d.axis ? 0 : 0.35), d.y1 - (d.axis ? 0.35 : 0), 3, 'boards', { dept: shut as DeptId });
    for (let i = startStock.length - 1; i >= 0; i--) if (bays[startStock[i].bay].dept === shut) startStock.splice(i, 1);
    recovery[shut] = { x: 42, y: 50 }; // (nobody is sent in there)
  }

  // ---------- Pallets of stock left standing on the open floor, clear of the marked aisles and of everything else ----------
  if (palletsOn(floor)) {
    const r = new Rng(0x9a11e7 + floor), wide = 1.9, near = (o: Rect, x0: number, y0: number, x1: number, y1: number, by: number) => o.x1 > x0 - by && o.x0 < x1 + by && o.y1 > y0 - by && o.y0 < y1 + by;
    const go = carry(DEPT.wheels, plan.indexOf(DEPT.wheels)), oval = { x0: 57.6, y0: 10.4, x1: 74.4, y1: 23.6 }; carryRect(go, oval);
    const keep = [...lanes, ...doorZones, ...pads, ...slopes, oval], per = new Array(9).fill(0);
    const points = [...recovery, ...rideSpots, ...SPOTS.map(([x, y]) => { const d = deptAt(x, y), [a, b] = carry(d, plan.indexOf(d))(x, y); return { x: a, y: b }; })];
    for (let n = 0, g = 0; n < 12 && g < 6000; g++) {
      const long = r.next() < 0.5, up = r.next() < 0.5, w = long && !up ? 2.4 : 1.2, h = long && up ? 2.4 : 1.2;
      const x = 1 + r.next() * 80, y = 1 + r.next() * 80, d = deptAt(x + w / 2, y + h / 2);
      if (d === DEPT.court || d === shut || per[d] > 2) continue;
      if (solids.some(o => near(o, x, y, x + w, y + h, wide)) || keep.some(o => near(o, x, y, x + w, y + h, 0.5)) || points.some(p => p.x > x - 1.6 && p.x < x + w + 1.6 && p.y > y - 1.6 && p.y < y + h + 1.6)) continue;
      const s = solid(x, y, x + w, y + h, 1.1, 'pallet', { tall: false });
      for (let k = 0; k < (long ? 2 : 1); k++) {
        const kind = PALLET[r.int(PALLET.length)];
        omni({ ...s, x0: x + (up ? 0 : k * 1.2), x1: x + (up ? w : (k + 1) * 1.2), y0: y + (up ? k * 1.2 : 0), y1: y + (up ? (k + 1) * 1.2 : h) }, kind, ITEMS[kind].bulk === 4 ? 1 : 2);
      }
      per[d]++; n++;
    }
  }

  // ---------- Spatial hash ----------
  const lists: number[][] = [];
  for (let i = 0; i < HASH_N * HASH_N; i++) lists.push([]);
  for (const s of solids) {
    const c0 = Math.max(0, Math.floor((s.x0 - HASH_ORG) / HASH_CELL)), c1 = Math.min(HASH_N - 1, Math.floor((s.x1 - HASH_ORG) / HASH_CELL));
    const r0 = Math.max(0, Math.floor((s.y0 - HASH_ORG) / HASH_CELL)), r1 = Math.min(HASH_N - 1, Math.floor((s.y1 - HASH_ORG) / HASH_CELL));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) lists[r * HASH_N + c].push(s.id);
  }
  const hash = lists.map(l => Int32Array.from(l));

  return { solids, slopes, bays, doors, spawns, lanes, doorZones, pads, rideSpots, recovery, hash, startStock, stripes, dress, floor, plan, shut };
}

export function slopeHeight(s: Slope, x: number, y: number): number {
  const cx = x < s.x0 ? s.x0 : x > s.x1 ? s.x1 : x;
  const cy = y < s.y0 ? s.y0 : y > s.y1 ? s.y1 : y;
  let t: number;
  switch (s.dir) {
    case 0: t = (cx - s.x0) / (s.x1 - s.x0); break;
    case 1: t = (cy - s.y0) / (s.y1 - s.y0); break;
    case 2: t = (s.x1 - cx) / (s.x1 - s.x0); break;
    default: t = (s.y1 - cy) / (s.y1 - s.y0); break;
  }
  return s.h0 + (s.h1 - s.h0) * t;
}

// Where the idx-th box of a bay sits on the shelf (render + pickup origin).
export function baySlot(b: Bay, idx: number, out: { x: number; y: number; z: number; yaw: number }) {
  const def = ITEMS[b.kind];
  const w = def.size[0], h = def.size[1], d = def.size[2];
  if (b.nx === 0 && b.ny === 0) {
    // table / bin: grid on top
    const per = Math.max(1, Math.floor(b.len / (w + 0.06)));
    const col = idx % per, row = Math.floor(idx / per) % Math.max(1, Math.floor(b.depth / (d + 0.06)));
    const layer = Math.floor(idx / (per * Math.max(1, Math.floor(b.depth / (d + 0.06)))));
    out.x = b.x + (col - (per - 1) / 2) * (w + 0.06);
    out.y = b.y + (row - (Math.max(1, Math.floor(b.depth / (d + 0.06))) - 1) / 2) * (d + 0.06);
    out.z = b.z + layer * h; out.yaw = 0;
    return out;
  }
  const tx = -b.ny, ty = b.nx;
  const usable = b.len - 0.16;
  const perRow = Math.max(1, Math.floor(usable / (w + 0.04)));
  const deep = Math.max(1, Math.min(2, Math.floor(b.depth / (d + 0.02))));
  const perLevel = perRow * (b.levels > 1 ? 1 : deep);
  const level = Math.min(b.levels - 1, Math.floor(idx / perLevel));
  const within = idx - level * perLevel;
  const col = within % perRow, lay = Math.floor(within / perRow);
  const off = (col - (perRow - 1) / 2) * (w + 0.04);
  const inset = b.levels > 1 ? d / 2 + 0.05 + lay * 0 : d / 2 + 0.06 + lay * (d + 0.02);
  out.x = b.x + tx * off - b.nx * inset;
  out.y = b.y + ty * off - b.ny * inset;
  out.z = b.z + level * 0.78 + (b.levels > 1 ? lay * h : 0);
  out.yaw = Math.atan2(b.ny, b.nx);
  return out;
}

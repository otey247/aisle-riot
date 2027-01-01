// Toys out of their boxes, all over the store: giants hung from the roof and stood on the walls, display models on top
// of the aisles and racking, loose ones along the dressing shelves, heaps in the plush bins, and a railway overhead.
//
// Dressing only. Nothing here stands on floor or on a deck anyone can walk on, and nothing here is stock: loose toys
// sit behind the grey-railed shelves' retaining bar and a shade darker than what is for the taking.
//
// Everything still is merged per area and per kind of place, so frustum culling works by area and each area costs one
// draw call; the small stuff drops out past a distance that depends on the tier.
import * as THREE from 'three';
import { STORE, D, DEPT } from '../../sim/defs';
import { deptAt, type StoreMap, type Solid } from '../../sim/map';
import { carry, swing } from '../../sim/floor';
import { Batch, applyCutout, placed, outside, quarterTurns } from './batch';
import { toy, stamp, toyGeometry, toyMaterial, ToyKind, Detail } from './toys';
import * as MT from './materials';

/** What each department puts on show, by department id. */
export const SHOWS: ToyKind[][] = [
  ['handheld', 'yoyo', 'cube', 'robot', 'keys', 'walkie', 'camera', 'top', 'spring'],
  ['bear', 'duck', 'frog', 'unicorn', 'poodle', 'bear', 'hopper'],
  ['truck', 'skates', 'engine', 'deck', 'train', 'boat', 'plane', 'scooter', 'digger'],
  ['bricks', 'digger', 'blocks', 'robot', 'rings', 'train', 'castle', 'cube'],
  ['robot', 'yoyo', 'rex', 'cube', 'jack', 'handheld'],
  ['blaster', 'hoop', 'beach', 'skates', 'hopper', 'pogo', 'deck', 'kite'],
  ['crown', 'castle', 'unicorn', 'tophat', 'camera', 'bear', 'xylo'],
  ['gumball', 'lolly', 'till', 'yoyo', 'duck', 'top', 'cube', 'spring'],
  ['jack', 'gift', 'drum', 'donkey', 'xylo', 'poodle', 'tophat', 'rings', 'top'],
];
type Place = 'giant' | 'top' | 'loose';
const DETAIL: Record<Place, Detail> = { giant: 1, top: 0, loose: 0 };
const CELL: Record<Place, number> = { giant: D, top: D, loose: D / 2 };
// how far the small stuff is drawn, and how far off a giant changes to its lighter shape, by tier: low, medium, high, ultra
const FAR: Record<Place, number[]> = { giant: [12, 26, 40, 60], top: [26, 38, 60, 0], loose: [11, 16, 26, 40] };

// ---------- the railway ----------
const RAIL_Y = 5.55, RAIL_IN = 9.5, RAIL_R = 4.2, WAGONS = 5;
/** the loop the track follows, a rounded square through the eight outer departments: length, and where `u` metres along it is */
const SIDE = STORE - 2 * RAIL_IN - 2 * RAIL_R, ARC = RAIL_R * Math.PI / 2, LOOP = 4 * (SIDE + ARC);
function onLoop(u: number, out: { x: number; z: number; yaw: number }) {
  u = ((u % LOOP) + LOOP) % LOOP;
  const k = Math.floor(u / (SIDE + ARC)), v = u - k * (SIDE + ARC);
  // one side along +x from the north-west corner, then a quarter turn; the other three are this one turned
  let x: number, z: number, a = 0;
  if (v < SIDE) { x = RAIL_IN + RAIL_R + v; z = RAIL_IN; } else { a = (v - SIDE) / RAIL_R; x = STORE - RAIL_IN - RAIL_R + Math.sin(a) * RAIL_R; z = RAIL_IN + RAIL_R - Math.cos(a) * RAIL_R; }
  let dx = x - STORE / 2, dz = z - STORE / 2;
  for (let i = 0; i < k; i++) { const t = dx; dx = -dz; dz = t; }
  out.x = STORE / 2 + dx; out.z = STORE / 2 + dz; out.yaw = Math.PI / 2 - a - k * Math.PI / 2;
  return out;
}
const at = { x: 0, z: 0, yaw: 0 };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
function rng(seed: number) { let a = seed | 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export class ToyBox {
  group = new THREE.Group();
  private cells = new Map<string, { place: Place; cx: number; cz: number; b: Batch; far: Batch }>();
  private lods: { lod: THREE.LOD; place: Place }[] = [];
  private casters: THREE.Mesh[] = [];
  private own: { dispose(): void }[] = [];
  private cars: THREE.Object3D[] = [];
  private yoyo: THREE.Mesh | null = null; private string: THREE.Mesh | null = null;
  private turning: { m: THREE.Mesh; v: number }[] = [];
  private unsub: () => void = () => {};
  private solid = toyMaterial();
  private seen = new Map<number, number>();

  constructor(private wall: Batch, private ceil: number, /** which department stands in each room */ private plan: readonly number[]) { this.group.name = 'toybox'; this.own.push(this.solid); }

  /** the next toy a department puts out, going round its list */
  next(dept: number): ToyKind { const n = this.seen.get(dept) ?? 0; this.seen.set(dept, n + 1); const l = SHOWS[dept]; return l[(n * 5 + dept) % l.length]; }

  put(place: Place, kind: ToyKind, x: number, y: number, z: number, yaw: number, s: number, tint = 1, q: Detail = DETAIL[place]) {
    const c = CELL[place], i = Math.floor(x / c), j = Math.floor(z / c), key = place + i + ',' + j;
    let e = this.cells.get(key);
    if (!e) this.cells.set(key, e = { place, cx: (i + 0.5) * c, cz: (j + 0.5) * c, b: new Batch(), far: new Batch() });
    stamp(e.b, toy(kind, q), x - e.cx, y, z - e.cz, yaw, s, tint);
    if (place === 'giant') stamp(e.far, toy(kind, 0), x - e.cx, y, z - e.cz, yaw, s, tint);
  }
  /** the largest scale at which a toy fits a space `w` wide, `d` deep and `h` high */
  fit(kind: ToyKind, w: number, d: number, h: number) { const t = toy(kind, 0); return Math.min(w / t.w, d / t.d, h / t.h); }

  private cable(x: number, y: number, z: number, spread = 0.3) {
    for (const o of [-spread, spread]) this.wall.box(x + o - 0.012, y, z - 0.012, x + o + 0.012, this.ceil - 0.3, z + 0.012, 0x7f8a98);
  }

  /** where something hung in a department is tonight: its place, and which way it looks (yaw about the vertical, from +z) */
  private here(x: number, z: number, yaw = 0): [number, number, number] {
    const d = deptAt(x, z), c = carry(d, this.plan.indexOf(d)), [a, b] = c(x, z), t = swing(c, Math.PI / 2 - yaw);
    return [a, b, Math.PI / 2 - t];
  }
  /** the same for what looks in from a wall or a corner: the hall turned about its middle, in quarter turns from its own room */
  private wallTurn(d: number) { const ring = [0, 0, 1, 3, 0, 1, 3, 2, 2]; return ring[this.plan.indexOf(d)]; }

  /** everything that belongs to a place on the map rather than to a shelf */
  dressMap(map: StoreMap) {
    // hung over the departments, clear of the signs, the railway and the lamps
    const hang: [ToyKind, number, number, number, number, number][] = [
      ['handheld', 20.4, 21.0, 6.2, 2.3, -2.5], ['walkie', 4.6, 21.8, 5.9, 2.0, 0.9],
      ['duck', 33.8, 15.4, 5.9, 2.3, 0.6], ['frog', 50.4, 15.4, 5.9, 2.2, -0.6], ['unicorn', 49.6, 22.4, 5.7, 1.9, -0.8],
      ['plane', 62.6, 20.6, 6.5, 2.5, 0.8], ['skates', 79.4, 22.6, 5.9, 2.1, -0.9], ['deck', 60.8, 4.4, 5.8, 1.9, 0.5],
      ['bricks', 19.8, 50.2, 5.8, 2.2, 0.4], ['digger', 19.6, 35.0, 5.9, 2.4, 0.5], ['blocks', 4.4, 33.6, 5.9, 1.9, 1.2],
      ['blaster', 63.6, 37.2, 6.2, 2.6, -0.5], ['beach', 62.8, 49.2, 6.0, 2.2, 0], ['kite', 79.4, 50.4, 5.9, 2.5, -1.4], ['pogo', 79.6, 34.4, 5.8, 2.0, -1.2],
      ['crown', 19.8, 65.4, 6.2, 2.0, -2.6], ['tophat', 4.6, 63.8, 5.9, 1.9, 2.2], ['bear', 19.6, 79.4, 5.8, 2.1, 2.9],
      ['till', 35.0, 75.0, 6.0, 2.2, 2.7], ['camera', 49.2, 75.2, 6.1, 2.2, -2.7],
      ['poodle', 63.8, 65.2, 5.9, 2.3, -2.4], ['drum', 79.4, 62.4, 5.9, 2.0, -2.2], ['kite', 63.2, 79.6, 5.9, 2.4, -2.8],
    ];
    for (const [k, x0, z0, y, s, yaw0] of hang) { const [x, z, yaw] = this.here(x0, z0, yaw0); this.put('giant', k, x, y, z, yaw, s); this.cable(x, y + toy(k, 1).h * s * 0.94, z, toy(k, 1).w * s * 0.16); }

    // three corners of the store carry a giant on a shelf of its own, looking in at its department
    const shelf = (x0: number, z0: number, x1: number, z1: number, y: number) => {
      this.wall.box(x0, y - 0.3, z0, x1, y, z1, 0x2452c4, { bottom: true }); this.wall.box(x0 - 0.03, y - 0.06, z0 - 0.03, x1 + 0.03, y + 0.02, z1 + 0.03, 0xf5c400, { bottom: true });
    };
    // raking struts from a corner shelf's free edges back down to the wall
    const strut = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
      const g = new THREE.BoxGeometry(0.14, 1, 0.14), d = _p.set(bx - ax, by - ay, bz - az), L = d.length();
      this.wall.add(g, new THREE.Matrix4().compose(new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), new THREE.Quaternion().setFromUnitVectors(UP, d.clone().divideScalar(L)), new THREE.Vector3(1, L, 1)), 0x193a94); g.dispose();
    };
    // each is set out in the north-west corner, or on the north wall, and turned with the hall to where its department is
    const at = (d: number, set: (put: (kind: ToyKind, x: number, y: number, z: number, s: number, yaw: number) => void) => void) => {
      const k = this.wallTurn(d), m = quarterTurns(k);
      placed(m, () => set((kind, x, y, z, s, yaw) => { const v = new THREE.Vector3(x, y, z).applyMatrix4(m); outside(() => this.put('giant', kind, v.x, v.y, v.z, yaw - k * Math.PI / 2, s, 1, 2)); }));
    };
    const Y = 5.85;
    for (const [d, kind, off, s] of [[DEPT.wheels, 'truck', 2.6, 2.9], [DEPT.dolls, 'castle', 2.5, 2.35], [DEPT.party, 'jack', 2.4, 3.1]] as [number, ToyKind, number, number][]) at(d, put => {
      shelf(0, 0, 5, 5, Y); strut(4.6, Y - 0.3, 1.2, 0.95, 5.02, 1.2); strut(1.2, Y - 0.3, 4.6, 1.2, 5.02, 0.95);
      put(kind, off, Y + 0.02, off, s, Math.PI / 4);
    });
    // Checkouts: a gumball machine a grown-up could not reach the top of, looking down the length of the store
    at(DEPT.checkouts, put => {
      shelf(42 - 3.5, 0, 42 + 3.5, 2.7, 2.95);
      put('gumball', 42, 2.97, 1.45, 4.5, 0); for (const o of [-1, 1]) put('lolly', 42 + o * 2.55, 2.97, 1.5, 3.1, 0);
    });

    for (const s of map.solids) {
      const cx = (s.x0 + s.x1) / 2, cz = (s.y0 + s.y1) / 2;
      if (s.kind === 'softbin') this.heap(s, cx, cz);
      else if (s.kind === 'table') { const k: ToyKind = cx < 42 ? (cz < 42 ? 'robot' : 'cube') : cz < 42 ? 'rex' : 'yoyo', q = 1; this.put('giant', k, cx, s.top + 0.56, cz, Math.atan2(42 - cx, 42 - cz) + Math.PI, 0.78 / toy(k, q).h); }
      else if (s.kind === 'season') {
        const [hx, hz] = carry(s.dept, this.plan[s.dept])(cx, cz), k: ToyKind = (['gift', 'donkey', 'drum', 'rings'] as const)[(hx > 66 ? 1 : 0) + (hz > 66 ? 2 : 0)];
        const [x, z, yaw] = this.here(hx + 0.5, hz, hx > 66 ? -0.5 : 0.5); this.put('giant', k, x, s.top + 0.35, z, yaw, 1.75 / toy(k, 1).h);
      }
    }
    this.railway();
    this.moving();
  }

  // a bin full to the brim: only what shows above the rim, sunk to the chest, the live packs standing in the middle of it
  private heap(s: Solid, cx: number, cz: number) {
    const r = rng(s.id * 97 + 3), K: ToyKind[] = ['bear', 'duck', 'frog', 'bear', 'unicorn', 'duck', 'bear', 'frog'];
    for (let i = 0; i < 14; i++) {
      const out = i < 9, a = i * (out ? 0.698 : 1.257) + r() * 0.3, rad = out ? 0.64 + r() * 0.08 : 0.28, k = K[(i * 3 + s.id) % K.length], h = (out ? 0.56 : 0.5) + r() * 0.12, t = toy(k, 0);
      this.put('top', k, cx + Math.cos(a) * rad, s.top - h * (out ? 0.42 : 0.5), cz + Math.sin(a) * rad, Math.atan2(Math.cos(a), Math.sin(a)) + (r() - 0.5) * 0.9, h / t.h, 0.94);
    }
  }

  // Track the length of the store: two rails, sleepers and hangers, and a train that never stops
  private railway() {
    const b = new Map<string, Batch>(), n = Math.round(LOOP / 0.7), step = LOOP / n, a = { x: 0, z: 0, yaw: 0 }, c = { x: 0, z: 0, yaw: 0 };
    const unit = new THREE.BoxGeometry(1, 1, 1);
    const bar = (into: Batch, x: number, y: number, z: number, yaw: number, w: number, h: number, l: number, col: number) => into.add(unit, _m.compose(_p.set(x, y, z), _q.setFromAxisAngle(UP, yaw), _s.set(w, h, l)), col);
    for (let i = 0; i < n; i++) {
      onLoop(i * step, a); onLoop((i + 1) * step, c);
      const key = Math.floor(a.x / D) + ',' + Math.floor(a.z / D); let bb = b.get(key); if (!bb) b.set(key, bb = new Batch());
      const mx = (a.x + c.x) / 2, mz = (a.z + c.z) / 2, yaw = Math.atan2(c.x - a.x, c.z - a.z), L = Math.hypot(c.x - a.x, c.z - a.z) + 0.02, ox = Math.cos(yaw), oz = -Math.sin(yaw);
      for (const o of [-0.26, 0.26]) bar(bb, mx + ox * o, RAIL_Y - 0.03, mz + oz * o, yaw, 0.05, 0.07, L, 0xf5c400);
      bar(bb, mx, RAIL_Y - 0.1, mz, yaw, 0.8, 0.07, 0.24, i % 2 ? 0xd8232f : 0x2452c4);
      if (i % 8 === 0) { for (const o of [-0.44, 0.44]) this.wall.box(mx + ox * o - 0.014, RAIL_Y - 0.1, mz + oz * o - 0.014, mx + ox * o + 0.014, this.ceil - 0.3, mz + oz * o + 0.014, 0x7f8a98); bar(bb, mx, RAIL_Y - 0.16, mz, yaw, 1.0, 0.06, 0.1, 0x39424f); }
    }
    unit.dispose();
    for (const x of b.values()) { const m = x.mesh(this.solid, false); this.own.push(m.geometry); this.group.add(m); }
    // the engine, and wagons each with a passenger
    const car = (g: THREE.BufferGeometry, s: number) => { const m = new THREE.Mesh(g, this.solid); m.scale.setScalar(s); this.own.push(g); this.casters.push(m); this.group.add(m); this.cars.push(m); };
    car(toyGeometry('train', 1), 1.5);
    const riders: [ToyKind, number][] = [['bear', 0.95], ['duck', 0.85], ['gift', 0.72], ['robot', 0.9], ['frog', 0.8]], cols = [0xd8232f, 0xf7c300, 0x2fa84a, 0x6d35c4, 0xf07a1a];
    for (let i = 0; i < WAGONS; i++) {
      const w = new Batch(), wheel = new THREE.CylinderGeometry(0.15, 0.15, 0.08, 14).rotateZ(Math.PI / 2);
      w.box(-0.36, 0.2, -0.56, 0.36, 0.3, 0.56, 0x39424f, { bottom: true });
      for (const [x0, z0, x1, z1] of [[-0.36, -0.56, 0.36, -0.5], [-0.36, 0.5, 0.36, 0.56], [-0.36, -0.56, -0.3, 0.56], [0.3, -0.56, 0.36, 0.56]]) w.box(x0, 0.3, z0, x1, 0.62, z1, cols[i]);
      for (const x of [-0.3, 0.3]) for (const z of [-0.34, 0.34]) w.add(wheel, _m.makeTranslation(x, 0.15, z), 0xf7c300);
      w.box(-0.04, 0.2, 0.56, 0.04, 0.28, 0.74, 0x23262d); wheel.dispose();
      stamp(w, toy(riders[i][0], 0), 0, 0.31, 0, 0, riders[i][1]);
      car(w.geometry(), 1);
    }
  }

  // the few that move: a yo-yo going up and down on its string, and two turning on a cable
  private moving() {
    const mk = (k: ToyKind, x: number, y: number, z: number, s: number) => { const g = toyGeometry(k, 1), m = new THREE.Mesh(g, this.solid); m.position.set(x, y, z); m.scale.setScalar(s); this.own.push(g); this.casters.push(m); this.group.add(m); return m; };
    const [x, z] = this.here(19.4, 4.6), [cx, cz] = this.here(5.0, 15.2), [tx, tz] = this.here(49.6, 63.6);
    this.yoyo = mk('yoyo', x, 5.6, z, 1.9); this.yoyo.rotation.y = 0.7;
    const g = new THREE.CylinderGeometry(0.03, 0.03, 1, 6).translate(0, 0.5, 0); this.string = new THREE.Mesh(g, this.solid); this.own.push(g);
    const c = new Float32Array(g.getAttribute('position').count * 3).fill(0.9); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.string.position.set(x, 0, z); this.group.add(this.string);
    this.turning.push({ m: mk('cube', cx, 6.0, cz, 2.0), v: 0.35 }, { m: mk('top', tx, 5.9, tz, 2.3), v: -0.6 });
    this.cable(cx, 6.0 + 1.86, cz, 0.02); this.cable(tx, 5.9 + 2.4, tz, 0.02);
  }

  build() {
    const cut = applyCutout(toyMaterial()); this.own.push(cut);
    for (const c of this.cells.values()) {
      const m = c.b.mesh(c.place === 'giant' ? this.solid : cut, c.place === 'giant'); this.own.push(m.geometry);
      const lod = new THREE.LOD(); lod.position.set(c.cx, 2, c.cz); m.position.y = -2; m.updateMatrix();
      let far = new THREE.Object3D();
      if (c.place === 'giant') { const f = c.far.mesh(this.solid, true); this.own.push(f.geometry); f.position.y = -2; f.updateMatrix(); this.casters.push(m, f); far = f; }
      lod.addLevel(m, 0); lod.addLevel(far, 60); this.lods.push({ lod, place: c.place }); this.group.add(lod);
    }
    this.cells.clear();
    this.unsub = MT.onTier(q => { const l = Math.min(3, MT.levelOf(q)); for (const e of this.lods) e.lod.levels[1].distance = FAR[e.place][l] || 1e4; });
  }

  update(time: number) {
    const v = 2.3;
    this.cars.forEach((m, i) => { onLoop(time * v - (i ? 0.75 + i * 1.32 : 0), at); m.position.set(at.x, RAIL_Y + (i ? 0 : 0.0), at.z); m.rotation.y = at.yaw; });
    if (this.yoyo && this.string) {
      const u = (time * 0.42) % 1, y = 5.4 + 3.4 * Math.abs(2 * u - 1) ** 1.7; // falls fast, climbs slowing
      this.yoyo.position.y = y; this.yoyo.rotation.z = 0; this.string.position.y = y + 1.9; this.string.scale.y = Math.max(0.05, this.ceil - 0.3 - y - 1.9);
    }
    for (const t of this.turning) t.m.rotation.y = time * t.v;
  }
  setShadows(on: boolean) { for (const m of this.casters) m.castShadow = on; }
  dispose() { this.unsub(); for (const o of this.own) o.dispose(); }
}

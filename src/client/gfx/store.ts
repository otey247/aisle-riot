// The Big Box: shell, fixtures, signage and the pieces of set that react to the match
// (shutters, lockdown lighting, exit arrows, the rocket over the Demo Court).
import * as THREE from 'three';
import { Batch, applyCutout } from './batch';
import type { StoreMap, Solid, Slope } from '../../sim/map';
import { deptAt } from '../../sim/map';
import { DEPT_HUE, STORE, D, ITEMS } from '../../sim/defs';
import type { World } from '../../sim/world';
import * as TX from './textures';
import type { FloorMirror } from './mirror';

export const CEIL = 9.6;
const hslc = (h: number, s: number, l: number) => new THREE.Color().setHSL(h / 360, s / 100, l / 100);
const deptColor = (d: number, l = 46, s = 78) => (d === 4 ? hslc(0, 0, l > 40 ? 14 : 10) : hslc(DEPT_HUE[d], s, l));

const INK = 0x24262b, STEEL = 0x8d939c, WHITE = 0xecebe6, PANEL = 0xdcdde0, YELLOW = 0xf5c400, RED = 0xd5202c, RAIL_OFF = 0x9a9da3;

// sim rect + height range → render-space box
function bx(b: Batch, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, color: THREE.ColorRepresentation, o?: { bottom?: boolean; shade?: number }) {
  if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4 || z1 - z0 < 1e-4) return;
  b.box(x0, z0, y0, x1, z1, y1, color, o);
}

interface Entry { x: number; y: number; nx: number; ny: number; len: number; z: number; levels: number; depth: number; stock: boolean; }
const dirOf = (nx: number, ny: number) => (nx > 0.5 ? 0 : ny > 0.5 ? 1 : nx < -0.5 ? 2 : 3);

function rnd(seed: number) { let a = seed | 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export interface StoreGfx {
  group: THREE.Group;
  update(w: World | null, time: number, dt: number): void;
  setShadows(on: boolean): void;
  mirrorHide: THREE.Object3D[];
  dispose(): void;
}

const STANDEE_GEO = new THREE.PlaneGeometry(1.1, 2.2);

export function buildStore(map: StoreMap, maxAniso: number, floorSize: number, mirror: FloorMirror | null): StoreGfx {
  const group = new THREE.Group();
  const fix = new Batch(); // fixtures (cut-out when between camera and player)
  const wall = new Batch(); // shell
  const dress = new Batch(); // plain cartons
  const glow = new Batch(); // emissive panels
  const texPlanes: THREE.Mesh[] = [];

  const fixMat = applyCutout(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.02 }));
  const wallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  const kraft = makeKraft();
  const dressMat = applyCutout(new THREE.MeshStandardMaterial({ vertexColors: true, map: kraft, roughness: 0.82 }));
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

  // ---------- floor ----------
  const ft = TX.floorTex(map, floorSize);
  ft.color.anisotropy = maxAniso; ft.rough.anisotropy = Math.min(4, maxAniso);
  const floorMat = new THREE.MeshStandardMaterial({ map: ft.color, roughnessMap: ft.rough, roughness: 1, metalness: 0, envMapIntensity: 0.5 });
  if (mirror) mirror.patch(floorMat);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), floorMat);
  floor.rotation.x = -Math.PI / 2; floor.position.set(42, 0, 42); floor.receiveShadow = true;
  floor.matrixAutoUpdate = false; floor.updateMatrix();
  group.add(floor);

  // ---------- shell ----------
  const splitAt = (a: number, b: number) => { const cuts = [a]; for (const c of [0, D, 2 * D, STORE]) if (c > a + 0.01 && c < b - 0.01) cuts.push(c); cuts.push(b); return cuts; };
  for (const s of map.solids) {
    if (s.kind === 'outer') {
      bx(wall, s.x0, s.y0, s.x1, s.y1, 0, 0.32, INK);
      bx(wall, s.x0, s.y0, s.x1, s.y1, 0.32, 4.3, 0xe9e6de);
      bx(wall, s.x0, s.y0, s.x1, s.y1, 4.3, 5.2, RED);
      bx(wall, s.x0, s.y0, s.x1, s.y1, 5.2, CEIL, 0x2b2e35);
    } else if (s.kind === 'partition') {
      bx(wall, s.x0, s.y0, s.x1, s.y1, 0, 0.26, INK);
      bx(wall, s.x0, s.y0, s.x1, s.y1, 0.26, 2.9, 0xe9e6de);
      // fascia takes the colour of the department each face looks into
      if (s.axis === 1) { // runs along y, faces ±x
        const xm = (s.x0 + s.x1) / 2, runs = splitAt(s.y0, s.y1);
        for (let i = 0; i + 1 < runs.length; i++) {
          const ym = (runs[i] + runs[i + 1]) / 2;
          bx(wall, s.x0 - 0.04, runs[i], xm, runs[i + 1], 2.9, 3.8, deptColor(deptAt(s.x0 - 1, ym), 42));
          bx(wall, xm, runs[i], s.x1 + 0.04, runs[i + 1], 2.9, 3.8, deptColor(deptAt(s.x1 + 1, ym), 42));
        }
      } else {
        const ym = (s.y0 + s.y1) / 2, runs = splitAt(s.x0, s.x1);
        for (let i = 0; i + 1 < runs.length; i++) {
          const xm = (runs[i] + runs[i + 1]) / 2;
          bx(wall, runs[i], s.y0 - 0.04, runs[i + 1], ym, 2.9, 3.8, deptColor(deptAt(xm, s.y0 - 1), 42));
          bx(wall, runs[i], ym, runs[i + 1], s.y1 + 0.04, 2.9, 3.8, deptColor(deptAt(xm, s.y1 + 1), 42));
        }
      }
      bx(wall, s.x0 - 0.06, s.y0 - 0.06, s.x1 + 0.06, s.y1 + 0.06, 3.8, 3.9, YELLOW);
    }
  }
  // big-format banners on the upper walls: the store reads as a broadcast set from anywhere on the floor
  {
    const batches = [0, 1, 2, 3, 4, 5].map(() => new Batch());
    const spots: [number, number][] = [[6.5, 10], [28, 12], [42, 12], [56, 12], [77.5, 10]];
    const mm = new THREE.Matrix4(), rot = new THREE.Matrix4();
    let n = 0;
    for (let side = 0; side < 4; side++) for (const [at, len] of spots) {
      const b = batches[(n * 5 + side) % 6]; n++;
      const y = 5.2 + (CEIL - 0.9 - 5.2) / 2;
      const geo = new THREE.PlaneGeometry(len, len / 3);
      if (side === 0) mm.makeTranslation(at, y, 0.03);
      else if (side === 1) mm.makeTranslation(STORE - 0.03, y, at).multiply(rot.makeRotationY(-Math.PI / 2));
      else if (side === 2) mm.makeTranslation(STORE - at, y, STORE - 0.03).multiply(rot.makeRotationY(Math.PI));
      else mm.makeTranslation(0.03, y, STORE - at).multiply(rot.makeRotationY(Math.PI / 2));
      b.add(geo, mm, 0xffffff);
      // frame
      const hw = len / 2 + 0.12, hh = len / 6 + 0.12;
      if (side === 0) bx(wall, at - hw, 0, at + hw, 0.02, y - hh, y + hh, 0x0c0d10);
      else if (side === 1) bx(wall, STORE - 0.02, at - hw, STORE, at + hw, y - hh, y + hh, 0x0c0d10);
      else if (side === 2) bx(wall, STORE - at - hw, STORE - 0.02, STORE - at + hw, STORE, y - hh, y + hh, 0x0c0d10);
      else bx(wall, 0, STORE - at - hw, 0.02, STORE - at + hw, y - hh, y + hh, 0x0c0d10);
    }
    batches.forEach((b, i) => {
      const t = TX.muralTex(i); t.anisotropy = maxAniso;
      const m = b.mesh(new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.42, roughness: 0.85 }), false);
      texPlanes.push(m);
    });
  }
  // department supergraphics on bare partition faces
  {
    const batches = new Map<number, Batch>();
    const forDept = (d: number) => { let b = batches.get(d); if (!b) { b = new Batch(); batches.set(d, b); } return b; };
    const mm = new THREE.Matrix4(), rot = new THREE.Matrix4();
    const blocked = (x: number, y: number) => {
      for (const o of map.solids) { if (o.kind === 'partition' || o.kind === 'outer' || o.base > 0.5) continue; if (x > o.x0 - 1.3 && x < o.x1 + 1.3 && y > o.y0 - 1.3 && y < o.y1 + 1.3) return true; }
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
        mm.makeTranslation(x, 1.6, y).multiply(rot.makeRotationY(alongY ? (f > 0 ? Math.PI / 2 : -Math.PI / 2) : (f > 0 ? 0 : Math.PI)));
        forDept(deptAt(px, py)).add(new THREE.PlaneGeometry(2.3, 2.3), mm, 0xffffff);
      }
    }
    for (const [d, b] of batches) {
      const m = b.mesh(new THREE.MeshStandardMaterial({ map: TX.superTex(d), transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }), false);
      m.receiveShadow = true; texPlanes.push(m);
    }
  }
  // ceiling deck, trusses, light panels
  {
    const deck = new THREE.Mesh(new THREE.PlaneGeometry(104, 104), new THREE.MeshStandardMaterial({ color: 0x1a1d23, roughness: 1 }));
    deck.rotation.x = Math.PI / 2; deck.position.set(42, CEIL, 42); deck.matrixAutoUpdate = false; deck.updateMatrix();
    group.add(deck);
    for (let v = 0; v <= STORE; v += 14) {
      bx(wall, -1, v - 0.12, STORE + 1, v + 0.12, CEIL - 0.9, CEIL - 0.2, 0x3a3e46, { bottom: true });
      bx(wall, v - 0.12, -1, v + 0.12, STORE + 1, CEIL - 0.9, CEIL - 0.2, 0x3a3e46, { bottom: true });
    }
    // air ducts
    for (const y of [21, 63]) bx(wall, -1, y - 0.5, STORE + 1, y + 0.5, CEIL - 1.9, CEIL - 0.95, 0x9aa0a8, { bottom: true });
    const lit = new THREE.Color(2.5, 2.42, 2.25);
    for (let y = 3.5; y < STORE; y += 7) for (let x = 7; x < STORE; x += 14) {
      glow.box(x - 3, CEIL - 1.02, y - 0.3, x + 3, CEIL - 0.98, y + 0.3, lit, { bottom: true, shade: 1 });
      bx(wall, x - 3.1, y - 0.4, x + 3.1, y + 0.4, CEIL - 0.98, CEIL - 0.9, 0x555a63);
    }
    // contestant alcoves: light bar and bay plates
    map.spawns.forEach((sp, i) => {
      const fx = Math.cos(sp.yaw), fy = Math.sin(sp.yaw);
      const px = sp.rackX - fx * 0.33, py = sp.rackY - fy * 0.33; // just proud of the back wall
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), new THREE.MeshStandardMaterial({ map: TX.numberTex(i + 1, 48, 100, 50), roughness: 0.6 }));
      m.position.set(px, 2.5, py); m.rotation.y = Math.atan2(fx, fy); m.matrixAutoUpdate = false; m.updateMatrix();
      texPlanes.push(m);
      const ex = Math.abs(fy) * 1.3 + Math.abs(fx) * 0.05, ey = Math.abs(fx) * 1.3 + Math.abs(fy) * 0.05;
      const qx = px + fx * 0.06, qy = py + fy * 0.06;
      glow.box(qx - ex, 4.0, qy - ey, qx + ex, 4.12, qy + ey, new THREE.Color(2.4, 2.0, 0.9), { bottom: true, shade: 1 });
    });
  }

  // ---------- fixtures ----------
  const entries = new Map<number, Entry[]>();
  const push = (solid: number, e: Entry) => { let l = entries.get(solid); if (!l) entries.set(solid, l = []); l.push(e); };
  for (const b of map.bays) push(b.solid, { x: b.x, y: b.y, nx: b.nx, ny: b.ny, len: b.len, z: b.z, levels: b.levels, depth: b.depth, stock: true });
  for (const d of map.dress) push(d.solid, { x: d.x, y: d.y, nx: d.nx, ny: d.ny, len: d.len, z: d.z, levels: d.levels, depth: d.depth, stock: false });

  function shelving(s: Solid, o: { body?: THREE.ColorRepresentation; header?: THREE.ColorRepresentation; headerH?: number } = {}) {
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
    // cap + coloured header
    if (!openTop && head > 0.1) {
      bx(fix, s.x0, s.y0, s.x1, s.y1, capTop - 0.06, capTop, WHITE, { bottom: true });
      if (o.header !== undefined) { const hh = o.headerH ?? 0.2; bx(fix, s.x0 - 0.025, s.y0 - 0.025, s.x1 + 0.025, s.y1 + 0.025, capTop - hh, capTop + 0.02, o.header, { bottom: true }); }
    } else if (openTop && o.header !== undefined) bx(fix, cx0 - 0.02, cy0 - 0.02, cx1 + 0.02, cy1 + 0.02, capTop - 0.16, capTop + 0.02, o.header);
    // end panels on faces without shelves
    const upTop = openTop ? zTop + 0.42 : capTop - 0.06;
    if (!depth[0] && (depth[1] || depth[3])) bx(fix, s.x1 - 0.04, s.y0, s.x1, s.y1, 0, upTop, WHITE);
    if (!depth[2] && (depth[1] || depth[3])) bx(fix, s.x0, s.y0, s.x0 + 0.04, s.y1, 0, upTop, WHITE);
    if (!depth[1] && (depth[0] || depth[2])) bx(fix, s.x0, s.y1 - 0.04, s.x1, s.y1, 0, upTop, WHITE);
    if (!depth[3] && (depth[0] || depth[2])) bx(fix, s.x0, s.y0, s.x1, s.y0 + 0.04, 0, upTop, WHITE);
    for (const e of list) {
      const tx = -e.ny, ty = e.nx, h = e.len / 2;
      const ax = e.x - tx * h, ay = e.y - ty * h, bxx = e.x + tx * h, byy = e.y + ty * h; // face segment ends
      const ix = -e.nx * e.depth, iy = -e.ny * e.depth; // inward
      const x0 = Math.min(ax, bxx, ax + ix, bxx + ix), x1 = Math.max(ax, bxx, ax + ix, bxx + ix);
      const y0 = Math.min(ay, byy, ay + iy, byy + iy), y1 = Math.max(ay, byy, ay + iy, byy + iy);
      for (let L = 0; L < e.levels; L++) {
        const z = e.z + L * 0.78;
        bx(fix, x0, y0, x1, y1, z - 0.03, z, WHITE, { bottom: L > 0 });
        // price rail on the front lip: yellow marks live stock, grey marks dressing
        const rx0 = Math.min(ax, bxx) + e.nx * 0.012 - Math.abs(e.nx) * 0.012, rx1 = Math.max(ax, bxx) + e.nx * 0.012 + Math.abs(e.nx) * 0.012;
        const ry0 = Math.min(ay, byy) + e.ny * 0.012 - Math.abs(e.ny) * 0.012, ry1 = Math.max(ay, byy) + e.ny * 0.012 + Math.abs(e.ny) * 0.012;
        bx(fix, rx0, ry0, rx1, ry1, z - 0.06, z + 0.004, e.stock ? YELLOW : RAIL_OFF, { bottom: true });
      }
      // uprights at both ends of the segment
      for (const [ex, ey] of [[ax, ay], [bxx, byy]]) {
        const ux0 = Math.min(ex, ex + ix) - Math.abs(tx) * 0.02, ux1 = Math.max(ex, ex + ix) + Math.abs(tx) * 0.02;
        const uy0 = Math.min(ey, ey + iy) - Math.abs(ty) * 0.02, uy1 = Math.max(ey, ey + iy) + Math.abs(ty) * 0.02;
        bx(fix, Math.max(ux0, s.x0), Math.max(uy0, s.y0), Math.min(ux1, s.x1), Math.min(uy1, s.y1), e.z - 0.03, upTop, 0x3b3e45);
      }
      if (!e.stock) cartons(e, upTop);
    }
  }
  // non-stock shelf segments carry plain shipping cartons
  function cartons(e: Entry, ceil: number) {
    const r = rnd(Math.round(e.x * 131 + e.y * 977 + e.nx * 7 + e.ny * 13));
    const tx = -e.ny, ty = e.nx;
    const tones = [0xc9a26f, 0xbd9460, 0xd3b184, 0xe6e1d6, 0xc9a26f];
    for (let L = 0; L < e.levels; L++) {
      const z = e.z + L * 0.78;
      const room = (L === e.levels - 1 ? ceil - z : 0.78) - 0.06;
      let t = -e.len / 2 + 0.08;
      while (t < e.len / 2 - 0.2) {
        const w = Math.min(e.len / 2 - 0.06 - t, 0.3 + r() * 0.34);
        if (w < 0.18) break;
        if (r() < 0.16) { t += w * 0.7; continue; } // a gap
        const d = Math.min(e.depth - 0.06, 0.26 + r() * 0.2);
        const stack = r() < 0.35 && room > 0.62 ? 2 : 1;
        let zz = z;
        for (let k = 0; k < stack; k++) {
          const hgt = Math.min(room - (zz - z), (stack === 2 ? 0.22 : 0.26) + r() * (stack === 2 ? 0.14 : Math.min(0.36, room - 0.3)));
          if (hgt < 0.14) break;
          const inset = 0.04 + r() * 0.04;
          const c0x = e.x + tx * t - e.nx * inset, c0y = e.y + ty * t - e.ny * inset;
          const c1x = e.x + tx * (t + w - 0.025) - e.nx * (inset + d), c1y = e.y + ty * (t + w - 0.025) - e.ny * (inset + d);
          dress.box(Math.min(c0x, c1x), zz, Math.min(c0y, c1y), Math.max(c0x, c1x), zz + hgt, Math.max(c0y, c1y), tones[(r() * tones.length) | 0], { shade: 0.9 });
          zz += hgt;
        }
        t += w;
      }
    }
  }

  let standeeN = 0, kioskN = 0;
  for (const s of map.solids) {
    const dc = deptColor(s.dept, 46), dcDark = deptColor(s.dept, 30), dcLight = deptColor(s.dept, 60, 85);
    switch (s.kind) {
      case 'gondola': case 'endcap': shelving(s, { header: dc }); break;
      case 'wallshelf': shelving(s, { header: dc, headerH: 0.26 }); break;
      case 'tower': shelving(s, { header: YELLOW, body: 0x2b2d33, headerH: 0.3 });
        bx(fix, s.x0 + 0.25, s.y0 + 0.25, s.x1 - 0.25, s.y1 - 0.25, s.top, s.top + 0.5, RED);
        bx(fix, s.x0 + 0.45, s.y0 + 0.45, s.x1 - 0.45, s.y1 - 0.45, s.top + 0.5, s.top + 0.62, YELLOW);
        break;
      case 'kiosk': {
        shelving(s, { body: 0x2f3138, header: dcDark });
        const cx = (s.x0 + s.x1) / 2;
        // lane light
        bx(fix, cx - 0.04, s.y0 + 0.1, cx + 0.04, s.y0 + 0.18, s.top, 3.0, STEEL);
        glow.box(cx - 0.28, 3.0, s.y0 - 0.02, cx + 0.28, 3.5, s.y0 + 0.3, (kioskN++ % 3) === 1 ? new THREE.Color(1.6, 0.25, 0.2) : new THREE.Color(0.5, 2.0, 0.7), { bottom: true, shade: 0.9 });
        // screen facing the belt
        bx(fix, cx - 0.3, s.y0 - 0.02, cx + 0.3, s.y0 + 0.02, s.top + 0.05, s.top + 0.45, 0x14161a);
        break;
      }
      case 'house': {
        shelving(s, { body: deptColor(s.dept, 80, 55), header: undefined });
        // gable roof and trim
        const alongX = s.x1 - s.x0 >= s.y1 - s.y0;
        fix.roof(s.x0 - 0.12, s.top, s.y0 - 0.12, s.x1 + 0.12, s.top + (alongX ? 0.55 : 0.5), s.y1 + 0.12, alongX, dcDark);
        bx(fix, s.x0 - 0.04, s.y0 - 0.04, s.x1 + 0.04, s.y1 + 0.04, s.top - 0.1, s.top, WHITE, { bottom: true });
        break;
      }
      case 'season': {
        shelving(s, { body: dc, header: YELLOW });
        // stepped crown
        bx(fix, s.x0 + 1.1, s.y0 + 0.9, s.x1 - 1.1, s.y1 - 0.9, s.top, s.top + 0.35, WHITE);
        bx(fix, s.x0 + 1.6, s.y0 + 1.15, s.x1 - 1.6, s.y1 - 1.15, s.top + 0.35, s.top + 1.0, dcDark);
        break;
      }
      case 'lowrack': shelving(s, { body: 0xcfd1d5 }); break;
      case 'counter':
        bx(fix, s.x0 + 0.04, s.y0 + 0.04, s.x1 - 0.04, s.y1 - 0.04, 0, 0.1, INK);
        bx(fix, s.x0 + 0.02, s.y0 + 0.02, s.x1 - 0.02, s.y1 - 0.02, 0.1, s.top - 0.06, dcDark);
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
      case 'platform':
        bx(fix, s.x0, s.y0, s.x1, s.y1, 0, s.top - 0.08, 0x2c2f36);
        bx(fix, s.x0 - 0.02, s.y0 - 0.02, s.x1 + 0.02, s.y1 + 0.02, s.top - 0.08, s.top - 0.02, YELLOW);
        bx(fix, s.x0, s.y0, s.x1, s.y1, s.top - 0.02, s.top, dcDark);
        for (let x = s.x0 + 0.6; x < s.x1 - 0.3; x += 1.2) glow.box(x - 0.2, 0.28, s.y0 - 0.012, x + 0.2, 0.36, s.y1 + 0.012, new THREE.Color(1.5, 1.2, 0.3), { shade: 1 });
        break;
      case 'pedestal':
        bx(fix, s.x0 + 0.08, s.y0 + 0.08, s.x1 - 0.08, s.y1 - 0.08, s.base, s.top - 0.08, WHITE);
        bx(fix, s.x0, s.y0, s.x1, s.y1, s.top - 0.08, s.top, YELLOW, { bottom: true });
        bx(fix, s.x0, s.y0, s.x1, s.y1, s.base, s.base + 0.08, INK);
        break;
      case 'belt': {
        bx(fix, s.x0, s.y0, s.x1, s.y1, 0, 0.12, INK);
        bx(fix, s.x0 + 0.03, s.y0, s.x1 - 0.03, s.y1, 0.12, s.top - 0.12, 0xd9dadd);
        bx(fix, s.x0, s.y0, s.x1, s.y1, s.top - 0.12, s.top - 0.03, STEEL, { bottom: true });
        bx(fix, s.x0 + 0.07, s.y0 + 0.1, s.x1 - 0.07, s.y1 - 0.1, s.top - 0.03, s.top, 0x17181c);
        for (let y = s.y0 + 0.5; y < s.y1 - 0.2; y += 0.6) bx(fix, s.x0 + 0.07, y, s.x1 - 0.07, y + 0.03, s.top - 0.03, s.top + 0.002, 0x30333a);
        bx(fix, s.x0, s.y0 - 0.04, s.x1, s.y0, 0, s.top, deptColor(s.dept, 40));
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
        bx(fix, s.x0 + 0.12, s.y0 + 0.12, s.x1 - 0.12, s.y1 - 0.12, 0, s.top - 0.07, 0x9d1722);
        bx(fix, s.x0 + 0.1, s.y0 + 0.1, s.x1 - 0.1, s.y1 - 0.1, 0, 0.1, INK);
        bx(fix, s.x0, s.y0, s.x1, s.y1, s.top - 0.07, s.top, WHITE, { bottom: true });
        bx(fix, s.x0 + 0.95, s.y0 + 0.95, s.x1 - 0.95, s.y1 - 0.95, s.top, s.top + 0.5, 0x17181c);
        bx(fix, s.x0 + 0.9, s.y0 + 0.9, s.x1 - 0.9, s.y1 - 0.9, s.top + 0.5, s.top + 0.56, YELLOW, { bottom: true });
        break;
      case 'island': {
        bx(fix, s.x0 + 0.05, s.y0 + 0.05, s.x1 - 0.05, s.y1 - 0.05, 0, 0.12, INK);
        bx(fix, s.x0, s.y0, s.x1, s.y1, 0.12, s.top - 0.08, 0x30333a);
        bx(fix, s.x0, s.y0, s.x1, s.y1, 0.5, 0.62, YELLOW);
        bx(fix, s.x0 - 0.03, s.y0 - 0.03, s.x1 + 0.03, s.y1 + 0.03, s.top - 0.08, s.top, WHITE, { bottom: true });
        // demo track: a banked loop and a jump down the spine
        const cy = (s.y0 + s.y1) / 2, m = new THREE.Matrix4();
        bx(fix, s.x0 + 0.5, cy - 0.5, s.x1 - 0.5, cy + 0.5, s.top, s.top + 0.1, 0x1d1f24);
        for (const lx of [s.x0 + 2.2, s.x1 - 2.2]) {
          fix.add(new THREE.TorusGeometry(0.7, 0.09, 8, 28), m.makeTranslation(lx, s.top + 0.8, cy), deptColor(s.dept, 48));
          fix.add(new THREE.TorusGeometry(0.7, 0.03, 6, 28), m.makeTranslation(lx, s.top + 0.8, cy + 0.11), YELLOW);
        }
        bx(fix, (s.x0 + s.x1) / 2 - 0.6, cy - 0.3, (s.x0 + s.x1) / 2 + 0.6, cy + 0.3, s.top + 0.1, s.top + 0.5, RED);
        break;
      }
      case 'rack': {
        // cart return corral
        const alongX = s.x1 - s.x0 >= s.y1 - s.y0;
        const post = (x: number, y: number) => bx(fix, x - 0.035, y - 0.035, x + 0.035, y + 0.035, 0, s.top, STEEL);
        post(s.x0 + 0.05, s.y0 + 0.05); post(s.x1 - 0.05, s.y0 + 0.05); post(s.x0 + 0.05, s.y1 - 0.05); post(s.x1 - 0.05, s.y1 - 0.05);
        if (alongX) { for (const y of [s.y0 + 0.05, s.y1 - 0.05]) for (const z of [0.55, s.top - 0.03]) bx(fix, s.x0, y - 0.03, s.x1, y + 0.03, z - 0.03, z + 0.03, STEEL, { bottom: true }); }
        else { for (const x of [s.x0 + 0.05, s.x1 - 0.05]) for (const z of [0.55, s.top - 0.03]) bx(fix, x - 0.03, s.y0, x + 0.03, s.y1, z - 0.03, z + 0.03, STEEL, { bottom: true }); }
        bx(fix, s.x0 + 0.12, s.y0 + 0.12, s.x1 - 0.12, s.y1 - 0.12, 0.2, 0.9, 0x6d737c, { shade: 0.8 });
        bx(fix, s.x0 + 0.1, s.y0 + 0.1, s.x1 - 0.1, s.y1 - 0.1, 0.9, 1.0, YELLOW, { bottom: true });
        break;
      }
    }
  }
  // stairs
  for (const sl of map.slopes) stairs(fix, sl);

  // ---------- doorway headers with destination signs ----------
  const shutters: { mesh: THREE.Mesh; a: number; b: number; k: number; beacon: THREE.Mesh[] }[] = [];
  const shutterMat = new THREE.MeshStandardMaterial({ map: shutterTex(), roughness: 0.5, metalness: 0.35 });
  const beaconGeo = new THREE.SphereGeometry(0.16, 12, 8);
  const arrowT = TX.arrowTex();
  const arrows: { mesh: THREE.Mesh; from: number; to: number; tex: THREE.Texture }[] = [];
  for (const d of map.doors) {
    const alongY = d.axis === 0; // partition runs along y; the door spans y
    const len = alongY ? d.y1 - d.y0 : d.x1 - d.x0;
    bx(wall, d.x0 - (alongY ? 0.08 : 0), d.y0 - (alongY ? 0 : 0.08), d.x1 + (alongY ? 0.08 : 0), d.y1 + (alongY ? 0 : 0.08), 3.0, 4.7, 0x1c1e23, { bottom: true });
    bx(wall, d.x0 - (alongY ? 0.1 : 0), d.y0 - (alongY ? 0 : 0.1), d.x1 + (alongY ? 0.1 : 0), d.y1 + (alongY ? 0 : 0.1), 4.7, 4.82, YELLOW);
    const sw = Math.min(len - 0.6, 6.2), sh = sw / 4;
    for (const side of [0, 1]) {
      // side 0 is seen from department a and names department b
      const dept = side === 0 ? d.b : d.a;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshStandardMaterial({ map: TX.signTex(dept), roughness: 0.55, emissive: 0xffffff, emissiveMap: null, emissiveIntensity: 0 }));
      const off = (side === 0 ? -1 : 1) * 0.59;
      if (alongY) { m.position.set(d.cx + off, 3.86, d.cy); m.rotation.y = side === 0 ? -Math.PI / 2 : Math.PI / 2; }
      else { m.position.set(d.cx, 3.86, d.cy + off); m.rotation.y = side === 0 ? Math.PI : 0; }
      m.matrixAutoUpdate = false; m.updateMatrix();
      texPlanes.push(m);
    }
    const sm = new THREE.Mesh(new THREE.BoxGeometry(alongY ? 0.16 : len, 3.0, alongY ? len : 0.16), shutterMat);
    sm.position.set(d.cx, 3.0, d.cy); sm.visible = false; sm.castShadow = true;
    group.add(sm);
    const beacon: THREE.Mesh[] = [];
    for (const side of [-1, 1]) for (const end of [-1, 1]) {
      const bm = new THREE.Mesh(beaconGeo, new THREE.MeshBasicMaterial({ color: 0x401010, toneMapped: false }));
      const e = end * (len / 2 - 0.4);
      bm.position.set(d.cx + (alongY ? side * 0.62 : e), 2.86, d.cy + (alongY ? e : side * 0.62));
      bm.userData.side = side < 0 ? d.a : d.b;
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
    if (dpt === 4) continue;
    const cx = (dpt % 3) * D + D / 2, cy = Math.floor(dpt / 3) * D + D / 2;
    const t = TX.signTex(dpt);
    const mat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.5 });
    const W = 6.4, H = 1.6, y = 6.3;
    for (let k = 0; k < 4; k++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(W, H), mat);
      const a = k * Math.PI / 2;
      m.position.set(cx + Math.sin(a) * W / 2, y, cy + Math.cos(a) * W / 2); m.rotation.y = a;
      m.matrixAutoUpdate = false; m.updateMatrix(); texPlanes.push(m);
    }
    bx(wall, cx - W / 2, cy - W / 2, cx + W / 2, cy + W / 2, y + H / 2, y + H / 2 + 0.08, 0x1c1e23, { bottom: true });
    bx(wall, cx - W / 2, cy - W / 2, cx + W / 2, cy + W / 2, y - H / 2 - 0.08, y - H / 2, YELLOW, { bottom: true });
    for (const [ox, oy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bx(wall, cx + ox * (W / 2 - 0.1) - 0.02, cy + oy * (W / 2 - 0.1) - 0.02, cx + ox * (W / 2 - 0.1) + 0.02, cy + oy * (W / 2 - 0.1) + 0.02, y + H / 2, CEIL, 0x70757d);
    const lamp = new THREE.Color(1.35, 1.3, 1.2);
    glow.box(cx - W / 2 + 0.3, y - H / 2 - 0.1, cy - W / 2 + 0.3, cx + W / 2 - 0.3, y - H / 2 - 0.085, cy + W / 2 - 0.3, lamp, { bottom: true, shade: 1 });
  }

  // ---------- the rocket ----------
  const rocket = new THREE.Group();
  {
    const body = new Batch(), m = new THREE.Matrix4();
    const prof: [number, number][] = [[0.0, 2.9], [0.22, 2.6], [0.52, 2.0], [0.74, 1.1], [0.82, 0.2], [0.78, -0.7], [0.62, -1.5], [0.42, -1.9]];
    const pts = prof.map(([r, y]) => new THREE.Vector2(r, y));
    body.add(new THREE.LatheGeometry(pts.slice(2), 28), m.identity(), 0xf2f0ea);
    body.add(new THREE.LatheGeometry(pts.slice(0, 3), 28), m.identity(), RED);
    body.add(new THREE.CylinderGeometry(0.84, 0.84, 0.22, 28, 1, true), m.makeTranslation(0, 0.2, 0), RED);
    body.add(new THREE.CylinderGeometry(0.8, 0.8, 0.16, 28, 1, true), m.makeTranslation(0, -0.72, 0), YELLOW);
    body.add(new THREE.CylinderGeometry(0.46, 0.3, 0.5, 20, 1, true), m.makeTranslation(0, -2.1, 0), 0x3a3e46);
    for (let k = 0; k < 3; k++) {
      const a = k * Math.PI * 2 / 3;
      const fin = new THREE.Shape(); fin.moveTo(0.6, -0.4); fin.lineTo(1.6, -2.3); fin.lineTo(1.5, -1.3); fin.lineTo(0.72, -1.5); fin.closePath();
      const g = new THREE.ExtrudeGeometry(fin, { depth: 0.1, bevelEnabled: false }).translate(0, 0, -0.05);
      body.add(g, m.makeRotationY(a), RED);
      // porthole
      const ring = new THREE.TorusGeometry(0.26, 0.06, 8, 20);
      const pm = new THREE.Matrix4().makeRotationY(a + Math.PI / 3).multiply(new THREE.Matrix4().makeTranslation(0, 0.95, 0.76));
      body.add(ring, pm, YELLOW);
      body.add(new THREE.CircleGeometry(0.24, 20), pm, 0x1b2a44);
    }
    const mesh = body.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.1 }));
    rocket.add(mesh);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.34, 1.3, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.5, 0.3), toneMapped: false }));
    flame.rotation.x = Math.PI; flame.position.y = -2.95; flame.name = 'flame';
    rocket.add(flame);
    rocket.position.set(42, 6.2, 42);
    group.add(rocket);
    for (const [ox, oy] of [[-0.5, 0], [0.5, 0]]) bx(wall, 42 + ox - 0.015, 42 + oy - 0.015, 42 + ox + 0.015, 42 + oy + 0.015, 8.0, CEIL, 0x70757d);
    // ring truss with spotlights over the court
    const ring = new THREE.Mesh(new THREE.TorusGeometry(9.6, 0.12, 8, 64).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x33363d, roughness: 0.6, metalness: 0.5 }));
    ring.position.set(42, 7.6, 42); ring.matrixAutoUpdate = false; ring.updateMatrix(); group.add(ring);
    for (let k = 0; k < 12; k++) {
      const a = k * Math.PI / 6;
      glow.box(42 + Math.cos(a) * 9.6 - 0.16, 7.36, 42 + Math.sin(a) * 9.6 - 0.16, 42 + Math.cos(a) * 9.6 + 0.16, 7.48, 42 + Math.sin(a) * 9.6 + 0.16, k % 2 ? new THREE.Color(3, 2.4, 0.8) : new THREE.Color(3, 3, 3), { bottom: true, shade: 1 });
    }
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

  // ---------- assemble ----------
  const fixMesh = fix.mesh(fixMat); group.add(fixMesh);
  const wallMesh = wall.mesh(wallMat, false); group.add(wallMesh);
  const dressMesh = dress.mesh(dressMat); group.add(dressMesh);
  const glowMesh = glow.mesh(glowMat, false); glowMesh.receiveShadow = false; group.add(glowMesh);
  for (const m of texPlanes) group.add(m);

  const _col = new THREE.Color();
  return {
    group,
    update(w, time) {
      rocket.rotation.y = time * 0.25;
      rocket.position.y = 6.2 + Math.sin(time * 0.8) * 0.08;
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
          (b.material as THREE.MeshBasicMaterial).color.copy(warn ? _col.setRGB(0.3 + 3.4 * pulse, 0.05, 0.03) : _col.setRGB(0.12, 0.03, 0.03));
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
    mirrorHide: [floor, carpet, carpetOut],
    setShadows(on) { fixMesh.castShadow = on; dressMesh.castShadow = on; },
    dispose() { group.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); }); },
  };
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
    bx(b, x0, y0, x1, y1, z0, z1 - 0.03, 0x2c2f36);
    bx(b, x0, y0, x1, y1, z1 - 0.03, z1, i === n - 1 ? 0x3a3d45 : YELLOW);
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
function shutterTex(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#8f949c'; g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 16) { g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(0, y, 256, 3); g.fillStyle = 'rgba(255,255,255,0.2)'; g.fillRect(0, y + 3, 256, 2); }
  for (let x = -32; x < 256; x += 48) { g.fillStyle = '#d5202c'; g.beginPath(); g.moveTo(x, 256); g.lineTo(x + 24, 256); g.lineTo(x + 48, 212); g.lineTo(x + 24, 212); g.closePath(); g.fill(); }
  g.fillStyle = '#111'; g.font = '700 40px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.fillText('DEPARTMENT CLOSED', 128, 120);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
void ITEMS;

// Every sealed box in the store: one instanced mesh per product, placed by where the item currently lives.
import * as THREE from 'three';
import type { World } from '../../sim/world';
import { Loc, Item } from '../../sim/state';
import { ITEMS, ITEM_KINDS, ItemKind } from '../../sim/defs';
import { baySlot } from '../../sim/map';
import { applyCutout } from './batch';
import { boxArt } from './textures';
import type { Interp } from './interp';
import type { ActorsGfx } from './actors';

const _m = new THREE.Matrix4(), _l = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _from = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const slot = { x: 0, y: 0, z: 0, yaw: 0 };
const FACE_BACK = new THREE.Quaternion().setFromAxisAngle(UP, -Math.PI / 2); // box front (+z) → local −x

// Row packer shared by carts and bins: boxes stand upright in rows like records in a crate.
class Packer {
  x = 0; rowW = 0; rowD = 0; y = 0; layerH = 0; col = 0;
  constructor(public width: number, public length: number) {}
  reset() { this.x = 0; this.rowW = 0; this.rowD = 0; this.y = 0; this.layerH = 0; }
  // returns local offsets: along length (ox, from the back), across (oz, centred), up (oy)
  place(w: number, h: number, d: number, out: { ox: number; oy: number; oz: number }) {
    if (this.rowW > 0 && this.rowW + w > this.width + 0.02) { this.x += this.rowD + 0.012; this.rowW = 0; this.rowD = 0; }
    if (this.x + d > this.length + 0.02 && this.x > 0) { this.x = 0; this.y += this.layerH; this.layerH = 0; this.rowW = 0; this.rowD = 0; }
    out.ox = this.x + d / 2; out.oz = -this.width / 2 + this.rowW + w / 2; out.oy = this.y;
    if (w > this.width) out.oz = 0;
    this.rowW += w + 0.012; this.rowD = Math.max(this.rowD, d); this.layerH = Math.max(this.layerH, h);
  }
}
const po = { ox: 0, oy: 0, oz: 0 };

export class ItemsGfx {
  group = new THREE.Group();
  private mesh = {} as Record<ItemKind, THREE.InstancedMesh>;
  private cap = {} as Record<ItemKind, number>;
  private used = {} as Record<ItemKind, number>;
  private inst: number[] = []; // item id → instance index
  private mats: THREE.Material[] = [];
  private cartPack = new Packer(0.5, 0.76);
  private binPack = new Packer(1.7, 1.2);

  constructor(w: World, aniso: number) {
    const count = {} as Record<ItemKind, number>;
    for (const k of ITEM_KINDS) count[k] = 0;
    for (const it of w.items) count[it.kind]++;
    for (const k of ITEM_KINDS) {
      const def = ITEMS[k];
      const art = boxArt(k);
      art.front.anisotropy = aniso;
      const mk = (t: THREE.Texture) => { const m = applyCutout(new THREE.MeshStandardMaterial({ map: t, roughness: 0.5, metalness: 0 })); this.mats.push(m); return m; };
      const front = mk(art.front), side = mk(art.side), top = mk(art.top);
      const geo = new THREE.BoxGeometry(def.size[0], def.size[1], def.size[2]);
      const cap = count[k] + (def.bulk === 1 ? 40 : 4);
      // three draw groups instead of six: faces that share a material are adjacent in the index buffer
      geo.clearGroups(); geo.addGroup(0, 12, 0); geo.addGroup(12, 12, 1); geo.addGroup(24, 12, 2);
      const im = new THREE.InstancedMesh(geo, [side, top, front], cap);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true;
      for (let i = 0; i < cap; i++) im.setMatrixAt(i, ZERO);
      this.mesh[k] = im; this.cap[k] = cap; this.used[k] = 0;
      this.group.add(im);
    }
  }

  private set(w: World, it: Item, px: number, py: number, pz: number, q: THREE.Quaternion, sc: number, parent: THREE.Matrix4 | null) {
    let idx = this.inst[it.id];
    if (idx === undefined) {
      if (this.used[it.kind] >= this.cap[it.kind]) return;
      idx = this.inst[it.id] = this.used[it.kind]++;
    }
    _p.set(px, py, pz); _s.set(sc, sc, sc);
    _m.compose(_p, q, _s);
    if (parent) _m.premultiply(parent);
    // short hop from where the box was a moment ago
    const age = w.time - it.moved;
    const far = it.loc === Loc.Bay && it.fz > 3;
    const dur = far ? 0.85 : 0.2;
    if (age >= 0 && age < dur && it.loc !== Loc.Ground) {
      const def = ITEMS[it.kind];
      let k = age / dur; const e = far ? k * k : 1 - (1 - k) * (1 - k);
      _from.set(it.fx, it.fz + def.size[1] / 2, it.fy);
      const tx = _m.elements[12], ty = _m.elements[13], tz = _m.elements[14];
      _m.elements[12] = _from.x + (tx - _from.x) * e;
      _m.elements[13] = _from.y + (ty - _from.y) * e + (far ? 0 : Math.sin(k * Math.PI) * 0.32);
      _m.elements[14] = _from.z + (tz - _from.z) * e;
      if (!far) { k = 1 - k; _l.makeRotationY(k * 2.2); const x = _m.elements[12], y = _m.elements[13], z = _m.elements[14]; _m.elements[12] = _m.elements[13] = _m.elements[14] = 0; _m.premultiply(_l); _m.elements[12] = x; _m.elements[13] = y; _m.elements[14] = z; }
    }
    this.mesh[it.kind].setMatrixAt(idx, _m);
  }

  update(w: World, rs: Interp, actors: ActorsGfx, time: number) {
    const items = w.items;
    // shelves
    for (const b of w.map.bays) {
      const n = b.items.length;
      if (!n) continue;
      const def = ITEMS[b.kind];
      for (let i = 0; i < n; i++) {
        const it = items[b.items[i]];
        baySlot(b, i, slot);
        const d2 = ITEMS[it.kind];
        _q.setFromAxisAngle(UP, Math.PI / 2 - slot.yaw);
        this.set(w, it, slot.x, slot.z + d2.size[1] / 2, slot.y, _q, 1, null);
      }
      void def;
    }
    // totes: stacked on the back, art facing the chase camera
    for (const s of w.shoppers) {
      if (!s.tote.length) continue;
      const pm = actors.toteMatrix(s.id);
      let hl = 0, hr = 0, n = 0;
      for (const id of s.tote) {
        const it = items[id], def = ITEMS[it.kind];
        const sc = Math.min(0.62, 0.46 / def.size[0]);
        const wd = def.size[0] * sc, h = def.size[1] * sc, d = def.size[2] * sc;
        let oy: number, oz: number;
        if (wd <= 0.235) { if (hl <= hr) { oy = hl; oz = -0.118; hl += h + 0.004; } else { oy = hr; oz = 0.118; hr += h + 0.004; } }
        else { oy = Math.max(hl, hr); oz = 0; hl = hr = oy + h + 0.004; }
        _e.set(0, -Math.PI / 2, ((n * 37) % 7 - 3) * 0.012); _q.setFromEuler(_e);
        this.set(w, it, -0.02 - d / 2 - (n % 2) * 0.012, 0.03 + oy + h / 2, oz, _q, sc, pm);
        n++;
      }
    }
    // carts
    for (const c of w.carts) {
      if (!c.items.length) continue;
      const pm = actors.cartMatrix(c.id);
      const sway = actors.cartSway(c.id);
      const pk = this.cartPack; pk.reset();
      for (const id of c.items) {
        const it = items[id], def = ITEMS[it.kind];
        const sc = 0.8;
        const wd = def.size[0] * sc, h = def.size[1] * sc, d = def.size[2] * sc;
        pk.place(wd, h, d, po);
        const yy = 0.44 + po.oy + h / 2;
        this.set(w, it, -0.36 + po.ox, yy, po.oz + sway * (yy - 0.44), FACE_BACK, sc, pm);
      }
    }
    // display bins
    for (const p of w.pieces) {
      if (!p.alive || p.kind !== 'bin' || !p.items.length) continue;
      const pk = this.binPack; pk.reset();
      // local frame: +x points out of the opening
      const yaw = Math.atan2(p.oy, p.ox);
      _l.makeRotationY(-yaw); _l.setPosition(p.x, 0, p.y);
      _q.setFromAxisAngle(UP, Math.PI / 2); // art faces the opening
      for (const id of p.items) {
        const it = items[id], def = ITEMS[it.kind];
        const sc = 0.9;
        const wd = def.size[0] * sc, h = def.size[1] * sc, d = def.size[2] * sc;
        pk.place(wd, h, d + 0.1, po);
        // stadium tiers: each row further back sits a little higher
        const back = po.ox;
        this.set(w, it, 0.62 - back, 0.2 + back * 0.32 + po.oy + h / 2, po.oz, _q, sc, _l);
      }
    }
    // loose on the floor, or consumed
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.loc === Loc.Ground) {
        const def = ITEMS[it.kind];
        if (it.rest) {
          _e.set(-Math.PI / 2, 0, Math.PI / 2 - it.yaw, 'YXZ'); _q.setFromEuler(_e);
          _q2.setFromAxisAngle(UP, -it.yaw); _e.set(-Math.PI / 2, 0, 0); _q.setFromEuler(_e).premultiply(_q2);
          this.set(w, it, it.x, it.z + def.size[2] / 2 + 0.005, it.y, _q, 1, null);
        } else {
          const t = time * 7 + it.id * 1.7;
          _e.set(t, it.yaw + t * 0.6, t * 0.8); _q.setFromEuler(_e);
          const a = rs.alpha - 1; // extrapolate back to the render instant
          this.set(w, it, it.x + it.vx * a / 60, it.z + Math.max(def.size[0], def.size[1]) * 0.4, it.y + it.vy * a / 60, _q, 1, null);
        }
      } else if (it.loc === Loc.Gone) {
        const idx = this.inst[it.id];
        if (idx !== undefined) this.mesh[it.kind].setMatrixAt(idx, ZERO);
      }
    }
    for (const k of ITEM_KINDS) this.mesh[k].instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const k of ITEM_KINDS) { this.mesh[k].geometry.dispose(); this.mesh[k].dispose(); }
    for (const m of this.mats) { (m as THREE.MeshStandardMaterial).map?.dispose(); m.dispose(); }
  }
}

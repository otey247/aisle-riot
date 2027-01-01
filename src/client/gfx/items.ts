// Every product in the store: one instanced mesh per product, placed by where the item currently lives.
import * as THREE from 'three';
import type { World } from '../../sim/world';
import { Loc, Item } from '../../sim/state';
import { ITEMS, ITEM_KINDS, ItemKind } from '../../sim/defs';
import { baySlot } from '../../sim/map';
import { applyCutout } from './batch';
import { boxArt, BoxTex } from './textures';
import * as MT from './materials';
import { stockShape, SHOWN } from './stock';
import type { Interp } from './interp';
import type { ActorsGfx } from './actors';

const _m = new THREE.Matrix4(), _l = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _from = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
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

// The packaging programs are compiled before the first match: ItemsGfx is built as a match starts, and a program first
// seen then compiles in the middle of the countdown (170 ms for the clear-coat one on a 3090). One probe material per
// finish, never disposed, keeps its program in three's cache.
const warm = new Map<boolean, THREE.Material>();
/** The clear-coat finish (MeshPhysicalMaterial) is an ultra feature: it costs a heavier program on every box. */
const coated = (q: Parameters<typeof MT.levelOf>[0]) => MT.levelOf(q) >= 3;
export function prewarmPackaging(): () => void {
  return MT.onTier(q => {
    const coat = coated(q);
    if (warm.has(coat)) return;
    const t = new THREE.Texture(); t.colorSpace = THREE.SRGBColorSpace;
    const m = applyCutout(coat ? new THREE.MeshPhysicalMaterial({ map: t, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.14 }) : new THREE.MeshStandardMaterial({ map: t, metalness: 0 }));
    warm.set(coat, m);
    const probe = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), m, 1);
    probe.castShadow = true; probe.receiveShadow = true;
    MT.whenReady(probe, [], () => probe.geometry.dispose()).promise.then(ok => { if (!ok) probe.geometry.dispose(); });
  });
}

const _fr = new THREE.Frustum(), _vp = new THREE.Matrix4();

const TAG = 0.34; // metres across
/** A sale sticker with points all round, and what it is worth on it. */
function redTag(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!;
  const star = (r0: number, r1: number, col: string) => { g.beginPath(); for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2, r = i % 2 ? r0 : r1; g.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); } g.closePath(); g.fillStyle = col; g.fill(); };
  star(104, 126, '#ffffff'); star(93, 113, '#e3121f');
  g.fillStyle = '#ffffff'; g.font = '400 112px Anton, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('×2', 128, 136);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

export class ItemsGfx {
  group = new THREE.Group();
  private mesh = {} as Record<ItemKind, THREE.InstancedMesh>;
  private cap = {} as Record<ItemKind, number>;
  private used = {} as Record<ItemKind, number>; // instances placed this frame
  private planes: THREE.Plane[] = [];
  private mats: THREE.Material[] = [];
  private texs: THREE.Texture[] = [];
  private art = {} as Record<ItemKind, BoxTex>;
  private gloss = -1;
  private unsub: () => void = () => {};
  private job: { promise: Promise<boolean>; cancel: () => void } | null = null;
  /** the red tags, stuck on the corner of the boxes that have one (sim/rules.ts) */
  private tags: THREE.InstancedMesh | null = null; private tagged = 0;
  private cartPack = new Packer(0.5, 0.76);
  private binPack = new Packer(1.7, 1.2);

  constructor(w: World, aniso: number) {
    const count = {} as Record<ItemKind, number>;
    for (const k of ITEM_KINDS) count[k] = 0;
    for (const it of w.items) count[it.kind]++;
    for (const k of ITEM_KINDS) {
      const def = ITEMS[k];
      const art = this.art[k] = boxArt(k, MT.levelOf(MT.getTier()) >= 2 ? 512 : 320);
      art.front.anisotropy = aniso;
      this.texs.push(art.front, art.side, art.top);
      const geo = stockShape(k);
      const cap = count[k] + (def.bulk === 1 ? 40 : 4);
      const im = new THREE.InstancedMesh(geo, this.packMats(k, coated(MT.getTier())), cap);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true; im.count = 0;
      this.mesh[k] = im; this.cap[k] = cap; this.used[k] = 0;
      this.group.add(im);
    }
    if (w.red.size) { const t = redTag(); this.texs.push(t); this.tags = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: t, alphaTest: 0.5, side: THREE.DoubleSide }), w.red.size); this.tags.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.tags.frustumCulled = false; this.tags.count = 0; this.group.add(this.tags); }
    this.gloss = +coated(MT.getTier());
    // a tier change mid-match: compile the other finish off to the side (the queue waits for a pause or the results),
    // then swap every kind at once
    this.unsub = MT.onTier(q => {
      const g = +coated(q);
      if (g === this.gloss) return;
      this.gloss = g;
      this.job?.cancel();
      const next = ITEM_KINDS.map(k => this.packMats(k, g === 1));
      const probe = new THREE.InstancedMesh(this.mesh[ITEM_KINDS[0]].geometry, next[0], 1);
      probe.receiveShadow = true;
      const job = this.job = MT.whenReady(probe, [], () => {
        ITEM_KINDS.forEach((k, i) => { const old = this.mesh[k].material as THREE.Material[]; this.mesh[k].material = next[i]; this.drop(old); });
      }, { owner: this });
      // the probe shares the first kind's geometry: only its own instance buffer goes
      void job.promise.then(ok => { probe.dispose(); if (this.job === job) this.job = null; if (!ok) for (const l of next) this.drop(l); });
    });
  }

  private drop(ms: THREE.Material[]) { for (const m of ms) { m.dispose(); const i = this.mats.indexOf(m); if (i >= 0) this.mats.splice(i, 1); } }
  // Printed board with a varnished face: low roughness everywhere, a clear coat on high and ultra.
  private packMats(k: ItemKind, coat: boolean): THREE.Material[] {
    const art = this.art[k];
    const mk = (t: THREE.Texture, r: number) => {
      const m = coat
        ? new THREE.MeshPhysicalMaterial({ map: t, roughness: r + 0.08, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.14 })
        : new THREE.MeshStandardMaterial({ map: t, roughness: r, metalness: 0 });
      applyCutout(m); this.mats.push(m); return m;
    };
    const out: THREE.Material[] = [mk(art.side, 0.42), mk(art.top, 0.42), mk(art.front, 0.34)];
    if (SHOWN.has(k)) { const m = applyCutout(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: k === 'gunk' || k === 'marbles' ? 0.16 : k === 'plush' || k === 'pillow' ? 0.8 : 0.5, metalness: 0 })); this.mats.push(m); out.push(m); }
    return out;
  }

  private set(w: World, it: Item, px: number, py: number, pz: number, q: THREE.Quaternion, sc: number, parent: THREE.Matrix4 | null) {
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
    // only what the camera has in view, and a little round it for the shadows that fall into the picture
    const e = _m.elements, R = -3;
    for (const p of this.planes) if (p.normal.x * e[12] + p.normal.y * e[13] + p.normal.z * e[14] + p.constant < R) return;
    if (this.used[it.kind] < this.cap[it.kind]) this.mesh[it.kind].setMatrixAt(this.used[it.kind]++, _m);
    if (this.tags && w.red.has(it.id)) {
      const z = ITEMS[it.kind].size, k = TAG / Math.sqrt(sc);
      this.tags.setMatrixAt(this.tagged++, _m.multiply(_l.makeRotationZ(0.2).scale(_s.set(k, k, 1)).setPosition(z[0] / 2 - k * 0.24, z[1] / 2 - k * 0.2, z[2] / 2 + 0.014)));
    }
  }

  update(w: World, rs: Interp, actors: ActorsGfx, time: number, cam: THREE.Camera) {
    const items = w.items;
    this.planes = _fr.setFromProjectionMatrix(_vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)).planes;
    for (const k of ITEM_KINDS) this.used[k] = 0;
    this.tagged = 0;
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
      }
    }
    for (const k of ITEM_KINDS) { const im = this.mesh[k]; im.count = this.used[k]; im.instanceMatrix.needsUpdate = true; }
    if (this.tags) { this.tags.count = this.tagged; this.tags.instanceMatrix.needsUpdate = true; }
  }

  dispose() {
    this.unsub(); MT.cancelSwaps(this); // a pending finish swap resolves false and drops its materials
    for (const k of ITEM_KINDS) { this.mesh[k].geometry.dispose(); this.mesh[k].dispose(); }
    if (this.tags) { this.tags.geometry.dispose(); (this.tags.material as THREE.Material).dispose(); this.tags.dispose(); }
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
  }
}

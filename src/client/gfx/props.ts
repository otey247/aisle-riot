// Store props: CC0 models (Poly Haven, assets/env/props) where a real store would have them.
//
// Decorative only. Every spot is either a solid footprint in the sim or out of reach, never walkable floor:
//   cameras          on the interior columns and the wall pilasters at the partition ends, 4.5 m up
//   crates, boxes    in the empty bays of the perimeter pallet racking (above the wall shelves, 2.4 m and 3.7 m)
//   hand truck,      on the studio's west camera platform and the jib platform (4.9 m decks)
//   ladder
//   monitors, horn   on the studio rig: the host's desk and the camera platforms' equipment cases
// No wet-floor signs: a sign stands on open floor, and every open floor tile in this store is play space.
//
// One InstancedMesh per prop part and per 28 m cell, inside an LOD that drops it past a distance, so frustum and
// distance culling both work per area. None casts shadows (a kind with cast set is baked into plain meshes that
// do). Nothing shows until the models are loaded, their textures uploaded and their programs compiled
// (materials.ts whenReady); high and ultra show them, medium and low do not. The checkout registers are not
// models: early-90s cash registers and pole displays are built with the kiosks (store.ts).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { assets } from '../assets';
import type { StoreMap } from '../../sim/map';
import { STORE } from '../../sim/defs';
import { applyCutout } from './batch';
import { fixtureLit } from './lighting';
import * as MT from './materials';

/** An empty pallet bay in the perimeter racking (sim x, y at its centre; z its deck; w along the wall, d deep, h clear; n into the store). */
export interface RackSpot { x: number; y: number; z: number; w: number; d: number; h: number; nx: number; ny: number }
/** sim x, y and height z; yaw turns the model's +Z (its front) to render (sin yaw, 0, cos yaw) */
interface Place { x: number; y: number; z: number; yaw: number; pitch?: number }
interface Kind { id: string; places: Place[]; far: number; cast: boolean; centre: boolean }

const pathOf = (id: string) => `env/props/${id}/${id}.gltf`;
const CELL = 28;
const _m = new THREE.Matrix4(), _r = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);

export class PropsGfx {
  group = new THREE.Group();
  private kinds: Kind[] = [];
  private started = false;
  private gone = false;
  private loading: Promise<void> = Promise.resolve();
  private casters: THREE.Mesh[] = [];
  private own: { dispose(): void }[] = [];
  private unsub: () => void;
  private shadowsOn = true;
  /** instances placed, for the report */
  count = 0;
  tris = 0;

  constructor(_map: StoreMap, rack: RackSpot[]) {
    this.group.name = 'props';
    const K = (id: string, far: number, cast = false, centre = true): Place[] => { const k = { id, places: [] as Place[], far, cast, centre }; this.kinds.push(k); return k.places; };
    const camera = K('security_camera_02', 34, false, false), tv = K('television_02', 80);
    const crate = K('wooden_crate_01', 38), plastic = K('plastic_crate_02', 38), box = K('cardboard_box_01', 38);
    const truck = K('hand_truck', 60), ladder = K('wooden_ladder', 60), horn = K('Megaphone_01', 60);

    // cameras: the eight columns between departments, each watching one side, and the pilasters where the
    // partitions meet the outer wall, turned toward the department beside them
    const H = 4.5, C = 0.28, h = Math.PI / 2;
    for (const [x, y, yaw] of [[28 - C, 14, -h], [56 + C, 14, h], [14, 28 + C, 0], [70, 28 - C, Math.PI], [14, 56 - C, Math.PI], [70, 56 + C, 0], [28 + C, 70, h], [56 - C, 70, -h]] as const) camera.push({ x, y, z: H, yaw });
    const W = 0.06;
    for (const [x, y, yaw] of [[28, W, 0.5], [56, W, -0.5], [28, STORE - W, Math.PI - 0.5], [56, STORE - W, Math.PI + 0.5], [W, 28, h - 0.5], [W, 56, h + 0.5], [STORE - W, 28, -h + 0.5], [STORE - W, 56, -h - 0.5]] as const) camera.push({ x, y, z: H, yaw });
    // studio rig (StudioGfx geometry): monitors on the host's desk facing the host, one on each camera
    // platform's equipment case facing its operator; a megaphone on the desk; crew kit on the platforms
    tv.push({ x: 40.1, y: 28.83, z: 5.98, yaw: Math.PI }, { x: 43.9, y: 28.83, z: 5.98, yaw: Math.PI });
    tv.push({ x: 28.0, y: 40.8, z: 5.33, yaw: 0 }, { x: 56.0, y: 40.8, z: 5.33, yaw: 0 });
    horn.push({ x: 42.75, y: 28.8, z: 5.98, yaw: -h });
    truck.push({ x: 28.05, y: 43.55, z: 4.93, yaw: 0 });
    ladder.push({ x: 43.45, y: 55.95, z: 4.93, yaw: 0 });
    // empty racking bays: a few loads, varied but repeatable
    rack.forEach((r, i) => {
      const yaw = Math.atan2(r.nx, r.ny), tx = r.ny, ty = -r.nx; // along the wall
      const at = (o: number, z: number, dy = 0, extraYaw = 0): Place => ({ x: r.x + tx * o + r.nx * dy, y: r.y + ty * o + r.ny * dy, z: r.z + z, yaw: yaw + extraYaw });
      switch (i % 6) {
        case 0: plastic.push(at(-0.27, 0), at(-0.27, 0.256), at(0.27, 0, 0, 0.05)); break;
        case 1: crate.push(at(0, 0)); box.push(at(0.12, 0.345, 0, 0.3)); break;
        case 2: box.push(at(-0.21, 0), at(0.21, 0, 0, -0.08), at(0, 0.345, 0, 1.4)); break;
        case 3: plastic.push(at(-0.27, 0), at(-0.27, 0.256, 0, 0.04)); box.push(at(0.25, 0, 0, -0.12)); break;
        case 4: crate.push(at(0, 0)); break;
        default: crate.push(at(-0.05, 0)); plastic.push(at(0.02, 0.345, 0, -0.1)); break;
      }
    });

    this.unsub = MT.onTier(q => {
      const on = MT.levelOf(q) >= MT.PROPS_LEVEL;
      this.group.visible = on;
      if (on && !this.started) { this.started = true; this.loading = this.load(); }
    });
  }

  private async load(): Promise<void> {
    await MT.afterBoot().catch(() => null);
    const kinds = this.kinds.filter(k => k.places.length && assets.has(pathOf(k.id)));
    const models = await Promise.all(kinds.map(k => assets.gltf(pathOf(k.id)).catch(() => null)));
    // the models are decoded: their files' bytes (the loader keeps the texture files raw) can go
    for (const k of kinds) for (const f of assets.list(`env/props/${k.id}/`)) assets.release(f);
    if (this.gone) return;
    const content = new THREE.Group();
    const textures: THREE.Texture[] = [];
    for (let i = 0; i < kinds.length; i++) {
      // one model per task: building them all in one go was a 40 ms frame
      await new Promise(r => setTimeout(r, 0));
      if (this.gone) return;
      const k = kinds[i], g = models[i];
      if (!g) continue;
      const parts = extract(g.scene, k.centre);
      for (const p of parts) {
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'] as const) {
          const t = p.mat[key];
          if (t && !textures.includes(t)) { t.anisotropy = 4; textures.push(t); this.own.push(t); } // shared with the asset cache; three re-uploads a disposed texture if it is used again
        }
        this.own.push(p.geo, p.mat);
      }
      // one LOD per 28 m cell: frustum culling per area, and the whole cell drops out past `far`
      const cells = new Map<string, Place[]>();
      for (const pl of k.places) { const key = Math.floor(pl.x / CELL) + ',' + Math.floor(pl.y / CELL); let l = cells.get(key); if (!l) cells.set(key, l = []); l.push(pl); }
      for (const list of cells.values()) {
        let cx = 0, cy = 0, cz = 0;
        for (const pl of list) { cx += pl.x; cy += pl.z; cz += pl.y; }
        cx /= list.length; cy /= list.length; cz /= list.length;
        const near = new THREE.Group();
        const at = (pl: Place) => { _e.set(pl.pitch ?? 0, pl.yaw, 0, 'YXZ'); _q.setFromEuler(_e); _p.set(pl.x - cx, pl.z - cy, pl.y - cz); return _m.compose(_p, _q, _s); };
        for (const p of parts) {
          let mesh: THREE.Mesh;
          if (k.cast) {
            // shadow casters are baked into one plain mesh: the shadow pass already has a program for those,
            // where an instanced caster would compile a new depth program on its first shadow frame
            const g = mergeGeometries(list.map(pl => p.geo.clone().applyMatrix4(at(pl))), false)!;
            g.computeBoundingSphere(); this.own.push(g);
            mesh = new THREE.Mesh(g, p.mat);
            mesh.castShadow = this.shadowsOn; this.casters.push(mesh);
          } else {
            const im = new THREE.InstancedMesh(p.geo, p.mat, list.length);
            list.forEach((pl, j) => im.setMatrixAt(j, at(pl)));
            im.instanceMatrix.needsUpdate = true;
            im.computeBoundingSphere();
            this.own.push(im); // frees its instance buffer
            mesh = im;
          }
          mesh.receiveShadow = true;
          near.add(mesh);
          this.tris += (p.geo.index ? p.geo.index.count : p.geo.getAttribute('position').count) / 3 * list.length;
        }
        const lod = new THREE.LOD();
        lod.addLevel(near, 0);
        lod.addLevel(new THREE.Object3D(), k.far);
        lod.position.set(cx, cy, cz);
        lod.name = k.id;
        content.add(lod);
        this.count += list.length;
      }
    }
    if (!content.children.length) return;
    const job = MT.whenReady(content, textures, () => { if (!this.gone) this.group.add(content); }, { owner: this });
    await job.promise;
  }

  /** resolves once the props for the current tier are in (or could not load) */
  ready(): Promise<void> { return this.loading; }
  update() { /* LODs update themselves during render */ }
  setShadows(on: boolean) { this.shadowsOn = on; for (const m of this.casters) m.castShadow = on; }
  dispose() {
    this.gone = true; this.unsub(); MT.cancelSwaps(this);
    for (const o of this.own) o.dispose();
    this.group.clear();
  }
}

// The model's meshes as one geometry per material, in the model's own space, footprint centred on the
// origin with the base at y = 0 (or left as authored when `centre` is false: cameras hang from their wall plate).
function extract(root: THREE.Object3D, centre: boolean): { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial }[] {
  root.updateMatrixWorld(true);
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  root.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material)) return;
    const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
    let l = byMat.get(m.material);
    if (!l) byMat.set(m.material, l = []);
    l.push(g);
  });
  const out: { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial }[] = [];
  for (const [mat, list] of byMat) {
    const merged = list.length > 1 ? mergeGeometries(list, false) : list[0];
    const geos = merged ? [merged] : list;
    if (merged && list.length > 1) for (const g of list) g.dispose();
    for (const geo of geos) {
      // a copy with the see-through cut-out, like the fixtures it stands on
      const m = fixtureLit(applyCutout((mat as THREE.MeshStandardMaterial).clone()));
      out.push({ geo, mat: m });
    }
  }
  if (centre && out.length) {
    const box = new THREE.Box3();
    for (const p of out) { p.geo.computeBoundingBox(); box.union(p.geo.boundingBox!); }
    _r.makeTranslation(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
    for (const p of out) p.geo.applyMatrix4(_r);
  }
  for (const p of out) { p.geo.computeBoundingSphere(); p.geo.computeBoundingBox(); }
  return out;
}

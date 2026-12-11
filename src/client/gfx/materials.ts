// Physical materials for the store, built from the scanned texture sets in assets/env/tex.
//
// The procedural store renders first: vertex colours carry the palette, canvases carry print and paint. When a
// quality tier allows it and a set has arrived, a material upgrades to a copy that adds the set as detail
// (albedo divided by its own mean, so the palette stays where it was; normal; ARM as AO, roughness and metal).
// The copy is compiled off to the side and its textures uploaded one per frame before it replaces the original,
// so nothing hitches, and the original stays as the low-tier fallback.
//
//   tier     detail
//   low      none: the procedural look, no texture sets fetched by this module
//   medium   1K sets (the floor's 1K variant)
//   high+    the same plus the 2K floor (albedo and normal; its ARM stays 1K), floor zone detail (carpet, VCT,
//            rubber) and clearcoat on packaging
//
// The tier arrives through StudioGfx.setQuality (View calls it first on every quality change), so View itself
// needs no hook.
//
// Tuning: SETS below (tile = metres one repeat covers; mean = the albedo's linear mean, which the material colour
// divides out; rough = the ARM's mean roughness, so a material's roughness option is the mean it ends up with), and
// the per-surface options where the store and studio call slot() (roughness, metalness, AO and normal strength).
import * as THREE from 'three';
import { assets } from '../assets';
import type { Quality } from './quality';
import { addPatch, inject } from './patch';

// ---------- texture sets ----------
export interface SetSpec {
  dir: string;
  /** metres covered by one repeat of the texture (u, v) */
  tile: [number, number];
  /** linear mean of the albedo (luminance); detail = albedo / mean keeps the palette colour as the average */
  mean: number;
  /** mean of ARM.G: roughness = material roughness × G / rough keeps the authored roughness as the average */
  rough: number;
  /** a 1K variant exists beside the 2K files (`<dir>_1k_*`) */
  hasLow?: boolean;
}
export const SETS = {
  concrete: { dir: 'floor_concrete_polished', tile: [3.0, 3.0], mean: 0.361, rough: 0.271, hasLow: true },
  vct: { dir: 'floor_vct', tile: [2.4384, 2.4384], mean: 0.737, rough: 0.301 },
  carpet: { dir: 'carpet', tile: [0.4, 0.4], mean: 0.188, rough: 0.901 },
  rubber: { dir: 'rubber', tile: [0.75, 0.75], mean: 0.035, rough: 0.741 },
  steel: { dir: 'steel_powdercoat', tile: [1, 1], mean: 0.768, rough: 0.451 },
  peg: { dir: 'pegboard_steel', tile: [0.8128, 0.8128], mean: 0.747, rough: 0.478 },
  cmu: { dir: 'wall_painted_cmu', tile: [1.6256, 1.6256], mean: 0.798, rough: 0.632 },
  deck: { dir: 'roof_deck_corrugated', tile: [1.524, 1.524], mean: 0.502, rough: 0.42 },
  insul: { dir: 'ceiling_vinyl_insulation', tile: [1.8288, 1.8288], mean: 0.821, rough: 0.451 },
  card: { dir: 'cardboard_corrugated', tile: [0.5, 0.5], mean: 0.27, rough: 0.741 },
  fur: { dir: 'plush_fur', tile: [0.336, 0.331], mean: 0.621, rough: 0.798 },
} satisfies Record<string, SetSpec>;
export type SetName = keyof typeof SETS;
export interface SetMaps { albedo: THREE.Texture; normal: THREE.Texture; arm: THREE.Texture; spec: SetSpec }

/** 0 = no detail (low), 1 = 1K sets (medium), 2 = everything (high, ultra) */
export type Level = 0 | 1 | 2;
export const levelOf = (q: Quality): Level => (q === 'low' ? 0 : q === 'medium' ? 1 : 2);

// ---------- tier ----------
let tier: Quality = 'medium';
let tierKnown = false;
const tierSubs = new Set<(q: Quality) => void>();
/** Called by StudioGfx.setQuality, which View calls first in its own setQuality. */
export function setTier(q: Quality) {
  if (tierKnown && q === tier) return;
  tier = q; tierKnown = true;
  for (const f of [...tierSubs]) f(q);
}
export function getTier(): Quality { return tier; }
/** Run `fn` now (if the tier is known) and on every change. Returns an unsubscribe. */
export function onTier(fn: (q: Quality) => void): () => void {
  tierSubs.add(fn);
  if (tierKnown) fn(tier);
  return () => { tierSubs.delete(fn); };
}

let maxAniso = 8;
export function setMaxAnisotropy(a: number) { maxAniso = Math.max(1, a); }

// ---------- loading ----------
/** The manifest is in and the boot group (what the splash waits for) has landed: nothing here competes with it. */
export function afterBoot(): Promise<void> { return assets.load('boot').then(() => undefined); } // memoized: main starts it first
const base = (n: SetName, lvl: Level) => { const s = SETS[n] as SetSpec; return `env/tex/${s.dir}/${s.dir}${s.hasLow && lvl < 2 ? '_1k' : ''}`; };
const setCache = new Map<string, Promise<SetMaps | null>>();
/** The three maps of a set at a level (shared: clone them to set a repeat). Null when any file is missing. */
export function loadSet(n: SetName, lvl: Level): Promise<SetMaps | null> {
  const key = n + ':' + ((SETS[n] as SetSpec).hasLow && lvl < 2 ? 1 : 2);
  let p = setCache.get(key);
  if (!p) {
    // the 2K level keeps a 1K ARM where there is one: AO and roughness hold up at half the resolution, and it
    // saves a 16 MB upload (one frame) and 21 MB of video memory on the floor
    const b = base(n, lvl), ab = base(n, 1), a = Math.min(maxAniso, n === 'concrete' || n === 'deck' || n === 'insul' ? 16 : 8);
    // ask only for files the manifest has: a build without assets stays quiet and procedural
    p = afterBoot().then(() => (assets.has(b + '_albedo.webp') && assets.has(b + '_normal.jpg') && assets.has(ab + '_arm.webp')
      ? Promise.all([
        assets.texture(b + '_albedo.webp', { srgb: true, repeat: true, anisotropy: a }),
        assets.texture(b + '_normal.jpg', { srgb: false, repeat: true, anisotropy: a }),
        assets.texture(ab + '_arm.webp', { srgb: false, repeat: true, anisotropy: Math.min(a, 4) }),
      ]).then(([albedo, normal, arm]) => (albedo && normal && arm ? { albedo, normal, arm, spec: SETS[n] as SetSpec } : null))
      : null)).catch(() => null);
    setCache.set(key, p);
  }
  return p;
}
/**
 * The linear mean luminance of a procedural map (recorded where its canvas is drawn: textures.ts withMean), 1 when
 * none was recorded. A set replaces the procedural map, so the material colour takes over the map's average
 * brightness and the store keeps its palette.
 */
export function mapMean(t: THREE.Texture | null | undefined): number {
  const m = t?.userData?.mean;
  return typeof m === 'number' && m > 0 ? m : 1;
}
/** A clone that shares the image and GPU upload but has its own repeat. */
export function tiled(t: THREE.Texture, ru: number, rv = ru): THREE.Texture {
  const c = t.clone();
  c.repeat.set(ru, rv);
  c.needsUpdate = false; // the clone shares the source; nothing to re-upload
  return c;
}

/**
 * Put a set on a standard material as detail. `uvMetres` is how many metres one UV unit spans on the mesh
 * (1 for world-planar UVs in metres). Albedo is divided by the set's mean through material.color, roughness
 * by its mean through material.roughness, so the material's look on average stays what it was.
 */
export function applySet(m: THREE.MeshStandardMaterial, s: SetMaps, o: { uvMetres?: number; rough?: number; metal?: number; ao?: number; normal?: number; albedo?: boolean; tint?: THREE.ColorRepresentation } = {}) {
  const um = o.uvMetres ?? 1, ru = um / s.spec.tile[0], rv = um / s.spec.tile[1];
  const own: THREE.Texture[] = [];
  const t = (x: THREE.Texture) => { const c = tiled(x, ru, rv); own.push(c); return c; };
  if (o.albedo !== false) {
    m.map = t(s.albedo);
    m.color.set(o.tint ?? 0xffffff).multiplyScalar(1 / s.spec.mean);
  }
  m.normalMap = t(s.normal);
  const ns = o.normal ?? 1; m.normalScale.set(ns, ns);
  const arm = t(s.arm);
  m.roughnessMap = arm;
  m.roughness = (o.rough ?? m.roughness) / s.spec.rough;
  m.metalness = o.metal ?? 0;
  m.aoMap = arm; m.aoMapIntensity = o.ao ?? 1;
  m.needsUpdate = true;
  return own;
}

// ---------- swap queue: upload, compile off to the side, then apply ----------
interface Job {
  /** what to compile (not yet in the scene): a stand-in mesh per program, or the new objects themselves */
  compile: THREE.Object3D;
  textures: THREE.Texture[];
  ti: number;
  state: 0 | 1 | 2; // 0 uploading, 1 compiling, 2 ready
  apply: () => void;
  done: (ok: boolean) => void;
  cancelled: boolean;
  meshes: THREE.Object3D[];
}
const queue: Job[] = [];
let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.Camera | null = null;
let applied = 0;
// The program a material gets depends on where it is drawn: into a render target (post chain: no tone mapping,
// linear output) or straight to the canvas (low). Compile for the same case the main pass is in, or the precompiled
// program would be the wrong variant and the right one would still compile on first draw.
let toTarget = false;
let probeRT: THREE.WebGLRenderTarget | null = null;

/** Catch the renderer, scene and camera from a mesh that is drawn every frame (the floor). */
export function watchRenderer(mesh: THREE.Object3D) {
  const prev = mesh.onBeforeRender;
  mesh.onBeforeRender = function (r, s, c, g, m, gr) {
    renderer = r;
    if ((s as THREE.Scene).isScene) scene = s as THREE.Scene;
    if (!(c as any).isArrayCamera) { camera = c; toTarget = r.getRenderTarget() !== null; }
    prev.call(this, r, s, c, g, m, gr);
  };
}

/**
 * Upload `textures` (one per frame), compile the programs `compile` needs against the live scene's lights,
 * then run `apply` between frames. Resolves true once applied, false if cancelled first.
 */
export function whenReady(compile: THREE.Object3D, textures: THREE.Texture[], apply: () => void, meshes: THREE.Object3D[] = []): { promise: Promise<boolean>; cancel: () => void } {
  let job!: Job;
  const promise = new Promise<boolean>(res => {
    job = { compile, textures: [...new Set(textures.filter(Boolean))], ti: 0, state: 0, apply, done: res, cancelled: false, meshes };
    queue.push(job);
  });
  return { promise, cancel: () => { job.cancelled = true; } };
}
/** Replace the material of `meshes` with `mat` once its textures are on the GPU and its programs are compiled. */
export function swapWhenReady(meshes: THREE.Mesh[], mat: THREE.Material | THREE.Material[], textures: THREE.Texture[]) {
  return whenReady(standIns(meshes, mat), textures, () => { for (const m of meshes) m.material = mat; }, meshes);
}
// One stand-in per kind of mesh: the program depends on instancing and shadow receiving, not on the geometry.
function standIns(meshes: THREE.Mesh[], mat: THREE.Material | THREE.Material[]): THREE.Group {
  const proxy = new THREE.Group(), seen = new Set<string>();
  for (const m of meshes) {
    const inst = !!(m as THREE.InstancedMesh).isInstancedMesh, k = +inst + ':' + +m.receiveShadow;
    if (seen.has(k)) continue;
    seen.add(k);
    const p = inst ? new THREE.InstancedMesh(m.geometry, mat, 1) : new THREE.Mesh(m.geometry, mat);
    p.castShadow = m.castShadow; p.receiveShadow = m.receiveShadow;
    proxy.add(p);
  }
  return proxy;
}
// 1x1 stand-ins for a set's maps: a program depends on which maps are bound, not on their pixels
let stubs: { srgb: THREE.Texture; lin: THREE.Texture } | null = null;
function stubSets(names: SetName[]): Partial<Record<SetName, SetMaps>> {
  if (!stubs) {
    const t = (srgb: boolean) => { const d = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1); d.wrapS = d.wrapT = THREE.RepeatWrapping; if (srgb) d.colorSpace = THREE.SRGBColorSpace; return d; };
    stubs = { srgb: t(true), lin: t(false) };
  }
  const out: Partial<Record<SetName, SetMaps>> = {};
  for (const n of names) out[n] = { albedo: stubs.srgb, normal: stubs.lin, arm: stubs.lin, spec: SETS[n] as SetSpec };
  return out;
}

/** Work the queue between frames: one texture upload per call, programs compiled asynchronously, then apply. */
export function pumpSwaps() {
  while (queue.length && queue[0].cancelled) queue.shift()!.done(false);
  const j = queue[0];
  if (!j || !renderer || !scene || !camera) return;
  if (j.state === 0) {
    if (j.ti < j.textures.length) { renderer.initTexture(j.textures[j.ti++]); return; }
    j.state = 1;
    const prev = renderer.getRenderTarget();
    if (toTarget) renderer.setRenderTarget(probeRT ??= new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }));
    else if (prev) renderer.setRenderTarget(null);
    const compiled = renderer.compileAsync(j.compile, camera, scene); // gathers the programs synchronously
    if (renderer.getRenderTarget() !== prev) renderer.setRenderTarget(prev);
    compiled.then(() => { j.state = 2; }, () => { j.state = 2; });
    return;
  }
  if (j.state === 2) {
    queue.shift();
    if (j.cancelled) { j.done(false); return; }
    j.apply();
    applied++;
    j.done(true);
  }
}
export function swapStats() { return { pending: queue.length, applied }; }
/** Drop pending jobs (their promises resolve false), all of them or those touching `meshes`. */
export function cancelSwaps(meshes?: THREE.Object3D[]) {
  for (const j of queue) if (!meshes || j.meshes.some(m => meshes.includes(m))) j.cancelled = true;
}

// ---------- slots: a set of meshes whose material follows the tier ----------
export interface Slot {
  /** rebuild for the current tier (called on tier changes; safe to call repeatedly) */
  refresh(): void;
  /** resolves when the slot has settled at the current tier (loads finished, swap done or not needed) */
  settled(): Promise<void>;
  dispose(): void;
}
/**
 * Meshes that share `baseMat` (the procedural fallback, kept for low and while loading). `build` makes the
 * upgraded material for a level from the loaded sets, or returns null to stay on the base. It returns the
 * material and the textures it owns (disposed when it is replaced).
 */
export function slot(meshes: THREE.Mesh[], baseMat: THREE.Material, need: (lvl: Level) => SetName[], build: (lvl: Level, sets: Partial<Record<SetName, SetMaps>>) => { mat: THREE.Material; own: THREE.Texture[] } | null): Slot {
  let cur: { mat: THREE.Material; own: THREE.Texture[]; lvl: Level } | null = null;
  let want: Level = -1 as Level;
  let pending: Promise<void> = Promise.resolve();
  let gen = 0;
  let cancel: (() => void) | null = null;
  const release = (c: { mat: THREE.Material; own: THREE.Texture[] }) => { for (const t of c.own) t.dispose(); c.mat.dispose(); };
  const refresh = () => {
    const lvl = levelOf(tier);
    if (lvl === want) return;
    want = lvl; const my = ++gen;
    cancel?.(); cancel = null;
    if (lvl === 0) {
      for (const m of meshes) m.material = baseMat;
      if (cur) { release(cur); cur = null; }
      pending = Promise.resolve();
      return;
    }
    const names = need(lvl);
    // compile the upgraded material's program now, from stand-in maps, while the scans are still downloading:
    // at boot this lands under the loading screen instead of costing frames on the title
    void afterBoot().then(() => {
      if (my !== gen || !assets.has(base(names[0], lvl) + '_albedo.webp')) return;
      const warm = build(lvl, stubSets(names));
      if (!warm) return;
      const w = whenReady(standIns(meshes, warm.mat), [], () => {}, meshes);
      // keep it until the real material holds the program, then let it go
      const drop = () => { warm.mat.dispose(); for (const t of warm.own) t.dispose(); };
      void w.promise.then(() => pending).then(drop, drop);
    }, () => {});
    pending = Promise.all(names.map(n => loadSet(n, lvl))).then(async maps => {
      if (my !== gen) return;
      const sets: Partial<Record<SetName, SetMaps>> = {};
      names.forEach((n, i) => { if (maps[i]) sets[n] = maps[i]!; });
      const made = build(lvl, sets);
      if (!made) return;
      const sw = swapWhenReady(meshes, made.mat, made.own);
      cancel = sw.cancel;
      const ok = await sw.promise;
      if (!ok || my !== gen) { if (ok) { for (const m of meshes) m.material = cur ? cur.mat : baseMat; } release(made); return; }
      if (cur) release(cur);
      cur = { mat: made.mat, own: made.own, lvl };
    });
  };
  const unsub = onTier(() => refresh());
  const me: Slot = {
    refresh,
    settled: () => pending,
    dispose: () => { live.delete(me); unsub(); gen++; cancel?.(); if (cur) { release(cur); cur = null; } },
  };
  live.add(me);
  return me;
}
const live = new Set<Slot>();
/** Resolves once every slot (store and studio) has settled at the current tier. */
export function settledAll(): Promise<void> { return Promise.all([...live].map(s => s.settled())).then(() => undefined); }

// ---------- the sales floor ----------
// The floor canvas (paint, wayfinding, tints) stays the albedo; the concrete scan modulates it underneath.
// The roughness canvas carries roughness in G and the floor zones in R (1 carpet, 0.5 VCT) and B (1 rubber),
// so one texture fetch tells the shader where it is. Paint is found from the canvas colour itself: saturated or
// bright texels are paint and keep most of their own colour and a calmer normal.
export const FLOOR_UV_METRES = 100; // the floor plane is 100 m square, UV 0..1
export function floorDetail(baseMat: THREE.MeshStandardMaterial, lvl: Level, sets: Partial<Record<SetName, SetMaps>>, copyPatchesFrom: (to: THREE.Material) => void): { mat: THREE.MeshStandardMaterial; own: THREE.Texture[] } | null {
  const con = sets.concrete;
  if (!con) return null;
  const zones = lvl >= 2 && sets.carpet && sets.vct && sets.rubber;
  const m = baseMat.clone();
  copyPatchesFrom(m);
  const own: THREE.Texture[] = [];
  const t = (x: THREE.Texture, metres: number) => { const c = tiled(x, FLOOR_UV_METRES / metres); own.push(c); return c; };
  const conA = t(con.albedo, con.spec.tile[0]), conR = t(con.arm, con.spec.tile[0]);
  m.normalMap = t(con.normal, con.spec.tile[0]);
  m.normalScale.set(1, 1);
  const U: Record<string, THREE.IUniform> = {
    uConA: { value: conA }, uConR: { value: conR },
    // x: concrete repeats per UV, y: 1 / albedo mean, z: 1 / roughness mean, w: macro breakup repeats per UV
    uFloorK: { value: new THREE.Vector4(FLOOR_UV_METRES / con.spec.tile[0], 1 / con.spec.mean, 1 / con.spec.rough, FLOOR_UV_METRES / 23.7) },
  };
  if (zones) {
    const car = sets.carpet!, vct = sets.vct!, rub = sets.rubber!;
    U.uCarA = { value: t(car.albedo, car.spec.tile[0]) }; U.uCarN = { value: t(car.normal, car.spec.tile[0]) };
    // VCT: eight 25 cm tiles per 2 m so the grout lines up with the court's 2 m checker (the scan is 8 × 12")
    U.uVctA = { value: t(vct.albedo, 2.0) };
    U.uRubA = { value: t(rub.albedo, rub.spec.tile[0]) };
    U.uZoneK = { value: new THREE.Vector4(1 / car.spec.mean, 1 / vct.spec.mean, 1 / rub.spec.mean, 0) };
    m.defines = { ...(m.defines ?? {}), FLOOR_ZONES: '' };
  }
  addPatch(m, 'floor-detail', (sh) => {
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', `uniform sampler2D uConA; uniform sampler2D uConR; uniform vec4 uFloorK;
#ifdef FLOOR_ZONES
uniform sampler2D uCarA; uniform sampler2D uCarN; uniform sampler2D uVctA; uniform sampler2D uRubA; uniform vec4 uZoneK;
#endif`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <roughnessmap_fragment>', `
  // ---- floor detail ----
  vec2 flUv = vMapUv;
  vec3 flC = diffuseColor.rgb;
  float flMax = max(flC.r, max(flC.g, flC.b)), flMin = min(flC.r, min(flC.g, flC.b));
  float flPaintC = smoothstep(0.07, 0.16, flMax - flMin), flPaintL = smoothstep(0.6, 0.82, flMax);
  float flCar = 0.0, flVct = 0.0, flRub = 0.0;
#ifdef FLOOR_ZONES
  flCar = smoothstep(0.75, 0.9, texelRoughness.r);
  flVct = smoothstep(0.3, 0.42, texelRoughness.r) * (1.0 - flCar);
  flRub = smoothstep(0.4, 0.6, texelRoughness.b) * (1.0 - flCar);
  float flSum = flCar + flVct + flRub;
  if (flSum > 1.0) { flCar /= flSum; flVct /= flSum; flRub /= flSum; }
#endif
  float flCon = max(0.0, 1.0 - flCar - flVct - flRub);
  float flPaint = max(flPaintC, flPaintL) * (flCon + flVct) + flPaintL * flRub;
  vec4 flArm = texture2D(uConR, flUv * uFloorK.x);
  vec3 flConA = texture2D(uConA, flUv * uFloorK.x).rgb * uFloorK.y;
  float flMacro = mix(1.0, texture2D(uConA, flUv * uFloorK.w).g * uFloorK.y, 0.45);
  vec3 flDet = mix(vec3(1.0), flConA * flMacro, 0.85) * mix(1.0, flArm.r, 0.5);
  float flRough = roughnessFactor * flArm.g * uFloorK.z;
#ifdef FLOOR_ZONES
  vec3 flCarA = texture2D(uCarA, flUv * uFloorK.x * 7.5).rgb * uZoneK.x;
  vec3 flVctA = texture2D(uVctA, flUv * 50.0).rgb * uZoneK.y;
  vec3 flRubA = texture2D(uRubA, flUv * uFloorK.x * 4.0).rgb * uZoneK.z;
  flDet = flDet * flCon + flCarA * 0.82 * flCar + mix(vec3(1.0), flVctA, 0.9) * flVct + mix(vec3(1.0), flRubA, 0.45) * flRub;
  flRough = flRough * flCon + mix(0.9, 0.98, flCarA.g * 0.5) * flCar + clamp(0.26 + (1.0 - flVctA.g) * 0.5, 0.18, 0.6) * flVct + 0.7 * flRub;
#endif
  diffuseColor.rgb *= mix(flDet, mix(vec3(1.0), flDet, 0.15), flPaint);
  roughnessFactor = clamp(mix(flRough, max(roughnessFactor, 0.32), flPaint), 0.06, 1.0);
`);
    // onBeforeCompile sees the #include lines, not the chunks: expand this one to reach its first line
    const MAPN = 'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;';
    sh.fragmentShader = inject(sh.fragmentShader, '#include <normal_fragment_maps>', inject(THREE.ShaderChunk.normal_fragment_maps, MAPN, `vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  mapN.xy *= (1.0 - 0.6 * flPaint) * (flCon + flRub * 0.5 + flVct * 0.3);
#ifdef FLOOR_ZONES
  vec3 flCarN = texture2D(uCarN, flUv * uFloorK.x * 7.5).xyz * 2.0 - 1.0;
  mapN = mix(mapN, flCarN, flCar);
#endif
  mapN.z = max(mapN.z, 0.05);`, 'replace'), 'replace');
  });
  return { mat: m, own };
}

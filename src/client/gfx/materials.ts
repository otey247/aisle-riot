// Physical materials for the store, built from the scanned texture sets in assets/env/tex.
//
// The procedural store renders first: vertex colours carry the palette, canvases carry print and paint. When a
// quality tier allows it and a set has arrived, a material upgrades to a copy that adds the set as detail
// (albedo divided by its own mean, so the palette stays where it was; normal; ARM as AO, roughness and metal).
// The copy is compiled off to the side and its textures uploaded a few per frame before it replaces the original,
// never while a match is being played, and the original stays as the low-tier fallback.
//
//   tier     level  detail                                                          texture memory over the base
//   low      0      none: the procedural look; downloaded set files are released    -0.3 MB (measured)
//   medium   1      sets decoded at 512 px (the floor at 1K), no albedo for the flat
//                   paints (block, insulation), wear (grime and scuffs) on the floor,
//                   the kick plates and the wall bases; posters at half size         +47 MB (budget +60)
//   high     2      albedo and normal at 1K, ARM at 512 px (it was 1K: 28 MB more,
//                   measured), MeshStandardMaterial throughout; props               +144 MB
//   ultra    3      high plus the 2K floor (albedo and normal), the floor zones
//                   (carpet, VCT, rubber), clear-coat packaging and plush sheen      +210 MB
//
// View hands this module its renderer (attach) and the tier (setTier); StudioGfx says when a match is being
// played (setPlaying) and pumps the queue once a frame.
//
// Tuning: SETS below (tile = metres one repeat covers; mean = the albedo's linear mean, which the material colour
// divides out; rough = the ARM's mean roughness, so a material's roughness option is the mean it ends up with),
// the per-surface options where the store and studio call slot() (roughness, metalness, AO and normal strength),
// WEAR for the grime, and the queue's PLAY_MS and FRAME_MS.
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
  /** size of the files as shipped (square) */
  px: number;
  /** the shipped files are 2K and a 1K variant sits beside them (`<dir>_1k_*`) */
  has1k?: boolean;
  /** no albedo map: the scan's albedo is flat, so the material colour carries it (saves a map) */
  flat?: boolean;
  /** one file outside the set layout (a print, a mask): loaded as the albedo, no normal or ARM */
  file?: string;
  /** that file holds data, not colour (no sRGB decode) */
  linear?: boolean;
  /** that file tiles */
  repeat?: boolean;
}
export const SETS = {
  concrete: { dir: 'floor_concrete_polished', tile: [3.0, 3.0], mean: 0.361, rough: 0.271, px: 2048, has1k: true },
  vct: { dir: 'floor_vct', tile: [2.4384, 2.4384], mean: 0.737, rough: 0.301, px: 1024 },
  carpet: { dir: 'carpet', tile: [0.4, 0.4], mean: 0.188, rough: 0.901, px: 512 },
  rubber: { dir: 'rubber', tile: [0.75, 0.75], mean: 0.035, rough: 0.741, px: 512 },
  steel: { dir: 'steel_powdercoat', tile: [1, 1], mean: 0.768, rough: 0.451, px: 1024 },
  peg: { dir: 'pegboard_steel', tile: [0.8128, 0.8128], mean: 0.747, rough: 0.478, px: 1024 },
  cmu: { dir: 'wall_painted_cmu', tile: [1.6256, 1.6256], mean: 0.798, rough: 0.632, px: 1024, flat: true },
  deck: { dir: 'roof_deck_corrugated', tile: [1.524, 1.524], mean: 0.502, rough: 0.42, px: 1024 },
  insul: { dir: 'ceiling_vinyl_insulation', tile: [1.8288, 1.8288], mean: 0.821, rough: 0.451, px: 1024, flat: true },
  card: { dir: 'cardboard_corrugated', tile: [0.5, 0.5], mean: 0.27, rough: 0.741, px: 1024 },
  fur: { dir: 'plush_fur', tile: [0.336, 0.331], mean: 0.621, rough: 0.798, px: 1024 },
  // R: grime (the mask of ambientCG SurfaceImperfections015), G: shoe scuffs and wheel marks drawn for this game
  wear: { dir: 'wear', tile: [3.25, 3.25], mean: 1, rough: 1, px: 512, file: 'env/tex/wear/wear_mask.webp', linear: true, repeat: true },
  // the printed shelf dressing (packaging track): one atlas, clamped
  decor: { dir: 'packaging', tile: [1, 1], mean: 1, rough: 1, px: 2048, file: 'packaging/decor-atlas-muted.webp' },
} satisfies Record<string, SetSpec>;
export type SetName = keyof typeof SETS;
export interface SetMaps { albedo: THREE.Texture | null; normal: THREE.Texture | null; arm: THREE.Texture | null; spec: SetSpec }

/** 0 = no detail (low), 1 = 512 px sets (medium), 2 = 1K sets (high), 3 = 2K floor, zones, clear coat, sheen (ultra) */
export type Level = 0 | 1 | 2 | 3;
export const levelOf = (q: Quality): Level => (q === 'low' ? 0 : q === 'medium' ? 1 : q === 'high' ? 2 : 3);
/** the lowest level that shows the CC0 prop models (props.ts) */
export const PROPS_LEVEL: Level = 2;

// ---------- tier ----------
let tier: Quality = 'medium';
let tierKnown = false;
const tierSubs = new Set<(q: Quality) => void>();
/** View calls this on every tier change (its setQuality). */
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

// ImageBitmap decoding where it is reliable (the same test as assets.ts and three's GLTFLoader)
const BITMAPS = (() => {
  if (typeof createImageBitmap === 'undefined') return false;
  if (typeof navigator === 'undefined') return true;
  const ua = navigator.userAgent;
  const safari = /^((?!chrome|android).)*safari/i.test(ua), sv = safari ? +(ua.match(/Version\/(\d+)/)?.[1] ?? 0) : 99;
  const ff = ua.includes('Firefox') ? +(ua.match(/Firefox\/(\d+)/)?.[1] ?? 0) : 999;
  return sv >= 17 && ff >= 98;
})();

/**
 * Which files a set uses at a level (b: albedo and normal, ab: ARM), and the sizes they are decoded at (px: albedo
 * and normal, apx: ARM; 0: as shipped).
 */
function variantOf(n: SetName, lvl: Level): { b: string; ab: string; px: number; apx: number } {
  const s = SETS[n] as SetSpec, root = `env/tex/${s.dir}/${s.dir}`;
  if (s.file) return { b: s.file, ab: s.file, px: 0, apx: 0 };
  // the floor: 1K on medium and high, the 2K albedo and normal on ultra (its ARM stays 1K: AO and roughness hold
  // up at half the resolution, and that saves a 16 MB upload and 21 MB of video memory)
  if (s.has1k) return lvl >= 3 ? { b: root, ab: root + '_1k', px: 0, apx: 0 } : { b: root + '_1k', ab: root + '_1k', px: 0, apx: 0 };
  // medium decodes the 1K files at 512 px: a quarter of the memory and upload time, no extra download. High keeps
  // the albedo and normal at 1K and decodes the ARM at 512 (AO and roughness are soft signals: the difference does
  // not show at play distance, and it frees ~4 MB a set for the contestants' textures)
  const half = s.px > 512 ? 512 : 0;
  return { b: root, ab: root, px: lvl === 1 ? half : 0, apx: lvl <= 2 ? half : 0 };
}
/** What a set resolves to at a level: equal keys mean the same textures, so a slot does not rebuild. */
export const setKey = (n: SetName, lvl: Level) => { const v = variantOf(n, lvl); return `${n}:${v.b}:${v.px}:${v.apx}`; };
/** The files a set reads at a level. */
function filesOf(n: SetName, lvl: Level): (string | null)[] {
  const s = SETS[n] as SetSpec, v = variantOf(n, lvl);
  return s.file ? [s.file, null, null] : [s.flat ? null : v.b + '_albedo.webp', v.b + '_normal.jpg', v.ab + '_arm.webp'];
}

const setCache = new Map<string, Promise<SetMaps | null>>();
/** files asked for at the current level: what the sweep below keeps */
const requested = new Set<string>();
/** The maps of a set at a level (shared: clone them with tiled() to use them). Null when a file is missing. */
export function loadSet(n: SetName, lvl: Level): Promise<SetMaps | null> {
  const key = setKey(n, lvl), files = filesOf(n, lvl);
  for (const f of files) if (f) requested.add(f);
  let p = setCache.get(key);
  if (!p) {
    const s = SETS[n] as SetSpec, v = variantOf(n, lvl);
    const a = Math.min(maxAniso, n === 'concrete' || n === 'deck' || n === 'insul' ? 16 : 8);
    p = afterBoot().then(async (): Promise<SetMaps | null> => {
      // ask only for files the manifest has: a build without assets stays quiet and procedural
      if (files.some(f => f && !assets.has(f))) return null;
      if (s.file) {
        const t = await assets.texture(s.file, { srgb: !s.linear, repeat: !!s.repeat, anisotropy: s.repeat ? Math.min(8, maxAniso) : maxAniso });
        return t ? { albedo: t, normal: null, arm: null, spec: s } : null;
      }
      const [albedo, normal, arm] = await Promise.all(files.map((f, i) => (f ? mapTexture(f, i === 0, i === 2 ? Math.min(a, 4) : a, i === 2 ? v.apx : v.px) : Promise.resolve(null))));
      return (albedo || s.flat) && normal && arm ? { albedo, normal, arm, spec: s } : null;
    }).catch(() => null);
    setCache.set(key, p);
  }
  return p;
}
function mapTexture(path: string, srgb: boolean, aniso: number, px: number): Promise<THREE.Texture | null> {
  return px ? smallTexture(path, px, srgb, aniso) : assets.texture(path, { srgb, repeat: true, anisotropy: aniso });
}
const mimeOf = (p: string) => (p.endsWith('.jpg') ? 'image/jpeg' : 'image/webp');
/**
 * A map decoded straight to `px` square from the file's bytes (the full-size image is never held), as a repeating
 * texture set up like assets.texture's. The raw bytes are released afterwards: a higher tier fetches the file again.
 */
async function smallTexture(path: string, px: number, srgb: boolean, aniso: number): Promise<THREE.Texture | null> {
  const buf = await assets.buffer(path);
  if (!buf) return null;
  const blob = new Blob([buf], { type: mimeOf(path) });
  let img: ImageBitmap | HTMLCanvasElement | null = null, flip = false;
  if (BITMAPS) {
    try {
      const b = await createImageBitmap(blob, { resizeWidth: px, resizeHeight: px, resizeQuality: 'high', imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      if (b.width === px && b.height === px) img = b; else b.close(); // resize options ignored: draw it below
    } catch { /* decode below */ }
  }
  if (!img) {
    const url = URL.createObjectURL(blob), el = new Image();
    try { await new Promise((res, rej) => { el.onload = res; el.onerror = rej; el.src = url; }); } catch { return null; } finally { URL.revokeObjectURL(url); }
    const c = document.createElement('canvas'); c.width = c.height = px;
    const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(el, 0, 0, px, px);
    img = c; flip = true;
  }
  assets.release(path);
  const t = new THREE.Texture(img as TexImageSource as any);
  t.name = path + '@' + px; t.flipY = flip;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// ---------- what a tier does not read is not kept ----------
// The lazy group prefetches env/** and the posters on every tier. Once the groups have landed and the slots have
// settled, the raw bytes of the files this tier never reads are released; on low that is every set, prop and poster
// file and the printed decor, and the decoded sets go too (if it stepped down from a higher tier). A later step up
// fetches them again, normally from the HTTP cache.
let sweepGen = 0;
onTier(q => {
  const lvl = levelOf(q), my = ++sweepGen;
  requested.clear(); // this subscriber runs first: the slots' loadSet calls for the new tier come after it
  if (!lvl) setCache.clear();
  void assets.init().then(() => Promise.all([assets.when('title'), assets.when('lazy')])).then(() => settledAll()).then(() => {
    if (my !== sweepGen) return;
    const drop = lvl ? assets.list('env/tex/').filter(p => !requested.has(p)) : [...assets.list('env/'), ...assets.list('packaging/posters/'), SETS.decor.file];
    if (lvl && lvl < PROPS_LEVEL) drop.push(...assets.list('env/props/'));
    for (const p of drop) assets.release(p);
  }, () => {});
});

/**
 * The linear mean luminance of a procedural map (recorded where its canvas is drawn: textures.ts withMean), 1 when
 * none was recorded. A set replaces the procedural map, so the material colour takes over the map's average
 * brightness and the store keeps its palette.
 */
export function mapMean(t: THREE.Texture | null | undefined): number {
  const m = t?.userData?.mean;
  return typeof m === 'number' && m > 0 ? m : 1;
}
/**
 * A clone that shares the image and GPU upload but has its own repeat. Texture.copy() flags the shared source for
 * re-upload (needsUpdate bumps source.version, and the setter ignores false), which re-sent the whole image and
 * regenerated its mips on every rebuild; the source's version is put back so the clone uses the upload as it is.
 */
export function tiled(t: THREE.Texture, ru: number, rv = ru): THREE.Texture {
  const v = t.source.version;
  const c = t.clone();
  c.source.version = v;
  c.repeat.set(ru, rv);
  return c;
}

/**
 * Put a set on a standard material as detail. `uvMetres` is how many metres one UV unit spans on the mesh
 * (1 for world-planar UVs in metres). Albedo is divided by the set's mean through material.color, roughness
 * by its mean through material.roughness, so the material's look on average stays what it was. A flat set
 * (no albedo) leaves the colour to the material: map off, colour = tint.
 */
export function applySet(m: THREE.MeshStandardMaterial, s: SetMaps, o: { uvMetres?: number; rough?: number; metal?: number; ao?: number; normal?: number; albedo?: boolean; tint?: THREE.ColorRepresentation } = {}) {
  const um = o.uvMetres ?? 1, ru = um / s.spec.tile[0], rv = um / s.spec.tile[1];
  const own: THREE.Texture[] = [];
  const t = (x: THREE.Texture) => { const c = tiled(x, ru, rv); own.push(c); return c; };
  if (o.albedo !== false) {
    if (s.albedo) { m.map = t(s.albedo); m.color.set(o.tint ?? 0xffffff).multiplyScalar(1 / s.spec.mean); }
    else { m.map = null; m.color.set(o.tint ?? 0xffffff); }
  }
  if (s.normal) { m.normalMap = t(s.normal); const ns = o.normal ?? 1; m.normalScale.set(ns, ns); }
  if (s.arm) {
    const arm = t(s.arm);
    m.roughnessMap = arm;
    m.roughness = (o.rough ?? m.roughness) / s.spec.rough;
    m.aoMap = arm; m.aoMapIntensity = o.ao ?? 1;
  }
  m.metalness = o.metal ?? 0;
  m.needsUpdate = true;
  return own;
}

// ---------- swap queue: upload, compile off to the side, then apply ----------
// While a match is being played the queue holds: an upload is a texImage2D plus a mip chain on the main thread
// (12.8 ms for a 2K map, about 2.5 ms for a 1K one on a 3090) and a new program can stall the first frame that
// uses it. During play only maps under PLAY_MS (512 px ones) of jobs whose programs were compiled ahead go up, one
// a frame. Elsewhere (title, results, pause) the queue drains at FRAME_MS of uploads a frame (a bigger map goes up
// alone), and it sits out the frame after a long one, so uploads never stack on a hitch.
export const PLAY_MS = 1.2, FRAME_MS = 3;
interface Job {
  /** what to compile (not yet in the scene): a stand-in mesh per program, or the new objects themselves */
  compile: THREE.Object3D;
  textures: THREE.Texture[];
  ti: number;
  state: 0 | 1 | 2; // 0 uploading, 1 compiling, 2 ready
  apply: () => void;
  done: (ok: boolean) => void;
  cancelled: boolean;
  /** whose job this is: cancelSwaps(owner) drops it */
  owners: object[];
  /** its programs are already compiled (a slot's warm-up has run): cheap enough to finish during play */
  prewarmed: () => boolean;
}
export interface JobOptions { owner?: object | object[]; prewarmed?: boolean | (() => boolean) }
const queue: Job[] = [];
let R: THREE.WebGLRenderer | null = null;
let S: THREE.Scene | null = null;
let C: THREE.Camera | null = null;
// The program a material gets depends on where it is drawn: into a render target (post chain: no tone mapping,
// linear output) or straight to the canvas (low). Compile for the case the main pass is in, or the precompiled
// program would be the wrong variant and the right one would still compile on first draw.
let toTarget: () => boolean = () => false;
let probeRT: THREE.WebGLRenderTarget | null = null;
let applied = 0, uploads = 0, held = 0, uploadMsTotal = 0;
let playing = false;
let msPerPx = 2.2e-6; // upload cost per pixel, refined from the uploads timed below
let lastPump = 0, typGap = 16.7, skips = 0;

/** View hands over the renderer, the scene whose lights programs compile against, its camera, and whether the main pass draws into a render target. */
export function attach(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, drawsToTarget: () => boolean) {
  R = renderer; S = scene; C = camera; toTarget = drawsToTarget;
}
/** A contestant's match is being played (StudioGfx: not paused, not the title's attract match, not over). */
export function setPlaying(on: boolean) { playing = on; }

/**
 * Upload `textures`, compile the programs `compile` needs against the live scene's lights, then run `apply`
 * between frames. Resolves true once applied, false if cancelled first.
 */
export function whenReady(compile: THREE.Object3D, textures: THREE.Texture[], apply: () => void, o: JobOptions = {}): { promise: Promise<boolean>; cancel: () => void } {
  let job!: Job;
  const promise = new Promise<boolean>(res => {
    const owners = o.owner === undefined ? [] : Array.isArray(o.owner) ? o.owner : [o.owner];
    const pre = o.prewarmed;
    job = { compile, textures: [...new Set(textures.filter(Boolean))], ti: 0, state: 0, apply, done: res, cancelled: false, owners, prewarmed: typeof pre === 'function' ? pre : () => !!pre };
    queue.push(job);
  });
  return { promise, cancel: () => { job.cancelled = true; } };
}
/** Replace the material of `meshes` with `mat` once its textures are on the GPU and its programs are compiled. */
export function swapWhenReady(meshes: THREE.Mesh[], mat: THREE.Material | THREE.Material[], textures: THREE.Texture[], o: JobOptions = {}) {
  return whenReady(standIns(meshes, mat), textures, () => { for (const m of meshes) m.material = mat; }, o);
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
    const t = (srgb: boolean) => { const d = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1); d.wrapS = d.wrapT = THREE.RepeatWrapping; if (srgb) d.colorSpace = THREE.SRGBColorSpace; d.needsUpdate = true; return d; };
    stubs = { srgb: t(true), lin: t(false) };
  }
  const out: Partial<Record<SetName, SetMaps>> = {};
  for (const n of names) {
    const s = SETS[n] as SetSpec;
    out[n] = { albedo: s.flat ? null : s.linear ? stubs.lin : stubs.srgb, normal: s.file ? null : stubs.lin, arm: s.file ? null : stubs.lin, spec: s };
  }
  return out;
}
// Sources with a live upload: the clones of one share its GPU texture (tiled), so a clone of a resident source
// costs nothing to "upload". Counted per clone the queue initialises, uncounted when the clone is disposed.
const resident = new Map<object, number>(); // by texture.source
const counted = new WeakSet<THREE.Texture>();
function noteResident(t: THREE.Texture) {
  if (counted.has(t)) return;
  counted.add(t);
  const s = t.source;
  resident.set(s, (resident.get(s) ?? 0) + 1);
  const off = () => { t.removeEventListener('dispose', off); const n = (resident.get(s) ?? 1) - 1; if (n > 0) resident.set(s, n); else resident.delete(s); };
  t.addEventListener('dispose', off);
}
const pxOf = (t: THREE.Texture) => { const i = t.image as { width?: number; height?: number } | null; return (i?.width ?? 0) * (i?.height ?? 0); };
/** Estimated main-thread cost of uploading a texture, in ms (pixels × the measured rate, a third more for mips). */
export const uploadMs = (t: THREE.Texture) => (resident.has(t.source) ? 0.02 : pxOf(t) * msPerPx * (t.generateMipmaps ? 1.33 : 1));

/** Work the queue between frames (StudioGfx calls this once a frame, before the render). */
export function pumpSwaps() {
  const now = performance.now(), gap = lastPump ? now - lastPump : typGap;
  lastPump = now;
  typGap += (Math.min(gap, 50) - typGap) * 0.05;
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].cancelled) queue.splice(i, 1)[0].done(false);
  if (!queue.length || !R || !S || !C) return;
  // a long frame just went by: sit this one out too (twice in a row at most)
  if (gap > typGap * 1.5 + 4 && skips < 2) { skips++; return; }
  skips = 0;
  const cap = playing ? PLAY_MS : FRAME_MS;
  let spent = 0, full = false, compiled = false;
  for (const j of [...queue]) {
    if (j.cancelled) continue;
    if (j.state === 0) {
      const wait = playing && !j.prewarmed(); // new programs wait for the title, the results or a pause
      while (!full && !wait && j.ti < j.textures.length) {
        const t = j.textures[j.ti], c = uploadMs(t), fresh = !resident.has(t.source);
        if (playing && c > PLAY_MS) { held++; break; } // a big map waits; the jobs behind it carry on
        if (spent > 0 && spent + c > cap) { full = true; break; } // next frame (a map over the cap goes up alone)
        const t0 = performance.now();
        R.initTexture(t);
        const dt = performance.now() - t0, px = pxOf(t);
        noteResident(t);
        if (fresh && dt > 0.25 && px >= 65536) msPerPx += (dt / (px * (t.generateMipmaps ? 1.33 : 1)) - msPerPx) * 0.3;
        j.ti++; spent += c;
        if (fresh) { uploads++; uploadMsTotal += dt; }
        if (playing && fresh) full = true; // one real upload a frame during play
      }
      if (j.ti < j.textures.length || wait || compiled) continue;
      // every map is up: compile against the live scene, for the target the main pass draws into
      j.state = 1; compiled = true;
      const prev = R.getRenderTarget(), tgt = toTarget();
      if (tgt) R.setRenderTarget(probeRT ??= new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }));
      else if (prev) R.setRenderTarget(null);
      const done = R.compileAsync(j.compile, C, S); // gathers the programs synchronously
      if (R.getRenderTarget() !== prev) R.setRenderTarget(prev);
      done.then(() => { j.state = 2; }, () => { j.state = 2; });
      continue;
    }
    if (j.state === 2) {
      queue.splice(queue.indexOf(j), 1);
      if (j.cancelled) { j.done(false); continue; }
      j.apply();
      applied++;
      j.done(true);
    }
  }
}
export function swapStats() { return { pending: queue.length, applied, uploads, uploadMs: +uploadMsTotal.toFixed(1), held, playing, msPerMpx: +(msPerPx * 1e6).toFixed(2) }; }
/** Drop the pending jobs of `owner` (their promises resolve false). */
export function cancelSwaps(owner: object) {
  for (const j of queue) if (j.owners.includes(owner)) j.cancelled = true;
}

// ---------- slots: a set of meshes whose material follows the tier ----------
export interface Slot {
  /** rebuild for the current tier (called on tier changes; safe to call repeatedly) */
  refresh(): void;
  /** resolves when the slot has settled at the current tier (loads finished, swap done or not needed) */
  settled(): Promise<void>;
  dispose(): void;
}
export interface SlotOptions {
  /** who the slot's jobs belong to (cancelSwaps(owner) drops them) */
  owner?: object;
  /** what else the build depends on at a level, beyond the sets (a level that resolves to the same key keeps the material) */
  key?: (lvl: Level) => string;
  /** textures of the base material to free from the GPU while an upgrade is on screen (re-uploaded if it comes back) */
  freeBase?: THREE.Texture[];
}
/**
 * Meshes that share `baseMat` (the procedural fallback, kept for low and while loading). `build` makes the
 * upgraded material for a level from the loaded sets, or returns null to stay on the base. It returns the
 * material and the textures it owns (disposed when it is replaced). A tier change that resolves to the same
 * sets (and the same `key`) keeps the material on screen: nothing is rebuilt or uploaded again.
 */
export function slot(meshes: THREE.Mesh[], baseMat: THREE.Material, need: (lvl: Level) => SetName[], build: (lvl: Level, sets: Partial<Record<SetName, SetMaps>>) => { mat: THREE.Material; own: THREE.Texture[] } | null, o: SlotOptions = {}): Slot {
  let cur: { mat: THREE.Material; own: THREE.Texture[]; key: string } | null = null;
  let want = '';
  let pending: Promise<void> = Promise.resolve();
  let gen = 0;
  const token = {}, owners = o.owner ? [token, o.owner] : [token];
  const release = (c: { mat: THREE.Material; own: THREE.Texture[] }) => { for (const t of c.own) t.dispose(); c.mat.dispose(); };
  const useBase = () => { for (const m of meshes) m.material = baseMat; };
  const refresh = () => {
    const lvl = levelOf(tier);
    const names = lvl ? need(lvl) : [];
    const key = lvl ? names.map(n => setKey(n, lvl)).join(',') + '|' + (o.key?.(lvl) ?? '') : '0';
    if (key === want) { for (const n of names) loadSet(n, lvl); return; } // (marks its files as read at this tier)
    want = key; const my = ++gen;
    cancelSwaps(token);
    if (!lvl) {
      useBase();
      if (cur) { release(cur); cur = null; }
      pending = Promise.resolve();
      return;
    }
    if (cur && cur.key === key) { for (const n of names) loadSet(n, lvl); for (const m of meshes) m.material = cur.mat; pending = Promise.resolve(); return; }
    // compile the upgraded material's program now, from stand-in maps, while the scans are still downloading:
    // at boot this lands under the loading screen instead of costing frames on the title
    let warmed = false;
    void afterBoot().then(() => {
      if (my !== gen || !filesOf(names[0], lvl).every(f => !f || assets.has(f))) return;
      const warm = build(lvl, stubSets(names));
      if (!warm) return;
      const w = whenReady(standIns(meshes, warm.mat), [], () => {}, { owner: owners });
      // keep it until the real material holds the program, then let it go
      const drop = () => { warm.mat.dispose(); for (const t of warm.own) t.dispose(); };
      void w.promise.then(ok => { warmed = ok; return pending; }).then(drop, drop);
    }, () => {});
    pending = Promise.all(names.map(n => loadSet(n, lvl))).then(async maps => {
      if (my !== gen) return;
      const sets: Partial<Record<SetName, SetMaps>> = {};
      names.forEach((n, i) => { if (maps[i]) sets[n] = maps[i]!; });
      const made = build(lvl, sets);
      if (!made) return;
      const sw = swapWhenReady(meshes, made.mat, made.own, { owner: owners, prewarmed: () => warmed });
      const ok = await sw.promise;
      if (!ok || my !== gen) { if (ok) { if (cur) for (const m of meshes) m.material = cur.mat; else useBase(); } release(made); return; }
      if (cur) release(cur);
      cur = { mat: made.mat, own: made.own, key };
      for (const t of o.freeBase ?? []) t.dispose(); // GPU copy only: three uploads it again if the base returns
    });
  };
  const unsub = onTier(() => refresh());
  const me: Slot = {
    refresh,
    settled: () => pending,
    dispose: () => { live.delete(me); unsub(); gen++; cancelSwaps(token); if (cur) { release(cur); cur = null; } },
  };
  live.add(me);
  return me;
}
const live = new Set<Slot>();
/** Resolves once every slot (store and studio) has settled at the current tier. */
export function settledAll(): Promise<void> { return Promise.all([...live].map(s => s.settled())).then(() => undefined); }

// ---------- wear on surfaces ----------
// Grime and scuffs at low intensity: this is a store that gets mopped. WEAR is read when a material is built.
export const WEAR = {
  /** floor: metres per repeat of the wear map; grime everywhere, extra grime against fixtures and walls, scuffs */
  floorTile: 3.25, floorGrime: 0.16, floorEdge: 0.5, floorScuff: 0.34,
  /** kick plates and wall bases: metres per repeat, and the height the wear fades out by */
  kickTile: 1.3, kickHeight: 0.34,
};
/**
 * Grime and scuffs on the bottom of fixtures and walls (kick plates, toe kicks, the base course), fading out by
 * WEAR.kickHeight and away from horizontal faces, from the wear map projected on the wall plane. `wear` is the
 * shared map: the material gets its own clone, added to `own`.
 */
export function kickWear(m: THREE.MeshStandardMaterial, wear: THREE.Texture, own: THREE.Texture[]) {
  const w = tiled(wear, 1); own.push(w);
  const U = { uKickWear: { value: w }, uKickK: { value: new THREE.Vector2(1 / WEAR.kickTile, WEAR.kickHeight) } };
  addPatch(m, 'kick-wear', sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying vec4 vKwP;');
    sh.vertexShader = inject(sh.vertexShader, '#include <project_vertex>', `{
  vec4 kwp = vec4(transformed, 1.0);
  vec3 kwn = objectNormal;
#ifdef USE_INSTANCING
  kwp = instanceMatrix * kwp;
  kwn = mat3(instanceMatrix) * kwn;
#endif
  vKwP = vec4((modelMatrix * kwp).xyz, abs(normalize(mat3(modelMatrix) * kwn).y));
}`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'uniform sampler2D uKickWear; uniform vec2 uKickK; varying vec4 vKwP;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <roughnessmap_fragment>', `{
  float kwH = smoothstep(uKickK.y, 0.02, vKwP.y) * (1.0 - smoothstep(0.3, 0.7, vKwP.w));
  vec2 kwUv = vec2(vKwP.x + vKwP.z, vKwP.y) * uKickK.x;
  vec2 kwDx = dFdx(kwUv), kwDy = dFdy(kwUv);
  if (kwH > 0.002) {
    vec4 kw = textureGrad(uKickWear, kwUv, kwDx, kwDy);
    float kwA = kwH * clamp(kw.r * 0.6 + kw.g * 0.8, 0.0, 0.85);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.52, 0.48, 0.42), kwA);
    roughnessFactor = mix(roughnessFactor, 0.85, kwA * 0.5);
  }
}`);
  });
}
/**
 * Painted block takes the paint a little unevenly: a tone per block, from the block's place in the running bond
 * of the block set (4 blocks across and 8 courses up per tile; even courses offset by half a block).
 */
export function blockTone(m: THREE.MeshStandardMaterial, amount = 0.075) {
  const U = { uBlockTone: { value: amount } };
  addPatch(m, 'block-tone', sh => {
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'uniform float uBlockTone;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <color_fragment>', `{
  vec2 cbP = vNormalMapUv * vec2(4.0, 8.0);
  float cbC = floor(cbP.y);
  float cbB = floor(cbP.x - (mod(cbC, 2.0) < 0.5 ? 0.5 : 0.0));
  float cbH = fract(sin(dot(vec2(cbB, cbC), vec2(12.9898, 78.233))) * 43758.5453);
  diffuseColor.rgb *= 1.0 + (cbH - 0.5) * uBlockTone;
}`);
  });
}

// ---------- the sales floor ----------
// The floor canvas (paint, wayfinding, tints) stays the albedo; the concrete scan modulates it underneath.
// The roughness canvas carries roughness in G and the floor zones in R (1 carpet, 0.5 VCT) and B (1 rubber); B
// below 0.35 is grime against the fixtures and walls (textures.ts floorTex), so one fetch tells the shader where
// it is. Paint is found from the canvas colour itself: saturated or bright texels are paint and keep most of their
// own colour and a calmer normal.
export const FLOOR_UV_METRES = 100; // the floor plane is 100 m square, UV 0..1
export function floorDetail(baseMat: THREE.MeshStandardMaterial, lvl: Level, sets: Partial<Record<SetName, SetMaps>>, copyPatchesFrom: (to: THREE.Material) => void): { mat: THREE.MeshStandardMaterial; own: THREE.Texture[] } | null {
  const con = sets.concrete;
  if (!con || !con.albedo || !con.normal || !con.arm) return null;
  const zones = lvl >= 3 && !!(sets.carpet?.albedo && sets.carpet.normal && sets.vct?.albedo && sets.rubber?.albedo);
  const wear = sets.wear?.albedo ?? null;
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
  const defs: Record<string, string> = {};
  if (zones) {
    const car = sets.carpet!, vct = sets.vct!, rub = sets.rubber!;
    U.uCarA = { value: t(car.albedo!, car.spec.tile[0]) }; U.uCarN = { value: t(car.normal!, car.spec.tile[0]) };
    // VCT: eight 25 cm tiles per 2 m so the grout lines up with the court's 2 m checker (the scan is 8 × 12")
    U.uVctA = { value: t(vct.albedo!, 2.0) };
    U.uRubA = { value: t(rub.albedo!, rub.spec.tile[0]) };
    U.uZoneK = { value: new THREE.Vector4(1 / car.spec.mean, 1 / vct.spec.mean, 1 / rub.spec.mean, 0) };
    defs.FLOOR_ZONES = '';
  }
  if (wear) {
    U.uWear = { value: t(wear, WEAR.floorTile) };
    // x: wear repeats per UV, y: grime everywhere, z: extra grime against fixtures, w: scuffs
    U.uWearK = { value: new THREE.Vector4(FLOOR_UV_METRES / WEAR.floorTile, WEAR.floorGrime, WEAR.floorEdge, WEAR.floorScuff) };
    defs.FLOOR_WEAR = '';
  }
  m.defines = { ...(m.defines ?? {}), ...defs };
  addPatch(m, 'floor-detail', (sh) => {
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', `uniform sampler2D uConA; uniform sampler2D uConR; uniform vec4 uFloorK;
#ifdef FLOOR_ZONES
uniform sampler2D uCarA; uniform sampler2D uCarN; uniform sampler2D uVctA; uniform sampler2D uRubA; uniform vec4 uZoneK;
#endif
#ifdef FLOOR_WEAR
uniform sampler2D uWear; uniform vec4 uWearK;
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
#ifdef FLOOR_WEAR
  // grime in the low places and against the fixtures, scuffs where feet and wheels go; paint shows it less.
  // The map turns 27 degrees so its repeat never lines up with the 2 m tile grid.
  vec4 flW = texture2D(uWear, mat2(0.891, 0.454, -0.454, 0.891) * flUv * uWearK.x);
  float flEdge = texelRoughness.b < 0.45 ? min(1.0, texelRoughness.b * 2.86) : 0.0;
  float flGr = flW.r * (uWearK.y * flMacro + uWearK.z * flEdge) + flW.g * uWearK.w;
  flGr = clamp(flGr * (flCon + flVct + 0.4 * flRub) * (1.0 - 0.55 * flPaint), 0.0, 0.8);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.46, 0.42, 0.36), flGr);
  roughnessFactor = mix(roughnessFactor, 0.7, flGr * 0.6);
#endif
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

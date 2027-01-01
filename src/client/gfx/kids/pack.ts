// Kid packs: the skinned glTF of one contestant plus the shared clip library, retargeted to that kid.
//
// Files (all optional; a kid without a pack keeps the procedural rig):
//   characters/kids/<name>/<name>.gltf     <name> = contestant name in lower case ("you" for contestant 01, Ace)
//   characters/anims/kid_clips.json         clips authored on the reference kid (Jules)
//   characters/anims/kid_clips_list.json    per-clip metadata (authored speed, loop, root motion)
//   characters/anims/kid_retarget.json      per-kid tables: q_kid = lp * q_ref * lb, pelvis rest + (p - ref) * scale
// Textures may live next to the glTF or anywhere else under assets/ (../../shared/skin_n.webp); the loader
// resolves each URI against its glTF, and textures that resolve to the same file share one GPU upload.
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { assets } from '../../assets';
import { CONTESTANTS } from '../../../sim/defs';
import { applyRecipe, clothFx, hairTangents, hueOfHex, partOf, type ClothFx, type HairShade } from './look';

declare const DEV: boolean;

export const KIDS_DIR = 'characters/kids/';
const CLIPS = 'characters/anims/kid_clips.json', LIST = 'characters/anims/kid_clips_list.json', RETARGET = 'characters/anims/kid_retarget.json';

/** Facts about a clip, measured once on the first kid that loads and kept in the reference body's measure
 *  (retargeting keeps timing; lengths scale with a kid's legs: KidPack.legScale). */
export interface ClipMeta {
  dur: number; loop: boolean;
  speed: number;   // authored ground speed, m/s (locomotion), else 0
  stride: number;  // ground covered per cycle by the reference body, metres (locomotion: two steps), else 0
  phase0: number;  // normalised time at the middle of the stances (locomotion sync: blended cycles plant together)
  contact: number; // seconds: the strike/release frame of an attack, the deepest point of a crouch
  pelvisD: number; // pelvis height at t = 0 against its rest height, reference metres (a kid's own: x legScale)
  face?: string;   // the expression the clip is played with (clip list `face`), if it names one
}

export interface KidPack {
  name: string;
  path: string;
  scene: THREE.Object3D;                         // source: clone per instance, never render
  clips: Map<string, THREE.AnimationClip>;
  additive: Map<string, THREE.AnimationClip>;    // flinches, made additive against their first frame
  headTop: number;                               // metres, bind pose (hat included)
  /** The retarget table's pelvisScale: how far this kid's hips travel against the reference body's (strides,
   *  crouches, seats). 1 for the reference. */
  legScale: number;
  /** Pelvis height in the bind pose, metres. */
  pelvisRestY: number;
  morphs: string[];
  /** The face at rest is baked into the mesh (<name>.meta.json lists a resting_expression): the runtime adds none. */
  restBaked: boolean;
  /** That baked resting face (ARKit unit -> weight): face morphs move away from it, not from a neutral face. */
  rest: Record<string, number>;
  /** The morph that takes the baked resting face off again (meta rest_off_morph), '' if the pack has none. */
  restOff: string;
  /** The body the pack was built on (meta `kid`): 'jules' for a contestant made on Jules' proportions. */
  body: string;
  /** What the pack asks of the runtime: the glTF scene extras (aisleRiot) over the meta file's `runtime` copy. */
  rt: KidRuntime;
  /** Hue of the contestant colour painted into the cloth atlas (meta contestant_hex), degrees; null = not stated. */
  hue: number | null;
}

/** Runtime requests a pack may carry (art track: ITEMS.md; scripts kidmat.js, hair_rt.js, hat_rt.js, costume_rt.js). */
export interface KidRuntime {
  skirt?: { split?: boolean; row?: number[]; follow?: number[] };
  /** `look`: the hair's colour response is baked into the pack (base colour x sheet x vertex colour): plain PBR,
   *  no strand patch. `shade`: an older pack's strand parameters. */
  hair?: { shade?: Partial<HairShade>; look?: Record<string, unknown>; chains?: ChainSpec[]; colliders?: { bone: string; c: number[]; r: number }[] };
  tail?: ChainSpec & { parent?: string; floor?: number; max_angle?: number[] };
  spin?: { bone: string; axis?: string; rpm_idle?: number; rpm_run?: number; rpm_max?: number; spin_up_s?: number }[];
  cloth_fx?: Record<string, ClothFx>;
  /** props the kid carries. `inline`: built into the kid, rigid on that bone (every shipped bag). `bind` and `box`
   *  (min xyz, max xyz) place the prop in the pack's bind pose. `file` (a separate prop glTF) is a test path of the
   *  art tools and is not loaded by the game. */
  props?: Record<string, { inline?: string; bone?: string; file?: string; bind?: { position?: number[]; quaternion?: number[] }; box?: number[]; avoid_clips?: string[]; instead?: string }>;
  /** headwear is part of the kid's mesh, rigid on the head bone. `avoid_clips` + `instead`: clips the hat cannot
   *  wear (an arm through a box helmet) and the clip to play in their place. */
  hats?: Record<string, { inline?: string; rigid?: string; centre?: number[]; box?: number[]; avoid_clips?: string[]; instead?: string }>;
  hat?: { bone?: string; parent?: string };
  /** generic spring chains a later pack may list for its spring_* bones (same fields as hair.chains) */
  springs?: ChainSpec[];
}
export interface ChainSpec {
  bones: string[]; tip?: number[]; radius?: number | number[];
  stiffness?: number | number[]; stiffness_tip?: number; damping?: number; gravity?: number; max_angle?: number | number[];
}
interface KidMeta {
  kid?: string; contestant_hex?: string; resting_expression?: Record<string, number>; rest_off_morph?: string;
  runtime?: KidRuntime; lowTextures?: Record<string, string>;
}

export function kidName(id: number): string { const i = ((id % 16) + 16) % 16; return i === 0 ? 'you' : CONTESTANTS[i].name.toLowerCase(); }

function joinPath(dir: string, rel: string): string {
  try { return decodeURIComponent(new URL(rel, 'http://a/' + dir).pathname.slice(1)); } catch { return dir + rel; }
}

type TexSource = THREE.Texture['source'];
interface ClipSource { ref: Map<string, THREE.AnimationClip>; list: Map<string, any>; rt: any }

class KidLibrary {
  private packs = new Map<string, Promise<KidPack | null>>();
  private sources = new Map<string, TexSource>(); // canonical image path -> the one Source every kid uses
  private clipSrc: Promise<ClipSource | null> | null = null;
  meta = new Map<string, ClipMeta>();
  /** whoever draws them: builds the programs that this needs, and says when they are there (actors.ts) */
  programs: ((o: THREE.Object3D) => Promise<unknown>) | null = null;
  private analysing: Promise<void> | null = null;
  /** dev stress test: which pack each contestant wears (null = their own) */
  override: ((id: number) => string | null) | null = null;
  /** dev: force procedural kids */
  off = false;
  /** low tier: packs built from now on use the small textures their meta lists (lowTextures) */
  lowTex = false;
  /** the shared clip files failed to load (assets/ missing or unreachable): every kid stays procedural from then on */
  private clipsFailed = false;
  /** packs that could not be had when they were last asked for: worth another try, and not worth waiting for */
  readonly missing = new Set<string>();

  /** Folder names that have a pack in the manifest. */
  available(): string[] {
    const out: string[] = [];
    for (const p of assets.list(KIDS_DIR)) {
      const m = /^characters\/kids\/([a-z0-9_-]+)\/([a-z0-9_-]+)\.gltf$/.exec(p);
      if (m && m[1] === m[2]) out.push(m[1]);
    }
    return out;
  }
  hasClips(): boolean { return assets.has(CLIPS) && assets.has(LIST) && assets.has(RETARGET); }
  /** True once the clip files have failed to load: no kid will ever wear a pack in this session. */
  get failed(): boolean { return this.clipsFailed; }
  /** The pack name contestant `id` should wear, or null to stay procedural. */
  nameFor(id: number): string | null {
    this.readSwitch();
    if (this.off || this.clipsFailed || !this.hasClips()) return null;
    const want = this.override?.(id) ?? kidName(id);
    return assets.has(`${KIDS_DIR}${want}/${want}.gltf`) ? want : null;
  }
  // Test switches in the page URL: ?kids=off keeps every kid procedural, ?kids=stress dresses all sixteen in the
  // packs that exist (render-only: the simulation never sees which body a kid wears).
  private switchRead = false;
  private readSwitch() {
    if (this.switchRead) return;
    this.switchRead = true;
    let q: string | null = null;
    try { q = new URLSearchParams(globalThis.location?.search ?? '').get('kids'); } catch { /* no location */ }
    if (q === 'off') this.off = true;
    else if (q === 'stress') this.override = id => { const av = this.available(); return av.length ? av[id % av.length] : null; };
    // ?kids=a,b,c: contestant 0 wears pack a, 1 wears b, ... round the list (look and load tests with packs that
    // are not named after a contestant)
    else if (q && /^[a-z0-9_,-]+$/.test(q)) { const list = q.split(',').filter(Boolean); this.override = id => list[id % list.length] ?? null; }
  }

  load(name: string): Promise<KidPack | null> {
    let p = this.packs.get(name);
    if (!p) {
      p = this.build(name).catch(e => { if (DEV) console.warn(`[kids] ${name}: pack failed`, e); return null; });
      this.packs.set(name, p);
      void p.then(v => { if (v) this.missing.delete(name); else { this.missing.add(name); this.packs.delete(name); } }); // a later match may try again
    }
    return p;
  }

  /** Resolves once clip timing has been measured (instances wait for it before their first pose). */
  ready(): Promise<void> { return this.analysing ?? Promise.resolve(); }

  private clips(): Promise<ClipSource | null> {
    if (!this.clipSrc) {
      this.clipSrc = Promise.all([assets.json<any>(CLIPS), assets.json<any>(LIST), assets.json<any>(RETARGET)]).then(([cj, lj, rt]) => {
        if (!cj?.clips || !lj?.clips || !rt?.kids) return null;
        const ref = new Map<string, THREE.AnimationClip>();
        for (const c of cj.clips) ref.set(c.name, THREE.AnimationClip.parse(c)); // parse copies: the shared JSON is untouched
        const list = new Map<string, any>();
        for (const c of lj.clips) list.set(c.name, c);
        return { ref, list, rt };
      });
      // no clips, no kids: remember it, so a missing assets/ folder costs three requests once and not a pack per
      // contestant per match
      void this.clipSrc.then(v => { if (!v) this.clipsFailed = true; });
    }
    return this.clipSrc;
  }

  private async build(name: string): Promise<KidPack | null> {
    const path = `${KIDS_DIR}${name}/${name}.gltf`;
    const metaPath = `${KIDS_DIR}${name}/${name}.meta.json`;
    // the clips first: without them no pack is any use, so the models are not even requested
    const src = await this.clips();
    if (!src) return null;
    const [gltf, info] = await Promise.all([assets.gltf(path),
      assets.has(metaPath) ? assets.json<KidMeta>(metaPath) : Promise.resolve(null)]);
    if (!gltf) return null;
    const scene = gltf.scene;
    const rt: KidRuntime = { ...(info?.runtime ?? {}), ...((scene.userData as { aisleRiot?: KidRuntime }).aisleRiot ?? {}) };
    // the bytes of every image are no longer needed once decoded (the loader keeps raw files it was not asked to decode)
    // (only this kid's own files: a shared texture may still be on its way to the next kid's loader)
    const dir = path.slice(0, path.lastIndexOf('/') + 1);
    for (const img of gltf.parser.json.images ?? []) {
      if (typeof img.uri !== 'string' || img.uri.startsWith('data:') || img.uri.startsWith('__')) continue;
      const f = joinPath(dir, img.uri);
      if (f.startsWith(dir)) assets.release(f);
    }
    if (this.lowTex && info?.lowTextures) await this.smallTextures(gltf, dir, info.lowTextures);
    this.shareTextures(gltf, dir);
    let headTop = 0;
    const morphs: string[] = [];
    scene.traverse(o => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        const part = partOf(mat);
        if (!mat.userData.kidRecipe) { applyRecipe(mat, part, rt.hair?.shade, !!rt.hair?.look); mat.userData.kidRecipe = true; }
        // strand highlights follow smooth per-vertex tangents where the hair has a normal map (else UV derivatives)
        if (part === 'hair' && (mat as THREE.MeshStandardMaterial).normalMap && mat.userData.kidHair) hairTangents(m.geometry);
      }
      const bb = m.geometry.boundingBox ?? (m.geometry.computeBoundingBox(), m.geometry.boundingBox!);
      headTop = Math.max(headTop, bb.max.y);
      if (m.morphTargetDictionary && !morphs.length) morphs.push(...Object.keys(m.morphTargetDictionary));
    });
    const body = src.rt.kids?.[name] ? name : (info?.kid ?? name);
    const clips = this.retarget(body, src);
    const legScale = body === src.rt.reference ? 1 : +(src.rt.kids?.[body]?.pelvisScale ?? 1) || 1;
    scene.updateMatrixWorld(true);
    const pelvisRestY = scene.getObjectByName('pelvis')?.getWorldPosition(new THREE.Vector3()).y ?? 0.72;
    const additive = new Map<string, THREE.AnimationClip>();
    for (const n of ['hit-chest', 'hit-head']) {
      const c = clips.get(n);
      if (c) { const a = c.clone(); a.name = n + '+add'; THREE.AnimationUtils.makeClipAdditive(a, 0); additive.set(n, a); }
    }
    const rest: Record<string, number> = {};
    for (const [k, v] of Object.entries(info?.resting_expression ?? {})) if (typeof v === 'number' && isFinite(v)) rest[k] = v;
    const restBaked = Object.keys(rest).length > 0;
    clothFx(scene, rt.cloth_fx);
    const restOff = info?.rest_off_morph && morphs.includes(info.rest_off_morph) ? info.rest_off_morph : '';
    const pack: KidPack = { name, path, scene, clips, additive, headTop: headTop || 1.4, legScale, pelvisRestY, morphs, restBaked, rest, restOff,
      body: info?.kid ?? name, rt, hue: hueOfHex(info?.contestant_hex) };
    if (!this.analysing) this.analysing = analyse(pack, src.list, this.meta);
    await this.analysing;
    return pack;
  }

  /** Low tier: a pack's meta may name a smaller file for a texture (lowTextures: { big: small }, beside the glTF).
   *  The small one is loaded and takes the big one's place before anything is drawn, so the big image is never
   *  uploaded; its decoded bitmap is closed here. */
  private async smallTextures(gltf: GLTF, dir: string, low: Record<string, string>) {
    const json = gltf.parser.json, jobs: Promise<void>[] = [];
    const done = new Map<TexSource, TexSource | null>();
    for (const [obj, assoc] of gltf.parser.associations as Map<any, { textures?: number }>) {
      const tex = obj as THREE.Texture;
      if (!tex.isTexture || assoc.textures === undefined) continue;
      const td = json.textures?.[assoc.textures];
      const si = td?.extensions?.EXT_texture_webp?.source ?? td?.source;
      const uri = si !== undefined ? json.images?.[si]?.uri : undefined;
      const small = typeof uri === 'string' ? low[decodeURIComponent(uri)] : undefined;
      if (!small || !assets.has(joinPath(dir, small))) continue;
      const old = tex.source;
      jobs.push((async () => {
        if (!done.has(old)) {
          done.set(old, null);
          const img = await assets.image(joinPath(dir, small));
          if (img) { done.set(old, new THREE.Source(img)); (old.data as ImageBitmap | undefined)?.close?.(); }
          assets.release(joinPath(dir, small));
        }
      })());
    }
    await Promise.all(jobs);
    for (const [obj] of gltf.parser.associations as Map<any, unknown>) {
      const tex = obj as THREE.Texture, to = tex.isTexture ? done.get(tex.source) : null;
      if (to) { tex.source = to; tex.needsUpdate = true; }
    }
    // the materials hold clones of the parser's textures: swap those too
    gltf.scene.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) for (const v of Object.values(mat)) {
        const t = v as THREE.Texture, to = t && t.isTexture ? done.get(t.source) : null;
        if (to) { t.source = to; t.needsUpdate = true; }
      }
    });
  }

  /** Same file, same GPU texture: point every texture at one Source per resolved image path. */
  private shareTextures(gltf: GLTF, dir: string) {
    const json = gltf.parser.json;
    const uriOf = new Map<TexSource, string>();
    for (const [obj, assoc] of gltf.parser.associations as Map<any, { textures?: number }>) {
      if (!(obj as THREE.Texture).isTexture || assoc.textures === undefined) continue;
      const td = json.textures?.[assoc.textures];
      const si = td?.extensions?.EXT_texture_webp?.source ?? td?.source;
      const uri = si !== undefined ? json.images?.[si]?.uri : undefined;
      if (typeof uri === 'string' && !uri.startsWith('data:') && !uri.startsWith('__')) uriOf.set((obj as THREE.Texture).source, joinPath(dir, uri));
    }
    const swap = new Map<TexSource, TexSource>();
    for (const [s, key] of uriOf) {
      const have = this.sources.get(key);
      if (!have) this.sources.set(key, s);
      else if (have !== s) swap.set(s, have);
    }
    if (!swap.size) return;
    gltf.scene.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        for (const v of Object.values(mat)) {
          const t = v as THREE.Texture;
          if (t && t.isTexture && swap.has(t.source)) t.source = swap.get(t.source)!;
        }
      }
    });
    for (const s of swap.keys()) (s.data as ImageBitmap | undefined)?.close?.();
  }

  /** Per-kid clips: q = lp * q_ref * lb per bone, pelvis = rest + (p - refRest) * scale. Untouched tracks are shared. */
  private retarget(name: string, src: ClipSource): Map<string, THREE.AnimationClip> {
    const out = new Map<string, THREE.AnimationClip>();
    // (name: the pack's own entry in the table, or the body it was built on)
    const K = src.rt.kids?.[name];
    const ref: number[] = src.rt.refPelvisRest ?? [0, 0, 0];
    const same = name === src.rt.reference || !K;
    const lp = new THREE.Quaternion(), lb = new THREE.Quaternion(), q = new THREE.Quaternion();
    const isId = (a: number[] | undefined) => !a || (Math.abs(a[0]) < 1e-6 && Math.abs(a[1]) < 1e-6 && Math.abs(a[2]) < 1e-6);
    for (const [n, c] of src.ref) {
      if (same) { out.set(n, c); continue; }
      const tracks = c.tracks.map(t => {
        const dot = t.name.lastIndexOf('.'), bone = t.name.slice(0, dot), prop = t.name.slice(dot + 1);
        if (prop === 'quaternion') {
          const B = K.bones?.[bone];
          if (!B || (isId(B.lp) && isId(B.lb))) return t;
          lp.fromArray(B.lp); lb.fromArray(B.lb);
          const v = new Float32Array(t.values);
          for (let i = 0; i < v.length; i += 4) { q.fromArray(v, i).premultiply(lp).multiply(lb); q.toArray(v, i); }
          return new THREE.QuaternionKeyframeTrack(t.name, t.times, v);
        }
        if (prop === 'position' && K.pelvisRest) {
          const v = new Float32Array(t.values), s = K.pelvisScale ?? 1, r: number[] = K.pelvisRest;
          for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) v[i + k] = r[k] + (v[i + k] - ref[k]) * s;
          return new THREE.VectorKeyframeTrack(t.name, t.times, v);
        }
        return t;
      });
      out.set(n, new THREE.AnimationClip(n, c.duration, tracks));
    }
    return out;
  }
}

export const kidLib = new KidLibrary();

// ---------- measuring the clips ----------
// Which bone marks the strike in each attack clip, and how: 'reach' = furthest forward of the pelvis,
// 'speed' = fastest, 'low' = lowest point of the pelvis (the bottom of a crouch).
const CONTACT: Record<string, [string, 'reach' | 'speed' | 'low']> = {
  'fighting-left-jab': ['hand_l', 'reach'], 'fighting-right-jab': ['hand_r', 'reach'],
  'punch-jab': ['hand_l', 'reach'], 'punch-cross': ['hand_r', 'reach'],
  'melee-hook': ['hand_r', 'speed'], 'two-hand-blast': ['hand_r', 'reach'],
  'overhandthrow': ['hand_r', 'speed'], 'throw-ball': ['hand_r', 'speed'],
  'two-handed-horizontal-swing': ['hand_r', 'speed'], 'two-handed-overhead-slam': ['hand_r', 'speed'],
  'pistol-shoot': ['hand_r', 'speed'], 'pick-up': ['hand_r', 'low'], 'pickup-table': ['hand_r', 'reach'],
  'power-up': ['pelvis', 'low'], 'shield-dash-rm': ['pelvis', 'speed'], 'dab': ['hand_l', 'reach'],
  'hit-knockback': ['pelvis', 'low'], 'laytoidle': ['pelvis', 'low'],
};
const LOCO = new Set(['walk', 'walk-happy', 'jog', 'sprint', 'run-anime', 'walk-carry', 'push']);

async function analyse(pack: KidPack, list: Map<string, any>, out: Map<string, ClipMeta>) {
  const root = cloneSkinned(pack.scene);
  const bones = new Map<string, THREE.Object3D>();
  root.traverse(o => { if ((o as THREE.Bone).isBone) bones.set(o.name, o); });
  const mixer = new THREE.AnimationMixer(root);
  const pel = bones.get('pelvis'), footL = bones.get('ball_l') ?? bones.get('foot_l'), footR = bones.get('ball_r') ?? bones.get('foot_r');
  const a = new THREE.Vector3(), b = new THREE.Vector3(), prev = new THREE.Vector3();
  let n = 0;
  for (const [name, clip] of pack.clips) {
    const L = list.get(name) ?? {};
    const meta: ClipMeta = { dur: clip.duration, loop: !!L.loop, speed: +L.authoredSpeed || 0, stride: +L.distancePerCycle || 0, phase0: 0, contact: clip.duration * 0.4, pelvisD: 0 };
    if (typeof L.face === 'string') meta.face = L.face;
    const act = mixer.clipAction(clip);
    act.play();
    const at = (t: number) => { act.time = Math.min(t, clip.duration - 1e-4); mixer.update(0); root.updateMatrixWorld(true); };
    at(0);
    if (pel) meta.pelvisD = (pel.getWorldPosition(a).y - pack.pelvisRestY) / pack.legScale;
    const rule = CONTACT[name];
    if (LOCO.has(name) && footL && footR && pel) {
      // Locomotion cycles are blended at the same phase, so each is anchored at the middle of its two stances (the
      // left one, and the right one half a cycle on): the planted feet of a walk and a jog, or a jog and a sprint,
      // then touch down together and the blend keeps them planted. (Anchoring on the left foot's forward reach put
      // a sprint's footfalls a tenth of a cycle after a jog's.)
      const N = 48, yl: number[] = [], yr: number[] = [];
      for (let i = 0; i < N; i++) { at((i / N) * clip.duration); yl.push(footL.getWorldPosition(a).y); yr.push(footR.getWorldPosition(a).y); }
      const centre = (y: number[]) => {
        const lo = Math.min(...y); let sx = 0, sy = 0;
        y.forEach((v, i) => { if (v < lo + 0.02) { sx += Math.cos((i / N) * Math.PI * 2); sy += Math.sin((i / N) * Math.PI * 2); } });
        return [sx, sy];
      };
      const [lx, ly] = centre(yl), [rx, ry] = centre(yr);
      // the right stance's centre moved back half a cycle is a second estimate of the left one
      const ang = Math.atan2(ly / Math.hypot(lx, ly) - ry / Math.hypot(rx, ry), lx / Math.hypot(lx, ly) - rx / Math.hypot(rx, ry));
      meta.phase0 = ((ang / (Math.PI * 2)) % 1 + 1) % 1;
    } else if (rule && bones.get(rule[0]) && pel) {
      const bone = bones.get(rule[0])!, N = 60;
      let best = -1e9;
      for (let i = 0; i <= N; i++) {
        const t = (i / N) * clip.duration; at(t);
        const p = bone.getWorldPosition(a);
        let score: number;
        if (rule[1] === 'reach') score = p.z - pel.getWorldPosition(b).z;
        else if (rule[1] === 'low') score = -p.y;
        else { score = i ? p.distanceTo(prev) : -1e9; }
        prev.copy(p);
        if (score > best) { best = score; meta.contact = t; }
      }
    }
    act.stop(); mixer.uncacheAction(clip);
    out.set(name, meta);
    if (++n % 6 === 0) await new Promise(r => setTimeout(r, 0)); // keep the title screen smooth
  }
  mixer.uncacheRoot(root);
  if (DEV) (globalThis as any).__kidClipMeta = out;
}

// Asset loader for the files the build ships next to the page (assets/, see tools/build.mjs).
//
// Every asset is optional. Every getter resolves to null, and never throws, when a file is missing from the
// manifest, fails to download or fails to decode, so the caller keeps its procedural version:
//
//   assets.texture('env/floor_albedo.webp', { repeat: true, anisotropy: 8 }).then(t => { if (t) upgradeFloor(t); });
//
// - The page knows what exists without a request: the build embeds the manifest (#ar-assets) and also
//   writes assets/manifest.json, which is fetched only when a page has no embedded copy.
// - Load groups come from assets/groups.json at build time. 'boot' loads behind the splash with byte progress
//   (main.ts), 'title' starts once the title screen is up, then 'lazy' prefetches in the background (bytes
//   only, nothing is decoded until asked). A getter fetches its file at once if it isn't in yet.
// - At most 6 downloads run at a time (4 for background prefetch). A download that receives nothing for
//   15 s is aborted; network errors and 5xx get one retry, a 404 doesn't.
// - Decoding is lazy and cached: ask twice, get the same object (shared; clone before changing it).
//   Once a file is decoded, its raw bytes are dropped (except for buffer() and text()).
// - Opened from file:// the page has no assets (browsers block fetch there): serve it over http.
// - Events: 'manifest', 'progress', 'file', 'ready:<group>' and 'file:<path>'. The last two and 'manifest'
//   are sticky, so a late subscriber still hears about something that already happened.
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

declare const DEV: boolean;

export type AssetGroup = 'boot' | 'title' | 'lazy';
export interface AssetFile { path: string; bytes: number; group: AssetGroup }
export interface AssetManifest { version: number; files: AssetFile[]; total: number }
export interface GroupProgress { group: AssetGroup; loaded: number; total: number; files: number; done: number; failed: number }
export interface FileEvent { path: string; ok: boolean; bytes: number; group: AssetGroup }
export interface GroupResult { group: AssetGroup; files: number; failed: number; bytes: number }
export interface LoadWithinResult { complete: boolean; loaded: number; total: number; failed: number }

export interface ImageOptions {
  /** decode upside down, for textures sampled with the usual bottom-left UV origin (WebGL can't flip an ImageBitmap at upload) */
  flipY?: boolean;
}
export interface TextureOptions {
  /** colour data (albedo, emissive, UI): true, the default. Data maps (normal, roughness, AO, masks): false */
  srgb?: boolean;
  /** RepeatWrapping on both axes (default ClampToEdge) */
  repeat?: boolean;
  /** clamped by three to what the GPU supports; default 1 */
  anisotropy?: number;
  /** default true, like THREE.TextureLoader. glTF-style top-left UVs want false */
  flipY?: boolean;
  /** default true: mipmaps and trilinear filtering */
  mipmaps?: boolean;
}

/** One playable piece of a sprite bank. */
export interface SpriteClip { buf: AudioBuffer; start: number; dur: number; gain: number; jitter: number }
export interface SpritePlayOptions { dest?: AudioNode; when?: number; gain?: number; rate?: number }
export interface SpriteBank {
  readonly buffer: AudioBuffer;
  /** seconds added to every clip start: the decoder delay measured on the calibration blip (0 without calib) */
  readonly offset: number;
  ids(): string[];
  has(id: string): boolean;
  /** a variant of the clip: random, never the same one twice in a row */
  pick(id: string): SpriteClip | null;
  /** length of the clip's first variant in seconds, 0 if unknown */
  peek(id: string): number;
  /** pick and start a clip through a gain into `dest` (default: the context's destination) */
  play(id: string, o?: SpritePlayOptions): AudioBufferSourceNode | null;
}
/**
 * Sprite bank JSON (bankPath). Times are seconds on the source timeline.
 *   { "file": "sfx-core.mp3",          optional, relative to the JSON; default: the JSON's name with .mp3
 *     "calib": 0.05,                   optional: where the calibration blip starts in the source
 *     "threshold": -30,                optional: blip detection level in dBFS
 *     "clips": { "click": [1.2, 0.08],                                    one variant: [start, dur]
 *                "thud": [[0.3, 0.4], [0.9, 0.38]],                       variants
 *                "crash": { "v": [[2.0, 0.9]], "gain": 0.8, "jitter": 0.03 } } }
 */
export interface SpriteDef {
  file?: string;
  calib?: number;
  threshold?: number;
  clips: Record<string, [number, number] | [number, number][] | { v?: [number, number][]; start?: number; dur?: number; gain?: number; jitter?: number }>;
}

export interface AssetStats {
  files: number; total: number;
  groups: Record<AssetGroup, { files: number; bytes: number; loaded: number; done: number; failed: number }>;
  active: number; queued: number; rawCached: number; decoded: number; failed: string[];
}

const GROUPS: AssetGroup[] = ['boot', 'title', 'lazy'];
const PRIO = { boot: 0, demand: 1, title: 2, lazy: 3 };
const MAX_ACTIVE = 6, MAX_BACKGROUND = 4;
const STALL_MS = 15000;
/** then this much longer: a page busy building a scene runs the timer before it has looked at what arrived meanwhile */
const STALL_GRACE_MS = 1000;
const EMBED = '__ar_embedded__/';

const devOn = () => typeof DEV !== 'undefined' && DEV;
const norm = (p: string) => String(p).replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);
const utf8 = (b: ArrayBuffer) => new TextDecoder().decode(b);
const MIME: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', mp3: 'audio/mpeg', wav: 'audio/wav', json: 'application/json', gltf: 'model/gltf+json', txt: 'text/plain' };
const mimeOf = (p: string) => MIME[p.slice(p.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

// ImageBitmap decoding where it is reliable; three's GLTFLoader uses the same test
const BITMAPS = (() => {
  if (typeof createImageBitmap === 'undefined') return false;
  if (typeof navigator === 'undefined') return true;
  const ua = navigator.userAgent;
  const safari = /^((?!chrome|android).)*safari/i.test(ua), sv = safari ? +(ua.match(/Version\/(\d+)/)?.[1] ?? 0) : 99;
  const ff = ua.includes('Firefox') ? +(ua.match(/Firefox\/(\d+)/)?.[1] ?? 0) : 999;
  return sv >= 17 && ff >= 98;
})();

/** Join a path relative to a folder inside assets/ (handles ./ and ../). */
function joinPath(dir: string, rel: string): string {
  try { return decodeURIComponent(new URL(rel, 'http://a/' + dir).pathname.slice(1)); } catch { return dir + rel; }
}

function fromDataUri(uri: string): { bytes: Uint8Array<ArrayBuffer>; type: string } {
  const comma = uri.indexOf(',');
  const head = uri.slice(5, comma), body = uri.slice(comma + 1);
  const type = head.split(';')[0] || 'application/octet-stream';
  if (/;base64$/i.test(head)) {
    const U = Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array<ArrayBuffer> };
    if (typeof U.fromBase64 === 'function') return { bytes: U.fromBase64(body), type };
    const bin = atob(body), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return { bytes: out, type };
  }
  return { bytes: new TextEncoder().encode(decodeURIComponent(body)) as Uint8Array<ArrayBuffer>, type };
}

function decodeAudio(ctx: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  // promise form everywhere current; the callbacks cover old Safari
  return new Promise((res, rej) => {
    const p = ctx.decodeAudioData(data, res, rej);
    if (p && typeof p.then === 'function') p.then(res, rej);
  });
}

function firstAbove(buf: AudioBuffer, level: number, limit: number): number {
  let best = -1;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c), n = Math.min(limit, d.length, best < 0 ? d.length : best);
    for (let i = 0; i < n; i++) if (d[i] > level || d[i] < -level) { best = i; break; }
  }
  return best;
}

function makeBank(ctx: BaseAudioContext, buffer: AudioBuffer, def: SpriteDef): SpriteBank {
  let offset = 0;
  if (typeof def.calib === 'number' && isFinite(def.calib)) {
    const level = Math.pow(10, (def.threshold ?? -30) / 20);
    const at = firstAbove(buffer, level, Math.ceil((Math.max(0, def.calib) + 1) * buffer.sampleRate));
    if (at >= 0) offset = at / buffer.sampleRate - def.calib;
  }
  const clips = new Map<string, { v: [number, number][]; gain: number; jitter: number }>();
  for (const [id, c] of Object.entries(def.clips ?? {})) {
    let v: [number, number][] = [], gain = 1, jitter = 0;
    if (Array.isArray(c)) v = typeof c[0] === 'number' ? [c as [number, number]] : (c as [number, number][]);
    else if (c && typeof c === 'object') {
      v = Array.isArray(c.v) ? c.v : typeof c.start === 'number' && typeof c.dur === 'number' ? [[c.start, c.dur]] : [];
      gain = typeof c.gain === 'number' ? c.gain : 1; jitter = typeof c.jitter === 'number' ? c.jitter : 0;
    }
    const ok: [number, number][] = [];
    for (const x of v) {
      if (!Array.isArray(x) || !isFinite(x[0]) || !isFinite(x[1]) || x[1] <= 0) continue;
      const st = Math.max(0, x[0] + offset), dur = Math.min(x[1], buffer.duration - st);
      if (dur > 0) ok.push([st, dur]);
    }
    if (ok.length) clips.set(id, { v: ok, gain, jitter });
  }
  const last = new Map<string, number>();
  const bank: SpriteBank = {
    buffer, offset,
    ids: () => [...clips.keys()],
    has: (id) => clips.has(id),
    peek: (id) => clips.get(id)?.v[0][1] ?? 0,
    pick(id) {
      const c = clips.get(id);
      if (!c) return null;
      let i = 0;
      if (c.v.length > 1) {
        const prev = last.get(id) ?? -1;
        i = Math.floor(Math.random() * (c.v.length - (prev >= 0 ? 1 : 0)));
        if (prev >= 0 && i >= prev) i++;
      }
      last.set(id, i);
      return { buf: buffer, start: c.v[i][0], dur: c.v[i][1], gain: c.gain, jitter: c.jitter };
    },
    play(id, o = {}) {
      const c = bank.pick(id);
      if (!c) return null;
      try {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = (o.rate ?? 1) * (1 + (Math.random() * 2 - 1) * c.jitter);
        const g = ctx.createGain();
        g.gain.value = (o.gain ?? 1) * c.gain;
        src.connect(g); g.connect(o.dest ?? ctx.destination);
        src.start(o.when ?? ctx.currentTime, c.start, c.dur);
        return src;
      } catch { return null; }
    },
  };
  return bank;
}

interface Entry {
  path: string; file: AssetFile; prio: number; seq: number;
  state: 'queued' | 'loading' | 'done';
  data: ArrayBuffer | null;
  keep: boolean; // raw bytes were asked for directly: keep them after a decode
  promise: Promise<ArrayBuffer | null>;
  resolve: (v: ArrayBuffer | null) => void;
}
type Handler = (payload: any) => void;

export class AssetLoader {
  /** absolute URL of the assets folder, with a trailing slash */
  readonly base: string;
  private man: AssetManifest | null = null;
  private ready: Promise<AssetManifest> | null = null;
  private index = new Map<string, AssetFile>();
  private gstat = Object.fromEntries(GROUPS.map(g => [g, { files: 0, bytes: 0, loaded: 0, done: 0, failed: 0 }])) as AssetStats['groups'];
  private fileLoaded = new Map<string, number>();
  private fileState = new Map<string, 'ok' | 'failed'>();
  private entries = new Map<string, Entry>();
  private queue: Entry[] = [];
  private seq = 0;
  private active = 0;
  private activeBackground = 0;
  private cache = new Map<string, Promise<unknown>>();
  private consumed = new Set<string>();
  private groupLoads = new Map<AssetGroup, Promise<GroupResult>>();
  private handlers = new Map<string, Set<Handler>>();
  private sticky = new Map<string, unknown>();
  private warned = new Set<string>();
  private ctxIds = new WeakMap<BaseAudioContext, number>();
  private nextCtx = 1;

  constructor(base?: string) {
    this.base = base ?? (typeof document !== 'undefined' ? new URL('assets/', document.baseURI).href : 'assets/');
  }

  // ---------- manifest ----------
  /** Read the manifest (embedded, else fetched). Idempotent; every other method calls it. */
  init(): Promise<AssetManifest> {
    if (!this.ready) {
      this.ready = this.readManifest().then(m => {
        this.man = m;
        for (const f of m.files) { this.index.set(f.path, f); const g = this.gstat[f.group]; g.files++; g.bytes += f.bytes; }
        this.emit('manifest', m, true);
        return m;
      });
    }
    return this.ready;
  }
  /** null until init() has run */
  get manifest(): AssetManifest | null { return this.man; }

  private async readManifest(): Promise<AssetManifest> {
    const empty: AssetManifest = { version: 1, files: [], total: 0 };
    if (typeof document === 'undefined') return empty;
    const clean = (m: any): AssetManifest => {
      const files: AssetFile[] = [];
      for (const f of Array.isArray(m?.files) ? m.files : []) {
        if (!f || typeof f.path !== 'string' || !(f.bytes >= 0)) continue;
        files.push({ path: norm(f.path), bytes: +f.bytes, group: GROUPS.includes(f.group) ? f.group : 'lazy' });
      }
      return { version: +m?.version || 1, files, total: files.reduce((s, f) => s + f.bytes, 0) };
    };
    // browsers refuse fetch from file:// pages, and say so in the console: don't try
    const fileUrl = typeof location !== 'undefined' && location.protocol === 'file:';
    const tag = document.getElementById('ar-assets');
    if (tag) {
      let m = empty;
      try { m = clean(JSON.parse(tag.textContent || '{}')); } catch { /* broken embed: no assets */ }
      if (fileUrl && m.files.length) { this.warnOnce('file', '[assets] opened from file://, so assets are off; serve the folder over http (npm run serve)'); return empty; }
      return m;
    }
    if (fileUrl) return empty;
    try {
      const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(this.base + 'manifest.json', { signal: ctrl.signal });
      clearTimeout(t);
      return res.ok ? clean(await res.json()) : empty;
    } catch { return empty; }
  }

  has(path: string): boolean { return this.index.has(norm(path)); }
  /** paths in the manifest, optionally under a folder ('audio/vo/'); sorted */
  list(prefix = ''): string[] { const p = norm(prefix); return [...this.index.keys()].filter(k => k.startsWith(p)); }
  /** file size from the manifest, 0 if unknown */
  size(path: string): number { return this.index.get(norm(path))?.bytes ?? 0; }
  /** absolute URL of a file, for things that load by URL (an <audio> element streaming music, CSS) */
  url(path: string): string { return this.base + norm(path).split('/').map(encodeURIComponent).join('/'); }
  /** bytes in a group (0 before init or without assets) */
  groupBytes(group: AssetGroup): number { return this.gstat[group].bytes; }
  /** how much of the files under a folder that belong to a group is here: bytes, of how many */
  arrived(prefix: string, group: AssetGroup): { got: number; of: number } {
    let got = 0, of = 0;
    for (const f of this.index.values()) if (f.group === group && f.path.startsWith(prefix)) { of += f.bytes; got += this.fileLoaded.get(f.path) ?? 0; }
    return { got, of };
  }

  // ---------- groups ----------
  /** Fetch every file of a group (bytes only). Resolves when all have arrived or failed; emits 'ready:<group>'. */
  load(group: AssetGroup): Promise<GroupResult> {
    let p = this.groupLoads.get(group);
    if (!p) {
      p = this.init().then(async () => {
        const files = [...this.index.values()].filter(f => f.group === group);
        const got = await Promise.all(files.map(f => (this.consumed.has(f.path) ? Promise.resolve(true) : this.fetchRaw(f.path, PRIO[group]).then(d => !!d))));
        const result: GroupResult = { group, files: files.length, failed: got.filter(ok => !ok).length, bytes: files.reduce((s, f) => s + f.bytes, 0) };
        this.emit('ready:' + group, result, true);
        return result;
      });
      this.groupLoads.set(group, p);
    }
    return p;
  }

  /**
   * load(group), but give up waiting after `maxMs` in total or `stallMs` without a new byte. The files keep
   * loading afterwards; anything that subscribed to them still hears when they land. onProgress gets bytes.
   */
  async loadWithin(group: AssetGroup, o: { stallMs?: number; maxMs?: number; onProgress?: (loaded: number, total: number) => void } = {}): Promise<LoadWithinResult> {
    await this.init();
    const g = this.gstat[group];
    if (!g.files) return { complete: true, loaded: 0, total: 0, failed: 0 };
    const stallMs = o.stallMs ?? 8000, maxMs = o.maxMs ?? 30000;
    return new Promise(resolve => {
      const t0 = Date.now();
      let last = -1, lastT = t0, finished = false;
      const tell = () => { if (g.loaded !== last) { last = g.loaded; lastT = Date.now(); } try { o.onProgress?.(g.loaded, g.bytes); } catch { /* caller's problem */ } };
      const off = this.on('progress', (p: GroupProgress) => { if (p.group === group) tell(); });
      const timer = setInterval(() => { const t = Date.now(); if (t - lastT > stallMs || t - t0 > maxMs) finish(false); }, 200);
      const finish = (complete: boolean) => {
        if (finished) return;
        finished = true; clearInterval(timer); off();
        if (!complete) this.warnOnce('slow:' + group, `[assets] gave up waiting for '${group}' at ${Math.round((100 * g.loaded) / Math.max(1, g.bytes))}%; carrying on with fallbacks`);
        resolve({ complete, loaded: g.loaded, total: g.bytes, failed: g.failed });
      };
      tell();
      this.load(group).then(() => finish(true));
    });
  }

  /** Resolves when 'ready:<group>' has fired (does not start the load). */
  when(group: AssetGroup): Promise<GroupResult> {
    return new Promise(res => { const off = this.on(('ready:' + group) as `ready:${AssetGroup}`, (r: GroupResult) => { off(); res(r); }); });
  }

  /** Fetch files ahead of use at a group's priority (default 'title'). Never rejects. */
  async prefetch(paths: string | string[], priority: AssetGroup = 'title'): Promise<void> {
    await this.init();
    const list = (Array.isArray(paths) ? paths : [paths]).map(norm).filter(p => !this.consumed.has(p));
    await Promise.all(list.map(p => this.fetchRaw(p, PRIO[priority])));
  }

  // ---------- getters ----------
  /** The raw bytes (a copy: decodeAudioData and transfers can't damage the cache). */
  async buffer(path: string): Promise<ArrayBuffer | null> {
    try { await this.init(); const d = await this.fetchRaw(norm(path), PRIO.demand, true); return d ? d.slice(0) : null; } catch { return null; }
  }

  text(path: string): Promise<string | null> {
    return this.decoded('text', path, '', async p => { const d = await this.fetchRaw(p, PRIO.demand, true); return d ? utf8(d) : null; }, false);
  }

  /** Parsed JSON, shared between callers: don't mutate it. */
  json<T = unknown>(path: string): Promise<T | null> {
    return this.decoded('json', path, '', async p => { const d = await this.fetchRaw(p, PRIO.demand); return d ? (JSON.parse(utf8(d)) as T) : null; });
  }

  /** Decoded without colour management or premultiplied alpha, so the pixels are exactly the file's. */
  image(path: string, o: ImageOptions = {}): Promise<ImageBitmap | null> {
    const flipY = !!o.flipY;
    return this.decoded('image', path, flipY ? 'f' : '', async p => {
      if (typeof createImageBitmap === 'undefined') return null;
      const d = await this.fetchRaw(p, PRIO.demand);
      if (!d) return null;
      const opts: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
      if (flipY) opts.imageOrientation = 'flipY';
      return createImageBitmap(new Blob([d], { type: mimeOf(p) }), opts);
    });
  }

  /**
   * A ready THREE.Texture. It is shared: to change repeat, offset, wrap or filters for one use, take
   * texture.clone() (clones share the image and its GPU upload).
   */
  texture(path: string, o: TextureOptions = {}): Promise<THREE.Texture | null> {
    const srgb = o.srgb !== false, repeat = !!o.repeat, aniso = Math.max(1, o.anisotropy ?? 1), flipY = o.flipY !== false, mips = o.mipmaps !== false;
    return this.decoded('texture', path, [+srgb, +repeat, aniso, +flipY, +mips].join(), async p => {
      let tex: THREE.Texture;
      if (BITMAPS) {
        const bmp = await this.image(p, { flipY });
        if (!bmp) return null;
        tex = new THREE.Texture(bmp);
        tex.flipY = false; // the decoder already flipped it
      } else {
        const img = await this.htmlImage(p);
        if (!img) return null;
        tex = new THREE.Texture(img);
        tex.flipY = flipY;
      }
      tex.name = p;
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.wrapS = tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      tex.anisotropy = aniso;
      tex.generateMipmaps = mips;
      tex.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      return tex;
    }, false);
  }

  private htmlImage(path: string): Promise<HTMLImageElement | null> {
    return new Promise(res => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => res(img); img.onerror = () => res(null);
      img.src = this.url(path);
    });
  }

  /**
   * A .gltf (JSON) with embedded base64 buffers and external or embedded images, parsed by three's GLTFLoader.
   * Files are read through this loader (no data: or blob: fetches, so a strict CSP is fine). Draco, meshopt
   * and KTX2 need WebAssembly decoders and are not supported: such files resolve null. So does a model with
   * an image that fails to load (three would quietly drop that texture; a half-dressed model is worse than
   * the procedural fallback).
   * The result is shared: clone gltf.scene before using it twice (SkeletonUtils.clone for skinned meshes).
   */
  gltf(path: string): Promise<GLTF | null> {
    return this.decoded('gltf', path, '', async p => {
      const d = await this.fetchRaw(p, PRIO.demand);
      if (!d) return null;
      const json = JSON.parse(utf8(d));
      const dir = dirOf(p), resourceBase = this.base + dir;
      // buffers: base64 data URIs decoded here, relative files read through the queue
      const bufs: Uint8Array<ArrayBuffer>[] = [];
      for (const b of json.buffers ?? []) {
        if (typeof b.uri !== 'string') throw new Error('a buffer without a uri belongs in a .glb');
        if (b.uri.startsWith('data:')) bufs.push(fromDataUri(b.uri).bytes);
        else {
          const ab = await this.fetchRaw(joinPath(dir, b.uri), PRIO.demand);
          if (!ab) throw new Error('missing buffer ' + b.uri);
          bufs.push(new Uint8Array(ab));
        }
      }
      // images held in the file (data URI or bufferView) get a private URL the handler below answers
      const embedded = new Map<string, Blob>();
      (json.images ?? []).forEach((img: any, i: number) => {
        let bytes: Uint8Array<ArrayBuffer> | null = null, type = img.mimeType || 'image/png';
        if (typeof img.uri === 'string' && img.uri.startsWith('data:')) { const r = fromDataUri(img.uri); bytes = r.bytes; type = img.mimeType = r.type; }
        else if (img.uri === undefined && img.bufferView !== undefined) {
          const bv = json.bufferViews[img.bufferView], o0 = bv.byteOffset ?? 0;
          bytes = bufs[bv.buffer].subarray(o0, o0 + bv.byteLength);
        }
        if (bytes) { embedded.set(resourceBase + EMBED + i, new Blob([bytes], { type })); img.uri = EMBED + i; delete img.bufferView; }
      });
      // one binary chunk: hand GLTFLoader a GLB, so it never fetches a buffer itself
      let body: Uint8Array<ArrayBuffer> | null = null;
      if (bufs.length) {
        const at: number[] = [];
        let n = 0;
        for (const b of bufs) { at.push(n); n += (b.byteLength + 3) & ~3; }
        body = new Uint8Array(n);
        bufs.forEach((b, i) => body!.set(b, at[i]));
        for (const bv of json.bufferViews ?? []) { bv.byteOffset = (bv.byteOffset ?? 0) + at[bv.buffer]; bv.buffer = 0; }
        json.buffers = [{ byteLength: n }];
      }
      const self = this, failed: string[] = [];
      // a failed image is answered with a 1x1 stand-in (no console error from GLTFLoader) and fails the model below
      const standIn = (): Promise<unknown> => {
        if (BITMAPS) return createImageBitmap(new ImageData(1, 1));
        const c = document.createElement('canvas'); c.width = c.height = 1;
        const t = new THREE.Texture(c); t.needsUpdate = true;
        return Promise.resolve(t);
      };
      const handler = {
        isImageBitmapLoader: BITMAPS, // true: GLTFLoader wraps what we return in a Texture itself
        load(url: string, onLoad: (v: unknown) => void, _onProgress: unknown, onError: (e: unknown) => void) {
          (async () => {
            let blob = embedded.get(url) ?? null;
            if (!blob) {
              const rel = self.relFromUrl(url);
              const ab = rel !== null ? await self.fetchRaw(rel, PRIO.demand) : null;
              if (!ab) throw new Error('missing image ' + url);
              blob = new Blob([ab], { type: mimeOf(rel!) });
            }
            if (BITMAPS) return createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
            const src = URL.createObjectURL(blob), img = new Image();
            try {
              await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = src; });
              const tex = new THREE.Texture(img); tex.needsUpdate = true;
              return tex;
            } finally { URL.revokeObjectURL(src); }
          })().then(onLoad, () => { failed.push(url.slice(resourceBase.length)); standIn().then(onLoad, onError); });
        },
      };
      const manager = new THREE.LoadingManager();
      manager.addHandler(/[\s\S]*/, handler as unknown as THREE.Loader);
      const loader = new GLTFLoader(manager);
      const done = (g: GLTF) => {
        if (!failed.length) return g;
        this.warnOnce('gltf-img:' + p, `[assets] ${p}: image ${failed.join(', ')} failed; the model is not used`);
        return null;
      };
      if (!body) return loader.parseAsync(JSON.stringify(json), resourceBase).then(done);
      const enc = new TextEncoder().encode(JSON.stringify(json));
      const jl = (enc.byteLength + 3) & ~3, total = 12 + 8 + jl + 8 + body.byteLength;
      const glb = new ArrayBuffer(total), dv = new DataView(glb), u8 = new Uint8Array(glb);
      dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
      dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true);
      u8.fill(0x20, 20, 20 + jl); u8.set(enc, 20);
      dv.setUint32(20 + jl, body.byteLength, true); dv.setUint32(24 + jl, 0x004e4942, true);
      u8.set(body, 28 + jl);
      return loader.parseAsync(glb, resourceBase).then(done);
    });
  }

  /** Decoded audio (MP3 or WAV). Decoding works on a suspended context, before the first gesture. */
  audio(path: string, ctx: BaseAudioContext): Promise<AudioBuffer | null> {
    return this.decoded('audio', path, String(this.ctxId(ctx)), async p => {
      const d = await this.fetchRaw(p, PRIO.demand);
      return d ? decodeAudio(ctx, d.slice(0)) : null;
    });
  }

  /** A sprite bank: one decoded file plus named clips (see SpriteDef). */
  sprite(bankPath: string, ctx: BaseAudioContext): Promise<SpriteBank | null> {
    return this.decoded('sprite', bankPath, String(this.ctxId(ctx)), async p => {
      const def = await this.json<SpriteDef>(p);
      if (!def || typeof def !== 'object' || !def.clips) return null;
      const file = def.file ? joinPath(dirOf(p), def.file) : p.replace(/\.json$/i, '.mp3');
      const buf = await this.audio(file, ctx);
      return buf ? makeBank(ctx, buf, def) : null;
    }, false);
  }

  /**
   * Forget a file: its raw bytes and everything decoded from it, so memory can go once nothing else holds them.
   * Textures and bitmaps already handed out are not disposed or closed (callers may still be drawing them).
   * The file counts as consumed from then on: a group load or prefetch that comes later does not download it again
   * (the caller already holds what it needs); a getter still fetches it.
   */
  release(path: string): void {
    const p = norm(path);
    this.entries.delete(p);
    this.consumed.add(p);
    for (const k of [...this.cache.keys()]) if (k.split('\u0000')[1] === p) this.cache.delete(k);
  }

  stats(): AssetStats {
    return {
      files: this.index.size, total: this.man?.total ?? 0,
      groups: JSON.parse(JSON.stringify(this.gstat)),
      active: this.active, queued: this.queue.length,
      rawCached: [...this.entries.values()].filter(e => e.data).length, decoded: this.cache.size,
      failed: [...this.fileState].filter(([, s]) => s === 'failed').map(([p]) => p),
    };
  }

  // ---------- events ----------
  on(event: 'manifest', fn: (m: AssetManifest) => void): () => void;
  on(event: 'progress', fn: (p: GroupProgress) => void): () => void;
  on(event: 'file', fn: (f: FileEvent) => void): () => void;
  on(event: `ready:${AssetGroup}`, fn: (r: GroupResult) => void): () => void;
  on(event: `file:${string}`, fn: (f: FileEvent) => void): () => void;
  /** Subscribe; returns the unsubscribe function. Sticky events that already fired call back on a microtask. */
  on(event: string, fn: Handler): () => void {
    let set = this.handlers.get(event);
    if (!set) this.handlers.set(event, (set = new Set()));
    set.add(fn);
    if (this.sticky.has(event)) {
      const v = this.sticky.get(event), s = set;
      queueMicrotask(() => { if (s.has(fn)) this.call(fn, v); });
    }
    return () => this.off(event, fn);
  }
  off(event: string, fn: Handler): void { this.handlers.get(event)?.delete(fn); }

  private emit(event: string, payload: unknown, sticky = false) {
    if (sticky) this.sticky.set(event, payload);
    const set = this.handlers.get(event);
    if (set) for (const fn of [...set]) this.call(fn, payload);
  }
  private call(fn: Handler, v: unknown) {
    try { fn(v); } catch (e) { if (devOn()) console.error('[assets] event handler failed', e); }
  }

  // ---------- internals ----------
  private warnOnce(key: string, msg: string) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    if (devOn()) console.warn(msg);
  }

  private ctxId(ctx: BaseAudioContext): number {
    let id = this.ctxIds.get(ctx);
    if (!id) this.ctxIds.set(ctx, (id = this.nextCtx++));
    return id;
  }

  /** Path inside assets/ for an absolute URL under the base, or null. */
  private relFromUrl(url: string): string | null {
    try {
      const u = new URL(url, this.base);
      u.hash = ''; u.search = '';
      return u.href.startsWith(this.base) ? decodeURIComponent(u.href.slice(this.base.length)) : null;
    } catch { return null; }
  }

  /** Memoised decode: one promise per (kind, path, options); failures are not cached, so a later call can retry. */
  private decoded<T>(kind: string, path: string, opts: string, make: (p: string) => Promise<T | null>, consume = true): Promise<T | null> {
    const p = norm(path), key = kind + '\u0000' + p + '\u0000' + opts;
    let pr = this.cache.get(key) as Promise<T | null> | undefined;
    if (!pr) {
      pr = this.init()
        .then(() => (this.index.has(p) ? make(p) : (this.missing(p), null)))
        .then(v => {
          if (v === null || v === undefined) { this.cache.delete(key); return null; }
          if (consume) this.consume(p);
          return v;
        }, err => {
          this.cache.delete(key);
          this.warnOnce(key, `[assets] ${p}: ${kind} failed (${(err as Error)?.message ?? err})`);
          return null;
        });
      this.cache.set(key, pr);
    }
    return pr;
  }

  private missing(p: string) {
    // with no assets at all every request is expected to miss; with some, a miss is probably a typo
    if (this.index.size) this.warnOnce('miss:' + p, `[assets] not in the manifest: ${p}`);
  }

  /** A decoder has what it needs: drop the raw bytes unless someone asked for them directly. */
  private consume(p: string) {
    this.consumed.add(p);
    const e = this.entries.get(p);
    if (e && e.state === 'done' && !e.keep) this.entries.delete(p);
  }

  private fetchRaw(path: string, prio: number, keep = false): Promise<ArrayBuffer | null> {
    const file = this.index.get(path);
    if (!file) { this.missing(path); return Promise.resolve(null); }
    let e = this.entries.get(path);
    if (e) {
      if (keep) e.keep = true;
      if (e.state === 'queued' && prio < e.prio) e.prio = prio;
      return e.promise;
    }
    let resolve!: (v: ArrayBuffer | null) => void;
    const promise = new Promise<ArrayBuffer | null>(r => (resolve = r));
    e = { path, file, prio, seq: this.seq++, state: 'queued', data: null, keep, promise, resolve };
    this.entries.set(path, e);
    this.queue.push(e);
    this.pump();
    return promise;
  }

  private pump() {
    while (this.active < MAX_ACTIVE && this.queue.length) {
      let bi = 0;
      for (let i = 1; i < this.queue.length; i++) {
        const a = this.queue[i], b = this.queue[bi];
        if (a.prio < b.prio || (a.prio === b.prio && a.seq < b.seq)) bi = i;
      }
      const e = this.queue[bi];
      if (e.prio >= PRIO.lazy && this.activeBackground >= MAX_BACKGROUND) return; // leave room for files someone is waiting on
      this.queue.splice(bi, 1);
      void this.run(e);
    }
  }

  private async run(e: Entry) {
    e.state = 'loading';
    const bg = e.prio >= PRIO.lazy;
    this.active++; if (bg) this.activeBackground++;
    let data: ArrayBuffer | null = null;
    try { data = await this.download(e); } catch { data = null; }
    this.active--; if (bg) this.activeBackground--;
    e.state = 'done'; e.data = data;
    if (!data && this.entries.get(e.path) === e) this.entries.delete(e.path); // a later request tries again
    this.settle(e.file, !!data);
    e.resolve(data);
    this.pump();
  }

  private async download(e: Entry): Promise<ArrayBuffer | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await sleep(400);
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => { timer = setTimeout(() => ctrl?.abort(), STALL_GRACE_MS); }, STALL_MS); };
      try {
        arm();
        const res = await fetch(this.url(e.path), { signal: ctrl?.signal });
        if (!res.ok) {
          if (res.status >= 500 && !attempt) continue;
          this.warnOnce('http:' + e.path, `[assets] ${e.path}: HTTP ${res.status}`);
          return null;
        }
        const reader = res.body?.getReader();
        if (!reader) { const ab = await res.arrayBuffer(); this.progress(e.file, ab.byteLength); return ab; }
        const chunks: Uint8Array[] = [];
        let got = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) { chunks.push(value); got += value.byteLength; this.progress(e.file, got); arm(); }
        }
        const out = new Uint8Array(got);
        let o = 0;
        for (const c of chunks) { out.set(c, o); o += c.byteLength; }
        return out.buffer;
      } catch (err) {
        if (!attempt) continue;
        this.warnOnce('net:' + e.path, `[assets] ${e.path}: ${(err as Error)?.name === 'AbortError' ? 'stalled' : 'network error'}`);
        return null;
      } finally { clearTimeout(timer); }
    }
    return null;
  }

  private progress(f: AssetFile, got: number) {
    const prev = this.fileLoaded.get(f.path) ?? 0, next = Math.min(f.bytes, got);
    if (next <= prev) return;
    this.fileLoaded.set(f.path, next);
    this.gstat[f.group].loaded += next - prev;
    this.emitProgress(f.group);
  }

  private settle(f: AssetFile, ok: boolean) {
    const g = this.gstat[f.group], was = this.fileState.get(f.path);
    // a finished file counts as fully loaded either way, so progress reaches 100% even when something fails
    const prev = this.fileLoaded.get(f.path) ?? 0;
    if (prev < f.bytes) { this.fileLoaded.set(f.path, f.bytes); g.loaded += f.bytes - prev; }
    if (ok && was !== 'ok') { g.done++; if (was === 'failed') g.failed--; this.fileState.set(f.path, 'ok'); }
    if (!ok && !was) { g.failed++; this.fileState.set(f.path, 'failed'); }
    const ev: FileEvent = { path: f.path, ok, bytes: f.bytes, group: f.group };
    this.emit('file', ev);
    if (ok) this.emit('file:' + f.path, ev, true);
    this.emitProgress(f.group);
  }

  private emitProgress(group: AssetGroup) {
    const g = this.gstat[group];
    const p: GroupProgress = { group, loaded: g.loaded, total: g.bytes, files: g.files, done: g.done, failed: g.failed };
    this.emit('progress', p);
  }
}

/** The page's loader. */
export const assets = new AssetLoader();

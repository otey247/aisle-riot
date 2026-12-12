// Recorded sound effects: sprite banks (one MP3 plus a JSON of clip offsets each), a map from game sound ids to
// their variants, variant rotation, pitch and gain variation, and a voice budget with priority stealing.
// Everything is optional: pick() returns null for anything not decoded yet, and the caller plays its synth recipe.
//
// Files (assets/audio/sfx/, delivered by the sfx track, see notes/sfx-crowd-report.md):
//   sfx-map.json   { "<sound id>": ["<bank>/<clip>", ...variants] }
//   <bank>.json    { "<clip>": { start, dur, gain, loop?, loopStart?, loopEnd?, file? } }  seconds on the decoded
//                  timeline; gain brings the clip to its family's loudness target (-13 .. -40 LUFS) at unity.
//   <bank>.mp3     the sprite (beds.json clips name their own file instead)
import { assets } from './assets';

export type Cat = 'ui' | 'player' | 'hit' | 'world' | 'step' | 'crowd' | 'show';
/** soft voice limits per category; past them the quietest stealable voice is faded out (15 ms) */
const LIMIT: Record<Cat, number> = { ui: 4, player: 12, hit: 10, world: 12, step: 5, crowd: 5, show: 4 };
/** Default priority per category: steps are filler, gameplay and audience sounds are stealable, menu and show
 *  sounds are protected. The structural show moments (the buzzer, an elimination, the end) pass 3 themselves. */
const PRI: Record<Cat, number> = { ui: 2, player: 1, hit: 1, world: 1, step: 0, crowd: 1, show: 2 };
const MAX_VOICES = 40; // soft: protected voices may pass it, up to HARD_VOICES
const HARD_VOICES = 48; // hard: past it even a protected newcomer replaces the oldest voice it outranks, or is dropped
const DIR = 'audio/sfx/';
// Banks and the rate they are decoded at. Every SFX MP3 is 44.1 kHz.
// full: the effects at their own 44.1 kHz. Every one-shot plays with a pitch jitter (±1-3 %), so Chrome interpolates
//   it (linearly) whatever the buffer's rate, and a 48 kHz decode measured no cleaner than the file's own rate
//   (notes/wave3-audio-report.md, "Review fixes"). The audience and the beds at 32 kHz: noise-like, and their MP3s
//   carry almost nothing above 12 kHz.
// lean (see leanAudio in audio.ts): the effects at 32 kHz; the audience at 24 kHz, folded to mono (its one-shots
//   play through the crowd panner, which positions a mono source; 22 MB instead of 58); the beds at 24 kHz in
//   stereo (their width is the room).
interface BankSpec { full: number; lean: number; fold?: boolean }
const BANKS: Record<string, BankSpec> = {
  ui: { full: 44100, lean: 32000 }, foley: { full: 44100, lean: 32000 }, impacts: { full: 44100, lean: 32000 }, carts: { full: 44100, lean: 32000 },
  crowd: { full: 32000, lean: 24000, fold: true }, show: { full: 44100, lean: 32000 }, beds: { full: 32000, lean: 24000 },
};
/** The calibration blip every sprite bank starts with (notes/sfx-crowd-report.md): 3 ms of 3 kHz at 20 ms, -24 dBFS.
 *  Chromium and Firefox decode its first sample above -30 dBFS at 20.907 ms on every rate; a decoder that keeps or
 *  drops the MP3 encoder delay differently shifts the whole timeline, and the clip offsets move with it. */
const BLIP_AT = 0.020907, BLIP_LEVEL = 0.0316, BLIP_WINDOW = 0.1, BLIP_TOL = 0.001;
export const EAGER = ['ui', 'foley', 'impacts', 'carts'];
export const LAZY = ['crowd', 'show', 'beds'];

/** Where a decoder put the calibration blip, as a shift from where the tables expect it (0 = as expected or no blip). */
export function blipShift(buf: AudioBuffer): number {
  const n = Math.min(buf.length, Math.ceil(BLIP_WINDOW * buf.sampleRate));
  // copy out the first 100 ms only: reading the whole channel through getChannelData makes Chromium count the bank in
  // the JS heap (94 MB more for all six on the title), though the process memory stays the same
  const d = new Float32Array(n);
  let first = -1;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    if (typeof buf.copyFromChannel === 'function') buf.copyFromChannel(d, c, 0); else d.set(buf.getChannelData(c).subarray(0, n));
    const m = first < 0 ? n : first;
    for (let i = 0; i < m; i++) if (d[i] > BLIP_LEVEL || d[i] < -BLIP_LEVEL) { first = i; break; }
  }
  if (first < 0) return 0;
  const shift = first / buf.sampleRate - BLIP_AT;
  return Math.abs(shift) < BLIP_TOL ? 0 : shift;
}

/** One channel from two at the same loudness: the per-channel power is kept (the audience bank, correlation 0.74,
 *  needs +0.8 dB over (L+R)/2), times `k`: a stereo panner passes a stereo source at full level but puts a mono
 *  one 3 dB down in each channel, so a source that plays through one gets k = sqrt(2). */
function fold(ctx: BaseAudioContext, buf: AudioBuffer, k: number): AudioBuffer {
  if (buf.numberOfChannels < 2) return buf;
  const L = buf.getChannelData(0), R = buf.getChannelData(1), n = buf.length;
  let pl = 0, pr = 0, pm = 0;
  const m = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = L[i], b = R[i], x = 0.5 * (a + b); m[i] = x; pl += a * a; pr += b * b; pm += x * x; }
  const g = k * clampN(Math.sqrt((pl + pr) / 2 / Math.max(pm, 1e-12)), 1, Math.SQRT2);
  if (g !== 1) for (let i = 0; i < n; i++) m[i] *= g;
  const out = ctx.createBuffer(1, n, buf.sampleRate);
  out.copyToChannel(m, 0);
  return out;
}
const clampN = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export interface ClipDef { start: number; dur: number; gain: number; loop?: boolean; loopStart?: number; loopEnd?: number; file?: string; }
export interface Pick { key: string; ref: string; clip: ClipDef; buf: AudioBuffer; }
export interface PlayOpts {
  when?: number;
  vol?: number; // linear, on top of the clip's own normalising gain
  rate?: number; // base playback rate before the jitter
  jitter?: number; // pitch spread, fraction (default 0.03 = ±3 %)
  gainJitter?: number; // level spread in dB (default 1 = ±1 dB)
  cat: Cat;
  pri?: number; // 0 filler, 1 normal, 2+ protected (never stolen)
  level?: number; // how loud it lands at the listener (distance attenuation), for stealing decisions
  maxDur?: number; // cut a long clip short with a fade
  offset?: number; // seconds into the clip
  fadeIn?: number;
}
interface Voice { src: AudioBufferSourceNode; g: GainNode; cat: Cat; pri: number; level: number; t0: number; end: number; dead: boolean; }
export interface LoopVoice {
  readonly src: AudioBufferSourceNode; readonly g: GainNode; readonly clip: ClipDef;
  set(vol: number, tc?: number): void;
  rate(r: number, tc?: number): void;
  stop(fade?: number): void;
}

const rnd = (s: number) => (Math.random() * 2 - 1) * s;
const db = (d: number) => Math.pow(10, d / 20);

export class SoundBank {
  readonly ctx: AudioContext;
  /** the low-memory policy (see BANKS); read when a bank decodes */
  lean: boolean;
  /** called once per bank when its decode settles: ok false = it failed (the engine lifts that family's synth stand-ins) */
  onBank: ((bank: string, ok: boolean) => void) | null = null;
  private map: Record<string, string[]> = {};
  private clips = new Map<string, Record<string, ClipDef>>();
  private bufs = new Map<string, AudioBuffer>(); // file → decoded buffer
  private loading = new Map<string, Promise<boolean>>();
  private decoders = new Map<number, BaseAudioContext>();
  private bags = new Map<string, number[]>();
  private lastPick = new Map<string, number>();
  private voices: Voice[] = [];
  private inited: Promise<boolean> | null = null;
  /** calibration shifts applied, per sprite file (seconds; for the QA report) */
  readonly shifts: Record<string, number> = {};
  /** banks decoded folded to mono (lean) */
  readonly folded = new Set<string>();
  ok = false; // the map and bank tables are in

  constructor(ctx: AudioContext, lean = false) { this.ctx = ctx; this.lean = lean; }

  /** The id map and the bank tables (a few KB). Resolves false when there are no sound assets at all. */
  init(): Promise<boolean> {
    if (!this.inited) {
      this.inited = (async () => {
        const map = await assets.json<Record<string, string[]>>(DIR + 'sfx-map.json');
        if (!map || typeof map !== 'object') return false;
        this.map = map;
        await Promise.all(Object.keys(BANKS).map(async b => {
          const t = await assets.json<Record<string, ClipDef>>(DIR + b + '.json');
          if (t && typeof t === 'object') this.clips.set(b, t);
        }));
        this.ok = this.clips.size > 0;
        return this.ok;
      })().catch(() => false);
    }
    return this.inited;
  }

  /** Decode banks (in order, one file at a time so the decode never spikes memory). */
  async load(banks: string[]): Promise<void> {
    if (!(await this.init())) return;
    for (const b of banks) await this.loadBank(b);
  }
  private loadBank(b: string): Promise<boolean> {
    let p = this.loading.get(b);
    if (!p) {
      p = (async () => {
        const t = this.clips.get(b); if (!t) return false;
        const spec = BANKS[b] ?? { full: 0, lean: 0 }, lean = this.lean;
        const files = new Set<string>();
        for (const c of Object.values(t)) files.add(c.file ?? b + '.mp3');
        let any = false;
        for (const f of files) {
          if (this.bufs.has(f)) { any = true; continue; }
          let buf = await assets.audio(DIR + f, this.decoder(lean ? spec.lean : spec.full));
          // the loader memoises decodes: drop its reference to the buffer, so a folded bank's stereo original can go
          assets.release(DIR + f);
          if (!buf) continue;
          if (f === b + '.mp3') this.calibrate(b, f, buf); // sprite banks carry the blip; the beds' loops don't
          if (lean && spec.fold) { buf = fold(this.ctx, buf, typeof this.ctx.createStereoPanner === 'function' ? Math.SQRT2 : 1); this.folded.add(b); }
          this.bufs.set(f, buf); any = true;
        }
        return any;
      })().catch(() => false).then(ok => { try { this.onBank?.(b, ok); } catch { /* the engine's business */ } return ok; });
      this.loading.set(b, p);
    }
    return p;
  }
  private decoder(rate: number): BaseAudioContext {
    if (!rate || rate === this.ctx.sampleRate || typeof OfflineAudioContext === 'undefined') return this.ctx;
    let d = this.decoders.get(rate);
    if (!d) { try { d = new OfflineAudioContext(2, 1, rate); } catch { d = this.ctx; } this.decoders.set(rate, d); }
    return d;
  }
  /** Move a bank's clip offsets by the shift its decoder put on the calibration blip (the tables are shared objects:
   *  a shifted copy replaces them). */
  private calibrate(b: string, f: string, buf: AudioBuffer) {
    const s = blipShift(buf);
    this.shifts[f] = +s.toFixed(5);
    if (!s) return;
    const t = this.clips.get(b); if (!t) return;
    const moved: Record<string, ClipDef> = {};
    for (const [id, c] of Object.entries(t)) {
      if ((c.file ?? b + '.mp3') !== f) { moved[id] = c; continue; }
      const m: ClipDef = { ...c, start: Math.max(0, c.start + s) };
      if (c.loopStart !== undefined) m.loopStart = c.loopStart + s;
      if (c.loopEnd !== undefined) m.loopEnd = c.loopEnd + s;
      moved[id] = m;
    }
    this.clips.set(b, moved);
  }

  private resolve(ref: string): Pick | null {
    const i = ref.indexOf('/'); if (i < 0) return null;
    const bank = ref.slice(0, i), id = ref.slice(i + 1);
    const clip = this.clips.get(bank)?.[id]; if (!clip) return null;
    const buf = this.bufs.get(clip.file ?? bank + '.mp3'); if (!buf) return null;
    return { key: '', ref, clip, buf };
  }
  /** True when at least one variant of the id is decoded. */
  has(key: string): boolean {
    const refs = this.map[key]; if (!refs) return false;
    for (const r of refs) if (this.resolve(r)) return true;
    return false;
  }
  /** Next variant of a sound id: a shuffled bag, never the same variant twice in a row. */
  pick(key: string): Pick | null {
    const refs = this.map[key]; if (!refs || !refs.length) return null;
    const n = refs.length;
    for (let tries = 0; tries < n; tries++) {
      let bag = this.bags.get(key);
      if (!bag || !bag.length) {
        bag = [...Array(n).keys()];
        for (let i = n - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [bag[i], bag[j]] = [bag[j], bag[i]]; }
        const last = this.lastPick.get(key);
        if (n > 1 && bag[n - 1] === last) [bag[0], bag[n - 1]] = [bag[n - 1], bag[0]];
        this.bags.set(key, bag);
      }
      const i = bag.pop()!;
      const p = this.resolve(refs[i]);
      if (p) { this.lastPick.set(key, i); p.key = key; return p; }
    }
    return null;
  }
  /** Seconds of audible output for a pick at a playback rate. */
  static len(p: Pick, rate = 1) { return p.clip.dur / rate; }

  /** Play a one-shot into `dest`. Returns null when the voice budget refused it. */
  start(p: Pick, dest: AudioNode, o: PlayOpts): Voice | null {
    const c = this.ctx, now = c.currentTime, when = Math.max(now, o.when ?? now);
    const pri = o.pri ?? PRI[o.cat];
    const level = (o.level ?? 1) * (o.vol ?? 1) * p.clip.gain;
    if (!this.admit(o.cat, pri, level, now)) return null;
    const rate = (o.rate ?? 1) * (1 + rnd(o.jitter ?? 0.03));
    const src = c.createBufferSource(), g = c.createGain();
    src.buffer = p.buf; src.playbackRate.value = rate;
    const vol = p.clip.gain * (o.vol ?? 1) * db(rnd(o.gainJitter ?? 1));
    const off = Math.min(Math.max(0, o.offset ?? 0), p.clip.dur - 0.01);
    const dur = Math.min(p.clip.dur - off, o.maxDur ?? Infinity);
    const out = dur / rate;
    if (o.fadeIn) { g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(vol, when + o.fadeIn); } else g.gain.value = vol;
    if (o.maxDur !== undefined && o.maxDur < p.clip.dur - off) { const fe = when + out; g.gain.setValueAtTime(vol, Math.max(when, fe - 0.12)); g.gain.linearRampToValueAtTime(0, fe); }
    src.connect(g); g.connect(dest);
    src.start(when, p.clip.start + off, dur);
    const v: Voice = { src, g, cat: o.cat, pri, level, t0: when, end: when + out, dead: false };
    src.onended = () => { v.dead = true; try { src.disconnect(); g.disconnect(); } catch { /* gone */ } };
    this.voices.push(v);
    return v;
  }

  /** A looping clip (loopStart..loopEnd), started at its loop point with a fade-in. Not counted in the budget. */
  loop(key: string, dest: AudioNode, o: { vol?: number; rate?: number; fadeIn?: number; when?: number } = {}): LoopVoice | null {
    const p = this.pick(key); if (!p || !p.clip.loop) return null;
    const c = this.ctx, now = c.currentTime, when = Math.max(now, o.when ?? now);
    const src = c.createBufferSource(), g = c.createGain();
    const ls = p.clip.loopStart ?? p.clip.start, le = p.clip.loopEnd ?? p.clip.start + p.clip.dur;
    src.buffer = p.buf; src.loop = true; src.loopStart = ls; src.loopEnd = le;
    src.playbackRate.value = o.rate ?? 1;
    const base = p.clip.gain;
    g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(base * (o.vol ?? 0), when + (o.fadeIn ?? 0.05));
    src.connect(g); g.connect(dest);
    // start somewhere inside the loop so two copies of one bed never phase against each other
    src.start(when, ls + Math.random() * Math.max(0, le - ls - 0.5));
    let stopped = false;
    return {
      src, g, clip: p.clip,
      set: (v, tc = 0.08) => { if (!stopped) g.gain.setTargetAtTime(base * v, c.currentTime, tc); },
      rate: (r, tc = 0.1) => { if (!stopped) src.playbackRate.setTargetAtTime(r, c.currentTime, tc); },
      stop: (fade = 0.3) => {
        if (stopped) return; stopped = true;
        const t = c.currentTime;
        g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, fade / 4);
        try { src.stop(t + fade + 0.05); } catch { /* already stopped */ }
        src.onended = () => { try { src.disconnect(); g.disconnect(); } catch { /* gone */ } };
      },
    };
  }

  private admit(cat: Cat, pri: number, level: number, now: number): boolean {
    this.reap(now);
    let inCat = 0;
    for (const v of this.voices) if (v.cat === cat && !v.dead) inCat++;
    if (inCat >= LIMIT[cat] && !this.steal(cat, pri, level, now)) return false;
    if (this.live() >= MAX_VOICES && !this.steal(null, pri, level, now)) return false;
    if (this.live() >= HARD_VOICES) {
      // only protected voices get this far: the lowest-priority voice it outranks or equals (oldest first) makes room
      let old: Voice | null = null;
      for (const v of this.voices) if (!v.dead && v.pri <= pri && (!old || v.pri < old.pri || (v.pri === old.pri && v.t0 < old.t0))) old = v;
      if (!old) return false;
      this.kill(old, now);
    }
    return true;
  }
  private live(): number { let n = 0; for (const v of this.voices) if (!v.dead) n++; return n; }
  // Fade out the stealable voice (priority < 2) that matters least: lowest priority, then quietest right now
  // (its level fades with age). A protected newcomer plays over the soft limit when nothing is stealable.
  private steal(cat: Cat | null, pri: number, level: number, now: number): boolean {
    let best: Voice | null = null, bestScore = Infinity, bestLvl = 0;
    for (const v of this.voices) {
      if (v.dead || v.pri >= 2 || (cat && v.cat !== cat)) continue;
      const life = Math.max(0.05, v.end - v.t0), left = Math.max(0, Math.min(1, (v.end - now) / life));
      const lvl = v.level * (0.15 + 0.85 * left), score = v.pri * 10 + lvl;
      if (score < bestScore) { bestScore = score; best = v; bestLvl = lvl; }
    }
    if (!best) return pri >= 2;
    // an equal-priority newcomer only replaces a voice that is not clearly louder than itself
    if (best.pri > pri || (best.pri === pri && bestLvl > level * 1.5)) return pri >= 2;
    this.kill(best, now);
    return true;
  }
  private kill(v: Voice, now: number) {
    v.dead = true;
    try {
      v.g.gain.cancelScheduledValues(now); v.g.gain.setValueAtTime(v.g.gain.value, now); v.g.gain.linearRampToValueAtTime(0, now + 0.015);
      v.src.stop(now + 0.02);
    } catch { /* already ended */ }
  }
  private reap(now: number) {
    const vs = this.voices;
    for (let i = vs.length - 1; i >= 0; i--) if (vs[i].dead || vs[i].end < now) { vs[i] = vs[vs.length - 1]; vs.pop(); }
  }
  /** Fade out every one-shot (scene change). */
  silence(cats?: Cat[]) {
    const now = this.ctx.currentTime;
    for (const v of this.voices) if (!v.dead && (!cats || cats.includes(v.cat))) this.kill(v, now);
    this.reap(now);
  }
  /** Live one-shot voices (for meters and tests). */
  count(): number { this.reap(this.ctx.currentTime); return this.voices.length; }
  /** Live one-shot voices per category (tests). */
  byCat(): Partial<Record<Cat, number>> { this.reap(this.ctx.currentTime); const r: Partial<Record<Cat, number>> = {}; for (const v of this.voices) r[v.cat] = (r[v.cat] ?? 0) + 1; return r; }
  /** Decoded sample memory in bytes. */
  bytes(): number { let n = 0; for (const b of this.bufs.values()) n += b.length * b.numberOfChannels * 4; return n; }
  /** Decoded banks, for the QA report. */
  loaded(): string[] { return [...this.loading.keys()].filter(b => { const t = this.clips.get(b); return !!t && Object.values(t).some(c => this.bufs.has(c.file ?? b + '.mp3')); }); }
}

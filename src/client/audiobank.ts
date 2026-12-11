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
const MAX_VOICES = 40;
const DIR = 'audio/sfx/';
// Banks and the rate they are decoded at. The audience and the beds decode at 32 kHz (noise-like, and their MP3s
// are band-limited near 16 kHz anyway): a third less memory than 48 kHz. The show bank keeps the context rate:
// its buzzers and chimes have bright harmonics that the playback resampler would alias. 0 = the context's rate.
const BANKS: Record<string, number> = { ui: 0, foley: 0, impacts: 0, carts: 0, crowd: 32000, show: 0, beds: 32000 };
export const EAGER = ['ui', 'foley', 'impacts', 'carts'];
export const LAZY = ['crowd', 'show', 'beds'];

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
  private map: Record<string, string[]> = {};
  private clips = new Map<string, Record<string, ClipDef>>();
  private bufs = new Map<string, AudioBuffer>(); // file → decoded buffer
  private loading = new Map<string, Promise<boolean>>();
  private decoders = new Map<number, BaseAudioContext>();
  private bags = new Map<string, number[]>();
  private lastPick = new Map<string, number>();
  private voices: Voice[] = [];
  private inited: Promise<boolean> | null = null;
  ok = false; // the map and bank tables are in

  constructor(ctx: AudioContext) { this.ctx = ctx; }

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
        const files = new Set<string>();
        for (const c of Object.values(t)) files.add(c.file ?? b + '.mp3');
        let any = false;
        for (const f of files) {
          if (this.bufs.has(f)) { any = true; continue; }
          const buf = await assets.audio(DIR + f, this.decoder(BANKS[b] ?? 0));
          if (buf) { this.bufs.set(f, buf); any = true; }
        }
        return any;
      })().catch(() => false);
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
    const pri = o.pri ?? (o.cat === 'world' || o.cat === 'crowd' ? 1 : o.cat === 'step' ? 0 : 2);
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
    if (this.voices.length >= MAX_VOICES && !this.steal(null, pri, level, now)) return false;
    return true;
  }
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
  /** Decoded sample memory in bytes. */
  bytes(): number { let n = 0; for (const b of this.bufs.values()) n += b.length * b.numberOfChannels * 4; return n; }
  /** Decoded banks, for the QA report. */
  loaded(): string[] { return [...this.loading.keys()].filter(b => { const t = this.clips.get(b); return !!t && Object.values(t).some(c => this.bufs.has(c.file ?? b + '.mp3')); }); }
}

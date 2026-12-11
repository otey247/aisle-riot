// Produced music: the menu theme, the match loop in stems layered by intensity, the final-minute loop, the results
// fanfare and loop, and the stingers. Delivered by the music track (notes/music-report.md); everything here is
// timing and memory policy. audio.ts keeps the generative band as the fallback whenever a cue isn't decoded.
//
// assets/audio/music/music_manifest.json describes every cue: bpm, loopStart/loopEnd (seconds on the decoded
// timeline, whole bars), stems with their enableAboveIntensity, and the stingers with hitAt (the button) and
// tailStart (where the decay starts). All stems of a cue start with one src.start(t, offset) and share loop points,
// so they stay sample-locked.
//
// Memory (decoded float32, 48 kHz stereo is 384 KB a second): stems that switch together are summed at decode time
// (match drums+bass, and the four final stems, which always play together), the menu is released during a
// match, the match stems after the final minute starts, the final after the results begin. The raw MP3 bytes stay
// in the asset loader so a cue can be decoded again without a download.
import { assets } from './assets';
import type { Mixer } from './mixer';

const DIR = 'audio/music/';
export type Cue = 'menu' | 'match' | 'final' | 'results';
export type Sting = 'show_intro' | 'round_start' | 'score' | 'big_hit' | 'knockout' | 'last_minute' | 'final_buzzer' | 'winner' | 'loser' | 'restock' | 'leader_change';
export const STINGS: Sting[] = ['show_intro', 'round_start', 'score', 'big_hit', 'knockout', 'last_minute', 'final_buzzer', 'winner', 'loser', 'restock', 'leader_change'];

interface StemDef { name: string; file: string; enableAboveIntensity: number; }
export interface TrackDef { track: string; bpm: number; loopStart: number; loopEnd: number; stems: StemDef[]; file: string | null; }
export interface StingDef { track: string; file: string; duration: number; hitAt: number; tailStart: number; }
interface Manifest { tracks: TrackDef[]; stingers: StingDef[]; }

interface Layer { buf: AudioBuffer; thr: number; name: string; }
interface Voice { src: AudioBufferSourceNode; g: GainNode; thr: number; on: boolean; since: number; }
interface Playing { cue: Cue; def: TrackDef; out: GainNode; voices: Voice[]; t0: number; start: number; lvl: number; }
interface StingPlay { name: Sting; src: AudioBufferSourceNode; g: GainNode; pri: number; start: number; hit: number; tail: number; end: number; }
export interface StingTimes { start: number; hit: number; tail: number; end: number; }

// structural stingers (3) always play and cut a reactive one short; reactive ones (1-2) are rate-limited
const PRI: Record<Sting, number> = { show_intro: 3, round_start: 3, last_minute: 3, final_buzzer: 3, winner: 3, loser: 3, knockout: 2, restock: 2, big_hit: 1, score: 1, leader_change: 1 };
const GAP: Partial<Record<Sting, number>> = { score: 30, big_hit: 14, knockout: 8, leader_change: 20, restock: 10 };
const ANY_GAP = 5; // seconds between the tail of one reactive stinger and the start of the next
const HYST = 0.06, HOLD = 8; // intensity hysteresis and the shortest time a layer stays switched
/** Cue levels on the music bus. The menu and results themes play on their own, so they sit higher than the match
 *  beds, which play under the action (tools/audio-qa.cjs measures each scene). */
export const CUE_GAIN: Record<Cue, number> = { menu: 1.78, match: 1, final: 1, results: 1.6 };

function sumInto(acc: AudioBuffer, b: AudioBuffer) {
  const n = Math.min(acc.length, b.length);
  for (let ch = 0; ch < acc.numberOfChannels; ch++) {
    const a = acc.getChannelData(ch), x = b.getChannelData(Math.min(ch, b.numberOfChannels - 1));
    for (let i = 0; i < n; i++) a[i] += x[i];
  }
}

export class Music {
  readonly ctx: AudioContext;
  private mix: Mixer;
  private man: Manifest | null = null;
  private manP: Promise<boolean> | null = null;
  private cues = new Map<Cue, Layer[]>();
  private pending = new Map<Cue, Promise<boolean>>();
  private gen = new Map<Cue, number>();
  private stings = new Map<Sting, { def: StingDef; buf: AudioBuffer }>();
  private stingP: Promise<void> | null = null;
  cur: Playing | null = null;
  private st: StingPlay | null = null;
  private stingLast = new Map<Sting, number>();
  private lastReactiveEnd = -99;
  intensity = 0;

  constructor(ctx: AudioContext, mix: Mixer) { this.ctx = ctx; this.mix = mix; }

  /** true once it is known that the build ships without produced music (the band plays at once) */
  missing = false;
  /** The manifest; false when the game ships without produced music. */
  init(): Promise<boolean> {
    if (!this.manP) this.manP = assets.json<Manifest>(DIR + 'music_manifest.json').then(m => {
      if (!m || !Array.isArray(m.tracks)) { this.missing = true; return false; }
      this.man = m; return true;
    }).catch(() => { this.missing = true; return false; });
    return this.manP;
  }
  def(cue: Cue): TrackDef | null { return this.man?.tracks.find(t => t.track === 'music_' + cue) ?? null; }
  stingDef(name: Sting): StingDef | null { return this.stings.get(name)?.def ?? this.man?.stingers.find(s => s.track === 'stinger_' + name) ?? null; }
  ready(cue: Cue): boolean { return this.cues.has(cue); }
  loading(cue: Cue): boolean { return this.pending.has(cue); }
  hasSting(name: Sting): boolean { return this.stings.has(name); }

  private async decode(path: string): Promise<AudioBuffer | null> {
    const raw = await assets.buffer(path); // keeps the raw bytes cached, so a released cue can decode again offline
    if (!raw) return null;
    try { return await this.ctx.decodeAudioData(raw); } catch { return null; }
  }

  /** Decode a cue (stems with the same threshold are summed into one buffer as they arrive). */
  prepare(cue: Cue): Promise<boolean> {
    if (this.cues.has(cue)) return Promise.resolve(true);
    let p = this.pending.get(cue);
    if (!p) {
      const g = this.gen.get(cue) ?? 0;
      p = (async () => {
        if (!(await this.init())) return false;
        const def = this.def(cue); if (!def) return false;
        const groups = new Map<number, string[]>();
        // the final minute always plays at full intensity: one summed layer
        if (def.stems.length) for (const s of def.stems) { const thr = cue === 'final' ? 0 : s.enableAboveIntensity; if (!groups.has(thr)) groups.set(thr, []); groups.get(thr)!.push(s.file); }
        else if (def.file) groups.set(0, [def.file]);
        const layers: Layer[] = [];
        for (const [thr, files] of [...groups].sort((a, b) => a[0] - b[0])) {
          let acc: AudioBuffer | null = null;
          for (const f of files) {
            const b = await this.decode(DIR + f);
            if ((this.gen.get(cue) ?? 0) !== g) return false; // released while decoding
            if (!b) continue;
            if (!acc) acc = b; else sumInto(acc, b);
          }
          if (acc) layers.push({ buf: acc, thr, name: files.join('+') });
        }
        if (!layers.length || layers[0].thr > 0) return false;
        this.cues.set(cue, layers);
        return true;
      })().catch(() => false).finally(() => this.pending.delete(cue));
      this.pending.set(cue, p);
    }
    return p;
  }
  /** Drop a cue's decoded audio (not while it plays). */
  release(cue: Cue) {
    if (this.cur?.cue === cue) return;
    this.gen.set(cue, (this.gen.get(cue) ?? 0) + 1);
    this.cues.delete(cue); this.pending.delete(cue);
  }
  /** Decode every stinger (about 21 MB). */
  loadStingers(): Promise<void> {
    if (!this.stingP) this.stingP = (async () => {
      if (!(await this.init()) || !this.man) return;
      for (const name of STINGS) {
        const def = this.man.stingers.find(s => s.track === 'stinger_' + name); if (!def) continue;
        const buf = await this.decode(DIR + def.file);
        if (buf) this.stings.set(name, { def, buf });
      }
    })().catch(() => { /* stingers stay synthesized */ });
    return this.stingP;
  }

  // ---------- beds ----------
  /** Start a cue at `when`, `offset` seconds into its timeline, fading the current one out. */
  play(cue: Cue, when: number, offset = 0, fadeIn = 0.04, fadeOut = 0.9): boolean {
    const layers = this.cues.get(cue), def = this.def(cue);
    if (!layers || !def) return false;
    const c = this.ctx;
    when = Math.max(c.currentTime + 0.01, when);
    this.stop(fadeOut, when);
    const out = c.createGain(), lvl = CUE_GAIN[cue]; out.connect(this.mix.music);
    out.gain.setValueAtTime(0, c.currentTime);
    out.gain.setValueAtTime(fadeIn > 0 ? 0 : lvl, when);
    if (fadeIn > 0) out.gain.linearRampToValueAtTime(lvl, when + fadeIn);
    const voices: Voice[] = [];
    for (const L of layers) {
      const src = c.createBufferSource(), g = c.createGain();
      src.buffer = L.buf; src.loop = true; src.loopStart = def.loopStart; src.loopEnd = def.loopEnd;
      const on = L.thr <= 0 || this.intensity > L.thr;
      g.gain.value = on ? 1 : 0;
      src.connect(g); g.connect(out);
      src.start(when, Math.max(0, offset));
      voices.push({ src, g, thr: L.thr, on, since: c.currentTime });
    }
    this.cur = { cue, def, out, voices, t0: when - offset, start: when, lvl };
    return true;
  }
  /** Fade the current cue out from `at` (default now) over `fade` seconds and let it go. */
  stop(fade = 0.6, at?: number) {
    const p = this.cur; if (!p) return;
    this.cur = null;
    const c = this.ctx, t = Math.max(c.currentTime, at ?? c.currentTime);
    p.out.gain.cancelScheduledValues(t);
    if (t <= c.currentTime + 0.005) p.out.gain.setValueAtTime(p.out.gain.value, t);
    if (fade > 0.02) p.out.gain.setTargetAtTime(0, t, fade / 4); else p.out.gain.setValueAtTime(0, t);
    for (const v of p.voices) { try { v.src.stop(t + fade + 0.1); } catch { /* stopped */ } v.src.onended = () => { try { v.src.disconnect(); v.g.disconnect(); } catch { /* gone */ } }; }
    setTimeout(() => { try { p.out.disconnect(); } catch { /* gone */ } }, (t - c.currentTime + fade + 0.3) * 1000);
  }
  /** Next bar line of the current cue at or after `t`. */
  barAfter(t: number): number {
    const p = this.cur; if (!p) return t;
    const L = 240 / p.def.bpm;
    return p.t0 + Math.ceil((t - p.t0) / L - 1e-6) * L;
  }
  /** Intensity 0..1 switches the stems on their thresholds, at the next bar line, with slow fades. */
  setIntensity(x: number) {
    this.intensity = x;
    const p = this.cur, c = this.ctx;
    if (!p || c.currentTime < p.start) return;
    const now = c.currentTime;
    for (const v of p.voices) {
      if (v.thr <= 0) continue;
      const want = v.on ? x > v.thr - HYST : x > v.thr;
      if (want === v.on || now - v.since < HOLD) continue;
      v.on = want; v.since = now;
      const t = this.barAfter(now + 0.05);
      v.g.gain.cancelScheduledValues(t); v.g.gain.setTargetAtTime(want ? 1 : 0, t, want ? 0.45 : 0.9);
    }
  }
  /** Which stem layers are up (for tests and the debug overlay). */
  layers(): string { return this.cur ? this.cur.voices.map(v => (v.on ? 1 : 0)).join('') : ''; }

  // ---------- stingers ----------
  /**
   * Play a stinger at `when` (or `offset` seconds into it). The music bed ducks ~6 dB from its start to its tail.
   * One at a time: a structural stinger cuts a reactive one short; reactive ones respect their gaps.
   */
  stinger(name: Sting, when?: number, offset = 0): StingTimes | null {
    const s = this.stings.get(name); if (!s) return null;
    const c = this.ctx, now = c.currentTime;
    const t = Math.max(now + 0.01, when ?? now);
    const pri = PRI[name];
    if (pri < 3) {
      if (t - (this.stingLast.get(name) ?? -99) < (GAP[name] ?? 6)) return null;
      if (t - this.lastReactiveEnd < ANY_GAP) return null;
    }
    if (this.st && t < this.st.tail) {
      if (pri <= this.st.pri && pri < 3) return null;
      this.cutSting(t, 0.08);
    }
    const src = c.createBufferSource(), g = c.createGain();
    src.buffer = s.buf; src.connect(g); g.connect(this.mix.sting);
    offset = Math.max(0, Math.min(offset, s.def.duration - 0.05));
    src.start(t, offset);
    const start = t - offset, hit = start + s.def.hitAt, tail = start + s.def.tailStart, end = start + s.def.duration;
    src.onended = () => { try { src.disconnect(); g.disconnect(); } catch { /* gone */ } };
    this.st = { name, src, g, pri, start, hit, tail, end };
    this.stingLast.set(name, t);
    if (pri < 3) this.lastReactiveEnd = tail;
    this.mix.stingerDuck(t, tail);
    return { start, hit, tail, end };
  }
  /** Stop whatever stinger is playing or scheduled. */
  cutSting(at?: number, fade = 0.1) {
    const s = this.st; if (!s) return;
    this.st = null;
    const t = Math.max(this.ctx.currentTime, at ?? 0);
    try { s.g.gain.cancelScheduledValues(t); s.g.gain.setTargetAtTime(0, t, fade / 3); s.src.stop(t + fade + 0.05); } catch { /* ended */ }
    this.mix.stingerDuck(t, t + 0.01);
  }
  /** Seconds until the playing stinger reaches its tail (0 = free). */
  stingBusy(): number { return this.st ? Math.max(0, this.st.tail - this.ctx.currentTime) : 0; }
  stingName(): Sting | null { return this.st && this.st.end > this.ctx.currentTime ? this.st.name : null; }

  // ---------- transitions (music_manifest.json "transitions") ----------
  /** round_start so its hit lands on the horn at `hornT`, then the cue from its loop start on that hit. */
  roundStart(cue: Cue, hornT: number): boolean {
    const def = this.def(cue); if (!def || !this.cues.has(cue)) return false;
    const sd = this.stingDef('round_start');
    if (sd && this.hasSting('round_start')) {
      const now = this.ctx.currentTime, st = hornT - sd.hitAt;
      this.stinger('round_start', Math.max(now, st), Math.max(0, now - st));
    }
    // the downbeat of the loop lands on the hit (both 128 bpm); the pre-roll bar is skipped
    return this.play(cue, hornT, def.loopStart, 0.02, 0.3);
  }
  /** The last-minute switch: stinger, the match bed out under its pickup, the final loop on its hit. */
  toFinal(): boolean {
    const fin = this.def('final'); if (!fin || !this.cues.has('final')) return false;
    const c = this.ctx, now = c.currentTime;
    const sd = this.stingDef('last_minute');
    if (sd && this.hasSting('last_minute')) {
      const T = now + 0.05;
      this.stinger('last_minute', T);
      const p = this.cur;
      if (p) { // ramp the match out between T + hitAt - 0.25 and the hit
        this.cur = null;
        p.out.gain.cancelScheduledValues(now); p.out.gain.setValueAtTime(p.lvl, T + sd.hitAt - 0.25); p.out.gain.linearRampToValueAtTime(0, T + sd.hitAt);
        for (const v of p.voices) { try { v.src.stop(T + sd.hitAt + 0.1); } catch { /* stopped */ } v.src.onended = () => { try { v.src.disconnect(); v.g.disconnect(); } catch { /* gone */ } }; }
        setTimeout(() => { try { p.out.disconnect(); } catch { /* gone */ } }, (T + sd.hitAt - now + 0.5) * 1000);
      }
      return this.play('final', T + sd.hitAt, fin.loopStart, 0.01, 0.05);
    }
    // no stinger: the final's own lead-in bar from the next bar line of the match, 80 ms crossfade
    const at = this.cur ? this.barAfter(now + 0.1) : now + 0.05;
    return this.play('final', at, 0, 0.08, 0.08);
  }

  /** Decoded music memory in bytes. */
  bytes(): number {
    let n = 0;
    for (const ls of this.cues.values()) for (const l of ls) n += l.buf.length * l.buf.numberOfChannels * 4;
    for (const s of this.stings.values()) n += s.buf.length * s.buf.numberOfChannels * 4;
    return n;
  }
  decoded(): string[] { return [...this.cues.keys()]; }
}

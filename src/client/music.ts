// Produced music: the menu theme, the match bed in stems layered by intensity (two beds, A and B, alternating one
// 48-bar pass at a time), the final-minute loop, the results fanfare and loop, and the stingers. Delivered by the
// music track; everything here is timing and memory policy. audio.ts keeps the generative band as the fallback
// whenever a cue isn't decoded.
//
// assets/audio/music/music_manifest.json describes every cue: bpm, loopStart/loopEnd (seconds on the decoded
// timeline, whole bars), stems with their enableAboveIntensity, and the stingers with hitAt (the button) and
// tailStart (where the decay starts). All stems of a cue start with one src.start(t, offset) and share loop points,
// so they stay sample-locked.
//
// The match bed: bed A (music_match) and bed B (music_matchb) share tempo, key, length and loop points. A match plays
// passes of one loop each, A B A B ..., each with its own layer plan (PLANS), and the reactive stingers have bed-B
// versions (*_b) that play during B's passes. A pass hands over to the next on the downbeat where it would loop: the
// next bed starts 30 ms early on its own pre-roll while the playing one fades out over the same 30 ms (tick(), on
// the engine's 25 ms clock); until the next bed is decoded, the playing bed just loops on. The final minute is asked
// for ahead (finalAsked: 90 s ahead in a Toy Run, 150 s in Last Shopper Standing), with when it is due (kept current
// by the game: a pause holds the sim, not the audio clock, so it moves the final minute later): every switch due at
// least FINAL_LEAD before then still happens (150 s ahead can hold two) and the final decodes after the last of them,
// when the bed it left has gone (two beds and the final are never decoded at once; while play is stopped, paused or in
// a hidden tab that sends no frames, it waits on, as the due time is still moving with the clock); then the playing bed
// loops on into the final minute. Play that stops after the final has decoded can move the final minute so far that a
// switch is due FINAL_LEAD before it again: then the final is let go and held again (revokeFinal), and the switch
// happens. So both modes alternate to the final minute (the bed loops on for at most FINAL_LEAD, unless play stops
// with too little of the final countdown left for another switch).
//
// Memory (decoded float32, 48 kHz stereo is 384 KB a second): what always plays together ships pre-summed (each match
// bed's drums and bass are one base stem, and the final minute is one pre-mixed file), so at full memory every layer
// is one decode and nothing is summed (stems a manifest gives the same threshold are still summed as they arrive);
// the menu is released during a match,
// the bed not playing as soon as the final minute is asked for, the match bed after the final minute starts, the
// final after the results begin. Only the two stingers that open a match decode on the title; the rest decode when a
// match starts, the bed-B versions with bed B.
// full: cues decode at the context's rate and the raw MP3 bytes stay in the asset loader, so a released cue decodes
//   again without a download. So a match keeps one bed decoded (106 MB at 48 kHz): the next one decodes PRE_DECODE
//   before its switch and the bed it takes over from goes after it.
// lean (low quality, touch devices, 4 GB or less; see audio.ts): cues and stingers decode at 32 kHz (the MP3s stop
//   near 16 kHz), the three stems of each match bed are folded into one mono layer (no intensity layering) as they
//   arrive, so beds A and B together take the memory one stereo bed took (the beds' side signal is 9.5 dB under the
//   mid, L/R correlation 0.8), and the raw bytes are let go (a cue decoded again comes from the HTTP cache). Bed B
//   decodes 10 s into the first pass, and both beds stay.
import { assets } from './assets';
import type { Mixer } from './mixer';

const DIR = 'audio/music/';
const LEAN_RATE = 32000;
export type Cue = 'menu' | 'match' | 'final' | 'results';
/** what decodes and plays: the cues, and match bed B ('match' plays bed A and bed B on alternate passes) */
export type Bed = Cue | 'matchb';
export type Sting = 'show_intro' | 'round_start' | 'score' | 'big_hit' | 'knockout' | 'last_minute' | 'final_buzzer' | 'winner' | 'loser' | 'restock' | 'leader_change';
export const STINGS: Sting[] = ['show_intro', 'round_start', 'score', 'big_hit', 'knockout', 'last_minute', 'final_buzzer', 'winner', 'loser', 'restock', 'leader_change'];
/** the stingers a match opens with: decoded on the title so the first one is ready on the first frame */
export const STINGS_EARLY: Sting[] = ['show_intro', 'round_start'];
/** reactive stingers with a bed-B version (stinger_<name>_b), played while bed B is up */
export const STINGS_B: Sting[] = ['score', 'big_hit', 'knockout', 'leader_change', 'restock'];

/**
 * The match bed's layer plans. One pass is one loop of a bed (48 bars, 90 s); bed A and bed B alternate, and each
 * bed's passes take its plans in turn, so no two passes in a row are arranged alike: `bias` moves the harmony and lead
 * thresholds (negative: that layer comes in at a lower intensity), `rest` lists bars of the pass where a layer (by its
 * threshold) sits out whatever the intensity. Both beds run drive 0-7, hook 8-15, climb (A) / scramble (B) 16-23,
 * hook 2 (A) / shout (B) 24-31, breakdown 32-39, drive 40-47. The game's theme opens bed A's hook (8-11) and hook 2
 * (24-27); bed B's hook (8-15) is its own tune, and its shout states the theme (24-27) before hook B answers (28-31),
 * so every pass's lead layer carries the theme (heard once the intensity brings the lead in: threshold 0.45, less the
 * plan's bias). A 10-minute Toy Run plays six passes before its final minute, three on each bed; a 5-minute one A, B
 * and 60 s of A. Lean memory plays one summed layer (the lead included), so only the beds and stingers alternate there.
 */
export interface Rest { thr: number; from: number; to: number; }
export interface PassPlan { bias: number; rest: Rest[]; }
export const PLANS: Record<'match' | 'matchb', PassPlan[]> = {
  match: [
    { bias: 0, rest: [] },
    { bias: -0.05, rest: [{ thr: 0.45, from: 0, to: 16 }] }, // the horns sit out until the climb
    { bias: -0.1, rest: [{ thr: 0.45, from: 32, to: 40 }] }, // the band up sooner, the breakdown without the horns
  ],
  matchb: [
    { bias: 0, rest: [] },
    { bias: -0.05, rest: [{ thr: 0.12, from: 32, to: 40 }] }, // the breakdown down to sax, drums and bass
    { bias: -0.1, rest: [{ thr: 0.45, from: 16, to: 24 }] }, // the scramble on the rhythm section and stabs
  ],
};
const SWITCH_AHEAD = 1.0; // seconds before a pass boundary that the next pass is scheduled
const XF = 0.03; // the pass crossfade, ending on the downbeat
// a switch this close to its crossfade (or in it) is let run when the bed stops or goes to the final: the audio thread
// renders ahead of currentTime by up to an output buffer, so calling it off then could cut into a fade already playing
const XF_GUARD = 0.05;
const B_AFTER = 10; // lean: seconds into the first pass that bed B starts decoding (both beds then stay decoded)
// full: seconds before a switch that the bed taking over starts decoding (the other goes after it). A bed (three
// stems, 92 s each) decodes in 0.43-0.59 s on a desktop, the same with a 4x CPU throttle (decoding is off the main
// thread, and nothing is summed): tools/music-decode-bench.cjs. On a machine loaded with four games recording at once
// (tools/music-passes.cjs), 34 switches decoded in 0.6-3.7 s and one took 8.4-8.7 s. A late decode only lets the bed
// loop on once.
const PRE_DECODE = 12;
const FINAL_LEAD = 25; // the final's decode starts at least this long before the final minute is due
const LAST_SWITCH = 45; // asked for without a due time: a switch due this soon after the ask still happens
const REVOKE_AHEAD = PRE_DECODE; // a let-go final is taken back for a switch at least this far ahead (revokeFinal)

interface StemDef { name: string; file: string; enableAboveIntensity: number; }
export interface TrackDef { track: string; bpm: number; loopStart: number; loopEnd: number; stems: StemDef[]; file: string | null; }
export interface StingDef { track: string; file: string; duration: number; hitAt: number; tailStart: number; }
interface Manifest { tracks: TrackDef[]; stingers: StingDef[]; }

interface Layer { buf: AudioBuffer; thr: number; name: string; }
interface Voice { src: AudioBufferSourceNode; g: GainNode; thr: number; on: boolean; since: number; rest: boolean; }
/** a cue playing; for the match bed, one pass: `bed` is which bed, `pass` counts passes from the match's first,
 *  `passT0` is the downbeat of the pass's first bar on the audio clock, `plan` its layer plan */
interface Playing { cue: Cue; bed: Bed; def: TrackDef; out: GainNode; voices: Voice[]; t0: number; start: number; lvl: number; pass: number; passT0: number; plan: PassPlan | null; }
interface StingPlay { name: Sting; file: string; src: AudioBufferSourceNode; g: GainNode; pri: number; start: number; hit: number; tail: number; end: number; }
export interface StingTimes { start: number; hit: number; tail: number; end: number; }
/** a pass boundary (a switch, or the bed looping on), for tests and the debug overlay */
export interface PassLog { pass: number; bed: Bed; at: number; }

// structural stingers (3) always play and cut a reactive one short; reactive ones (1-2) are rate-limited
const PRI: Record<Sting, number> = { show_intro: 3, round_start: 3, last_minute: 3, final_buzzer: 3, winner: 3, loser: 3, knockout: 2, restock: 2, big_hit: 1, score: 1, leader_change: 1 };
const GAP: Partial<Record<Sting, number>> = { score: 30, big_hit: 14, knockout: 8, leader_change: 20, restock: 10 };
const ANY_GAP = 5; // seconds between the tail of one reactive stinger and the start of the next
const HYST = 0.06, HOLD = 8; // intensity hysteresis and the shortest time a layer stays switched
/** Cue levels on the music bus. The menu and results themes play on their own, so they sit higher than the match
 *  beds, which play under the action (tools/audio-qa.cjs measures each scene). The match beds carry their brass
 *  further forward than the first score did, so the layers a match spends most of its time on (drums and bass, or
 *  with the harmony) sit lower in the -19 LUFS file; 1.12 (+1 dB) puts them back where the bed was measured. */
export const CUE_GAIN: Record<Cue, number> = { menu: 1.78, match: 1.12, final: 1, results: 1.6 };
// Lean summed match stems: all three play all the time (-19.0 LUFS as files) where the layered bed spends most of a
// match on drums and bass or with the harmony. LEAN_MATCH_TRIM puts the lean bed at the layered bed's time-weighted
// level over a match (the mean of its 3 s loudness from the first pass to the final minute: -20.1 LUFS on the bed bus
// in a 10-minute Toy Run, tools/music-passes.cjs; the lean bed at 0.63 measured -22.4).
const LEAN_MATCH_TRIM = 0.83;

// Lean match beds fold to mono as their stems arrive: 0.5 x (L + R), +0.46 dB for the side signal's power (measured
// on both beds' summed stems: -9.5 and -9.3 dB under the mid).
const MONO_FOLD = 0.527;
// Summing or folding a stem is a loop over every sample (a 92 s stereo stem at 48 kHz is 8.9 M adds: 8-14 ms on a
// desktop, 40 ms with a 4x CPU throttle), and beds decode during play. So the loops run in slices of SLICE_MS on the
// main thread, each slice its own task (a MessageChannel message: no timer clamping, and not throttled in a background
// tab the way timers are), and a frame never waits on more than one slice. The clock is read every BLOCK samples,
// small enough that a block stays well under a millisecond even before the loop is optimised.
const SLICE_MS = 2, BLOCK = 4096;
let chan: MessageChannel | null = null;
const waiting: (() => void)[] = [];
function nextTask(): Promise<void> {
  return new Promise(res => {
    if (typeof MessageChannel === 'undefined') { setTimeout(res, 0); return; }
    if (!chan) { chan = new MessageChannel(); chan.port1.onmessage = () => { const f = waiting.shift(); if (f) f(); }; }
    waiting.push(res); chan.port2.postMessage(0);
  });
}
/** acc += b (channel by channel; a mono b adds to both sides), or with `fold`, acc (mono) += MONO_FOLD x (L + R) of b.
 *  False when `alive` turns false between slices (the cue was released while it was being mixed). */
async function mixInto(acc: AudioBuffer, b: AudioBuffer, fold: boolean, alive: () => boolean): Promise<boolean> {
  const n = Math.min(acc.length, b.length), now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const a0 = acc.getChannelData(0), a1 = !fold && acc.numberOfChannels > 1 ? acc.getChannelData(1) : null;
  const l = b.getChannelData(0), r = b.getChannelData(Math.min(1, b.numberOfChannels - 1));
  let i = 0;
  while (i < n) {
    const t0 = now();
    do {
      const e = Math.min(n, i + BLOCK);
      if (fold) for (let k = i; k < e; k++) a0[k] += MONO_FOLD * (l[k] + r[k]);
      else { for (let k = i; k < e; k++) a0[k] += l[k]; if (a1) for (let k = i; k < e; k++) a1[k] += r[k]; }
      i = e;
    } while (i < n && now() - t0 < SLICE_MS);
    if (i < n) { await nextTask(); if (!alive()) return false; }
  }
  return true;
}
const isMatchBed = (b: Bed) => b === 'match' || b === 'matchb';

export class Music {
  readonly ctx: AudioContext;
  private mix: Mixer;
  /** every bed's output goes through here to the mixer's music input (one place to listen to the beds alone) */
  readonly bedBus: GainNode;
  /** the low-memory policy (see the header); read when a cue decodes */
  lean: boolean;
  private man: Manifest | null = null;
  private manP: Promise<boolean> | null = null;
  private cues = new Map<Bed, Layer[]>();
  private trims = new Map<Bed, number>(); // per decoded bed: LEAN_MATCH_TRIM when its stems were summed lean
  private pending = new Map<Bed, Promise<boolean>>();
  private gen = new Map<Bed, number>();
  private stings = new Map<string, { def: StingDef; buf: AudioBuffer }>();
  private stingP = new Map<string, Promise<void>>();
  private stingGen = 0; // bumped when the bed-B stingers go, so a decode in flight does not bring one back
  private dec: BaseAudioContext | null = null;
  cur: Playing | null = null;
  /** the next pass of the match bed, scheduled to take over on cur's loop end */
  private nxt: Playing | null = null;
  /** the final minute has been asked for in this match: after the last switch (finalWait) the match bed stays on the
   *  bed it is on and the other one goes (a match short enough to ask for it on its first frame never decodes bed B) */
  private finalAsked = false;
  /** when the final minute is due on the audio clock (from the ask's dueIn, kept current by finalDueIn; Infinity when
   *  not given) */
  private finalDue = Infinity;
  /** the game is paused, or the tab hidden (no frames): the final minute's due time is moving later with the audio
   *  clock, so a held final is not let go on it until play resumes (finalDueIn, holdDue, holdsOn) */
  private dueHeld = false;
  /** while dueHeld: seconds from now to the final minute when play stopped (the sim stands still, so it stays that far
   *  off: dueAt()) */
  private dueLeft = Infinity;
  /** the final's decode, held until the last switch is done (see the header) */
  private finalWait: { promise: Promise<boolean>; resolve: (v: boolean | Promise<boolean>) => void } | null = null;
  private askedFor = -1; // the pass that last asked for the other bed (a failed decode is retried once a pass, not every tick)
  private planN: Record<'match' | 'matchb', number> = { match: 0, matchb: 0 };
  /** the match's pass boundaries (restarted when a match bed starts from its first pass) */
  passLog: PassLog[] = [];
  private st: StingPlay | null = null;
  private stingLast = new Map<Sting, number>();
  private lastReactiveEnd = -99;
  intensity = 0;

  constructor(ctx: AudioContext, mix: Mixer, lean = false) {
    this.ctx = ctx; this.mix = mix; this.lean = lean;
    this.bedBus = ctx.createGain(); this.bedBus.connect(mix.music);
  }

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
  def(cue: Bed): TrackDef | null { return this.man?.tracks.find(t => t.track === 'music_' + cue) ?? null; }
  stingDef(name: Sting): StingDef | null { return this.stings.get(name)?.def ?? this.man?.stingers.find(s => s.track === 'stinger_' + name) ?? null; }
  ready(cue: Bed): boolean { return this.cues.has(cue); }
  loading(cue: Bed): boolean { return this.pending.has(cue); }
  hasSting(name: Sting): boolean { return this.stings.has(name); }

  private async decode(path: string): Promise<AudioBuffer | null> {
    if (this.lean) {
      // decoded at 32 kHz; the loader's memoised copy and the raw bytes go at once (a release must free the memory)
      if (!this.dec) { try { this.dec = typeof OfflineAudioContext !== 'undefined' && this.ctx.sampleRate !== LEAN_RATE ? new OfflineAudioContext(2, 1, LEAN_RATE) : this.ctx; } catch { this.dec = this.ctx; } }
      const buf = await assets.audio(path, this.dec);
      assets.release(path);
      return buf;
    }
    const raw = await assets.buffer(path); // keeps the raw bytes cached, so a released cue can decode again offline
    if (!raw) return null;
    try { return await this.ctx.decodeAudioData(raw); } catch { return null; }
  }

  /** A match is starting (audio.ts, on entering one, after the last bed was stopped): its bed opens on its base layers
   *  (not on the last match's final-minute intensity), on bed A. Full memory lets bed B go until its first switch. */
  newMatch() {
    void this.releaseFinal(false); this.intensity = 0; this.finalAsked = false; this.finalDue = Infinity; this.dueHeld = false; this.dueLeft = Infinity; this.askedFor = -1;
    if (!this.lean && !this.cur) this.drop('matchb');
  }
  /** Decode a cue or bed (stems with the same threshold are summed into one buffer as they arrive). The first ask for
   *  'final' in a match says the final minute is coming, `dueIn` seconds from now (see the header). */
  prepare(cue: Bed, dueIn?: number): Promise<boolean> {
    if (cue === 'final') {
      if (this.finalWait) return this.releaseFinal(true); // asked again: the final minute is here, decode it now
      if (!this.finalAsked) { // the last minute is coming
        this.finalAsked = true; this.dueHeld = false; this.dueLeft = Infinity; this.finalDue = dueIn !== undefined && Number.isFinite(dueIn) ? this.ctx.currentTime + dueIn : Infinity;
        const w = this.holdFinal(); if (w) return w;
      }
    }
    if (this.cues.has(cue)) return Promise.resolve(true);
    let p = this.pending.get(cue);
    if (!p) {
      const g = this.gen.get(cue) ?? 0;
      p = (async () => {
        if (!(await this.init())) return false;
        const def = this.def(cue); if (!def) return false;
        const groups = new Map<number, string[]>();
        // the final minute always plays at full intensity, and lean mode keeps one layer per cue: one summed layer
        const lean = this.lean, one = cue === 'final' || lean, mono = lean && isMatchBed(cue) && def.stems.length > 1;
        if (def.stems.length) for (const s of def.stems) { const thr = one ? 0 : s.enableAboveIntensity; if (!groups.has(thr)) groups.set(thr, []); groups.get(thr)!.push(s.file); }
        else if (def.file) groups.set(0, [def.file]);
        const layers: Layer[] = [], alive = () => (this.gen.get(cue) ?? 0) === g;
        for (const [thr, files] of [...groups].sort((a, b) => a[0] - b[0])) {
          let acc: AudioBuffer | null = null;
          for (const f of files) {
            const b = await this.decode(DIR + f);
            if (!alive()) return false; // released while decoding
            if (!b) continue;
            if (mono) { if (!acc) acc = this.ctx.createBuffer(1, b.length, b.sampleRate); if (!(await mixInto(acc, b, true, alive))) return false; } // the stereo stem goes
            else if (!acc) acc = b; else if (!(await mixInto(acc, b, false, alive))) return false;
          }
          if (acc) layers.push({ buf: acc, thr, name: files.join('+') });
        }
        if (!layers.length || layers[0].thr > 0) return false;
        this.cues.set(cue, layers); this.trims.set(cue, lean && isMatchBed(cue) && def.stems.length > 1 ? LEAN_MATCH_TRIM : 1);
        return true;
      })().catch(() => false).finally(() => { if (this.pending.get(cue) === p) this.pending.delete(cue); }); // not a newer decode's entry
      this.pending.set(cue, p);
    }
    return p;
  }
  /** The final minute was just asked for: when the playing pass hands over to the other bed early enough that the
   *  final can still decode FINAL_LEAD before it is due (or, with no due time, within LAST_SWITCH), the final's decode
   *  waits for that switch (promote, which holds it on through any further switch due that early) and the passes
   *  alternate to the end. */
  private holdFinal(): Promise<boolean> | null {
    const p = this.cur;
    if (!p || p.cue !== 'match' || this.missing || this.cues.has('final') || this.pending.has('final')) return null;
    if (!this.handsOverBy(p, Number.isFinite(this.finalDue) ? this.finalDue - FINAL_LEAD : this.ctx.currentTime + LAST_SWITCH)) return null;
    let resolve!: (v: boolean | Promise<boolean>) => void;
    const promise = new Promise<boolean>(r => { resolve = r; });
    this.finalWait = { promise, resolve };
    return promise;
  }
  /** Whether the pass `p` hands over to the other bed (at its loop end) by `last`. */
  private handsOverBy(p: Playing, last: number): boolean {
    return p.passT0 + p.def.loopEnd - p.def.loopStart <= last && !!this.def(p.bed === 'match' ? 'matchb' : 'match');
  }
  /** Whether a held final waits on through the pass `p`: it hands over FINAL_LEAD or more before the final minute is
   *  due (an ask 150 s ahead can hold two switches), or play has stopped (the due time is still moving later; tick()
   *  decides again when play resumes). Never without a due time. */
  private holdsOn(p: Playing): boolean {
    return Number.isFinite(this.finalDue) && (this.dueHeld || this.handsOverBy(p, this.dueAt() - FINAL_LEAD));
  }
  /** When the final minute is due on the audio clock: while play has stopped it moves later with the clock. */
  private dueAt(): number { return this.dueHeld ? this.ctx.currentTime + this.dueLeft : this.finalDue; }
  /** The final minute, asked for with a due time, is now due `dueIn` seconds from now; `paused`: the game is paused
   *  (audio.ts, every frame until it starts: a pause holds the sim, not the audio clock, so the final minute moves
   *  later while the passes go on). */
  finalDueIn(dueIn: number, paused = false) {
    if (this.finalAsked && Number.isFinite(this.finalDue) && Number.isFinite(dueIn)) { this.finalDue = this.ctx.currentTime + dueIn; this.dueHeld = paused; this.dueLeft = dueIn; }
  }
  /** Play has stopped where no frame may follow to say so (audio.ts, Engine.hold: a hidden tab pauses the match and has
   *  no frames, so finalDueIn is not called until it is back): hold the final minute's due time from now on, as a pause
   *  does. The next frame's finalDueIn takes over (and lets it go once play resumes). */
  holdDue() {
    if (this.finalAsked && Number.isFinite(this.finalDue) && !this.dueHeld) { this.dueLeft = Math.max(0, this.finalDue - this.ctx.currentTime); this.dueHeld = true; }
  }
  /** The final was let go (decoded, or decoding) and the playing bed was to loop on into the final minute, but play
   *  stopped and the final minute has moved so far that this pass's switch is again due FINAL_LEAD before it: take the
   *  decision back. The final goes first and the hold is set again, so the other bed decodes for the switch and the
   *  final after it, as before (two beds and the final are never decoded at once). */
  private revokeFinal() {
    this.drop('final');
    let resolve!: (v: boolean | Promise<boolean>) => void;
    const promise = new Promise<boolean>(r => { resolve = r; });
    this.finalWait = { promise, resolve };
    this.askedFor = -1;
  }
  /** End the hold: decode the final now (the bed not playing goes first, unless a switch is under way), or not at all
   *  (a new match, or no match bed). */
  private releaseFinal(decode: boolean): Promise<boolean> {
    const w = this.finalWait; if (!w) return Promise.resolve(false);
    this.finalWait = null;
    if (!decode) { w.resolve(false); return w.promise; }
    const p = this.cur;
    if (p && p.cue === 'match' && !this.nxt) this.drop(p.bed === 'match' ? 'matchb' : 'match');
    const d = this.prepare('final'); w.resolve(d); return d;
  }
  /** Drop a cue's decoded audio (not while it plays). 'match' drops both beds. */
  release(cue: Cue) {
    if (this.cur?.cue === cue) return;
    for (const b of cue === 'match' ? ['match', 'matchb'] as Bed[] : [cue]) this.drop(b);
  }
  private drop(b: Bed) {
    this.gen.set(b, (this.gen.get(b) ?? 0) + 1);
    this.cues.delete(b); this.pending.delete(b);
  }
  /** Decode stingers, one at a time in the order given (all eleven: 16 MB at 48 kHz, 11 MB lean). */
  async loadStingers(names: (Sting | `${Sting}_b`)[] = STINGS): Promise<void> {
    for (const name of names) {
      let p = this.stingP.get(name);
      if (!p) {
        const g = this.stingGen;
        p = (async () => {
          if (!(await this.init()) || !this.man) return;
          const def = this.man.stingers.find(s => s.track === 'stinger_' + name); if (!def) return;
          const buf = await this.decode(DIR + def.file);
          if (buf && !(name.endsWith('_b') && g !== this.stingGen)) this.stings.set(name, { def, buf });
        })().catch(() => { /* this stinger stays synthesized */ });
        this.stingP.set(name, p);
      }
      await p;
    }
  }

  // ---------- beds ----------
  /** Start a cue at `when`, `offset` seconds into its timeline, fading the current one out. A match bed starts on
   *  bed A, the first pass. */
  play(cue: Cue, when: number, offset = 0, fadeIn = 0.04, fadeOut = 0.9): boolean {
    const layers = this.cues.get(cue), def = this.def(cue);
    if (!layers || !def) return false;
    const c = this.ctx;
    when = Math.max(c.currentTime + 0.01, when);
    this.stop(fadeOut, when);
    const out = c.createGain(), lvl = CUE_GAIN[cue] * (this.trims.get(cue) ?? 1); out.connect(this.bedBus);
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
      voices.push({ src, g, thr: L.thr, on, since: c.currentTime, rest: false });
    }
    // the downbeat of the loop iteration the offset falls in (before the loop: the first loopStart)
    const len = def.loopEnd - def.loopStart, into = offset - def.loopStart;
    const passT0 = into <= 0 ? when - into : when - (into % len);
    if (cue === 'match') { this.planN = { match: 0, matchb: 0 }; this.passLog = [{ pass: 0, bed: 'match', at: +passT0.toFixed(3) }]; }
    this.cur = { cue, bed: cue, def, out, voices, t0: when - offset, start: when, lvl, pass: 0, passT0, plan: cue === 'match' ? this.nextPlan('match') : null };
    return true;
  }
  /** Fade the current cue out from `at` (default now) over `fade` seconds and let it go. A pass switch under way (its
   *  30 ms crossfade begun, or XF_GUARD from it) runs to its downbeat: the outgoing pass finishes its own fade and the
   *  incoming one fades from the downbeat, from the level its ramp ends on (a gain read back mid-ramp is a render
   *  quantum old, and holding it is a step). A switch further off is called off. */
  stop(fade = 0.6, at?: number) {
    let from = 0;
    if (this.nxt) { if (this.ctx.currentTime >= this.nxt.start - XF_GUARD) { from = this.nxt.passT0; this.promote(false); } else this.dropNext(); }
    const p = this.cur; if (!p) return;
    this.cur = null;
    const c = this.ctx, t = Math.max(c.currentTime, at ?? c.currentTime, from);
    if (t > from) { // (at the downbeat itself the ramp's last event is on t and nothing is scheduled after it)
      p.out.gain.cancelScheduledValues(t);
      // past the downbeat of a switch that has not been promoted yet, the ramp is over: its level, not a read-back
      if (t <= c.currentTime + 0.005) p.out.gain.setValueAtTime(from ? p.lvl : p.out.gain.value, t);
    }
    if (fade > 0.02) p.out.gain.setTargetAtTime(0, t, fade / 4); else p.out.gain.setValueAtTime(0, t);
    this.retire(p, t + fade + 0.1, t - c.currentTime + fade + 0.3);
  }
  /** Stop a pass's sources at `t` and disconnect its nodes `after` seconds from now. */
  private retire(p: Playing, t: number, after: number) {
    for (const v of p.voices) { try { v.src.stop(t); } catch { /* stopped */ } v.src.onended = () => { try { v.src.disconnect(); v.g.disconnect(); } catch { /* gone */ } }; }
    setTimeout(() => { try { p.out.disconnect(); } catch { /* gone */ } }, Math.max(0, after) * 1000);
  }
  /** Call off a scheduled pass switch before its crossfade begins: the incoming bed never sounds and the playing bed
   *  plays on. */
  private dropNext() {
    const n = this.nxt; if (!n) return;
    this.nxt = null;
    const c = this.ctx, now = c.currentTime, p = this.cur;
    n.out.gain.cancelScheduledValues(now); n.out.gain.setValueAtTime(0, now);
    this.retire(n, now, 0.3);
    if (p && now < n.start) {
      p.out.gain.cancelScheduledValues(now); p.out.gain.setValueAtTime(p.lvl, now);
      for (const v of p.voices) { try { v.src.stop(now + 1e6); } catch { /* stopped */ } } // a later stop() replaces the earlier one
      this.passLog.pop(); this.planN[n.bed as 'match' | 'matchb']--;
    }
  }
  /** Next bar line of the current cue at or after `t`. */
  barAfter(t: number): number {
    const p = this.cur; if (!p) return t;
    const L = 240 / p.def.bpm;
    return p.t0 + Math.ceil((t - p.t0) / L - 1e-6) * L;
  }
  /** Bar of the pass (0-47) that starts at the bar line `t`; -1 in the lead-in before the first pass. */
  private barOf(p: Playing, t: number): number {
    if (t < p.passT0 - 1e-3) return -1;
    const L = 240 / p.def.bpm, n = Math.max(1, Math.round((p.def.loopEnd - p.def.loopStart) / L));
    return Math.round((t - p.passT0) / L) % n;
  }
  private nextPlan(bed: 'match' | 'matchb'): PassPlan { const ps = PLANS[bed]; return ps[this.planN[bed]++ % ps.length]; }
  /** Does the pass's plan want the layer at threshold `thr` on for the bar starting at `t`, at intensity x? */
  private wants(p: Playing, v: { thr: number; on: boolean }, t: number, x: number): { want: boolean; rest: boolean } {
    if (v.thr <= 0) return { want: true, rest: false };
    const pl = p.plan, bar = this.barOf(p, t);
    const rest = !!pl && bar >= 0 && pl.rest.some(r => Math.abs(r.thr - v.thr) < 1e-3 && bar >= r.from && bar < r.to);
    const thr = v.thr + (pl ? pl.bias : 0);
    return { want: !rest && (v.on ? x > thr - HYST : x > thr), rest };
  }
  /** Intensity 0..1 switches the stems on their thresholds (moved by the pass's plan), at the next bar line, with
   *  slow fades; the plan's rests come and go on their bar lines with quicker ones. */
  setIntensity(x: number) {
    this.intensity = x;
    const p = this.cur, c = this.ctx;
    if (!p || c.currentTime < p.start) return;
    const now = c.currentTime, t = this.barAfter(now + 0.05);
    // a change on the downbeat of a scheduled switch belongs to the incoming pass
    const q = this.nxt && t >= this.nxt.passT0 - 1e-3 ? this.nxt : p;
    for (const v of q.voices) {
      if (v.thr <= 0) continue;
      const { want, rest } = this.wants(q, v, t, x);
      const wasRest = v.rest; v.rest = rest;
      if (want === v.on) continue;
      const scripted = rest !== wasRest;
      if (!scripted && now - v.since < HOLD) continue;
      v.on = want; v.since = now;
      v.g.gain.cancelScheduledValues(t); v.g.gain.setTargetAtTime(want ? 1 : 0, t, scripted ? (want ? 0.12 : 0.2) : (want ? 0.45 : 0.9));
    }
  }
  /** Which stem layers are up (for tests and the debug overlay). */
  layers(): string { return this.cur ? this.cur.voices.map(v => (v.on ? 1 : 0)).join('') : ''; }
  /** The match pass playing, its bed and number: 'A1', 'B2', 'A3' ... ('' when no match bed plays). */
  passName(): string {
    const p = this.cur; if (!p || p.cue !== 'match') return '';
    return (p.bed === 'matchb' ? 'B' : 'A') + (p.pass + 1);
  }

  /**
   * The match bed's passes, on the engine's 25 ms clock: about a second before the playing pass reaches its loop
   * end, the next pass's bed is scheduled to take over on that downbeat (30 ms crossfade on the incoming bed's own
   * pre-roll); once the downbeat has passed, it is the playing pass. The bed not playing decodes PRE_DECODE before
   * the switch (lean: bed B 10 s into the first pass), the bed-B stingers with bed B the first time. With the next bed
   * not decoded, or once the final minute was asked for (after the last switch, see the header), the playing bed loops
   * on (the pass count still moves, and the layer plans with it).
   */
  tick(now: number) {
    const p = this.cur;
    if (!p || p.cue !== 'match') { if (this.finalWait) void this.releaseFinal(false); return; }
    if (this.nxt) { if (now >= this.nxt.passT0) this.promote(); return; }
    // a held final this pass no longer waits for (a pause held it on through a switch, and play has resumed)
    if (this.finalWait && Number.isFinite(this.finalDue) && !this.holdsOn(p)) void this.releaseFinal(true);
    const other: 'match' | 'matchb' = p.bed === 'match' ? 'matchb' : 'match';
    const len = p.def.loopEnd - p.def.loopStart, end = p.passT0 + len;
    // the final was let go, but play has stopped since and moved the final minute so far that this pass's switch is
    // due FINAL_LEAD before it again (only while stopped: that is what moves it, and a bed that failed to decode is
    // not asked for again every pass), with time for the other bed to decode first
    if (this.finalAsked && !this.finalWait && this.dueHeld && Number.isFinite(this.finalDue) && end - now >= REVOKE_AHEAD
      && (this.cues.has('final') || this.pending.has('final')) && this.handsOverBy(p, this.dueAt() - FINAL_LEAD)) this.revokeFinal();
    const last = this.finalAsked && !this.finalWait; // no switch left: the bed plays on into the final minute
    if (last) {
      if (this.cues.has(other) || this.pending.has(other)) this.drop(other);
    } else if (this.askedFor !== p.pass && !this.missing && !this.cues.has(other) && !this.pending.has(other)
      && (this.lean ? now - p.passT0 > B_AFTER : end - now <= PRE_DECODE)) {
      this.askedFor = p.pass;
      void this.prepare(other).then(ok => { if (ok && other === 'matchb') void this.loadStingers(STINGS_B.map(s => `${s}_b` as const)); });
    }
    if (now >= end) { // looped on: the same bed, its next plan
      p.pass++; p.passT0 = end; p.plan = this.nextPlan(p.bed as 'match' | 'matchb');
      this.passLog.push({ pass: p.pass, bed: p.bed, at: +end.toFixed(3) });
      if (this.finalWait) void this.releaseFinal(true); // the last switch did not come (the other bed went): decode now
      return;
    }
    if (end - now > SWITCH_AHEAD || end - now < XF + 0.05 || last) return;
    if (this.cues.has(other)) this.switchTo(p, other, end);
  }
  /** The scheduled pass is the playing one; the one it took over from has stopped (or stops on the downbeat). Full
   *  memory lets the bed it left go (it decodes again before its next pass). With `final`, a held final decodes now
   *  (the last switch is done; not when the bed is being stopped), unless it waits on through this pass (holdsOn). */
  private promote(final = true) {
    const old = this.cur, n = this.nxt; if (!n) return;
    this.cur = n; this.nxt = null;
    if (old) {
      setTimeout(() => { try { old.out.disconnect(); } catch { /* gone */ } }, (Math.max(0, n.passT0 - this.ctx.currentTime) + 0.5) * 1000);
      if (!this.lean && old.bed !== n.bed) this.drop(old.bed);
    }
    if (this.finalWait && final && !this.holdsOn(n)) void this.releaseFinal(true); // the bed it left goes, the final decodes
  }
  /** Schedule the next pass, on bed `bed`, to take over from `p` at its loop end `T`. */
  private switchTo(p: Playing, bed: 'match' | 'matchb', T: number) {
    const layers = this.cues.get(bed), def = this.def(bed);
    if (!layers || !def) return;
    const c = this.ctx, now = c.currentTime;
    const out = c.createGain(), lvl = CUE_GAIN.match * (this.trims.get(bed) ?? 1); out.connect(this.bedBus);
    out.gain.setValueAtTime(0, now); out.gain.setValueAtTime(0, T - XF); out.gain.linearRampToValueAtTime(lvl, T);
    const nx: Playing = { cue: 'match', bed, def, out, voices: [], t0: T - def.loopStart, start: T - XF, lvl, pass: p.pass + 1, passT0: T, plan: this.nextPlan(bed) };
    for (const L of layers) {
      const src = c.createBufferSource(), g = c.createGain();
      src.buffer = L.buf; src.loop = true; src.loopStart = def.loopStart; src.loopEnd = def.loopEnd;
      const was = p.voices.find(v => Math.abs(v.thr - L.thr) < 1e-3);
      const { want, rest } = this.wants(nx, { thr: L.thr, on: was ? was.on : false }, T, this.intensity);
      g.gain.value = want ? 1 : 0;
      src.connect(g); g.connect(out);
      src.start(T - XF, Math.max(0, def.loopStart - XF));
      nx.voices.push({ src, g, thr: L.thr, on: want, since: was && want === was.on ? was.since : now, rest });
    }
    // the playing pass fades out over the same 30 ms and stops just after the downbeat
    p.out.gain.cancelScheduledValues(now); p.out.gain.setValueAtTime(p.lvl, T - XF); p.out.gain.linearRampToValueAtTime(0, T);
    for (const v of p.voices) { try { v.src.stop(T + 0.05); } catch { /* stopped */ } v.src.onended = () => { try { v.src.disconnect(); v.g.disconnect(); } catch { /* gone */ } }; }
    this.nxt = nx;
    this.passLog.push({ pass: nx.pass, bed, at: +T.toFixed(3) });
  }

  // ---------- stingers ----------
  /**
   * Play a stinger at `when` (or `offset` seconds into it). The music bed ducks ~6 dB from its start to its tail.
   * One at a time: a structural stinger cuts a reactive one short; reactive ones respect their gaps. During a pass
   * on bed B, a stinger with a bed-B version plays that.
   */
  stinger(name: Sting, when?: number, offset = 0): StingTimes | null {
    const c = this.ctx, now = c.currentTime;
    const t = Math.max(now + 0.01, when ?? now);
    const bed = (this.nxt && t >= this.nxt.passT0 ? this.nxt : this.cur)?.bed;
    const s = (bed === 'matchb' && this.stings.get(name + '_b')) || this.stings.get(name); if (!s) return null;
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
    this.st = { name, file: s.def.file, src, g, pri, start, hit, tail, end };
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
  /** Cut the stinger if it is one of `names` and its hit is still ahead (it was timed to a sim moment that a pause
   *  has now put off). True when one was cut. */
  cutAhead(names: Sting[]): boolean {
    const s = this.st, now = this.ctx.currentTime;
    if (!s || !names.includes(s.name) || s.hit <= now) return false;
    this.cutSting(now, 0.08);
    return true;
  }
  /** Seconds until the playing stinger reaches its tail (0 = free). */
  stingBusy(): number { return this.st ? Math.max(0, this.st.tail - this.ctx.currentTime) : 0; }
  stingName(): Sting | null { return this.st && this.st.end > this.ctx.currentTime ? this.st.name : null; }
  /** The file of the stinger playing (shows which version played). */
  stingFile(): string | null { return this.st && this.st.end > this.ctx.currentTime ? this.st.file : null; }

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
    // a pass switch: once its crossfade has begun (or XF_GUARD from it), the incoming pass is the bed that goes out
    // (its fade-in is kept); before, it is called off
    let hold = now;
    if (this.nxt) { if (now >= this.nxt.start - XF_GUARD) { hold = this.nxt.passT0 + 1e-4; this.promote(); } else this.dropNext(); }
    this.dropStingsB(); // the final minute plays the base stingers
    const sd = this.stingDef('last_minute');
    if (sd && this.hasSting('last_minute')) {
      const T = now + 0.05;
      this.stinger('last_minute', T);
      const p = this.cur;
      if (p) { // ramp the match out between T + hitAt - 0.25 and the hit
        this.cur = null;
        p.out.gain.cancelScheduledValues(hold); p.out.gain.setValueAtTime(p.lvl, T + sd.hitAt - 0.25); p.out.gain.linearRampToValueAtTime(0, T + sd.hitAt);
        this.retire(p, T + sd.hitAt + 0.1, T + sd.hitAt - now + 0.5);
      }
      return this.play('final', T + sd.hitAt, fin.loopStart, 0.01, 0.05);
    }
    // no stinger: the final's own lead-in bar from the next bar line of the match, 80 ms crossfade
    const at = this.cur ? this.barAfter(now + 0.1) : now + 0.05;
    return this.play('final', at, 0, 0.08, 0.08);
  }

  /** Let the bed-B stingers go (they decode again with bed B in the next match). */
  private dropStingsB() {
    this.stingGen++;
    for (const s of STINGS_B) { this.stings.delete(s + '_b'); this.stingP.delete(s + '_b'); }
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

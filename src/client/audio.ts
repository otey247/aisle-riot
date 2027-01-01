// The soundtrack: a TV game show taped in a toy store. Recorded effects and a real studio audience (audiobank.ts),
// produced music in stems with stingers (music.ts), and a broadcast mix with a voice bus ready for the host
// (mixer.ts). Every sound keeps its synthesized recipe here as the fallback: a sound whose recording isn't decoded
// (still loading, missing, or no assets folder at all) plays the synth version, and the generative game-show band
// stands in for any music cue that isn't decoded. No network beyond the game's own asset files.
// Every public method is a safe no-op until unlock() has run inside a user gesture.
//
// Voice-over: the recorded host and store PA (vo/director.ts) play through VoiceOut below; vo/hooks.ts is the seam.
import type { World } from '../sim/world';
import type { SimEvent } from '../sim/state';
import { CARPET_AT } from '../sim/modes';
import type { Settings } from './settings';
import { DRESS, PARTS } from './looks';
import type { AudioCtl, UiSound } from './api';
import { Mixer, SYNTH_LIFT, type DuckKind, type VoiceKind } from './mixer';
import { SoundBank, EAGER, LAZY, type Cat } from './audiobank';
import { Music, STINGS_EARLY, type Cue, type Sting } from './music';
import { voHooks } from './vo/hooks';

type TrackName = 'menu' | 'match' | 'final' | 'results' | 'off';
type Dest = AudioNode;
import type { ShowSound } from './api';
type CrowdKind = 'cheer' | 'ooh' | 'laugh' | 'groan' | 'clap' | 'gasp' | 'chant' | 'roar' | 'boo' | 'clapalong';

const HEAR = 30; // metres: positional one-shots beyond this are dropped (faded out over the last 30 %)
const MAX_CHAINS = 40; // simultaneous positional chains (synth and sampled)
const COURT = 42, COURT_HALF = 13.5; // the Demo Court: the studio, its audience galleries on all four walls
// The voice chains behind VoiceOut, calibrated for lines delivered at -18 LUFS-I mono with a speech-like test line
// (tools/audio-qa.cjs, the "voice line" rows): a host line sits at about -17 LUFS on the voice bus, level with the
// gameplay effects, with the music 4 dB and the crowd 3 dB under it; a PA line 2.5-3 dB louder than a host line in live
// brawls (it sat 0.5-1 dB under the host before fix round 1).
const HOST_COMP = { threshold: -14, knee: 6, ratio: 2.5, attack: 0.005, release: 0.15 }; // 2-4 dB on a line, more on shouts
const HOST_MAKEUP = 1.594; // the compressor's automatic make-up gain, measured (tools/audio-qa.cjs) and divided out
// the PA's drive and 1.6 kHz honk add about 6 dB; the PA then sits 3.5 dB over that (0.49 before fix round 1): a store
// PA carries over the floor, and in busy brawls it has to (with the effects dip in mixer.ts and the 2.8 kHz lift)
const HOST_GAIN = 1.12, PA_GAIN = 0.73;
// The voice clips decode at the banks' 24 kHz (vo/bank.ts) and the source node interpolates them up to the context's
// rate: about -1.3 dB at 6 kHz, -2.5 dB at 8 kHz and -4.1 dB at 10 kHz, and images of the speech mirrored above 12 kHz
// (-6.5 dB at 12.5 kHz to -23 dB at 20 kHz for full-band content; measured on Chromium with white noise). On the host
// chain two low-passes (Web Audio Q in dB: a 4th-order response at 11 kHz) and a peak put it back flat to 10.5 kHz
// (within 0.4 dB) and the images down by 13 dB at 13 kHz to 50 dB at 20 kHz. The PA chain's horn low-passes them
// already (4.2 and 6 kHz). Against the clips' own content (white noise at 24 kHz through this chain, measured on
// Chromium) the make-up reads +0.2 / -0.5 dB to 10.5 kHz, -1.8 dB at 11 kHz and -3.8 dB at 11.5 kHz: it does not lift
// the top over the recording. It is brighter there than the decode at the context's rate that it replaced, whose
// resampler rolled off from 10 kHz (-1.2 dB at 10 kHz, -3.6 dB at 10.5 kHz, -8 dB at 11 kHz).
const HOST_RESAMPLE = { lp: 11000, q1: -5.33, q2: 3.5, peak: 11000, pq: 1.4, pg: 5 };
const HOST_PRES = { f: 3000, q: 0.9, db: 2 };
// When the recorded PA voice comes in after each store chime (seconds at rate 1): pa1 swells to a stop at 1.1 s,
// pa2's second note is 12 dB down by 1.05 s, pa3 rings its third note at 1.97 s. Measured from the recordings.
const CHIME_VOICE: Record<string, number> = { 'show/chime.pa1': 1.14, 'show/chime.pa2': 1.0, 'show/chime.pa3': 2.3 };
// the generative band's level per scene on the music bus (measured to sit like the produced cues, tools/audio-qa.cjs)
const SYNTH_GAIN: Record<Exclude<TrackName, 'off'>, number> = { menu: 1.4, match: 0.75, final: 0.75, results: 1.2 };
const midi = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * The low-memory decode policy (audiobank.ts, music.ts): the low quality setting, a touch device (phones and tablets,
 * where 'auto' starts on medium), or a device that reports 4 GB of memory or less. Decoded audio peaks at about 112 MB
 * in a match instead of 253 (notes/wave3-audio-report.md, "Review fixes").
 */
export function leanAudio(s: Pick<Settings, 'quality'>): boolean {
  if (s.quality === 'low') return true;
  try { if (window.matchMedia('(pointer: coarse)').matches) return true; } catch { /* no matchMedia */ }
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return typeof mem === 'number' && mem > 0 && mem <= 4;
}

// ---------- harmony (E minor / G major) ----------
interface Chord { root: number; tones: number[]; }
const Em7: Chord = { root: 40, tones: [64, 67, 71, 74] };
const Cmaj7: Chord = { root: 36, tones: [60, 64, 67, 71] };
const Gmaj: Chord = { root: 43, tones: [62, 67, 71, 74] };
const Dmaj: Chord = { root: 38, tones: [62, 66, 69, 74] };
const Am7: Chord = { root: 45, tones: [60, 64, 67, 69] };
const Bm7: Chord = { root: 35, tones: [59, 62, 66, 69] };
const A7: Chord = { root: 45, tones: [61, 64, 67, 69] };
const Gmaj7: Chord = { root: 43, tones: [59, 62, 66, 71] };
const PROGS: Chord[][] = [
  [Em7, Cmaj7, Gmaj, Dmaj],
  [Em7, Gmaj, Am7, Bm7],
  [Cmaj7, Dmaj, Em7, Em7],
  [Am7, Bm7, Cmaj7, Dmaj],
];
const SECTIONS = [0, 0, 1, 0, 2, 1, 3, 0]; // eight-bar sections, each a progression played twice
const BASS: number[][] = [
  [0, -1, -1, 0, -1, -1, 0, -1, -1, 0, -1, -1, 12, -1, 7, -1],
  [0, -1, 0, -1, 0, -1, 0, -1, 0, -1, 0, -1, 0, -1, 7, 12],
  [0, -1, -1, 12, -1, 0, -1, -1, 7, -1, -1, 0, -1, 7, 12, -1],
  [0, 0, -1, 0, -1, -1, 12, -1, 0, -1, 7, -1, -1, 12, -1, 7],
];
const STAB: number[][] = [
  [0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0],
  [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0],
  [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];
const PENTA = [0, 3, 5, 7, 10, 12, 15]; // E minor pentatonic
const RIFFS: number[][][] = [
  [[0, 0], [3, 2], [6, 3], [8, 4], [11, 3], [14, 2]],
  [[2, 4], [4, 5], [7, 4], [10, 3], [12, 2], [14, 0]],
  [[0, 3], [2, 3], [5, 4], [8, 5], [11, 4], [13, 3], [14, 2]],
  [[0, 5], [3, 4], [6, 3], [9, 2], [12, 3], [14, 4]],
];
// The Aisle Riot theme: a four-bar brass hook over the Em7 / A7 vamp. [step, midi note, length in steps]
const THEME: [number, number, number][][] = [
  [[0, 71, 2], [3, 74, 1], [4, 76, 3], [8, 79, 2], [11, 76, 1], [12, 74, 2], [14, 71, 2]],
  [[0, 76, 7], [12, 69, 2], [14, 71, 2]],
  [[0, 73, 2], [3, 76, 1], [4, 78, 3], [8, 81, 2], [11, 78, 1], [12, 76, 2], [14, 73, 2]],
  [[0, 76, 5], [6, 74, 2], [8, 71, 7]],
];
function hash(n: number) { let x = (n | 0) * 374761393 + 668265263; x = (x ^ (x >>> 13)) * 1274126177; return ((x ^ (x >>> 16)) >>> 0) / 4294967296; }

interface Track { name: TrackName; out: GainNode; bpm: number; swing: number; step: number; grid: number; seed: number; }
interface Chain { a: AudioNode; b: AudioNode | null; c: AudioNode | null; d: AudioNode | null; end: number; }
interface SxOpts { cat?: Cat; pri?: number; rate?: number; delay?: number; maxDur?: number; jitter?: number; offset?: number; bus?: AudioNode; }
interface Loop { lv: ReturnType<SoundBank['loop']>; }
interface PoolVoice { lv: NonNullable<ReturnType<SoundBank['loop']>> | null; pan: StereoPannerNode | null; lp: BiquadFilterNode; out: GainNode; cart: number; }
interface MatchSeq { intro: boolean; buzz: boolean; buzzTail: number; ended: boolean; stung: boolean; finalAsked: boolean; resultsAsked: boolean; retried: boolean; }
const freshSeq = (): MatchSeq => ({ intro: false, buzz: false, buzzTail: 0, ended: false, stung: false, finalAsked: false, resultsAsked: false, retried: false });

/**
 * How the host voice-over plugs in. Get it with `(audio as AudioCtlEx).voice()` after unlock (null before).
 * - Deliver lines as mono clips at -18 LUFS-I, true peak under -1.5 dBTP (one line per clip, no room tone).
 * - host / pa: input nodes. Connect your own sources there to get the broadcast chains:
 *   host = HPF 90 Hz → 2.5:1 compressor (2-4 dB on a line) → +2 dB air shelf → voice bus, where a line sits at about
 *   -17 LUFS, level with the gameplay effects;
 *   pa = band-limited tannoy (300 Hz-4.2 kHz, +5 dB at 1.6 kHz, light drive, 31/57 ms slap echoes, hall send) → voice
 *   bus, about 1 dB under a host line.
 * - play(buf, kind): the simple path. Plays a decoded clip on the right chain now (or at `when`) and ducks music
 *   (-4 dB host / -7 dB PA) and crowd (-3 / -4 dB) under it, 60 ms in and 350 ms out. Returns its start/end times
 *   and a stop(fade, at) for that clip alone. Options: offset / dur play part of the buffer (a decoder delay to skip),
 *   endFade fades the clip out over its last seconds, env shapes its level (gain breakpoints [seconds from the
 *   clip's start, gain], linear between them: a spliced part levelled to its neighbours at a join),
 *   duck: false leaves the ducking to the caller (one duck over a whole spliced line).
 * - duck(kind, start, end, hold): the same duck for a line you start yourself, held `hold` seconds after its end
 *   (back-to-back lines share one duck, each at its own depth); 'chime' dips only the music bed (the store chime
 *   ahead of a PA line), 'under' is a call reading on under the results (stingers at full level). busy() is how long
 *   the current duck lasts; release(at) ends it early (a line cut short).
 * - stop(fade): cuts every clip started through play(), e.g. on pause or skip, and releases the duck after the fade
 *   (with nothing playing it does nothing). stopAll() (scene changes) does too.
 * - chime(kind, when): the store chime (a recorded one, or the synth bells) on the voice bus; returns the time the PA
 *   voice comes in. The voice director rings it for the PA lines it voices; announce() rings it for the rest.
 *   chimeStop(at, fade) fades out the last one if it still rings (a pause: its PA line chimes again after it).
 * The voice bus is the HOST & STORE PA slider. Browser speech for the PA (announcer setting) ducks the same way and
 * holds the duck while it speaks, so check busy() before starting a host line.
 */
export interface VoicePlay { start: number; end: number; stop(fade?: number, at?: number): void }
export interface VoiceOut {
  readonly ctx: AudioContext;
  readonly host: AudioNode;
  readonly pa: AudioNode;
  play(buf: AudioBuffer, kind: VoiceKind, when?: number, gain?: number, o?: { offset?: number; dur?: number; duck?: boolean; endFade?: number; env?: [number, number][] }): VoicePlay | null;
  duck(kind: DuckKind, start: number, end: number, hold?: number): void;
  release(at: number): void;
  busy(): number;
  stop(fade?: number): void;
  /** the store chime ahead of a PA line, at `when` (default now); returns when the voice comes in (its last note has
   *  rung down) */
  chime(kind: string, when?: number): number;
  /** fade the last store chime out from `at` if it still rings */
  chimeStop(at: number, fade?: number): void;
  /** the clips are decoded at `rate` Hz: below the context's rate the host chain makes up for the source node's
   *  interpolation (HOST_RESAMPLE) */
  decodedAt?(rate: number): void;
}
export interface AudioStats {
  state: string; sampleRate: number; sfxMB: number; musicMB: number; banks: string[]; cues: string[]; stingers: number;
  voices: number; chains: number; music: string; produced: string | null; layers: string; sting: string | null; intensity: number; reduction: { glue: number; limiter: number }; ducks: { game: number; sting: number; voMusic: number; voSting: number; voCrowd: number; voFx: number }; anticipation: { started: number; paid: number };
  /** the low-memory decode policy is on (leanAudio) */
  lean: boolean;
  /** synth stand-in lifts for banks that failed to decode (1 = none) */
  lift: { game: number; crowd: number; bed: number };
  /** calibration-blip shifts applied per sprite file, seconds (0 = the decoder matched the tables) */
  shifts: Record<string, number>;
  /** when the produced cue started or is scheduled to start, on the audio clock (null: none) */
  bedStart: number | null;
  /** the match bed's pass, its bed and number ('A1', 'B2', 'A3' ...; '' off the match bed) */
  pass: string;
  /** live one-shot voices per category */
  voiceCats: Partial<Record<Cat, number>>;
}
export type AudioCtlEx = AudioCtl & {
  voice(): VoiceOut | null;
  stats(): AudioStats | null;
  __tap: () => { ctx: AudioContext; out: AudioNode; voices: () => number; stats: () => AudioStats; buses: Record<'master' | 'fx' | 'mus' | 'sfx' | 'crowd' | 'amb' | 'vox', GainNode>; mus: Music } | null;
};

class Engine {
  ctx: AudioContext;
  mx: Mixer; sb: SoundBank; mus: Music;
  out: AudioNode; // final node before the destination (for metering)
  // aliases the synth recipes write into
  sfxKill: AudioNode; uiBus: AudioNode; voice: AudioNode; revIn: AudioNode; crowdIn: GainNode;
  crowdPan: StereoPannerNode | null = null; crowdLp: BiquadFilterNode; crowdSend!: GainNode;
  rev: ConvolverNode;
  white: AudioBuffer; pink: AudioBuffer;
  lx = 42; ly = 42; lyaw = 0;
  chains: Chain[] = [];
  last: Record<string, number> = {};
  lastLevel = 1;
  s: Settings;
  // synth loops
  gRoll!: GainNode; gRattle!: GainNode; gSkid!: GainNode; gMotor!: GainNode; gAmb!: GainNode; gCrowd!: GainNode; gTense!: GainNode;
  fRoll!: BiquadFilterNode; fSkid!: BiquadFilterNode; oMotor!: OscillatorNode; fMotor!: BiquadFilterNode;
  cache = new Float32Array(16).fill(-1);
  // sampled loops and beds
  roll: Loop = { lv: null }; rattleL: Loop = { lv: null }; skidL: Loop = { lv: null };
  bedStore: Loop = { lv: null }; bedRoom: Loop = { lv: null }; bedCalm: Loop = { lv: null }; bedHot: Loop = { lv: null };
  pool: PoolVoice[] = [];
  oStride = new Float32Array(64);
  swell = 0; swellTo = 0; swellBase = 0; // crowd-bed swell: anticipation (swellTo) and show moments (swellBase)
  // local state
  combo = 0; comboT = -9;
  stride = 0; foot = 0;
  beatT = 0; cheerT = -9; excite = 0;
  crowdT = -9; leadId = -1; leadPoll = 0; leadAt = -99; laughT = -9;
  rtOn = false; rtMine = false; rtBy = -1; rtStart = 0; rtDur = 2; rtNext = 0; rtN = 0;
  antic: { kind: string; who: number; until: number; stop: (() => void) | null } | null = null; anticLast = -99;
  anticN = 0; payN = 0; // wind-ups the audience reacted to, and how many paid off (stats)
  ramPoll = 0;
  // music
  want: TrackName = 'off'; playing: TrackName = 'off'; track: Track | null = null; fading: { out: GainNode; end: number }[] = [];
  inten = 0; timer: ReturnType<typeof setInterval> | null = null; seedBase = (Math.random() * 1e6) | 0;
  prod: Cue | null = null; synthWait = 0; bandAt = 0; armed = false; armedAt = 0; lastFrame = -9;
  seq: MatchSeq = freshSeq();
  sceneId = 0; trackScene = -1;
  held = false; // a pause (or the pause menu) is holding the match: nothing new is scheduled against the sim
  lean: boolean;
  // synth stand-ins for a bank that failed to decode (the rest of the mix is sampled) are lifted like synthOnly()
  // lifts a build without banks: game = effects one-shots and cart loops, crowd = reactions, bed = the murmur loop
  lift = { game: 1, crowd: 1, bed: 1 };
  // voice
  pending = 0; speaking = 0; voicePick: SpeechSynthesisVoice | null = null; utter: SpeechSynthesisUtterance[] = [];
  /** the last store chime rings until here (audio clock): its voice-in time. No second chime starts over it. */
  chimeQuiet = 0;
  /** the last store chime's gain, and when its sound ends (paChimeStop) */
  chimeOut: { g: GainNode; end: number } | null = null;
  hostIn!: AudioNode; paIn!: AudioNode; voSrc: { src: AudioBufferSourceNode; g: GainNode }[] = [];
  /** the host chain's make-up for clips decoded below the context's rate (HOST_RESAMPLE; flat until decodedAt) */
  private hostRs: BiquadFilterNode[] = [];

  constructor(ctx: AudioContext, s: Settings) {
    this.ctx = ctx; this.s = s;
    this.lean = leanAudio(s);
    this.mx = new Mixer(ctx);
    this.mx.apply(s);
    this.out = this.mx.out;
    this.sfxKill = this.mx.sfx; this.uiBus = this.mx.ui; this.voice = this.mx.voice; this.revIn = this.mx.hallIn;
    // the audience sits on the Demo Court galleries: one panner and a wall low-pass for every crowd sound
    this.crowdLp = ctx.createBiquadFilter(); this.crowdLp.type = 'lowpass'; this.crowdLp.frequency.value = 18000; this.crowdLp.Q.value = 0.5;
    this.crowdIn = ctx.createGain();
    if (typeof ctx.createStereoPanner === 'function') { this.crowdPan = ctx.createStereoPanner(); this.crowdIn.connect(this.crowdPan); this.crowdPan.connect(this.crowdLp); }
    else this.crowdIn.connect(this.crowdLp);
    this.crowdLp.connect(this.mx.crowd);
    const cs = ctx.createGain(); cs.gain.value = 0.12; this.crowdIn.connect(cs); cs.connect(this.revIn); this.crowdSend = cs;

    // noise beds
    const sr = ctx.sampleRate, len = sr * 2;
    this.white = ctx.createBuffer(1, len, sr); this.pink = ctx.createBuffer(1, len, sr);
    const wd = this.white.getChannelData(0), pd = this.pink.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1; wd[i] = w;
      b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
      pd[i] = (b0 + b1 + b2 + w * 0.1848) * 0.22;
    }
    // no DC: the low-passed loops (cart rumble, the synth store bed) would pass it straight to the output
    for (const d of [wd, pd]) { let m = 0; for (let i = 0; i < len; i++) m += d[i]; m /= len; for (let i = 0; i < len; i++) d[i] -= m; }
    // big-box hall: a long, dull tail
    const rl = Math.floor(sr * 1.9), ir = ctx.createBuffer(2, rl, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch); let lp = 0;
      for (let i = 0; i < rl; i++) { const t = i / rl; lp += ((Math.random() * 2 - 1) - lp) * (0.5 - 0.38 * t); d[i] = lp * Math.pow(1 - t, 2.6) * (i < sr * 0.012 ? i / (sr * 0.012) : 1); }
    }
    this.rev = ctx.createConvolver(); this.rev.buffer = ir;
    this.mx.hall(this.rev);
    this.buildLoops();
    this.buildVoice();
    try { voHooks.attach?.({ out: this.voiceOut(), settings: () => this.s, want: () => this.want }); } catch { /* the voice is optional */ }
    this.sb = new SoundBank(ctx, this.lean);
    this.sb.onBank = (b, ok) => this.bankDone(b, ok);
    this.mus = new Music(ctx, this.mx, this.lean);
    this.timer = setInterval(() => { try { this.tick(); } catch { /* keep the clock alive */ } }, 25);
  }

  /** Decode in the order the player needs things: the cue on screen, the UI and gameplay banks, then the rest. The
   *  stingers a match opens with decode here; the others when a match starts (startTrack). */
  async warm() {
    void this.sb.init().then(ok => { if (!ok) this.mx.synthOnly(); }); // no sound assets in this build
    const first: Cue | null = this.want === 'menu' || this.want === 'results' ? this.want : this.want === 'match' || this.want === 'final' ? 'match' : null;
    if (first) await this.mus.prepare(first);
    await this.sb.load(EAGER);
    await this.sb.load(LAZY);
    await this.mus.loadStingers(STINGS_EARLY);
  }
  /** A bank's decode settled. Failed while the others are sampled: its family's synth stand-ins get synthOnly()'s
   *  lift. Folded to mono (lean): the crowd's hall send is shared with the stereo original's level, and a mono source
   *  into the convolver returns 3 dB more, so the send comes down by as much. */
  bankDone(b: string, ok: boolean) {
    if (ok) { if (b === 'crowd' && this.sb.folded.has(b)) this.crowdSend.gain.value = 0.12 / Math.SQRT2; return; }
    if (!this.sb.ok) return; // no sound assets at all: synthOnly() lifts the buses instead
    if (b === 'crowd') this.lift.crowd = SYNTH_LIFT.crowd;
    else if (b === 'beds') this.lift.bed = SYNTH_LIFT.crowd;
    else if (b !== 'ui') this.lift.game = SYNTH_LIFT.game; // ui sounds were never lifted (menu bus)
  }

  // ---------- primitives ----------
  tone(dest: Dest, t: number, type: OscillatorType, f0: number, f1: number, dur: number, vol: number, atk = 0.004) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(Math.max(1, f0), t);
    if (f1 > 0 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur); // f1 = 0 holds the pitch
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + atk); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.02);
    o.onended = () => { o.disconnect(); g.disconnect(); };
  }
  noise(dest: Dest, t: number, pink: boolean, dur: number, vol: number, ft: BiquadFilterType, f0: number, f1: number, q = 0.8, atk = 0.003) {
    const c = this.ctx, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = pink ? this.pink : this.white; src.loop = true;
    f.type = ft; f.Q.value = q; f.frequency.setValueAtTime(Math.max(20, f0), t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + atk); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(dest); src.start(t, Math.random() * 1.7); src.stop(t + dur + 0.02);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
  }
  bell(dest: Dest, t: number, f: number, dur: number, vol: number) {
    this.tone(dest, t, 'sine', f, f, dur, vol, 0.002);
    this.tone(dest, t, 'sine', f * 2.76, f * 2.76, dur * 0.45, vol * 0.3, 0.002);
    this.tone(dest, t, 'sine', f * 5.4, f * 5.4, dur * 0.2, vol * 0.14, 0.002);
  }
  thunk(d: Dest, t: number, v: number, pitch = 1) {
    this.noise(d, t, true, 0.09, 0.5 * v, 'bandpass', 520 * pitch, 240 * pitch, 1.1);
    this.tone(d, t, 'sine', 190 * pitch, 85 * pitch, 0.08, 0.35 * v);
  }
  clack(d: Dest, t: number, v: number, pitch = 1) {
    this.tone(d, t, 'square', 1900 * pitch, 1250 * pitch, 0.03, 0.12 * v, 0.001);
    this.noise(d, t, false, 0.035, 0.22 * v, 'highpass', 3200, 3200, 0.7, 0.001);
  }
  rattle(d: Dest, t: number, v: number, dur = 0.22) {
    for (let i = 0; i < 5; i++) this.noise(d, t + i * dur / 5 + Math.random() * 0.012, false, 0.03, 0.16 * v * (1 - i * 0.14), 'bandpass', 2600 + Math.random() * 1600, 2600, 3, 0.001);
  }
  whoosh(d: Dest, t: number, v: number, f0: number, f1: number, dur: number) { this.noise(d, t, false, dur, 0.3 * v, 'bandpass', f0, f1, 1.4, dur * 0.35); }
  crash(d: Dest, t: number, v: number) {
    this.noise(d, t, false, 0.22, 0.42 * v, 'bandpass', 2300, 1500, 1.6, 0.002);
    this.tone(d, t, 'square', 523, 500, 0.12, 0.09 * v, 0.001); this.tone(d, t, 'square', 831, 790, 0.1, 0.07 * v, 0.001);
    this.tone(d, t, 'sine', 130, 60, 0.16, 0.4 * v);
    this.rattle(d, t + 0.03, v * 0.8, 0.3);
  }

  // ---------- positional routing ----------
  // Returns a destination for a one-shot at (x, y), or null when it should not play (too far, too busy).
  // Listener: the watched shopper's position, oriented by the camera. Distance: inverse-square-like roll-off
  // (half level at 7 m) faded to nothing over the last 30 % of the range, air absorption, a duller back hemisphere,
  // equal-power panning that narrows in the near field, and more hall the further away it is.
  // `sampled` marks a chain for a recorded sound; synth chains carry the failed-bank lift (dry only, as synthOnly()'s
  // bus lift leaves the hall sends alone).
  spot(x: number, y: number, local: boolean, dur: number, vol = 1, sampled = false): Dest | null {
    const c = this.ctx, now = c.currentTime, k = sampled ? 1 : this.lift.game;
    if (local) {
      const g = c.createGain(); g.gain.value = vol * k;
      g.connect(this.sfxKill);
      const send = c.createGain(); send.gain.value = 0.1 / k; g.connect(send); send.connect(this.revIn);
      this.chains.push({ a: g, b: send, c: null, d: null, end: now + dur + 0.4 });
      this.lastLevel = vol;
      return g;
    }
    const dx = x - this.lx, dy = y - this.ly, d = Math.hypot(dx, dy);
    if (d > HEAR || this.chains.length >= MAX_CHAINS) return null;
    const fade = d > HEAR * 0.7 ? clamp((HEAR - d) / (HEAR * 0.3), 0, 1) : 1;
    const lvl = ((vol * 0.85) / (1 + (d / 7) * (d / 7))) * fade;
    if (lvl < 0.003) return null;
    const fx = Math.cos(this.lyaw), fy = Math.sin(this.lyaw);
    const side = (dx * -fy + dy * fx) / Math.max(d, 2.5), front = (dx * fx + dy * fy) / Math.max(d, 0.001);
    const g = c.createGain(), lp = c.createBiquadFilter(), send = c.createGain();
    g.gain.value = lvl * k; this.lastLevel = lvl;
    lp.type = 'lowpass'; lp.frequency.value = clamp(17000 * Math.exp(-d / 9) * (front < -0.2 ? 0.6 : 1), 700, 17000);
    send.gain.value = clamp(0.18 + d * 0.03, 0, 0.8) / k;
    g.connect(lp);
    let pan: AudioNode | null = null;
    if (typeof c.createStereoPanner === 'function') { const p = c.createStereoPanner(); p.pan.value = clamp(side, -1, 1) * 0.85; lp.connect(p); p.connect(this.sfxKill); pan = p; }
    else lp.connect(this.sfxKill);
    lp.connect(send); send.connect(this.revIn);
    this.chains.push({ a: g, b: lp, c: send, d: pan, end: now + dur + 0.5 });
    return g;
  }
  flat(dur: number, vol = 1, bus?: AudioNode, sampled = false): Dest {
    const k = sampled ? 1 : !bus || bus === this.sfxKill ? this.lift.game : bus === this.crowdIn ? this.lift.crowd : 1;
    const g = this.ctx.createGain(); g.gain.value = vol * k; g.connect(bus ?? this.sfxKill);
    this.chains.push({ a: g, b: null, c: null, d: null, end: this.ctx.currentTime + dur + 0.4 });
    this.lastLevel = vol;
    return g;
  }
  sweep(now: number) {
    const ch = this.chains;
    for (let i = ch.length - 1; i >= 0; i--) {
      const k = ch[i];
      if (k.end > now) continue;
      try { k.a.disconnect(); if (k.b) k.b.disconnect(); if (k.c) k.c.disconnect(); if (k.d) k.d.disconnect(); } catch { /* already gone */ }
      ch[i] = ch[ch.length - 1]; ch.pop();
    }
  }
  throttle(key: string, gap: number): boolean {
    const now = this.ctx.currentTime, l = this.last[key];
    if (l !== undefined && now - l < gap) return false;
    this.last[key] = now; return true;
  }
  /**
   * A recorded sound for a game sound id (audiobank). false: not decoded, play the synth recipe instead.
   * true: played, or culled (out of range, over budget). x undefined = non-positional (local or flat).
   */
  sx(key: string, x: number | undefined, y: number | undefined, local: boolean, vol = 1, o: SxOpts = {}): boolean {
    const p = this.sb.pick(key); if (!p) return false;
    const rate = o.rate ?? 1, delay = o.delay ?? 0;
    const len = Math.min(p.clip.dur, o.maxDur ?? Infinity) / rate + delay;
    let d: Dest | null;
    if (o.bus) d = this.flat(len, vol, o.bus, true);
    else if (local || x === undefined || y === undefined) d = local ? this.spot(0, 0, true, len, vol, true) : this.flat(len, vol, undefined, true);
    else d = this.spot(x, y, false, len, vol, true);
    if (!d) return true;
    this.sb.start(p, d, { cat: o.cat ?? (local ? 'player' : 'world'), pri: o.pri, when: this.ctx.currentTime + delay, rate, level: this.lastLevel, jitter: o.jitter, maxDur: o.maxDur, offset: o.offset });
    return true;
  }
  duck(depth: number, hold: number) { this.mx.duck(depth, hold); }
  cheer(vol: number) {
    const now = this.ctx.currentTime;
    if (now - this.cheerT < 2.2) return;
    this.cheerT = now; this.excite = Math.min(1, this.excite + 0.5);
    if (this.crowdClip('cheer', vol)) return;
    const d = this.flat(2.2, vol, this.crowdIn);
    const send = this.ctx.createGain(); send.gain.value = 0.5 / this.lift.crowd; d.connect(send); send.connect(this.revIn);
    this.chains[this.chains.length - 1].b = send;
    this.noise(d, now, true, 1.7, 0.5, 'bandpass', 900, 1500, 0.6, 0.3);
    this.noise(d, now + 0.05, false, 1.4, 0.12, 'bandpass', 2600, 3200, 0.8, 0.35);
    for (let i = 0; i < 3; i++) { const f = 480 + Math.random() * 300; this.tone(d, now + 0.1 + i * 0.13, 'sine', f, f * 1.7, 0.5, 0.035, 0.12); }
  }

  // ---------- studio audience ----------
  /** 1 on the Demo Court, falling to 0.25 thirty metres outside it */
  courtNear(): number {
    const ox = Math.max(0, Math.abs(this.lx - COURT) - COURT_HALF), oy = Math.max(0, Math.abs(this.ly - COURT) - COURT_HALF);
    return clamp(1 - Math.hypot(ox, oy) / 40, 0.25, 1);
  }
  /** A recorded audience reaction by intensity tier (s < 0.4 ≤ m < 0.75 ≤ l). false when the crowd bank isn't in. */
  crowdClip(kind: CrowdKind, vol: number, delay = 0, fadeIn = 0): boolean {
    const tier = vol < 0.4 ? 's' : vol < 0.75 ? 'm' : 'l';
    const p = this.sb.pick(`crowd.${kind}.${tier}`); if (!p) return false;
    const near = this.courtNear();
    const g = (0.62 + 0.38 * clamp(vol, 0, 1)) * (0.5 + 0.5 * near);
    const d = this.flat(p.clip.dur + delay, g, this.crowdIn, true);
    this.sb.start(p, d, { cat: 'crowd', pri: kind === 'roar' ? 2 : 1, when: this.ctx.currentTime + delay, jitter: 0.015, level: g, fadeIn: fadeIn || undefined });
    return true;
  }
  // A few dozen throats: detuned saws through two vowel formants. f0→f1 glides the pitch, `am` chops it (laughter).
  vox(dest: Dest, t: number, dur: number, vol: number, f0: number, f1: number, fa: number, fb: number, voices = 5, atk = 0.12, am = 0) {
    const c = this.ctx, g = c.createGain(), A = c.createBiquadFilter(), B = c.createBiquadFilter(), mix = c.createGain();
    A.type = 'bandpass'; A.frequency.value = fa; A.Q.value = 3.2; B.type = 'bandpass'; B.frequency.value = fb; B.Q.value = 4.5;
    mix.gain.value = 1 / Math.sqrt(voices);
    const oscs: OscillatorNode[] = [];
    for (let i = 0; i < voices; i++) {
      const o = c.createOscillator(), k = 0.72 + Math.random() * 0.62;
      o.type = 'sawtooth'; o.frequency.setValueAtTime(f0 * k, t + Math.random() * 0.03);
      o.frequency.exponentialRampToValueAtTime(Math.max(40, f1 * k * (0.94 + Math.random() * 0.12)), t + dur);
      o.connect(mix); o.start(t); o.stop(t + dur + 0.05); oscs.push(o);
    }
    mix.connect(A); mix.connect(B); A.connect(g); B.connect(g);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + atk);
    if (am > 0) { const n = Math.max(2, Math.floor((dur - atk) * am)); for (let i = 0; i < n; i++) { const tt = t + atk + i / am; g.gain.setValueAtTime(vol * (1 - i / (n * 1.4)), tt); g.gain.linearRampToValueAtTime(vol * 0.12, tt + 0.6 / am); } }
    else g.gain.setValueAtTime(vol, t + Math.max(atk, dur * 0.55));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(dest);
    oscs[0].onended = () => { for (const o of oscs) o.disconnect(); mix.disconnect(); A.disconnect(); B.disconnect(); g.disconnect(); };
  }
  // Clapping: a wash of band-limited noise plus individual hands near the microphones.
  applause(dest: Dest, t: number, dur: number, vol: number) {
    this.noise(dest, t, false, dur, 0.34 * vol, 'bandpass', 1700, 2100, 0.5, dur * 0.18);
    this.noise(dest, t, true, dur, 0.4 * vol, 'bandpass', 900, 1100, 0.6, dur * 0.2);
    const n = Math.min(26, Math.round(dur * 14));
    for (let i = 0; i < n; i++) { const tt = t + 0.04 + Math.random() * dur * 0.8; this.noise(dest, tt, false, 0.018, 0.2 * vol * (1 - (tt - t) / dur), 'bandpass', 1100 + Math.random() * 1500, 1300, 1.6, 0.001); }
  }
  // One audience reaction. `kind` picks the shape, `vol` its size (and the recording's tier); reactions share a
  // short global gap and a per-kind cooldown so the room breathes instead of chattering.
  crowd(kind: CrowdKind, vol: number, delay = 0) {
    const c = this.ctx, now = c.currentTime;
    if (vol < 0.06) return;
    const gaps: Record<CrowdKind, number> = { cheer: 1.8, ooh: 1.7, laugh: 1.6, groan: 1.8, clap: 2.4, gasp: 1.4, chant: 0.5, roar: 3, boo: 2.5, clapalong: 6 };
    const l = this.last['cr:' + kind];
    if (l !== undefined && now - l < gaps[kind]) return;
    if (kind !== 'chant' && kind !== 'roar' && now - this.crowdT < 0.3) return;
    this.last['cr:' + kind] = now; this.crowdT = now;
    this.excite = Math.min(1, this.excite + vol * 0.5);
    if (this.crowdClip(kind, vol, delay)) return;
    const dur = kind === 'roar' ? 3.6 : kind === 'clap' || kind === 'clapalong' ? 2.4 : kind === 'chant' ? 0.5 : 1.8;
    const d = this.flat(dur + delay, Math.min(1, vol) * 0.9, this.crowdIn);
    const send = c.createGain(); send.gain.value = 0.55 / this.lift.crowd; d.connect(send); send.connect(this.revIn);
    this.chains[this.chains.length - 1].b = send;
    const t = now + delay;
    switch (kind) {
      case 'cheer':
        this.vox(d, t, 1.4, 0.2, 300, 420, 800, 1250, 6, 0.14);
        this.noise(d, t, true, 1.5, 0.42, 'bandpass', 950, 1500, 0.6, 0.25);
        for (let i = 0; i < 3; i++) { const f = 900 + Math.random() * 700; this.tone(d, t + 0.12 + i * 0.16, 'sine', f, f * 1.6, 0.4, 0.03, 0.1); }
        this.applause(d, t + 0.25, 1.3, 0.5);
        break;
      case 'roar':
        this.vox(d, t, 2.6, 0.24, 280, 460, 820, 1300, 7, 0.2);
        this.noise(d, t, true, 3, 0.5, 'bandpass', 900, 1700, 0.5, 0.4);
        for (let i = 0; i < 5; i++) { const f = 1000 + Math.random() * 900; this.tone(d, t + 0.2 + i * 0.3 + Math.random() * 0.1, 'sine', f, f * 1.7, 0.5, 0.03, 0.12); }
        this.applause(d, t + 0.4, 3, 0.8);
        break;
      case 'ooh':
        this.vox(d, t, 1.05, 0.3, 200, 330, 380, 820, 6, 0.1);
        this.vox(d, t + 0.04, 0.9, 0.12, 400, 620, 420, 900, 3, 0.12);
        this.noise(d, t, true, 0.9, 0.16, 'bandpass', 500, 700, 0.8, 0.15);
        break;
      case 'gasp':
        this.noise(d, t, false, 0.45, 0.3, 'bandpass', 900, 2600, 1, 0.3);
        this.vox(d, t + 0.05, 0.5, 0.14, 420, 520, 450, 1000, 4, 0.2);
        break;
      case 'laugh':
        this.vox(d, t, 1.5, 0.26, 330, 230, 720, 1150, 6, 0.05, 5.4);
        this.vox(d, t + 0.09, 1.3, 0.16, 520, 360, 800, 1300, 4, 0.05, 6.3);
        this.noise(d, t, true, 1.2, 0.12, 'bandpass', 1000, 800, 0.7, 0.1);
        break;
      case 'groan': case 'boo':
        this.vox(d, t, 1.3, 0.28, 300, 170, 520, 950, 6, 0.12);
        this.noise(d, t, true, 1, 0.12, 'bandpass', 600, 400, 0.8, 0.2);
        break;
      case 'clap': case 'clapalong':
        this.applause(d, t, 2.2, 1);
        this.vox(d, t + 0.1, 0.8, 0.08, 320, 400, 800, 1250, 4, 0.2);
        break;
      case 'chant':
        this.vox(d, t, 0.34, 0.34, 240, 210, 700, 1150, 7, 0.02);
        this.noise(d, t, false, 0.05, 0.25, 'bandpass', 1400, 1400, 1, 0.001);
        break;
    }
  }
  // how much of the room is watching a spot: full for the local player's own business, fading across the store
  heed(x: number | undefined, y: number | undefined, mine: boolean) {
    if (mine || x === undefined || y === undefined) return 1;
    return clamp(1.1 - Math.hypot(x - this.lx, y - this.ly) / 38, 0.2, 1);
  }
  // Anticipation, then payoff: a wind-up the audience can read (a tackle in the air, a charged swing, the second
  // jab of a combo, a cart closing on someone) starts a rising "ooh" and swells the crowd bed; the hit that lands
  // within the window gets the roar, a miss lets the ooh die away (and the miss recipe adds the laugh).
  anticipate(kind: string, who: number, window: number, strength: number) {
    const now = this.ctx.currentTime;
    if ((this.antic && this.antic.until > now) || now - this.anticLast < 3) return;
    this.anticLast = now;
    let stop: (() => void) | null = null;
    const p = this.sb.pick(strength > 0.7 ? 'crowd.ooh.m' : 'crowd.ooh.s');
    if (p) {
      const g = (0.45 + 0.4 * strength) * (0.5 + 0.5 * this.courtNear());
      const d = this.flat(p.clip.dur + 0.2, g, this.crowdIn, true);
      const v = this.sb.start(p, d, { cat: 'crowd', pri: 1, rate: 0.97, jitter: 0.01, fadeIn: Math.min(window * 0.7, p.clip.dur * 0.5), level: g });
      if (v) stop = () => { const t = this.ctx.currentTime; try { v.g.gain.cancelScheduledValues(t); v.g.gain.setTargetAtTime(0, t, 0.05); v.src.stop(t + 0.3); } catch { /* ended */ } };
    } else this.crowd('ooh', 0.3 * strength);
    this.swellTo = Math.max(this.swellTo, 0.6 * strength);
    this.antic = { kind, who, until: now + window, stop }; this.anticN++;
  }
  /** A wind-up landed: true when one was pending (the caller then plays the big reaction instead of the usual). */
  payoff(who: number, big: boolean): boolean {
    const a = this.antic, now = this.ctx.currentTime;
    if (!a || now > a.until + 0.35 || (who >= 0 && a.who >= 0 && a.who !== who)) return false;
    a.stop?.(); this.antic = null; this.swellTo = 0; this.payN++;
    this.last['cr:roar'] = -99; this.last['cr:cheer'] = -99; this.crowdT = -99;
    this.crowd(big ? 'roar' : 'cheer', big ? 0.95 : 0.8);
    return true;
  }

  // ---------- slapstick ----------
  bap(d: Dest, t: number, v: number, pitch = 1) {
    this.tone(d, t, 'sine', 250 * pitch, 105 * pitch, 0.08, 0.5 * v, 0.001);
    this.noise(d, t, false, 0.035, 0.32 * v, 'bandpass', 2100 * pitch, 1400, 1.2, 0.001);
  }
  pow(d: Dest, t: number, v: number) {
    this.tone(d, t, 'sine', 320, 62, 0.24, 0.75 * v, 0.001); this.tone(d, t, 'triangle', 640, 150, 0.12, 0.25 * v, 0.001);
    this.noise(d, t, false, 0.06, 0.5 * v, 'bandpass', 2600, 900, 0.9, 0.001); this.noise(d, t, true, 0.18, 0.4 * v, 'lowpass', 900, 220, 0.8, 0.002);
    this.bell(d, t + 0.05, 1568, 0.3, 0.07 * v);
  }
  thud(d: Dest, t: number, v: number) {
    this.tone(d, t, 'sine', 130, 44, 0.2, 0.7 * v, 0.002); this.noise(d, t, true, 0.12, 0.45 * v, 'lowpass', 520, 160, 0.8, 0.002);
    this.rattle(d, t + 0.04, 0.4 * v, 0.14);
  }
  whistle(d: Dest, t: number, v: number, f0: number, f1: number, dur: number) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    lfo.frequency.value = 9; lg.gain.value = Math.abs(f1 - f0) * 0.012 + 6; lfo.connect(lg); lg.connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.16 * v, t + 0.03); g.gain.setValueAtTime(0.16 * v, t + dur * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.04);
    o.connect(g); g.connect(d); o.start(t); lfo.start(t); o.stop(t + dur + 0.06); lfo.stop(t + dur + 0.06);
    this.noise(d, t, false, dur, 0.03 * v, 'bandpass', f0 * 1.5, f1 * 1.5, 3, 0.03);
    o.onended = () => { o.disconnect(); g.disconnect(); lfo.disconnect(); lg.disconnect(); };
  }
  squelch(d: Dest, t: number, v: number, big = false) {
    this.noise(d, t, true, big ? 0.34 : 0.2, 0.6 * v, 'lowpass', big ? 1500 : 1900, 220, 1.6, 0.002);
    this.tone(d, t, 'sine', big ? 150 : 210, 48, big ? 0.3 : 0.16, 0.5 * v, 0.002);
    const n = big ? 7 : 4;
    for (let i = 0; i < n; i++) { const tt = t + 0.05 + Math.random() * (big ? 0.5 : 0.25), f = 240 + Math.random() * 420; this.tone(d, tt, 'sine', f, f * 1.9, 0.05, 0.1 * v, 0.004); }
  }
  honk(d: Dest, t: number, v: number) {
    for (const [dt2, f] of [[0, 392], [0.13, 311]] as [number, number][]) { this.tone(d, t + dt2, 'square', f, f * 0.97, 0.11, 0.09 * v, 0.004); this.tone(d, t + dt2, 'sawtooth', f * 1.5, f * 1.45, 0.11, 0.05 * v, 0.004); }
  }
  orch(o: Dest, t: number, root: number, v: number, minor = false) {
    // the sampler "orchestra hit": a stacked chord with a hard front and a short tail
    const tones = [root, root + 7, root + 12, root + (minor ? 15 : 16), root + 19, root + 24];
    this.chord(o, t, tones, 0.42, 0.075 * v, 'sawtooth', 5200, 0.003, 0.7);
    this.tone(o, t, 'square', midi(root - 12), midi(root - 12), 0.3, 0.14 * v, 0.002);
    this.noise(o, t, false, 0.09, 0.14 * v, 'bandpass', 3000, 1200, 0.6, 0.001);
    this.tone(o, t, 'sine', 150, 48, 0.2, 0.3 * v, 0.001);
  }
  slap(o: Dest, t: number, m: number, dur: number, v: number, pop = false) {
    const c = this.ctx, f = midi(m), o1 = c.createOscillator(), bp = c.createBiquadFilter(), g = c.createGain();
    o1.type = 'sawtooth'; o1.frequency.setValueAtTime(f * (pop ? 1.03 : 1.015), t); o1.frequency.exponentialRampToValueAtTime(f, t + 0.03);
    bp.type = 'lowpass'; bp.Q.value = pop ? 9 : 6; bp.frequency.setValueAtTime(pop ? 3400 : 2300, t); bp.frequency.exponentialRampToValueAtTime(pop ? 500 : 260, t + Math.min(dur, pop ? 0.12 : 0.2));
    const pk = pop ? 0.22 : 0.3;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(pk * v, t + 0.004); g.gain.exponentialRampToValueAtTime(pk * v * 0.5, t + dur * 0.5); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o1.connect(bp); bp.connect(g); g.connect(o); o1.start(t); o1.stop(t + dur + 0.02);
    this.noise(o, t, false, 0.012, (pop ? 0.16 : 0.1) * v, 'bandpass', pop ? 3200 : 1800, 1500, 1.5, 0.001);
    if (!pop) this.tone(o, t, 'sine', f * 0.5, f * 0.5, dur, 0.2 * v, 0.004);
    o1.onended = () => { o1.disconnect(); bp.disconnect(); g.disconnect(); };
  }
  gated(o: Dest, t: number, v: number) {
    // big-room snare with the tail chopped off: body, crack, then a flat noise bloom that stops dead
    const c = this.ctx, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.white; src.loop = true; f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 0.5;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.4 * v, t + 0.002); g.gain.exponentialRampToValueAtTime(0.17 * v, t + 0.05);
    g.gain.setValueAtTime(0.15 * v, t + 0.16); g.gain.linearRampToValueAtTime(0.0001, t + 0.185);
    src.connect(f); f.connect(g); g.connect(o); src.start(t, Math.random()); src.stop(t + 0.2);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
    this.tone(o, t, 'triangle', 230, 150, 0.1, 0.34 * v, 0.001);
  }

  // ---------- loops ----------
  loopSrc(pink: boolean) { const s = this.ctx.createBufferSource(); s.buffer = pink ? this.pink : this.white; s.loop = true; s.start(0, Math.random()); return s; }
  buildLoops() {
    const c = this.ctx;
    const mk = (v = 0, bus: AudioNode = this.sfxKill) => { const g = c.createGain(); g.gain.value = v; g.connect(bus); return g; };
    // cart: body rumble, caster rattle, tyre skid
    this.gRoll = mk(); this.fRoll = c.createBiquadFilter(); this.fRoll.type = 'lowpass'; this.fRoll.frequency.value = 160; this.fRoll.Q.value = 1.2;
    this.loopSrc(true).connect(this.fRoll); this.fRoll.connect(this.gRoll);
    this.gRattle = mk();
    const rf = c.createBiquadFilter(); rf.type = 'bandpass'; rf.frequency.value = 3300; rf.Q.value = 2.6;
    const trem = c.createGain(); trem.gain.value = 0.5;
    const lfo = c.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 23; const lg = c.createGain(); lg.gain.value = 0.5; lfo.connect(lg); lg.connect(trem.gain); lfo.start();
    this.loopSrc(false).connect(rf); rf.connect(trem); trem.connect(this.gRattle);
    this.gSkid = mk(); this.fSkid = c.createBiquadFilter(); this.fSkid.type = 'bandpass'; this.fSkid.frequency.value = 1150; this.fSkid.Q.value = 7;
    this.loopSrc(false).connect(this.fSkid); this.fSkid.connect(this.gSkid);
    // ride-on motor
    this.gMotor = mk(); this.oMotor = c.createOscillator(); this.oMotor.type = 'sawtooth'; this.oMotor.frequency.value = 60;
    this.fMotor = c.createBiquadFilter(); this.fMotor.type = 'lowpass'; this.fMotor.frequency.value = 500; this.fMotor.Q.value = 3;
    const o2 = c.createOscillator(); o2.type = 'square'; o2.frequency.value = 120.7; const o2g = c.createGain(); o2g.gain.value = 0.3;
    this.oMotor.connect(this.fMotor); o2.connect(o2g); o2g.connect(this.fMotor); this.fMotor.connect(this.gMotor); this.oMotor.start(); o2.start();
    // store bed: air handling + crowd murmur with a slow swell
    this.gAmb = mk(0, this.mx.amb); const af = c.createBiquadFilter(); af.type = 'lowpass'; af.frequency.value = 420;
    this.loopSrc(true).connect(af); af.connect(this.gAmb);
    this.gCrowd = mk(0, this.crowdIn); const cf = c.createBiquadFilter(); cf.type = 'bandpass'; cf.frequency.value = 950; cf.Q.value = 0.7;
    const sw = c.createGain(); sw.gain.value = 0.65; const sl = c.createOscillator(); sl.frequency.value = 0.13; const slg = c.createGain(); slg.gain.value = 0.35; sl.connect(slg); slg.connect(sw.gain); sl.start();
    this.loopSrc(true).connect(cf); cf.connect(sw); sw.connect(this.gCrowd);
    const cs = c.createGain(); cs.gain.value = 0.6; this.gCrowd.connect(cs); cs.connect(this.revIn);
    // low-composure tension: a beating minor second
    this.gTense = mk(); const tf = c.createBiquadFilter(); tf.type = 'lowpass'; tf.frequency.value = 700;
    for (const f of [233.1, 246.9, 116.5]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(tf); o.start(); }
    tf.connect(this.gTense);
    // positional roll loops for the three nearest moving carts
    for (let i = 0; i < 3; i++) {
      const out = c.createGain(), lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 9000;
      let pan: StereoPannerNode | null = null;
      if (typeof c.createStereoPanner === 'function') { pan = c.createStereoPanner(); out.connect(lp); lp.connect(pan); pan.connect(this.sfxKill); }
      else { out.connect(lp); lp.connect(this.sfxKill); }
      this.pool.push({ lv: null, pan, lp, out, cart: -1 });
    }
  }
  setG(i: number, p: AudioParam, v: number, tc = 0.08) {
    if (Math.abs(this.cache[i] - v) < 0.003 && !(v === 0 && this.cache[i] !== 0)) return;
    this.cache[i] = v; p.setTargetAtTime(v, this.ctx.currentTime, tc);
  }
  /** A sampled loop at a level (created on first use once its bank is decoded); null while it isn't. */
  loopAt(l: Loop, key: string, vol: number, dest: AudioNode, rate?: number, tc = 0.08): boolean {
    if (!l.lv) {
      if (vol <= 0.001) return this.sb.has(key);
      l.lv = this.sb.loop(key, dest, { vol, rate, fadeIn: 0.3 });
      return !!l.lv;
    }
    l.lv.set(vol, tc); if (rate !== undefined) l.lv.rate(rate);
    return true;
  }

  frame(w: World, me: number, dt: number, paused: boolean) {
    const c = this.ctx, now = c.currentTime;
    try { voHooks.frame?.(w, me, dt, paused); } catch { /* the voice must never break the frame */ }
    this.sweep(now);
    this.lastFrame = now;
    const ms = w.ms;
    const live = !paused && (ms.phase === 'play' || ms.phase === 'countdown');
    const onAir = ms.phase !== 'ended' ? !paused || ms.phase === 'intro' : true; // the studio is live (beds up)
    const s = me >= 0 ? w.shoppers[me] : undefined;
    let roll = 0, rat = 0, skid = 0, motor = 0, mf = 60, tense = 0, sp = 0, k = 0, onCart = false;
    if (live && s) {
      if (s.state === 'cart' && s.cartId >= 0) {
        const cart = w.carts[s.cartId]; sp = cart.speed; onCart = true;
        k = clamp(sp / 9, 0, 1);
        roll = cart.air ? 0 : 0.5 * Math.sqrt(k); rat = cart.air ? 0 : 0.03 * k + 0.2 * cart.rattle; skid = cart.air ? 0 : 0.13 * cart.skid * clamp(sp / 4, 0, 1);
        this.setG(8, this.fRoll.frequency, 110 + sp * 22, 0.1); this.setG(9, this.fSkid.frequency, 900 + sp * 55, 0.1);
      } else if (s.state === 'ride' && s.rideId >= 0) {
        const r = w.rides[s.rideId]; sp = r.speed; motor = 0.05 + 0.05 * clamp(sp / 12, 0, 1); mf = 55 + sp * 14; roll = 0.2 * clamp(sp / 12, 0, 1); k = clamp(sp / 12, 0, 1);
      }
      if (s.state !== 'ko' && s.state !== 'out' && s.comp < 30) tense = (1 - s.comp / 30) * 0.035;
    }
    // the local cart: recorded roll (gain and rate follow speed), caster rattle and skid; synth while not decoded
    const cart = onCart && s ? w.carts[s.cartId] : undefined;
    const sRoll = this.loopAt(this.roll, 'loop.roll', roll > 0 ? 0.25 + 0.95 * Math.sqrt(k) * (cart?.air ? 0 : 1) : 0, this.sfxKill, 0.78 + 0.42 * k);
    const sRat = this.loopAt(this.rattleL, 'loop.rattle', cart && !cart.air ? 0.12 * k + 0.9 * cart.rattle : 0, this.sfxKill, 0.9 + 0.2 * k, 0.05);
    const sSkid = this.loopAt(this.skidL, 'loop.skid', cart && !cart.air ? 1.1 * cart.skid * clamp(sp / 4, 0, 1) : 0, this.sfxKill, 0.92 + 0.12 * k, 0.04);
    const kg = this.lift.game; // the cart loops stand in for the carts bank
    this.setG(0, this.gRoll.gain, sRoll ? 0 : roll * kg); this.setG(1, this.gRattle.gain, sRat ? 0 : rat * kg, 0.05); this.setG(2, this.gSkid.gain, sSkid ? 0 : skid * kg, 0.05);
    this.setG(3, this.gMotor.gain, motor); if (motor > 0) { this.setG(10, this.oMotor.frequency, mf, 0.08); this.setG(11, this.fMotor.frequency, 320 + sp * 90, 0.1); }
    this.excite = Math.max(0, this.excite - dt * 0.25);
    this.setG(6, this.gTense.gain, tense, 0.3);
    this.beds(w, onAir, paused, dt);
    this.carPool(w, me, live);

    if (live && s) {
      // footsteps on the polished floor
      if (s.state === 'foot' && s.vz === 0 && s.dodgeT <= 0 && s.speed > 0.6) {
        const sprint = s.speed > 6.2;
        this.stride += s.speed * dt;
        const len = s.brace ? 0.7 : sprint ? 1.45 : 1.15;
        if (this.stride >= len) {
          this.stride = 0; this.foot ^= 1;
          const key = s.brace ? 'step.walk' : sprint ? 'step.run' : 'step.walk';
          if (!this.sx(key, undefined, undefined, true, s.brace ? 0.45 : sprint ? 1 : 0.8, { cat: 'step', pri: 2, rate: this.foot ? 1 : 0.96 })) {
            const d = this.flat(0.12, s.brace ? 0.5 : sprint ? 1 : 0.75), p = this.foot ? 1 : 0.9;
            if (s.brace) this.noise(d, now, true, 0.07, 0.2, 'bandpass', 800, 500, 1);
            else {
              this.noise(d, now, true, 0.05, 0.3, 'lowpass', 520 * p, 300, 0.9); this.tone(d, now, 'sine', 120 * p, 70, 0.05, 0.14);
              if (sprint && Math.random() < 0.16) this.tone(d, now + 0.01, 'sine', 1900, 2500, 0.05, 0.035, 0.01);
            }
          } else if (sprint && Math.random() < 0.12) this.sx('step.squeak', undefined, undefined, true, 0.7, { cat: 'step', pri: 2, delay: 0.02 });
        }
      } else this.stride = 0.6;
      // heartbeat under 30 composure
      if (tense > 0) {
        this.beatT -= dt;
        if (this.beatT <= 0) {
          this.beatT = lerp(0.5, 0.95, clamp(s.comp / 30, 0, 1));
          const d = this.flat(0.4, 0.9);
          this.tone(d, now, 'sine', 70, 42, 0.14, 0.5); this.tone(d, now + 0.16, 'sine', 62, 38, 0.16, 0.36);
        }
      } else this.beatT = 0;
      // retag ratchet: mine climbs to the ka-ching, theirs is an alarm on my cart
      if (this.rtOn) {
        const th = w.shoppers[this.rtBy];
        if (!th || !th.act || th.act.kind !== 'retag') this.rtOn = false;
        else if (now >= this.rtNext) {
          const p = clamp(th.act.t / Math.max(0.1, th.act.dur), 0, 1);
          const d = this.flat(0.2, 1);
          if (this.rtMine) { this.tone(d, now, 'square', 500 + 900 * p, 420 + 800 * p, 0.035, 0.1, 0.001); this.noise(d, now, false, 0.02, 0.12, 'highpass', 4000, 4000, 0.7, 0.001); this.rtNext = now + lerp(0.13, 0.045, p); }
          else { this.tone(d, now, 'square', this.rtN++ % 2 ? 880 : 1175, 0, 0.11, 0.13, 0.002); this.rtNext = now + lerp(0.26, 0.13, p); }
        }
      }
    } else this.rtOn = false;
    if (live) this.footsteps(w, me, dt);

    // a cart closing fast on a shopper: the audience sees it coming
    if (live && s && ms.phase === 'play') {
      this.ramPoll -= dt;
      if (this.ramPoll <= 0) { this.ramPoll = 0.1; this.predictRam(w, me); }
    }
    if (this.antic && now > this.antic.until) { this.antic = null; this.swellTo = 0; }

    // lead change (Toy Run): a sting, with enough hysteresis that a see-saw is not a drum solo
    if (live && w.mode === 'toyrun' && ms.phase === 'play') {
      this.leadPoll -= dt;
      if (this.leadPoll <= 0) {
        this.leadPoll = 1;
        let top = -1, best = 0, second = 0;
        for (const o of w.shoppers) { if (o.score > best) { second = best; best = o.score; top = o.id; } else if (o.score > second) second = o.score; }
        if (top >= 0 && best >= 5 && best > second && top !== this.leadId) {
          const first = this.leadId < 0; this.leadId = top;
          if (!first && now - this.leadAt > 18 && w.time > 40 && ms.duration - w.time > 70) {
            this.leadAt = now;
            if (!this.mus.stinger('leader_change')) {
              const f = this.flat(1.2, top === me ? 1 : 0.6, this.sfxKill);
              this.orch(f, now, 55, 0.8); this.orch(f, now + 0.2, 60, 0.9);
              if (top === me) this.bell(f, now + 0.42, 1568, 0.5, 0.1);
            }
            if (top === me) this.crowd('cheer', 0.6, 0.3); else this.crowd('ooh', 0.45, 0.2);
          }
        }
      }
    } else if (ms.phase !== 'play') { this.leadId = -1; this.leadAt = -99; }

    // music follows the match: produced stems by intensity, the generative band when they aren't decoded
    if (ms.phase === 'play') {
      let prog = w.time / (w.mode === 'lss' ? CARPET_AT : Math.max(60, ms.duration));
      if (w.mode === 'lss') { let alive = 0; for (const o of w.shoppers) if (o.state !== 'out') alive++; prog = Math.max(prog, (w.shoppers.length - alive) / Math.max(1, w.shoppers.length - 1)); }
      const lowComp = s && s.state !== 'out' && s.comp < 35 ? 0.12 : 0;
      const target = clamp(0.62 * clamp(prog, 0, 1) + 0.5 * this.excite + lowComp, 0, 1);
      this.inten += (target - this.inten) * Math.min(1, dt * (target > this.inten ? 0.8 : 0.25));
    } else if (ms.phase !== 'ended') this.inten = 0;
    this.musicFrame(w, me, now, paused);
  }

  /** Store ambience and air handling everywhere; the audience murmur from the Demo Court, louder near it and as the show heats up. */
  beds(w: World, onAir: boolean, paused: boolean, dt: number) {
    const ms = w.ms, ended = ms.phase === 'ended';
    const pauseK = paused && !ended && ms.phase !== 'intro' ? 0.3 : 1;
    const sw = Math.max(this.swellTo, this.swellBase);
    this.swell += (sw - this.swell) * Math.min(1, dt * (sw > this.swell ? 2.2 : 0.8));
    const near = this.courtNear();
    const last = ms.phase === 'play' && ((w.mode === 'toyrun' && ms.duration - w.time <= 60) || ms.carpetOn); // the final minute
    const heat = clamp(this.excite + this.swell + (ended ? 0.6 : 0) + (ms.phase === 'intro' ? 0.5 : 0) + (last ? 0.25 : 0), 0, 1.3);
    const on = onAir ? pauseK : 0;
    const sStore = this.loopAt(this.bedStore, 'bed.store', on * 1.0, this.mx.amb, undefined, 0.5);
    const sRoom = this.loopAt(this.bedRoom, 'bed.room', on * 1.0, this.mx.amb, undefined, 0.5);
    const sCalm = this.loopAt(this.bedCalm, 'bed.crowd.calm', on * near * (0.95 - 0.45 * clamp(heat, 0, 1)), this.crowdIn, undefined, 0.6);
    const sHot = this.loopAt(this.bedHot, 'bed.crowd.excited', on * near * clamp(0.1 + 0.75 * heat, 0, 1.1), this.crowdIn, undefined, 0.35);
    // synth stand-ins while the beds decode
    this.setG(4, this.gAmb.gain, sStore || sRoom ? 0 : on * 0.07, 0.4);
    this.setG(5, this.gCrowd.gain, sCalm || sHot ? 0 : on * (0.04 + 0.07 * this.excite) * this.lift.bed, 0.4);
    // the galleries are behind walls once you leave the court: darker and from its direction
    const t = this.ctx.currentTime;
    this.crowdLp.frequency.setTargetAtTime(lerp(2600, 18000, (near - 0.25) / 0.75), t, 0.3);
    if (this.crowdPan) {
      const dx = COURT - this.lx, dy = COURT - this.ly, d = Math.hypot(dx, dy);
      const fx = Math.cos(this.lyaw), fy = Math.sin(this.lyaw);
      const side = d > 1 ? (dx * -fy + dy * fx) / d : 0;
      this.crowdPan.pan.setTargetAtTime(clamp(side, -1, 1) * 0.55 * (1 - near), t, 0.25);
    }
  }
  /** Roll loops on the three nearest moving carts (not the local one), positioned like the one-shots. */
  carPool(w: World, me: number, live: boolean) {
    if (!this.sb.has('loop.roll')) return;
    const mine = me >= 0 && w.shoppers[me]?.state === 'cart' ? w.shoppers[me].cartId : -1;
    const cand: { id: number; d: number }[] = [];
    if (live) for (const c of w.carts) {
      if (c.id === mine || c.speed < 1.2 || c.air) continue;
      const d = Math.hypot(c.x - this.lx, c.y - this.ly);
      if (d < 18) cand.push({ id: c.id, d });
    }
    cand.sort((a, b) => a.d - b.d); cand.length = Math.min(cand.length, 3);
    for (const v of this.pool) if (v.cart >= 0 && !cand.some(c => c.id === v.cart)) { v.cart = -1; v.lv?.set(0, 0.15); }
    for (const c of cand) if (!this.pool.some(v => v.cart === c.id)) { const v = this.pool.find(p => p.cart < 0); if (v) v.cart = c.id; }
    const t = this.ctx.currentTime, fx = Math.cos(this.lyaw), fy = Math.sin(this.lyaw);
    for (const v of this.pool) {
      if (v.cart < 0) continue;
      const c = w.carts[v.cart], dx = c.x - this.lx, dy = c.y - this.ly, d = Math.hypot(dx, dy), k = clamp(c.speed / 9, 0, 1);
      if (!v.lv) { v.lv = this.sb.loop('loop.roll', v.out, { vol: 0, fadeIn: 0.05 }); if (!v.lv) continue; }
      const fade = d > 13 ? clamp((18 - d) / 5, 0, 1) : 1;
      v.lv.set((0.9 * Math.sqrt(k) * fade) / (1 + (d / 6) * (d / 6)), 0.1); v.lv.rate(0.78 + 0.42 * k);
      v.lp.frequency.setTargetAtTime(clamp(17000 * Math.exp(-d / 9), 900, 17000), t, 0.1);
      if (v.pan) v.pan.pan.setTargetAtTime(clamp((dx * -fy + dy * fx) / Math.max(d, 2.5), -1, 1) * 0.85, t, 0.08);
    }
  }
  /** Other shoppers' footsteps within earshot (quiet, stealable). */
  footsteps(w: World, me: number, dt: number) {
    if (!this.sb.has('step.run')) return;
    for (const o of w.shoppers) {
      if (o.id === me || o.id >= this.oStride.length) continue;
      if (o.state !== 'foot' || o.vz !== 0 || o.speed < 1.5) { this.oStride[o.id] = 0.5; continue; }
      const d = Math.hypot(o.x - this.lx, o.y - this.ly);
      if (d > 11) continue;
      this.oStride[o.id] += o.speed * dt;
      const sprint = o.speed > 6.2;
      if (this.oStride[o.id] >= (sprint ? 1.45 : 1.15)) {
        this.oStride[o.id] = 0;
        this.sx(sprint ? 'step.run' : 'step.walk', o.x, o.y, false, 0.6, { cat: 'step', pri: 0 });
      }
    }
  }
  /** My cart about to hit a shopper, or a cart about to hit me: anticipation for the ram that may follow. */
  predictRam(w: World, me: number) {
    const s = w.shoppers[me]; if (!s) return;
    const test = (cx: number, cy: number, vx: number, vy: number, tx: number, ty: number) => {
      const v = Math.hypot(vx, vy); if (v < 5.5) return false;
      const rx = tx - cx, ry = ty - cy, along = (rx * vx + ry * vy) / v, lat = Math.abs(rx * vy - ry * vx) / v;
      return along > 0.5 && along < v * 0.55 && lat < 1.3;
    };
    if (s.state === 'cart' && s.cartId >= 0) {
      const c = w.carts[s.cartId];
      for (const o of w.shoppers) if (o.id !== me && o.state === 'foot' && test(c.x, c.y, c.vx, c.vy, o.x, o.y)) { this.anticipate('ram', me, 0.9, 0.85); return; }
    } else if (s.state === 'foot') {
      for (const c of w.carts) if (c.driver >= 0 && c.driver !== me && test(c.x, c.y, c.vx, c.vy, s.x, s.y)) { this.anticipate('ram', c.driver, 0.9, 0.85); return; }
    }
  }

  // ---------- music state ----------
  stopSynth(fade = 0.25) {
    const now = this.ctx.currentTime;
    if (this.track) { const o = this.track.out; o.gain.cancelScheduledValues(now); o.gain.setTargetAtTime(0, now, fade); this.fading.push({ out: o, end: now + fade * 5 + 0.3 }); this.track = null; }
  }
  startSynth(name: TrackName) {
    const c = this.ctx, now = c.currentTime;
    this.stopSynth();
    if (name === 'off') return;
    const out = c.createGain(); out.gain.value = 0; out.gain.setTargetAtTime(SYNTH_GAIN[name], now, 0.25); out.connect(this.mx.music);
    const bpm = name === 'menu' ? 104 : name === 'results' ? 96 : 128;
    this.track = { name, out, bpm, swing: name === 'menu' ? 0.2 : name === 'results' ? 0.12 : 0.06, step: 0, grid: now + 0.08, seed: this.seedBase++ };
  }
  /** Scene changes from music(): the menu and results cues start at once; a match arms its intro → horn flow. */
  startTrack(name: TrackName) {
    const now = this.ctx.currentTime, prev = this.playing;
    const fresh = this.trackScene !== this.sceneId; this.trackScene = this.sceneId;
    this.playing = name;
    if (name !== 'results') this.bandAt = 0; // nothing left to follow an end sting
    const inMatch = (n: TrackName) => n === 'match' || n === 'final';
    if (name === 'off') { this.stopSynth(); this.mus.stop(0.8); this.mus.cutSting(now, 0.3); this.prod = null; this.armed = false; return; }
    if (inMatch(name)) {
      if (!inMatch(prev) || fresh) {
        // entering a match: the menu goes, the match decodes, the produced flow waits for the match phases
        this.seq = freshSeq(); this.held = false;
        this.mus.stop(0.8); this.mus.cutSting(now, 0.2); this.prod = null; this.stopSynth();
        this.mus.newMatch(); // the bed opens on bed A, on its base layers (not on the last match's final-minute intensity)
        void this.mus.prepare('match'); void this.sb.load(LAZY); void this.mus.loadStingers();
        // the menu and results go once the fade is over; so does a final minute left over from a restarted match
        // (asked for again at 150 s left), unless this match is short enough to have asked for it already
        const sid = this.sceneId;
        setTimeout(() => {
          if (this.sceneId !== sid || !(this.playing === 'match' || this.playing === 'final')) return;
          this.mus.release('menu'); this.mus.release('results');
          if (!this.seq.finalAsked && this.prod !== 'final') this.mus.release('final');
        }, 2000);
        this.armed = true; this.armedAt = now;
        if (name === 'final') void this.mus.prepare('final');
        return;
      }
      if (name === 'final' && this.prod === 'match') {
        // the last-minute switch on the produced stems: wait (still on the match, flat out) until the final is in
        void this.mus.prepare('final');
        // the match stems go once the crossfade is over (the results decode at 40 s left, after they are gone)
        // (only if the final is still on in the same match: a restart inside those 6 s has already re-armed the match
        // stems, and releasing them under the new match's intro left it on the band; notes/wave3-audio-report.md)
        if (this.mus.ready('final') && this.mus.toFinal()) {
          this.prod = 'final';
          const sid = this.sceneId;
          setTimeout(() => { if (this.sceneId === sid && this.prod === 'final') this.mus.release('match'); }, 6000);
        } else this.playing = 'match';
        return;
      }
      if (this.armed || this.prod) return;
      this.startSynth(name); // the generative band: match ↔ final
      return;
    }
    // menu / results
    this.armed = false;
    if (name === 'results' && (this.prod === 'results' || this.track?.name === 'results')) return; // already rolling from the end sequence
    // out of a match (a quit): its beds and final go before this cue decodes, not 2.5 s after it starts
    if (inMatch(prev)) { this.mus.stop(0.9); this.prod = null; this.mus.release('match'); this.mus.release('final'); }
    void this.mus.prepare(name as Cue);
    if (this.mus.ready(name as Cue)) {
      this.stopSynth(); this.mus.cutSting(now, 0.5);
      this.mus.play(name as Cue, now + 0.05, 0, 0.05, 0.9); this.prod = name as Cue;
      this.releaseExcept(name as Cue);
      return;
    }
    this.mus.stop(0.9); this.prod = null; this.stopSynth();
    this.synthWait = now + (name === 'menu' ? 2.5 : 1.2); // give a decoding cue a moment before the band stands in
  }
  releaseExcept(keep: Cue) {
    setTimeout(() => { for (const c of ['menu', 'match', 'final', 'results'] as Cue[]) if (c !== keep && this.prod === keep) this.mus.release(c); }, 2500);
  }
  /** Deferred starts for menu/results (25 ms clock): produced as soon as decoded, the band after a short wait. */
  musicTick(now: number) {
    this.mus.tick(now); // the match bed's A/B passes
    const name = this.playing;
    // a match that ended on the synth sting (no produced stinger): the band's results tune follows it
    if (this.bandAt && now >= this.bandAt) { this.bandAt = 0; if (!this.prod && !this.track) this.startSynth('results'); }
    if (name === 'menu' || name === 'results') {
      if (this.prod !== name && this.mus.ready(name)) {
        const fromBand = !!this.track;
        this.stopSynth(fromBand ? 0.4 : 0.1);
        this.mus.play(name, now + 0.05, 0, fromBand ? 1.2 : 0.05, 0.9); this.prod = name;
        this.releaseExcept(name);
      } else if (this.prod !== name && !this.track && (now >= this.synthWait || this.mus.missing)) this.startSynth(name);
    }
    // a match armed but no frames coming (a test driving music() on its own): start the bed right away
    if (this.armed && !this.held && now - this.armedAt > 0.5 && now - this.lastFrame > 0.5 && !document.hidden) {
      const cue: Cue = name === 'final' ? 'final' : 'match';
      if (this.mus.ready(cue)) { this.mus.play(cue, now + 0.05, 0); this.prod = cue; this.armed = false; }
      else if (!this.mus.loading(cue) && !this.retry(cue)) { this.armed = false; this.startSynth(name); }
    }
  }
  /** An armed match whose cue is neither decoded nor decoding (released under it, or a decode that failed): decode it
   *  again, once per match, before the band stands in. True while that retry is the answer. */
  retry(cue: Cue): boolean {
    if (this.seq.retried || this.mus.missing) return false;
    this.seq.retried = true;
    void this.mus.prepare(cue);
    return true;
  }
  /** A pause holds the sim, not the audio clock: what was scheduled ahead against the sim (the match bed and the
   *  round-start stinger waiting for the horn, the buzzer stinger waiting for the buzzer) comes off, and the armed flow
   *  sets it up again from where the sim stands when play resumes. */
  hold(now: number) {
    this.held = true;
    this.mus.holdDue(); // the final minute's due time moves with the clock from now (a hidden tab sends no frames)
    const m = this.mus.cur;
    if (m && m.start > now + 0.005 && (m.cue === 'match' || m.cue === 'final')) { this.mus.stop(0.02); this.prod = null; this.armed = true; this.armedAt = now; }
    if (this.mus.cutAhead(['round_start', 'final_buzzer'])) { this.seq.buzz = false; this.seq.buzzTail = 0; }
  }
  /** The match flow, frame by frame: show intro, round start on the horn, final minute, the buzzer, results. */
  musicFrame(w: World, me: number, now: number, paused: boolean) {
    const ms = w.ms;
    const held = paused && ms.phase !== 'ended' && this.want === 'match';
    if (held && !this.held) this.hold(now);
    this.held = held;
    let eff = this.want;
    if (eff === 'match' && ms.phase === 'play' && ((w.mode === 'toyrun' && ms.duration - w.time <= 60) || ms.carpetOn)) eff = 'final';
    if (this.want === 'match' && ms.phase === 'play') {
      const left = w.mode === 'toyrun' ? ms.duration - w.time : w.mode === 'lss' ? CARPET_AT - w.time : 1e9;
      // asked for with when the final minute is due: the bed keeps alternating until then (music.ts, holdFinal); the
      // due time is kept current, as a pause holds the sim but not the audio clock
      if (left < 150 && !this.seq.finalAsked) { this.seq.finalAsked = true; void this.mus.prepare('final', w.mode === 'toyrun' ? left - 60 : left); }
      else if (left < 150) this.mus.finalDueIn(w.mode === 'toyrun' ? left - 60 : left, held);
      if (left < 40 && !this.seq.resultsAsked) { this.seq.resultsAsked = true; void this.mus.prepare('results'); }
    }
    if (this.want === 'match' && w.mode === 'toyrun' && ms.duration <= 150 && !this.seq.finalAsked) { this.seq.finalAsked = true; void this.mus.prepare('final'); }
    if (eff !== this.playing && !(eff === 'match' && this.playing === 'final')) this.startTrack(eff);
    if (this.want !== 'match') return;
    const cue: Cue = eff === 'final' ? 'final' : 'match';
    if (this.armed && !held) {
      if (ms.phase === 'intro' && !this.seq.intro) {
        this.seq.intro = true;
        if (this.mus.stinger('show_intro', now + 0.35)) this.crowd('cheer', 0.8, 2.9); else this.crowd('cheer', 0.7, 0.4);
      }
      if (!this.mus.ready(cue) && !this.mus.loading(cue)) { if (!this.retry(cue)) { this.armed = false; this.startSynth(eff); } } // nothing produced: the band
      else if (ms.phase === 'countdown' && this.mus.ready(cue)) {
        if (this.mus.roundStart(cue, now + Math.max(0.05, 3 - ms.t))) { this.prod = cue; this.armed = false; }
      } else if (ms.phase === 'play' || ms.phase === 'ended') {
        if (this.mus.ready(cue)) { this.mus.play(cue, now + 0.05, 0, 0.3); this.prod = cue; this.armed = false; }
        else if (ms.phase === 'ended' || ms.t > 2) { this.armed = false; this.startSynth(eff); }
      }
    } else if (!this.prod && this.track && ms.phase === 'play' && this.mus.ready(cue)) {
      // the band was standing in: the produced bed takes over with a one-second crossfade
      this.stopSynth(0.35); this.mus.play(cue, now + 0.05, 0, 1.0); this.prod = cue;
    }
    // Toy Run: the buzzer stinger is scheduled so its hit lands on the buzzer
    if (w.mode === 'toyrun' && ms.phase === 'play' && this.prod && !this.seq.buzz && !held) {
      const sd = this.mus.stingDef('final_buzzer'), left = ms.duration - w.time;
      if (sd && this.mus.hasSting('final_buzzer') && left <= sd.hitAt + 0.05) {
        const T = now + left - sd.hitAt, r = this.mus.stinger('final_buzzer', Math.max(now, T), Math.max(0, now - T));
        if (r) { this.seq.buzz = true; this.seq.buzzTail = r.tail; }
      }
    }
    if (ms.phase === 'play') this.mus.setIntensity(eff === 'final' ? 1 : this.inten);
  }
  /** The staged ending (finale.ts): the bed stops with the buzzer, and the winner's or loser's stinger waits for the
   *  podium ('end' sent again once this is off). */
  holdEnd = false;
  hold4show(on: boolean) {
    this.holdEnd = on;
    if (!on) return;
    const now = this.ctx.currentTime;
    if (this.prod === 'match' || this.prod === 'final') { this.mus.stop(0.3, now); this.prod = null; }
    if (this.track && (this.track.name === 'match' || this.track.name === 'final')) this.stopSynth(0.15);
    this.armed = false; this.swellTo = 0; this.swellBase = 0;
  }
  /** The ending's own sounds: a wipe, the slowed-down blow of the replay, a drum roll, a place called, a confetti cannon. */
  showSound(id: ShowSound) {
    const now = this.ctx.currentTime;
    switch (id) {
      case 'wipe': {
        const f = this.flat(0.8, 1);
        this.noise(f, now, false, 0.42, 0.2, 'bandpass', 420, 5200, 1.1, 0.2); this.noise(f, now + 0.2, true, 0.34, 0.16, 'lowpass', 2600, 300, 0.8, 0.05);
        this.tone(f, now, 'sine', 180, 720, 0.3, 0.07, 0.1);
        break;
      }
      case 'slam': {
        const f = this.flat(1.6, 1);
        this.tone(f, now, 'sine', 96, 27, 1.2, 0.75, 0.004); this.tone(f, now, 'triangle', 170, 40, 0.5, 0.25, 0.003);
        this.noise(f, now, true, 0.7, 0.5, 'lowpass', 900, 90, 0.8, 0.004); this.noise(f, now, false, 0.05, 0.25, 'bandpass', 1500, 600, 0.9, 0.001);
        this.duck(0.35, 1.0); this.last['cr:ooh'] = -99; this.crowd('ooh', 0.9, 0.12);
        break;
      }
      case 'roll': {
        const f = this.flat(1.7, 1);
        for (let i = 0; i < 30; i++) { const t = now + i * 0.042, v = 0.16 + 0.5 * (i / 30); this.noise(f, t, false, 0.07, 0.2 * v, 'bandpass', 1900, 1500, 0.7, 0.001); this.tone(f, t, 'triangle', 200, 150, 0.05, 0.12 * v, 0.001); }
        this.crowd('gasp', 0.6, 0.1);
        break;
      }
      case 'place': { const f = this.flat(1, 0.7); this.orch(f, now, 53, 0.8); this.orch(f, now + 0.16, 58, 0.9); this.crowd('clap', 0.8, 0.1); break; }
      case 'cannon': {
        const f = this.flat(1, 1);
        for (const t of [now, now + 0.07]) { this.noise(f, t, false, 0.16, 0.5, 'lowpass', 3200, 300, 0.8, 0.001); this.tone(f, t, 'sine', 160, 45, 0.18, 0.5, 0.002); }
        this.noise(f, now + 0.1, false, 0.6, 0.06, 'highpass', 4000, 6500, 0.7, 0.05);
        break;
      }
    }
  }
  /** The buzzer / end of a match: the bed stops on the hit, winner or loser stinger, results from its tail. Returns
   *  whether a produced stinger plays; a Toy Run asks twice (buzzer, then end in the same tick) and gets the same answer. */
  endMusic(w: World, me: number): boolean {
    if (this.seq.ended) return this.seq.stung;
    this.seq.ended = true;
    const now = this.ctx.currentTime, won = me >= 0 && w.ms.winners.includes(me);
    if (this.prod === 'match' || this.prod === 'final') { this.mus.stop(0.3, now); this.prod = null; }
    if (this.track && (this.track.name === 'match' || this.track.name === 'final')) this.stopSynth(0.15);
    const name: Sting = won ? 'winner' : 'loser';
    const r = this.mus.hasSting(name) ? this.mus.stinger(name, this.seq.buzz ? Math.max(now + 0.2, this.seq.buzzTail) : now + 0.3) : null;
    // no produced stinger: the 'end' event plays the synth sting (2.2 s), and the band's results tune comes in after it
    if (!r) { this.bandAt = now + 2.2; return false; }
    this.seq.stung = true;
    const rd = this.mus.def('results');
    if (rd && this.mus.ready('results')) { this.mus.play('results', r.tail, rd.loopStart, 0.5, 0.3); this.prod = 'results'; this.releaseExcept('results'); }
    return true;
  }

  // ---------- events ----------
  event(ev: SimEvent, w: World, me: number) {
    const c = this.ctx, now = c.currentTime;
    const S = w.shoppers, a = ev.a ?? -1, b = ev.b ?? -1;
    const sa = a >= 0 ? S[a] : undefined, sb = b >= 0 ? S[b] : undefined;
    const hasMe = me >= 0 && me < S.length; // attract camera passes -1: nothing is 'local' then
    const mine = hasMe && a === me, onMe = hasMe && b === me, meK = hasMe ? String(me) : '?';
    // a shopper-anchored voice
    const at = (who: typeof sa, local: boolean, dur: number, vol = 1, key?: string, gap = 0.05): Dest | null => {
      if (!local && key && !this.throttle(key, gap)) return null;
      if (local) return this.spot(0, 0, true, dur, vol);
      if (ev.x !== undefined && ev.y !== undefined && ev.type !== 'hurt' && ev.type !== 'contact') return this.spot(ev.x, ev.y, false, dur, vol);
      if (!who) return null;
      return this.spot(who.x, who.y, false, dur, vol);
    };
    // the recorded version of a shopper-anchored voice: false when it isn't decoded (the synth recipe plays instead)
    const smp = (key: string, who: typeof sa, local: boolean, vol = 1, tkey?: string, gap = 0.05, o: SxOpts = {}): boolean => {
      if (!this.sb.has(key)) return false;
      if (!local && tkey && !this.throttle(tkey, gap)) return true;
      if (local) return this.sx(key, undefined, undefined, true, vol, o);
      if (ev.x !== undefined && ev.y !== undefined && ev.type !== 'hurt' && ev.type !== 'contact') return this.sx(key, ev.x, ev.y, false, vol, o);
      if (!who) return true;
      return this.sx(key, who.x, who.y, false, vol, o);
    };
    const cartAt = (id: number, dur: number, vol = 1, key?: string, gap = 0.06): [Dest | null, boolean] => {
      const cart = id >= 0 ? w.carts[id] : undefined;
      const local = !!cart && cart.driver === me && me >= 0;
      if (!local && key && !this.throttle(key, gap)) return [null, false];
      const x = ev.x ?? cart?.x ?? this.lx, y = ev.y ?? cart?.y ?? this.ly;
      return [this.spot(x, y, local, dur, vol), local];
    };
    const cartSmp = (sk: string, id: number, vol = 1, key?: string, gap = 0.06, o: SxOpts = {}): [boolean, boolean] => {
      const cart = id >= 0 ? w.carts[id] : undefined;
      const local = !!cart && cart.driver === me && me >= 0;
      if (!this.sb.has(sk)) return [false, local];
      if (!local && key && !this.throttle(key, gap)) return [true, local];
      return [this.sx(sk, ev.x ?? cart?.x ?? this.lx, ev.y ?? cart?.y ?? this.ly, local, vol, o), local];
    };
    const loc = (dur: number, vol = 1) => this.spot(0, 0, true, dur, vol)!;
    const near = (who: typeof sa, r = 14) => !!who && Math.hypot(who.x - this.lx, who.y - this.ly) < r;
    const big = (mine || onMe) && this.mus.hasSting('big_hit') ? () => this.mus.stinger('big_hit') : () => null;
    let d: Dest | null;
    // a blow going home. Heard once: when it is seen to land, or, if nothing was shown of that, when the match says so
    const smack = (k: string, step: number) => {
      const local = mine || onMe;
      if (ev.felt) return;
      switch (k) {
        case 'jab': case 'haymaker': {
          const n = k === 'haymaker' ? 3 : step;
          if (smp(n >= 3 ? 'jabHit.big' : 'jabHit', sb, local, 1.1, 'jabHit', 0.04, { cat: 'hit', rate: n === 2 ? 1.06 : 1 })) return;
          d = at(sb, local, 0.45, 1.1, 'jabHit', 0.04);
          if (d) { if (n >= 3) this.pow(d, now, 1); else this.bap(d, now, 0.9, n === 2 ? 1.18 : 1); }
          return;
        }
        case 'charge':
          if (smp('chargeHit', sb, local, 1.15, 'chargeHit', 0.06, { cat: 'hit' })) return;
          d = at(sb, local, 0.5, 1.15, 'chargeHit', 0.06);
          if (d) { this.whoosh(d, now, 1, 300, 1400, 0.14); this.pow(d, now + 0.02, 0.9); this.thunk(d, now + 0.03, 1, 0.6); }
          return;
        case 'tackle':
          if (smp('tackleHit', sb, local, 1.2, 'tackleHit', 0.08, { cat: 'hit' })) { smp('knockdown', sb, local, 0.8, undefined, 0, { cat: 'hit', delay: 0.11 }); return; }
          d = at(sb, local, 0.7, 1.2, 'tackleHit', 0.08);
          if (d) { this.thud(d, now, 1); this.thud(d, now + 0.11, 0.7); this.tone(d, now + 0.02, 'sine', 620, 280, 0.16, 0.14, 0.004); }
          return;
        case 'bat': case 'homer':
          if (smp('batHit', sb, local, 1.1, 'batHit', 0.05, { cat: 'hit' })) return;
          d = at(sb, local, 0.35, 1.1, 'batHit'); if (!d) return;
          this.tone(d, now, 'sine', 430, 150, 0.17, 0.5); this.tone(d, now, 'triangle', 860, 300, 0.09, 0.2); this.noise(d, now, true, 0.07, 0.3, 'lowpass', 900, 400, 0.8);
          return;
        case 'noodle':
          if (smp('noodleHit', sb, local, 1, 'noodleHit', 0.04, { cat: 'hit' })) return;
          d = at(sb, local, 0.25, 1, 'noodleHit', 0.04); if (!d) return;
          this.noise(d, now, false, 0.05, 0.45, 'bandpass', 950, 700, 2.2, 0.001); this.tone(d, now, 'sine', 250, 195, 0.09, 0.4, 0.001); this.tone(d, now, 'triangle', 500, 390, 0.05, 0.12, 0.001);
      }
    };
    switch (ev.type) {
      case 'contact': smack(ev.k!, ev.n ?? 1); break;
      case 'grab': case 'pickup': {
        if (!smp(ev.type === 'pickup' ? 'pickup' : 'grab', sa, mine, mine ? 1 : 0.85, 'grab', 0.06)) {
          d = at(sa, mine, 0.25, 1, 'grab', 0.06); if (!d) break;
          this.thunk(d, now, mine ? 0.9 : 0.7, ev.type === 'pickup' ? 0.85 : 1);
        }
        if (mine) {
          this.combo = now - this.comboT < 1.3 ? Math.min(this.combo + 1, 12) : 0; this.comboT = now;
          const f = midi(76 + PENTA[this.combo % 5] + 12 * Math.floor(this.combo / 5)), o = loc(0.2);
          this.tone(o, now + 0.02, 'triangle', f, f, 0.12, 0.1, 0.003); this.tone(o, now + 0.02, 'sine', f * 2, f * 2, 0.07, 0.04, 0.002);
        }
        break;
      }
      case 'load': case 'binLoad':
        if (!smp(ev.type === 'binLoad' ? 'binLoad' : 'load', sa, mine, 0.95, 'load')) {
          d = at(sa, mine, 0.25, 1, 'load'); if (!d) break;
          this.thunk(d, now, 0.7, 0.72); this.noise(d, now + 0.02, false, 0.05, 0.1, 'bandpass', 3000, 2400, 3, 0.002);
        }
        if (mine) { const o = loc(0.15); this.tone(o, now + 0.03, 'triangle', ev.type === 'binLoad' ? 392 : 330, ev.type === 'binLoad' ? 392 : 330, 0.09, 0.06); }
        break;
      case 'unload': case 'binTake': {
        const robbed = ev.type === 'binTake' && ev.k === meK && !mine;
        if (!smp(ev.type === 'binTake' ? 'binTake' : 'unload', sa, mine || robbed, 0.9, 'unload')) {
          d = at(sa, mine || robbed, 0.3, 1, 'unload'); if (!d) break;
          this.thunk(d, now, 0.6, 1.2); this.tone(d, now + 0.02, 'triangle', 300, 430, 0.08, 0.06);
        }
        if (robbed) { const o = loc(0.4); this.tone(o, now + 0.05, 'square', 740, 0, 0.09, 0.1); this.tone(o, now + 0.17, 'square', 587, 0, 0.12, 0.1); this.crowd('boo', 0.45); }
        break;
      }
      case 'dropItem': if (!smp('dropItem', sa, mine, 0.8, 'drop', 0.05, { delay: 0.1 })) { d = at(sa, mine, 0.2, 0.8, 'drop'); if (d) this.thunk(d, now + 0.12, 0.6, 0.8); } break;
      case 'spill': {
        const n = Math.min(8, ev.n ?? 3);
        const [played, local] = cartSmp('spill', a, 1.1, 'spill', 0.2, { cat: 'hit' });
        if (played) { for (let i = 0; i < Math.min(4, n); i++) cartSmp('dropItem', a, 0.55, undefined, 0, { delay: 0.12 + i * 0.09 + Math.random() * 0.05, cat: 'world', pri: 1 }); }
        else {
          const [dd, loc2] = cartAt(a, 1.1, 1.1, 'spill', 0.2); if (!dd) break;
          this.crash(dd, now, loc2 || (hasMe && S[me].cartId === a) ? 1 : 0.8);
          for (let i = 0; i < n; i++) this.thunk(dd, now + 0.08 + i * 0.07 + Math.random() * 0.05, 0.55, 0.7 + Math.random() * 0.6);
        }
        if (hasMe && w.carts[a] && w.carts[a].owner === me && !local) { const f = this.flat(0.5); this.tone(f, now, 'square', 740, 0, 0.09, 0.1); this.tone(f, now + 0.12, 'square', 554, 0, 0.14, 0.1); }
        if (n >= 3) this.crowd('ooh', 0.5 * this.heed(ev.x, ev.y, local)); else this.excite = Math.min(1, this.excite + 0.3);
        break;
      }
      case 'shove': if (!smp('jab', sa, mine, 0.9, 'shove')) { d = at(sa, mine, 0.2, 0.9, 'shove'); if (d) this.whoosh(d, now, 0.8, 500, 1500, 0.12); } break;
      case 'shoveHit':
        if (!smp((ev.n ?? 1) >= 2 ? 'jabHit.big' : 'jabHit', sb, mine || onMe, 1, 'shoveHit', 0.05, { cat: 'hit' })) {
          d = at(sb, mine || onMe, 0.25, 1, 'shoveHit'); if (!d) break;
          this.tone(d, now, 'sine', 170, 70, 0.13, 0.5); this.noise(d, now, true, 0.08, 0.35, 'lowpass', 700, 300, 0.8);
          if ((ev.n ?? 1) >= 2) this.clack(d, now + 0.02, 0.8, 0.7);
        }
        break;
      case 'swing': {
        const key = ev.k === 'bat' ? 'swing.bat' : ev.k === 'homer' ? 'swing.homer' : ev.k === 'noodle' ? 'swing.noodle' : ev.k === 'gunk' || ev.k === 'marbles' ? 'throw' : 'swing';
        const delay = ev.k === 'bat' ? 0.15 : ev.k === 'homer' ? 0.08 : ev.k === 'noodle' ? 0.03 : 0.1;
        if (smp(key, sa, mine, 0.9, 'swing', 0.05, { delay })) break;
        d = at(sa, mine, 0.4, 0.9, 'swing'); if (!d) break;
        if (ev.k === 'bat') this.whoosh(d, now + 0.18, 1, 300, 1300, 0.26);
        else if (ev.k === 'homer') { this.whoosh(d, now + 0.1, 1.2, 220, 1600, 0.34); this.tone(d, now + 0.1, 'sine', 160, 380, 0.3, 0.08, 0.05); }
        else if (ev.k === 'noodle') { this.noise(d, now + 0.04, false, 0.14, 0.26, 'bandpass', 420, 900, 3, 0.04); this.tone(d, now + 0.04, 'sine', 260, 340, 0.12, 0.05, 0.03); }
        else if (ev.k === 'gunk') { this.whoosh(d, now + 0.1, 0.7, 500, 1500, 0.2); this.tone(d, now + 0.1, 'sine', 300, 180, 0.12, 0.12, 0.01); }
        else if (ev.k === 'marbles') { this.rattle(d, now, 0.7, 0.2); this.whoosh(d, now + 0.05, 0.4, 900, 2000, 0.12); }
        else this.whoosh(d, now + 0.12, 0.7, 700, 1800, 0.2);
        break;
      }
      case 'batHit':
        smack('bat', 0);
        break;
      case 'dart':
        if (!smp('dart', sa, mine, 0.85, 'dart', 0.04)) {
          d = at(sa, mine, 0.15, 0.8, 'dart', 0.04); if (!d) break;
          this.tone(d, now, 'square', 950, 280, 0.05, 0.16, 0.001); this.noise(d, now, false, 0.04, 0.25, 'highpass', 2500, 5000, 0.7, 0.001);
        }
        break;
      case 'dartHit': {
        const key = b < 0 ? 'dartHit.miss' : 'dartHit';
        const go = this.throttle('dartHit', 0.03) || mine || onMe;
        if (go && !(this.sb.has(key) && this.sx(key, ev.x ?? this.lx, ev.y ?? this.ly, onMe, 0.95, { cat: b < 0 ? 'world' : 'hit' }))) {
          d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, onMe, 0.15, 0.9);
          if (d) {
            if (b < 0) this.tone(d, now, 'triangle', 600, 400, 0.04, 0.12, 0.001);
            else { this.tone(d, now, 'sine', 1450, 700, 0.06, 0.2, 0.001); this.noise(d, now, false, 0.03, 0.14, 'bandpass', 2000, 2000, 2, 0.001); }
          }
        }
        if (mine && b >= 0 && !onMe) { const f = this.flat(0.1); this.tone(f, now, 'sine', 1900, 1900, 0.04, 0.07, 0.001); }
        break;
      }
      case 'reload':
        if (!smp('reload', sa, mine, 0.85, 'reload', 0.2)) {
          d = at(sa, mine, 0.5, 0.8, 'reload', 0.2); if (!d) break;
          this.clack(d, now, 0.8, 0.8); this.clack(d, now + 0.16, 0.7, 1.1); this.whoosh(d, now + 0.05, 0.3, 1500, 3000, 0.12);
        }
        break;
      case 'reloaded':
        if (!smp('reloaded', sa, mine, 0.85, 'reloaded', 0.2)) { d = at(sa, mine, 0.3, 0.8, 'reloaded', 0.2); if (!d) break; this.clack(d, now, 1, 1.2); }
        if (mine) { const o = loc(0.15); this.tone(o, now + 0.03, 'triangle', 880, 1320, 0.09, 0.07); }
        break;
      case 'throw': if (!smp('throw', sa, mine, 0.9, 'throw')) { d = at(sa, mine, 0.3, 0.9, 'throw'); if (d) { this.whoosh(d, now, 0.8, 600, 2000, 0.16); this.tone(d, now, 'sine', 280, 520, 0.12, 0.1); } } break;
      case 'ballHit':
        if (!(this.sb.has('ballHit') && this.sx('ballHit', ev.x ?? this.lx, ev.y ?? this.ly, onMe, 1.1, { cat: 'hit' }))) {
          d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, onMe, 0.4, 1.1); if (!d) break;
          this.tone(d, now, 'sine', 310, 115, 0.26, 0.5); this.tone(d, now, 'triangle', 620, 230, 0.18, 0.16); this.noise(d, now, true, 0.05, 0.3, 'lowpass', 1200, 500, 0.8);
        }
        if (mine && !onMe) { const f = this.flat(0.1); this.tone(f, now, 'sine', 1900, 1900, 0.04, 0.07, 0.001); }
        break;
      case 'ballBounce':
        if (!this.throttle('bounce', 0.05)) break;
        if (this.sb.has('ballBounce') && this.sx('ballBounce', ev.x ?? this.lx, ev.y ?? this.ly, false, 0.8)) break;
        d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, false, 0.2, 0.8); if (d) this.tone(d, now, 'sine', 270, 170, 0.12, 0.3);
        break;
      case 'hurt':
        if (onMe) { const f = this.flat(0.3, 1); this.tone(f, now, 'sawtooth', 220, 130, 0.16, 0.12); this.noise(f, now, true, 0.12, 0.3, 'lowpass', 500, 200, 0.8); }
        else if (mine && sb) { const f = this.flat(0.1); this.tone(f, now, 'sine', 1700, 1700, 0.035, 0.06, 0.001); }
        break;
      case 'ko': {
        // the KO slide whistle stays synthesized; the body hitting the floor and the gunk dump are recorded
        d = at(sb, onMe, 1.1, onMe ? 1.2 : 1, 'ko', 0.15); if (!d) break;
        this.tone(d, now, 'sine', 1250, 190, 0.6, onMe ? 0.22 : 0.17, 0.02);
        if (!smp('ko', sb, onMe, onMe ? 1.15 : 1, undefined, 0, { delay: 0.55, cat: 'hit' })) { this.tone(d, now + 0.56, 'sine', 140, 48, 0.24, 0.6); this.noise(d, now + 0.56, true, 0.14, 0.4, 'lowpass', 500, 200, 0.8); }
        if ((mine || onMe) && !this.mus.stinger('knockout', now + 0.3)) { if (mine && !onMe) { const f = this.flat(0.5); this.bell(f, now + 0.05, 1047, 0.35, 0.1); this.bell(f, now + 0.15, 1568, 0.4, 0.1); } }
        if (mine && !onMe) this.crowd('cheer', 0.8, 0.1);
        else if (sb) this.crowd(onMe ? 'groan' : 'clap', (onMe ? 0.7 : 0.6) * this.heed(sb.x, sb.y, onMe), 0.1);
        // the gunk dump: a valve, a falling column, the splat
        { const g = at(sb, onMe, 1.6, onMe ? 1.2 : 1, 'kogunk', 0.3);
          if (g) {
            this.clack(g, now + 0.2, 0.8, 0.6); this.noise(g, now + 0.25, false, 0.5, 0.3, 'bandpass', 2200, 320, 1.2, 0.3);
            if (!smp('ko.gunk', sb, onMe, onMe ? 1.1 : 1, undefined, 0, { delay: 0.72, cat: 'hit' })) { this.squelch(g, now + 0.72, 1.1, true); this.noise(g, now + 0.8, true, 0.7, 0.2, 'lowpass', 700, 200, 1, 0.05); }
          } }
        break;
      }
      case 'respawn':
        d = at(sa, mine, 0.7, 0.9, 'respawn', 0.2); if (!d) break;
        [0, 4, 7, 12].forEach((k, i) => this.tone(d!, now + i * 0.06, 'triangle', midi(76 + k), midi(76 + k), 0.18, 0.09, 0.004));
        break;
      case 'grip': if (!smp('grip', sa, mine, 0.9, 'grip')) { d = at(sa, mine, 0.3, 0.9, 'grip'); if (d) { this.clack(d, now, 1, 0.9); this.rattle(d, now + 0.02, 0.5, 0.12); } } break;
      case 'release':
        if (smp('release', sa, mine, 0.9, 'release')) { if (ev.n) smp('cartJump', sa, mine, 0.8, undefined, 0, { delay: 0.02 }); break; }
        d = at(sa, mine, 0.4, 0.9, 'release'); if (!d) break;
        this.clack(d, now, 0.8, 0.7); if (ev.n) { this.rattle(d, now + 0.02, 1, 0.3); this.tone(d, now, 'sine', 240, 110, 0.14, 0.3); }
        break;
      case 'retagStart':
        if (mine || (hasMe && ev.n === me)) { this.rtOn = true; this.rtMine = mine; this.rtBy = a; this.rtNext = 0; this.rtN = 0; }
        else if (!smp('grip', sa, false, 0.6, 'retagStart', 0.3)) { d = at(sa, false, 0.3, 0.6, 'retagStart', 0.3); if (d) this.clack(d, now, 0.6, 1.3); }
        break;
      case 'retagCancel':
        if (this.rtOn && this.rtBy === a) { this.rtOn = false; const f = this.flat(0.3); this.tone(f, now, 'triangle', this.rtMine ? 420 : 660, this.rtMine ? 250 : 880, 0.14, 0.09); }
        break;
      case 'retagDone': {
        if (this.rtBy === a) this.rtOn = false;
        const stolen = ev.k === meK && !mine; // k carries the previous owner id
        d = at(sa, mine || stolen, 0.9, 1, 'retagDone', 0.1); if (!d) break;
        if (!smp('reloaded', sa, mine || stolen, 1, undefined, 0)) { this.clack(d, now, 1, 1); this.noise(d, now + 0.03, false, 0.04, 0.2, 'highpass', 5000, 5000, 0.7, 0.001); }
        if ((ev.k ?? '-1') !== '-1' && (ev.n ?? 0) >= 2) this.crowd('gasp', (mine || stolen ? 0.7 : 0.4) * this.heed(sa?.x, sa?.y, mine || stolen));
        if (stolen) { for (let i = 0; i < 2; i++) { this.tone(d, now + 0.06 + i * 0.3, 'square', 880, 0, 0.13, 0.15, 0.002); this.tone(d, now + 0.2 + i * 0.3, 'square', 622, 0, 0.13, 0.15, 0.002); } this.duck(0.5, 0.7); this.crowd('boo', 0.55, 0.4); }
        else { this.bell(d, now + 0.06, 1568, 0.5, mine ? 0.2 : 0.12); this.bell(d, now + 0.15, 2093, 0.7, mine ? 0.22 : 0.12); }
        break;
      }
      case 'snatch': {
        const robbed = ev.k === meK && !mine;
        if (smp('snatch', sa, mine || robbed, 1, 'snatch', 0.1)) { const o = mine || robbed ? loc(0.2) : null; if (o) this.tone(o, now, 'sawtooth', 380, 950, 0.1, 0.06, 0.005); }
        else { d = at(sa, mine || robbed, 0.4, 1, 'snatch', 0.1); if (!d) break; this.tone(d, now, 'sawtooth', 380, 950, 0.1, 0.09, 0.005); this.thunk(d, now + 0.08, 0.7, 1.1); }
        if (robbed) { const o = loc(0.4); this.tone(o, now + 0.1, 'square', 740, 0, 0.09, 0.11); this.tone(o, now + 0.22, 'square', 587, 0, 0.12, 0.11); }
        break;
      }
      case 'rackCart':
        if (!smp('rackCart', sa, mine, 1, 'rack', 0.2)) { d = at(sa, mine, 0.7, 1, 'rack', 0.2); if (!d) break; this.rattle(d, now, 1, 0.4); this.clack(d, now + 0.36, 1, 0.8); this.tone(d, now + 0.36, 'sine', 180, 90, 0.12, 0.3); }
        break;
      case 'open':
        d = at(sa, mine, 0.5, 0.9, 'open', 0.15); if (!d) break;
        this.noise(d, now, false, 0.28, 0.3, 'highpass', 700, 4200, 0.9, 0.02); this.thunk(d, now + 0.26, 0.5, 1.3);
        break;
      case 'equip': {
        const f = ev.k === 'bat' ? 392 : ev.k === 'blaster' ? 587 : ev.k === 'noodle' ? 440 : ev.k === 'gunk' ? 330 : ev.k === 'marbles' ? 659 : 494;
        if (smp('reloaded', sa, mine, 0.9, 'equip', 0.15)) { if (mine) { const o = loc(0.2); this.tone(o, now + 0.04, 'triangle', f, f * 1.5, 0.12, 0.08); } break; }
        d = at(sa, mine, 0.4, 0.9, 'equip', 0.15); if (!d) break;
        this.clack(d, now, 0.9, 1); this.tone(d, now + 0.04, 'triangle', f, f * 1.5, 0.12, 0.1);
        break;
      }
      case 'buildStart':
        d = at(sa, mine, 0.9, 0.9, 'buildStart', 0.2); if (!d) break;
        this.noise(d, now, true, 0.5, 0.35, 'bandpass', 220, 950, 0.9, 0.08);
        for (let i = 0; i < 6; i++) this.noise(d, now + 0.08 + i * 0.07, false, 0.02, 0.1, 'highpass', 3500, 3500, 0.7, 0.001);
        break;
      case 'buildDone':
        d = at(sa, mine, 0.8, 1, 'buildDone', 0.15); if (!d) break;
        if (!smp('pieceHit', sa, mine, 1, undefined, 0, { cat: mine ? 'player' : 'world' })) { this.tone(d, now, 'sine', 130, 48, 0.2, 0.6); this.noise(d, now, true, 0.1, 0.4, 'lowpass', 600, 250, 0.8); this.clack(d, now + 0.01, 0.8, 0.8); }
        if (mine) { this.bell(d, now + 0.06, 784, 0.3, 0.1); this.bell(d, now + 0.14, 1175, 0.45, 0.1); }
        break;
      case 'buildCancel': if (mine) { const f = this.flat(0.3); this.tone(f, now, 'triangle', 400, 240, 0.16, 0.09); } break;
      case 'pieceHit':
        if (!this.throttle('pieceHit', 0.05)) break;
        if (this.sb.has('pieceHit') && this.sx('pieceHit', ev.x ?? this.lx, ev.y ?? this.ly, false, 1, { cat: 'hit' })) break;
        d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, false, 0.25, 1); if (!d) break;
        this.noise(d, now, true, 0.1, 0.45, 'lowpass', 450, 200, 0.9); this.tone(d, now, 'sine', 125, 75, 0.1, 0.35);
        break;
      case 'pieceBreak': {
        const x = ev.x ?? this.lx, y = ev.y ?? this.ly;
        if (ev.s !== 'dismantle' && this.sb.has('impact')) {
          this.sx('impact', x, y, false, 1.2, { cat: 'hit' });
          for (let i = 0; i < 3; i++) this.sx('dropItem', x, y, false, 0.6, { delay: 0.08 + i * 0.09 + Math.random() * 0.04, pri: 1 });
        } else {
          d = this.spot(x, y, false, 0.9, ev.s === 'dismantle' ? 0.7 : 1.2); if (!d) break;
          if (ev.s === 'dismantle') { this.noise(d, now, true, 0.35, 0.3, 'bandpass', 900, 250, 0.9, 0.03); this.thunk(d, now + 0.3, 0.6, 0.8); }
          else { this.noise(d, now, true, 0.4, 0.55, 'bandpass', 700, 180, 0.7, 0.005); for (let i = 0; i < 4; i++) this.thunk(d, now + 0.05 + i * 0.08, 0.6, 0.6 + Math.random() * 0.5); }
        }
        if (mine && ev.s !== 'dismantle') { const f = this.flat(0.4); this.tone(f, now, 'square', 622, 0, 0.1, 0.09); this.tone(f, now + 0.13, 'square', 466, 0, 0.14, 0.09); }
        break;
      }
      case 'vault': if (!smp('vault', sa, mine, 0.8, 'vault')) { d = at(sa, mine, 0.3, 0.8, 'vault'); if (d) { this.whoosh(d, now, 0.6, 450, 950, 0.18); this.thunk(d, now + 0.05, 0.3, 1.4); } } break;
      case 'dodge': if (!smp('dodge', sa, mine, 0.9, 'dodge')) { d = at(sa, mine, 0.25, 0.9, 'dodge'); if (d) this.whoosh(d, now, 0.9, 900, 2600, 0.15); } break;
      case 'land': {
        const v = clamp((ev.n ?? 6) / 10, 0.4, 1.2);
        if (smp('land', sa, mine, v, 'land')) break;
        d = at(sa, mine, 0.25, 1, 'land'); if (!d) break;
        this.tone(d, now, 'sine', 120, 55, 0.12, 0.45 * v); this.noise(d, now, true, 0.07, 0.3 * v, 'lowpass', 500, 250, 0.8);
        break;
      }
      case 'cartCrash': {
        const n = ev.n ?? 3, tier = n >= 7 ? 'l' : n >= 4 ? 'm' : 's';
        const [played] = cartSmp('cartCrash.' + tier, a, clamp(n / 7, 0.6, 1.1), 'crash', 0.07, { cat: 'hit' });
        if (played) break;
        const [dd, local] = cartAt(a, 0.6, 1, 'crash', 0.07); if (!dd) break;
        const v = clamp(n / 9, 0.25, 1.1) * (local ? 1 : 0.9);
        this.noise(dd, now, false, 0.14, 0.4 * v, 'bandpass', 2300, 1700, 1.8, 0.002);
        this.tone(dd, now, 'square', 520, 495, 0.08, 0.08 * v, 0.001); this.tone(dd, now, 'sine', 140, 70, 0.12, 0.4 * v);
        if (v > 0.5) this.rattle(dd, now + 0.03, v, 0.25);
        break;
      }
      case 'broadside': {
        const struck = w.carts[b];
        const local = hasMe && !!struck && (struck.driver === me || (a >= 0 && w.carts[a]?.driver === me));
        if (!(this.sb.has('broadside') && this.sx('broadside', ev.x ?? this.lx, ev.y ?? this.ly, local, 1.3, { cat: 'hit' }))) {
          d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, local, 1.2, 1.3); if (!d) break;
          this.crash(d, now, 1.1); this.tone(d, now, 'sine', 95, 34, 0.45, 0.7); this.noise(d, now + 0.02, true, 0.4, 0.4, 'lowpass', 900, 150, 0.7);
        }
        if (!(local && this.payoff(-1, true))) this.crowd('ooh', 0.7 * this.heed(ev.x, ev.y, local));
        if (local) { this.duck(0.6, 0.4); if (this.mus.hasSting('big_hit')) this.mus.stinger('big_hit'); }
        break;
      }
      case 'impact':
        if (!smp('impact', sb, mine || onMe, 1.1, 'impact', 0.08, { cat: 'hit' })) {
          d = at(sb, mine || onMe, 0.5, 1.1, 'impact', 0.08); if (!d) break;
          this.tone(d, now, 'sine', 380, 120, 0.2, 0.45); this.noise(d, now, true, 0.1, 0.45, 'lowpass', 800, 250, 0.8); this.rattle(d, now + 0.02, 0.9, 0.25);
        }
        break;
      case 'rideEnter':
        if (smp('rideEnter', sa, mine, 0.9, 'ride', 0.2)) { if (mine) { const o = loc(0.4); this.tone(o, now + 0.08, 'square', 659, 0, 0.09, 0.08, 0.004); this.tone(o, now + 0.22, 'square', 659, 0, 0.12, 0.08, 0.004); } break; }
        d = at(sa, mine, 0.6, 1, 'ride', 0.2); if (!d) break;
        this.clack(d, now, 0.8, 0.8); this.tone(d, now + 0.08, 'square', 659, 0, 0.09, 0.1, 0.004); this.tone(d, now + 0.22, 'square', 659, 0, 0.12, 0.1, 0.004);
        break;
      case 'rideExit': if (!smp('rideExit', sa, mine, 0.85, 'ride', 0.2)) { d = at(sa, mine, 0.3, 0.8, 'ride', 0.2); if (d) { this.clack(d, now, 0.8, 0.7); this.thunk(d, now + 0.08, 0.4, 1.2); } } break;
      case 'eject': d = at(sa, mine, 0.5, 1, 'ride', 0.2); if (d) { this.tone(d, now, 'sine', 240, 720, 0.16, 0.25, 0.01); this.tone(d, now + 0.16, 'sine', 720, 300, 0.2, 0.2, 0.01); } break;
      case 'standBump': case 'standGrab': case 'standStock': {
        // a big soft spring: a nod, a yank, or a new toy popping up
        const v = ev.type === 'standGrab' ? 1 : ev.type === 'standStock' ? 0.5 : 0.45;
        d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, mine && ev.type === 'standGrab', 0.7, 0.8); if (!d || !this.throttle('stand', 0.12)) break;
        const c2 = this.ctx, o = c2.createOscillator(), g = c2.createGain(), l = c2.createOscillator(), lg = c2.createGain(), up = ev.type === 'standStock';
        o.type = 'triangle'; o.frequency.setValueAtTime(up ? 170 : 300, now); o.frequency.exponentialRampToValueAtTime(up ? 340 : 165, now + 0.4);
        l.frequency.setValueAtTime(26, now); l.frequency.linearRampToValueAtTime(12, now + 0.5); lg.gain.setValueAtTime(70 * v, now); lg.gain.linearRampToValueAtTime(0, now + 0.55);
        l.connect(lg); lg.connect(o.frequency);
        g.gain.setValueAtTime(0.0001, now); g.gain.exponentialRampToValueAtTime(0.24 * v, now + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);
        o.connect(g); g.connect(d); o.start(now); l.start(now); o.stop(now + 0.6); l.stop(now + 0.6);
        o.onended = () => { o.disconnect(); g.disconnect(); l.disconnect(); lg.disconnect(); };
        break;
      }
      case 'rattled': {
        // a wobbling triangle ding: the little birds
        d = at(sa, mine || onMe, 0.8, 0.8, 'rattled', 0.12); if (!d) break;
        [0, 0.11, 0.22, 0.33].forEach((tt, i) => this.tone(d!, now + tt, 'sine', i & 1 ? 1865 : 2217, i & 1 ? 2093 : 1975, 0.1, 0.1 * (1 - i * 0.18), 0.004));
        if (mine) this.duck(0.7, 0.3);
        break;
      }
      case 'bowl': {
        const local = mine || onMe;
        if (!smp('knockdown', sb, local, 1, 'bowl', 0.05, { cat: 'hit', rate: 1.12 })) { d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, local, 0.6, 1); if (d) this.thud(d, now, 0.9); }
        d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, local, 0.5, 0.9); if (d) for (let i = 0; i < 4; i++) this.clack(d, now + 0.02 + i * 0.045 + Math.random() * 0.02, 0.8 - i * 0.12, 0.85 + Math.random() * 0.4);
        this.crowd('ooh', 0.45 * this.heed(ev.x, ev.y, local));
        break;
      }
      case 'strike': {
        const n = Math.min(4, ev.n ?? 2);
        if (mine) { const f = this.flat(1, 1); for (let i = 0; i <= n; i++) this.bell(f, now + 0.12 + i * 0.075, midi(76 + [0, 4, 7, 12, 16][i]), 0.5, 0.09); }
        this.crowd('cheer', (mine ? 1 : 0.6) * this.heed(ev.x, ev.y, mine), 0.1); this.crowd('laugh', 0.4 * this.heed(ev.x, ev.y, mine), 0.45);
        break;
      }
      case 'ballCatch': {
        const local = mine || onMe;
        d = at(sa, local, 0.4, 1.1, 'catch', 0.05); if (!d) break;
        this.noise(d, now, true, 0.05, 0.5, 'lowpass', 1300, 500, 0.9, 0.001); this.tone(d, now, 'sine', 210, 120, 0.12, 0.45, 0.001);
        if (mine) { const f = this.flat(0.5, 1); this.bell(f, now + 0.05, midi(88), 0.3, 0.08); }
        this.crowd(local ? 'cheer' : 'ooh', 0.6 * this.heed(sa?.x, sa?.y, local), 0.08);
        break;
      }
      case 'braceBlock':
        if (!smp('braceBlock', sb, mine || onMe, 1, 'brace', 0.05, { cat: 'hit', rate: 1.08 })) {
          d = at(sb, mine || onMe, 0.2, 1, 'brace'); if (!d) break;
          this.tone(d, now, 'triangle', 310, 250, 0.07, 0.3, 0.001); this.noise(d, now, true, 0.05, 0.3, 'lowpass', 1100, 600, 0.8, 0.001);
        }
        break;
      case 'restockWarn': {
        if (!this.sx('restockWarn', undefined, undefined, false, 1, { bus: this.voice, cat: 'show' })) { const f = this.flat(1.2, 1, this.voice); [784, 988, 1175].forEach((fr, i) => this.bell(f, now + i * 0.16, fr, 0.6, 0.12)); }
        this.swellBase = Math.max(this.swellBase, 0.35);
        break;
      }
      case 'restock': {
        const local = Math.hypot(this.lx - 42, this.ly - 42) < 14;
        if (this.sb.has('restock')) {
          this.sx('restock', 42, 42, local, 1.1, { cat: 'show', pri: 2 });
          for (let i = 0; i < 6; i++) this.sx('dropItem', 42 + Math.random() * 2 - 1, 42 + Math.random() * 2 - 1, local, 0.7, { delay: 0.25 + i * 0.1 + Math.random() * 0.05, pri: 1 });
        } else {
          d = this.spot(42, 42, local, 1.6, 1.2);
          if (!d) { const f = this.flat(1); this.bell(f, now, 1175, 0.5, 0.08); this.bell(f, now + 0.12, 1568, 0.6, 0.08); }
          else {
            this.rattle(d, now, 1, 0.5);
            for (let i = 0; i < 10; i++) this.thunk(d, now + 0.25 + i * 0.07 + Math.random() * 0.04, 0.6, 0.7 + Math.random() * 0.7);
            this.bell(d, now + 0.3, 1175, 0.5, 0.1); this.bell(d, now + 0.42, 1568, 0.6, 0.1);
          }
        }
        this.swellBase = 0; this.crowd('cheer', 0.7);
        if (!this.mus.stinger('restock')) { const f = this.flat(1, 0.7); this.orch(f, now, 55, 0.8); this.orch(f, now + 0.16, 59, 0.8); this.orch(f, now + 0.32, 62, 1); }
        break;
      }
      // ---- show segments: every call opens on the same sting, so the ear learns it before the eye does ----
      case 'segWarn': {
        const f = this.flat(2.2, 0.95), t = now;
        [[0, 60], [0.13, 60], [0.26, 60], [0.42, 67]].forEach(([dt, m], i) => this.orch(f, t + dt, m, i === 3 ? 1 : 0.72));
        this.noise(f, t, false, 0.42, 0.1, 'bandpass', 700, 5200, 1.2, 0.36);
        [79, 84, 88, 91].forEach((m, i) => this.bell(f, t + 0.5 + i * 0.055, midi(m), 0.55, 0.075));
        this.duck(0.6, 1); this.crowd('ooh', 0.55, 0.35);
        break;
      }
      case 'segStart': {
        const f = this.flat(1.4, 1);
        if (ev.k === 'lights') {
          // the breaker: a clunk, and the whole building winds down
          this.tone(f, now, 'square', 120, 60, 0.05, 0.3, 0.001); this.noise(f, now, true, 0.12, 0.6, 'lowpass', 900, 200, 0.8, 0.001);
          this.tone(f, now + 0.04, 'sawtooth', 190, 28, 1.1, 0.11, 0.01); this.tone(f, now + 0.04, 'sine', 96, 26, 1.2, 0.35, 0.01); this.crowd('gasp', 0.7, 0.1);
        } else { [[0, 67], [0.1, 72]].forEach(([dt, m]) => { this.tone(f, now + dt, 'sawtooth', midi(m), midi(m), 0.26, 0.07, 0.008); this.tone(f, now + dt, 'square', midi(m - 12), midi(m - 12), 0.26, 0.05, 0.008); }); this.crowd('cheer', 0.45); }
        break;
      }
      case 'segOver': { const f = this.flat(1.2, 1); for (let i = 0; i < 5; i++) this.bell(f, now + i * 0.13, i & 1 ? 1244 : 1480, 0.3, 0.12); break; }
      case 'segEnd': {
        const f = this.flat(2.2, 1);
        if (ev.k === 'lights') { this.tone(f, now, 'sine', 30, 98, 0.4, 0.3, 0.05); this.tone(f, now + 0.38, 'square', 120, 0, 0.04, 0.2, 0.001); }
        if ((ev.n ?? 0) > 0 && ev.a !== undefined && ev.a >= 0) {
          const v = mine ? 1 : 0.6;
          [[0, 60], [0.12, 64], [0.24, 67], [0.4, 72]].forEach(([dt, m], i) => this.orch(f, now + dt, m, (i === 3 ? 1.1 : 0.75) * v));
          if (mine) [84, 88, 91, 96, 100].forEach((m, i) => this.bell(f, now + 0.5 + i * 0.06, midi(m), 0.55, 0.08));
          this.crowd('cheer', mine ? 1 : 0.6, 0.3); this.duck(0.6, 0.9);
        } else {
          // nobody: four falling notes on a rude trombone
          [[0, 58], [0.26, 57], [0.52, 56], [0.8, 55]].forEach(([dt, m], i) => { this.tone(f, now + dt, 'sawtooth', midi(m), midi(m) * (i === 3 ? 0.9 : 0.985), i === 3 ? 0.7 : 0.24, 0.09, 0.02); });
          this.crowd('groan', 0.6, 0.5);
        }
        break;
      }
      case 'goldGrab': {
        d = at(sa, mine, 0.9, 1.1, 'gold', 0.1); if (d) { [79, 83, 86, 91].forEach((m, i) => this.bell(d!, now + i * 0.045, midi(m), 0.5, 0.13)); this.thunk(d, now, 0.7, 1.2); }
        break;
      }
      case 'goldDrop': { d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, mine, 0.9, 1.1); if (d) { this.clack(d, now + 0.12, 1, 0.7); this.bell(d, now + 0.12, 1318, 0.5, 0.14); this.bell(d, now + 0.34, 1109, 0.4, 0.09); this.crowd('ooh', 0.5); } break; }
      case 'glowGrab': { d = at(sa, mine, 0.35, 1, 'glow', 0.03); if (d) { const f0 = 880 * Math.pow(2, Math.min(8, ev.n ?? 1) / 12); this.tone(d, now, 'sine', f0, f0 * 1.5, 0.12, 0.2, 0.002); this.tone(d, now + 0.07, 'triangle', f0 * 2, 0, 0.12, 0.07, 0.002); } break; }
      case 'glowSpill': { d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, mine, 0.7, 1.1); if (d) for (let i = 0; i < Math.min(7, 2 + (ev.n ?? 1)); i++) this.tone(d, now + i * 0.05, 'sine', 1500 - i * 130, 700 - i * 40, 0.09, 0.13, 0.002); break; }
      case 'bountyHit': {
        // cash register
        d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, mine || onMe, 0.9, 1.15); if (d) { this.clack(d, now, 1, 1.1); this.rattle(d, now + 0.03, 0.8, 0.14); this.bell(d, now + 0.16, 2093, 0.7, 0.2); this.bell(d, now + 0.16, 2637, 0.6, 0.12); }
        break;
      }
      case 'cordPull': { d = this.spot(42, 42, mine, 0.9, 1.2); if (d) { this.clack(d, now, 1, 0.5); this.rattle(d, now + 0.05, 1, 0.5); } { const f = this.flat(1.3, 0.8); for (let i = 0; i < 4; i++) this.tone(f, now + i * 0.28, 'square', i & 1 ? 622 : 831, 0, 0.26, 0.055, 0.006); } this.crowd('roar', 0.6, 0.1); break; }
      case 'dump': { const v = b >= 0 ? sb : undefined; d = this.spot(v?.x ?? ev.x ?? 42, v?.y ?? ev.y ?? 42, onMe, 1.3, 1.2); if (d) { this.whistle(d, now + 0.05, 0.9, 1900, 420, 1); this.rattle(d, now, 0.6, 0.4); } break; }
      case 'dumpHit': {
        d = this.spot(ev.x ?? 42, ev.y ?? 42, onMe, 1.8, 1.5);
        if (d) { this.squelch(d, now, 1.3, true); this.squelch(d, now + 0.12, 1, true); this.noise(d, now, true, 0.9, 0.9, 'lowpass', 1400, 180, 0.8, 0.002); this.tone(d, now, 'sine', 88, 34, 0.5, 0.8, 0.002); }
        this.crowd('roar', 0.8, 0.1); this.crowd('laugh', 0.8, 0.7);
        break;
      }
      case 'grudge': if (mine) { const f = this.flat(0.9, 0.9); this.tone(f, now, 'sawtooth', 98, 92, 0.34, 0.09, 0.01); this.tone(f, now + 0.18, 'sawtooth', 116, 110, 0.4, 0.09, 0.01); } break;
      case 'payback': {
        if (mine || onMe) { const f = this.flat(1.2, 1); this.orch(f, now, mine ? 67 : 51, 0.9, !mine); if (mine) [79, 86, 91].forEach((m, i) => this.bell(f, now + 0.12 + i * 0.06, midi(m), 0.5, 0.08)); }
        this.crowd('ooh', 0.6 * this.heed(ev.x, ev.y, mine || onMe));
        break;
      }
      case 'closeWarn': {
        // the store's two-note closing chime
        if (!this.sx('closeWarn', undefined, undefined, false, 1, { bus: this.voice, cat: 'show' })) {
          const f = this.flat(2.4, 1, this.voice), send = c.createGain(); send.gain.value = 0.5; f.connect(send); send.connect(this.revIn); this.chains[this.chains.length - 1].b = send;
          this.bell(f, now, 659.3, 1.3, 0.22); this.bell(f, now + 0.55, 523.3, 1.7, 0.22);
        }
        this.duck(0.55, 1.4);
        break;
      }
      case 'close': {
        const f = this.flat(2, 1), send = c.createGain(); send.gain.value = 0.5; f.connect(send); send.connect(this.revIn); this.chains[this.chains.length - 1].b = send;
        if (!this.sx('close', undefined, undefined, false, 1.1, { cat: 'show' })) {
          this.noise(f, now, false, 0.5, 0.18, 'bandpass', 3000, 600, 2, 0.02); this.rattle(f, now + 0.1, 1, 0.4);
          this.tone(f, now + 0.5, 'sine', 90, 32, 0.5, 0.7); this.noise(f, now + 0.5, true, 0.3, 0.5, 'lowpass', 500, 120, 0.7);
        }
        this.tone(f, now + 0.75, 'square', 698, 0, 0.16, 0.08, 0.004); this.tone(f, now + 0.98, 'square', 698, 0, 0.16, 0.08, 0.004);
        this.duck(0.5, 1);
        break;
      }
      case 'carpet': {
        const f = this.flat(3, 1), send = c.createGain(); send.gain.value = 0.6; f.connect(send); send.connect(this.revIn); this.chains[this.chains.length - 1].b = send;
        this.noise(f, now, true, 1.1, 0.3, 'bandpass', 200, 2400, 1.2, 0.9);
        this.tone(f, now + 1.05, 'sine', 82.4, 80, 2, 0.5, 0.004); this.tone(f, now + 1.05, 'sine', 207, 204, 1.4, 0.2, 0.004); this.tone(f, now + 1.05, 'sine', 331, 327, 1, 0.1, 0.004);
        break;
      }
      case 'leader': {
        // one minute left: with produced music the last_minute stinger (music state) is the sting
        if (!this.mus.hasSting('last_minute') || this.prod === null) {
          if (!this.sx('leader', undefined, undefined, false, 0.9, { cat: 'show' })) {
            { const r = this.flat(1.6, 0.8); this.noise(r, now, false, 0.9, 0.14, 'bandpass', 400, 5200, 1.4, 0.8); this.orch(r, now + 0.9, 52, 1, true); this.orch(r, now + 1.12, 52, 0.8, true); }
            const f = this.flat(1.2, 1); [[0, 67], [0.14, 71], [0.28, 74], [0.46, 79]].forEach(([t, m]) => { this.tone(f, now + t, 'sawtooth', midi(m), midi(m), 0.3, 0.07, 0.01); this.tone(f, now + t, 'square', midi(m - 12), midi(m - 12), 0.3, 0.05, 0.01); });
          }
        }
        this.crowd('cheer', 0.6, 0.9);
        break;
      }
      case 'count': {
        const n = ev.n ?? 1;
        if (ev.k === 'start') {
          if (!this.sx('count.start', undefined, undefined, false, 0.8, { cat: 'show', rate: n === 1 ? 1.12 : 1 })) { const f = this.flat(0.4, 1); this.tone(f, now, 'square', 660, 0, 0.16, 0.14, 0.003); this.tone(f, now, 'sine', 330, 0, 0.16, 0.18, 0.003); }
          this.swellBase = 0.15 + 0.15 * (4 - n); // the room leans in on three, two, one
          if (n === 3) {
            this.crowd('cheer', 0.35);
            // the produced round_start stinger brings its own roll; without it, a snare roll into the horn
            if (!this.mus.hasSting('round_start')) this.sx('drumroll', undefined, undefined, false, 0.8, { cat: 'show', pri: 2, maxDur: 2.9 });
          }
        } else {
          // the last ten seconds: the room claps along, shouts the last five, and the bed climbs to the buzzer
          const f = this.flat(0.4, 1);
          if (n === 10) this.crowd('clapalong', 0.8);
          if (n <= 5) this.crowd('chant', 0.45 + (5 - n) * 0.12);
          this.swellBase = clamp((11 - n) / 10, 0, 1);
          const fr = 740 * Math.pow(2, (10 - n) / 24); this.tone(f, now, 'square', fr, 0, 0.1, 0.12, 0.002); this.tone(f, now, 'sine', fr * 2, 0, 0.08, 0.06, 0.002); if (n <= 3) this.tone(f, now + 0.5, 'square', fr, 0, 0.08, 0.08, 0.002);
        }
        break;
      }
      case 'horn': {
        const f = this.flat(1.6, 1), lp = c.createBiquadFilter(), g = c.createGain(); lp.type = 'lowpass'; lp.frequency.value = 2600; lp.Q.value = 1;
        g.gain.setValueAtTime(0.0001, now); g.gain.linearRampToValueAtTime(0.11, now + 0.03); g.gain.setValueAtTime(0.11, now + 0.95); g.gain.exponentialRampToValueAtTime(0.0001, now + 1.3);
        for (const fr of [233.1, 277.2, 349.2, 466.2, 234.6]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(fr, now); o.frequency.setValueAtTime(fr, now + 0.9); o.frequency.exponentialRampToValueAtTime(fr * 0.93, now + 1.3); o.connect(lp); o.start(now); o.stop(now + 1.35); o.onended = () => o.disconnect(); }
        lp.connect(g); g.connect(f); this.chains[this.chains.length - 1].b = lp; this.chains[this.chains.length - 1].c = g;
        this.duck(this.prod ? 0.7 : 0.35, 1.1); this.swellBase = 0; this.crowd('roar', 0.8, 0.2);
        break;
      }
      case 'buzzer': {
        if (!this.sx('buzzer', undefined, undefined, false, this.seq.buzz ? 0.75 : 1, { cat: 'show', pri: 3 })) {
          const f = this.flat(1.8, 1), g = c.createGain();
          g.gain.setValueAtTime(0.0001, now); g.gain.linearRampToValueAtTime(0.1, now + 0.015); g.gain.setValueAtTime(0.1, now + 1.15); g.gain.exponentialRampToValueAtTime(0.0001, now + 1.3);
          for (const [fr, ty] of [[110, 'square'], [116.5, 'square'], [220, 'sawtooth'], [55, 'square']] as [number, OscillatorType][]) { const o = c.createOscillator(); o.type = ty; o.frequency.value = fr; o.connect(g); o.start(now); o.stop(now + 1.35); o.onended = () => o.disconnect(); }
          g.connect(f); this.chains[this.chains.length - 1].b = g;
        }
        this.duck(0.25, 1.4);
        // the end of a match; the tutorial also sounds the buzzer mid-lesson, and there the music plays on
        if (w.ms.phase === 'ended') { this.swellTo = 0; this.swellBase = 0; if (!this.holdEnd) this.endMusic(w, me); }
        break;
      }
      case 'eliminated':
        if (onMe) {
          if (!this.sx('eliminated.me', undefined, undefined, false, 1, { cat: 'show', pri: 3 })) { const f = this.flat(1.6, 1); [[0, 64], [0.22, 60], [0.44, 57], [0.7, 52]].forEach(([t, m]) => this.tone(f, now + t, 'sawtooth', midi(m), midi(m) * 0.97, 0.5, 0.08, 0.01)); this.tone(f, now + 0.7, 'sine', 82, 40, 0.8, 0.4); }
          this.mus.stinger('knockout', now + 0.2);
          this.duck(0.4, 1.2);
        }
        else if (this.throttle('elim', 0.4)) {
          if (!this.sx('eliminated', undefined, undefined, false, 0.55, { cat: 'show' })) { const f = this.flat(0.6, 0.8); this.tone(f, now, 'triangle', 392, 0, 0.14, 0.07); this.tone(f, now + 0.16, 'triangle', 311, 0, 0.22, 0.07); }
          this.excite = Math.min(1, this.excite + 0.3); this.crowd('groan', 0.5 * this.heed(sb?.x, sb?.y, false));
        }
        break;
      case 'end': {
        const won = w.ms.winners.includes(me);
        this.swellTo = 0; this.swellBase = 0;
        const stung = this.endMusic(w, me);
        if (w.mode === 'lss' && !stung) { const f = this.flat(1.6, 1); [55, 59, 62, 67].forEach((m, i) => { this.tone(f, now + i * 0.09, 'sawtooth', midi(m + 12), midi(m + 12), 0.9, 0.06, 0.01); }); }
        this.last['cr:roar'] = -99; this.crowd('roar', won ? 1 : 0.7, 0.15);
        if (won) this.crowd('clap', 0.9, 2.2);
        // winner sting: da-da-da-DAA (the produced winner / loser stinger replaces it)
        if (!stung && !this.sx('end', undefined, undefined, false, won ? 1 : 0.7, { cat: 'show', pri: 3, delay: 0.2 })) { const f = this.flat(2.2, won ? 1 : 0.7); [[0.25, 55], [0.45, 55], [0.65, 55], [0.9, 60]].forEach(([tt, m], i) => this.orch(f, now + tt, m, i === 3 ? 1.1 : 0.8)); if (won) [79, 83, 86, 91].forEach((m, i) => this.bell(f, now + 1.05 + i * 0.07, midi(m), 0.6, 0.07)); }
        break;
      }
      case 'cartJump': {
        const [played] = cartSmp('cartJump', a, 0.9, 'jump', 0.1);
        if (played) break;
        const [dd] = cartAt(a, 0.4, 0.9, 'jump', 0.1); if (dd) { this.tone(dd, now, 'sine', 300, 760, 0.26, 0.14, 0.02); this.rattle(dd, now, 0.6, 0.15); }
        break;
      }
      case 'launch': {
        // the booster lets go: wheels off steel, then nothing but air and the crowd drawing breath
        const v = clamp((ev.n ?? 80) / 115, 0.5, 1.1);
        d = at(sa, mine, 0.9, 1.2, 'launch', 0.08);
        if (d) { this.noise(d, now, true, 0.55, 0.4 * v, 'bandpass', 420, 2600, 1.1, 0.03); this.tone(d, now, 'sawtooth', 110, 420, 0.3, 0.12 * v, 0.01); this.tone(d, now, 'sine', 90, 40, 0.18, 0.5 * v, 0.002); }
        smp('cartJump', sa, mine, 1, undefined, 0, { delay: 0.02 });
        this.crowd('ooh', (mine ? 0.8 : 0.4) * this.heed(ev.x, ev.y, mine), 0.12);
        break;
      }
      case 'trickGo': d = at(sa, mine, 0.6, 1, 'trickgo', 0.05); if (d) for (let i = 0; i < 3; i++) this.noise(d, now + i * 0.14, true, 0.13, 0.26, 'bandpass', 700 + i * 260, 1900 + i * 300, 1.6, 0.02); break;
      case 'trick': if (mine) { const f = this.flat(0.8, 1); [83, 88, 95].forEach((m, i) => this.bell(f, now + i * 0.06, midi(m), 0.4, 0.09)); } this.crowd('cheer', (mine ? 0.9 : 0.4) * this.heed(sa?.x, sa?.y, mine), 0.05); break;
      case 'slam': {
        const local = mine || onMe;
        if (!(this.sb.has('ram') && this.sx('ram', ev.x ?? this.lx, ev.y ?? this.ly, local, 1.4, { cat: 'hit' }))) { d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, local, 1, 1.3); if (d) { this.crash(d, now, 1.1); this.tone(d, now, 'sine', 100, 34, 0.45, 0.8); } }
        if (local) this.duck(0.6, 0.4);
        this.crowd('ooh', 0.8 * this.heed(ev.x, ev.y, local)); this.crowd('laugh', 0.5 * this.heed(ev.x, ev.y, local), 0.5);
        break;
      }
      case 'smash': d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, mine, 0.8, 1.2); if (d) this.crash(d, now, 0.9); break;
      case 'wipeout': d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, mine, 1, 1.2); if (d) { this.crash(d, now, 0.8); this.tone(d, now, 'triangle', 420, 90, 0.5, 0.25); } this.crowd('laugh', 0.8 * this.heed(ev.x, ev.y, mine), 0.25); break;
      // ---- the Big Jump ----
      case 'rampUp': {
        // two panels swing out, latch, and the whole thing settles
        const x = ev.x ?? this.lx, y = ev.y ?? this.ly; d = this.spot(x, y, false, 1.1, 1.6); if (!d) break;
        this.noise(d, now, true, 0.6, 0.35, 'bandpass', 260, 1500, 1.4, 0.12); this.tone(d, now, 'sawtooth', 70, 190, 0.55, 0.12, 0.06);
        for (let i = 0; i < 3; i++) this.clack(d, now + 0.5 + i * 0.11, 1 - i * 0.2, 0.8);
        this.crash(d, now + 0.62, 0.7); this.tone(d, now + 0.62, 'sine', 110, 38, 0.4, 0.8, 0.002);
        this.crowd('ooh', 0.8, 0.5);
        break;
      }
      case 'cartDrop': d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, mine, 0.6, 1); if (d) { this.rattle(d, now, 1, 0.45); this.thunk(d, now + 0.05, 0.5, 1.1); } break;
      case 'bop': {
        // vinyl, air, and a squeak on the way back up
        const v = clamp((ev.n ?? 30) / 90, 0.35, 1), f0 = 150 + (ev.b ?? 0) * 14; d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, mine, 0.8, 1); if (!d) break;
        this.tone(d, now, 'sine', f0, f0 * 0.45, 0.16, 0.6 * v, 0.002); this.noise(d, now, false, 0.07, 0.32 * v, 'bandpass', 900, 500, 1.2, 0.001);
        this.tone(d, now + 0.16, 'triangle', f0 * 3.2, f0 * 5.4, 0.13, 0.1 * v, 0.02); this.tone(d, now + 0.34, 'triangle', f0 * 4.6, f0 * 3.4, 0.12, 0.06 * v, 0.02);
        break;
      }
      case 'jumpScore': {
        const lead = ev.k === 'lead';
        if (mine) { const f = this.flat(1.3, 1); (lead ? [72, 79, 84, 88, 91, 96] : [79, 84, 81]).forEach((m, i) => this.bell(f, now + 0.08 + i * 0.07, midi(m), 0.5, 0.09)); }
        else if (lead) { d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, false, 0.8, 1.6); if (d) [79, 84, 91].forEach((m, i) => this.bell(d!, now + 0.08 + i * 0.07, midi(m), 0.45, 0.12)); }
        this.crowd(lead ? 'roar' : 'cheer', (lead ? 0.95 : 0.5) * Math.max(lead ? 0.45 : 0, this.heed(ev.x, ev.y, mine)), 0.08);
        break;
      }
      case 'bigAir': {
        const fresh = ev.z ?? 0;
        if (mine && fresh) { const f = this.flat(1.2, 1), full = fresh >= 4; [72, 76, 79, 84, 88, 91].slice(0, full ? 6 : 2 + fresh).forEach((m, i) => this.bell(f, now + 0.05 + i * 0.07, midi(m), 0.45, 0.09)); }
        if ((mine || ev.s === 'record') && !w.pieces[ev.b ?? -1]?.show) this.crowd(ev.s === 'record' ? 'roar' : 'cheer', (mine ? 0.9 : 0.5) * this.heed(ev.x, ev.y, mine), 0.08);
        break;
      }
      case 'cartLand': {
        if ((ev.n ?? 0) > 40) { // off a ramp: the whole cart lands at once
          const local = hasMe && ev.b === me, x = ev.x ?? this.lx, y = ev.y ?? this.ly;
          d = this.spot(x, y, local, 1, 1.2); if (d) { this.crash(d, now, 0.8); this.tone(d, now, 'sine', 120, 38, 0.32, local ? 0.8 : 0.5); this.rattle(d, now + 0.05, 1.2, 0.5); }
          this.sx('cartLand', x, y, local, 1.25, { cat: 'hit' });
          break;
        }
        const [played] = cartSmp('cartLand', a, 1, 'cland', 0.1, { cat: 'hit' });
        if (played) break;
        const [dd, local] = cartAt(a, 0.5, 1, 'cland', 0.1); if (!dd) break;
        this.tone(dd, now, 'sine', 130, 55, 0.14, local ? 0.5 : 0.35); this.rattle(dd, now, 1, 0.3); this.noise(dd, now, false, 0.08, 0.2, 'bandpass', 2200, 1500, 1.5, 0.002);
        break;
      }
      case 'tutorial': if (!this.sx('tutorial', undefined, undefined, false, 0.9, { cat: 'show' })) { const f = this.flat(0.6, 1); this.bell(f, now, 784, 0.3, 0.1); this.bell(f, now + 0.12, 1175, 0.45, 0.1); } break;
      case 'drain': if (onMe) { const f = this.flat(0.4, 1); this.tone(f, now, 'sine', 84, 48, 0.12, 0.45); this.tone(f, now + 0.13, 'sine', 74, 42, 0.14, 0.3); this.tone(f, now, 'square', 1480, 0, 0.04, 0.03, 0.002); } break;
      case 'score':
        if (mine && (ev.b ?? 0) >= 1) {
          this.sx('score.scan', undefined, undefined, true, 0.65, { cat: 'player', delay: 0.05, jitter: 0.01 });
          if ((ev.b ?? 0) >= 2) { this.excite = Math.min(1, this.excite + 0.25); if ((ev.b ?? 0) >= 4) { this.cheer(0.4); this.mus.stinger('score', now + 0.15); } }
        }
        else if (mine && (ev.b ?? 0) <= -3) { const f = this.flat(0.4, 1); this.tone(f, now, 'triangle', 330, 196, 0.25, 0.08); }
        break;
      // ---------- brawling ----------
      case 'jab': {
        const n = ev.n ?? 1;
        if (smp(n >= 3 ? 'jab.big' : 'jab', sa, mine, 0.9, 'jab', 0.05, { rate: n === 2 ? 1.08 : 1 })) break;
        d = at(sa, mine, 0.25, 0.9, 'jab', 0.05); if (!d) break;
        if (n >= 3) { this.whoosh(d, now, 1, 380, 1700, 0.2); this.tone(d, now, 'sine', 200, 420, 0.18, 0.08, 0.02); }
        else this.whoosh(d, now, 0.6, n === 2 ? 900 : 700, n === 2 ? 2400 : 1900, 0.09);
        break;
      }
      case 'jabHit': {
        const n = ev.n ?? 1, local = mine || onMe;
        smack(n >= 3 ? 'haymaker' : 'jab', n);
        if (n >= 3) {
          if (!this.payoff(a, true)) this.crowd('ooh', 0.75 * this.heed(sb?.x, sb?.y, local));
          if (local) { this.duck(0.7, 0.25); big(); }
        } else if (n === 2 && (local || near(sb))) this.anticipate('combo', a, 1.1, local ? 0.65 : 0.45);
        if (mine && !onMe) { const f = this.flat(0.1); this.tone(f, now, 'sine', n >= 3 ? 2200 : 1800, n >= 3 ? 2200 : 1800, 0.04, 0.06, 0.001); }
        break;
      }
      case 'chargeStart':
        d = at(sa, mine, 0.9, 0.8, 'charge', 0.2); if (!d) break;
        this.tone(d, now, 'sawtooth', 90, 300, 0.7, 0.06, 0.1); this.noise(d, now, false, 0.7, 0.12, 'bandpass', 500, 2200, 2, 0.5);
        for (let i = 0; i < 5; i++) this.clack(d, now + 0.1 + i * 0.11, 0.35, 0.7 + i * 0.12);
        if (mine || near(sa, 12)) this.anticipate('charge', a, 1.7, mine ? 0.8 : 0.55);
        break;
      case 'chargeHit': {
        const local = mine || onMe;
        smack('charge', 0);
        if (!this.payoff(a, true)) this.crowd('ooh', 0.55 * this.heed(sb?.x, sb?.y, local));
        if (mine) big();
        break;
      }
      case 'guardBreak': {
        const local = mine || onMe;
        if (!smp('guardBreak', sb, local, 1.1, 'gbreak', 0.08, { cat: 'hit' })) {
          d = at(sb, local, 0.6, 1.1, 'gbreak', 0.08);
          if (d) {
            this.noise(d, now, false, 0.12, 0.5, 'highpass', 2400, 5200, 0.8, 0.001); this.tone(d, now, 'square', 880, 220, 0.22, 0.12, 0.001);
            this.clack(d, now, 1, 0.6); this.clack(d, now + 0.05, 0.8, 0.45); this.tone(d, now + 0.02, 'sine', 180, 60, 0.18, 0.5, 0.002);
          }
        }
        if (!this.payoff(a, false)) this.crowd('gasp', 0.6 * this.heed(sb?.x, sb?.y, local));
        break;
      }
      case 'tackle':
        d = at(sa, mine, 0.6, 0.95, 'tackle', 0.1); if (!d) break;
        if (!smp('tackle', sa, mine, 0.95, undefined, 0)) this.whoosh(d, now, 1, 400, 2400, 0.3);
        this.whistle(d, now, 0.5, 380, 900, 0.3);
        if (mine || near(sa)) this.anticipate('tackle', a, 0.8, mine ? 0.85 : 0.6);
        break;
      case 'tackleHit': {
        const local = mine || onMe;
        smack('tackle', 0);
        if (!this.payoff(a, true)) { this.crowd('ooh', 0.85 * this.heed(sb?.x, sb?.y, local)); this.crowd('cheer', 0.4 * this.heed(sb?.x, sb?.y, mine), 0.35); }
        if (local) { this.duck(0.65, 0.3); big(); }
        break;
      }
      case 'tackleMiss':
        if (this.antic && this.antic.who === a) { this.antic.stop?.(); this.antic = null; this.swellTo = 0; }
        d = at(sa, mine, 1.1, 1, 'tackleMiss', 0.1); if (!d) break;
        if (!smp('tackleMiss', sa, mine, 0.9, undefined, 0, { cat: mine ? 'player' : 'world' })) { this.thud(d, now, 0.8); this.noise(d, now + 0.06, true, 0.45, 0.3, 'bandpass', 1400, 500, 1.2, 0.02); }
        // the sad trombone, two notes only
        for (const [tt, f0, f1] of [[0.34, 233, 220], [0.6, 208, 150]] as [number, number, number][]) { this.tone(d, now + tt, 'sawtooth', f0, f1, 0.26, 0.07, 0.03); this.tone(d, now + tt, 'square', f0 / 2, f1 / 2, 0.26, 0.04, 0.03); }
        this.crowd('laugh', 0.8 * this.heed(sa?.x, sa?.y, mine), 0.15);
        break;
      case 'knockdown': {
        // a = victim, b = attacker
        const local = mine || onMe;
        const k = ev.k ?? '';
        d = at(sa, local, 0.6, 1.1, 'kd', 0.06); if (!d) break;
        if (!smp('knockdown', sa, local, 1.1, undefined, 0, { cat: 'hit', delay: 0.05 })) this.thud(d, now + 0.05, 1);
        if (k === 'homer' || k === 'bat') { this.tone(d, now, 'triangle', 1250, 420, 0.1, 0.3, 0.001); this.noise(d, now, false, 0.05, 0.4, 'highpass', 3000, 3000, 0.7, 0.001); this.bell(d, now + 0.04, 2093, 0.4, 0.08); }
        else if (k !== 'gunk' && k !== 'marbles') this.tone(d, now, 'sine', 520, 180, 0.14, 0.12, 0.003);
        const paid = this.payoff(b, true);
        if (!paid && k !== 'gunk' && k !== 'marbles' && k !== 'tackle' && k !== 'haymaker') this.crowd(k === 'homer' ? 'cheer' : 'ooh', (local ? 0.6 : 0.42) * this.heed(sa?.x, sa?.y, local), 0.05);
        if (onMe) this.duck(0.6, 0.35);
        if (b === me && hasMe) big();
        break;
      }
      case 'getUp':
        if (!smp('getUp', sa, mine, 0.6, 'getUp', 0.1)) { d = at(sa, mine, 0.3, 0.6, 'getUp', 0.1); if (!d) break; this.tone(d, now, 'sine', 300, 620, 0.1, 0.1, 0.01); this.thunk(d, now + 0.06, 0.4, 1.3); }
        break;
      case 'taunt': {
        d = at(sa, mine, 1.1, 0.9, 'taunt', 0.2); if (!d) break;
        const v = (ev.n ?? 0) % 4;
        if (v === 0) { // the playground tune every schoolyard already knows
          [[0, 67], [0.16, 64], [0.32, 69], [0.48, 67], [0.64, 64]].forEach(([tt, m]) => { this.tone(d!, now + tt, 'square', midi(m + 12), midi(m + 12), 0.14, 0.07, 0.004); this.tone(d!, now + tt, 'triangle', midi(m), midi(m), 0.14, 0.06, 0.004); });
        } else if (v === 1) { // raspberry
          const c2 = this.ctx, o = c2.createOscillator(), g = c2.createGain(), l = c2.createOscillator(), lg = c2.createGain();
          o.type = 'sawtooth'; o.frequency.setValueAtTime(120, now); o.frequency.linearRampToValueAtTime(85, now + 0.6);
          l.type = 'square'; l.frequency.value = 27; lg.gain.value = 0.06; l.connect(lg); lg.connect(g.gain);
          g.gain.setValueAtTime(0.07, now); g.gain.setValueAtTime(0.07, now + 0.5); g.gain.linearRampToValueAtTime(0, now + 0.62);
          o.connect(g); g.connect(d); o.start(now); l.start(now); o.stop(now + 0.65); l.stop(now + 0.65);
          o.onended = () => { o.disconnect(); g.disconnect(); l.disconnect(); lg.disconnect(); };
          this.noise(d, now, false, 0.6, 0.06, 'bandpass', 700, 500, 1.5, 0.02);
        } else if (v === 2) { this.whistle(d, now, 0.8, 900, 1500, 0.16); this.whistle(d, now + 0.24, 0.8, 1500, 800, 0.3); }
        else { for (let i = 0; i < 3; i++) { this.tone(d, now + i * 0.15, 'sine', 900, 1500, 0.07, 0.14, 0.005); this.tone(d, now + i * 0.15 + 0.07, 'sine', 1500, 800, 0.06, 0.1, 0.005); } }
        this.crowd(mine ? 'cheer' : 'laugh', (mine ? 0.5 : 0.35) * this.heed(sa?.x, sa?.y, mine), 0.3);
        break;
      }
      case 'tauntDone':
        if (mine) {
          if (!this.sx('tauntDone', undefined, undefined, true, 0.9, { cat: 'player' })) { const f = this.flat(0.8, 1); [72, 76, 79, 84].forEach((m, i) => this.bell(f, now + i * 0.06, midi(m + 12), 0.4, 0.07)); }
          this.crowd('clap', 0.5);
        }
        break;
      case 'noodleHit':
        smack('noodle', 0);
        if (mine && !onMe) { const f = this.flat(0.1); this.tone(f, now, 'sine', 1800, 1800, 0.035, 0.06, 0.001); }
        break;
      case 'gunkSplat': {
        if (this.sb.has('gunkSplat') && this.sx('gunkSplat', ev.x ?? this.lx, ev.y ?? this.ly, false, 1.2, { cat: 'hit' })) break;
        d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, false, 0.9, 1.2); if (!d) break;
        this.squelch(d, now, 1, true);
        break;
      }
      case 'gunked': {
        // a = victim, b = thrower
        const local = mine || onMe;
        if (!smp('gunked', sa, local, 1.1, 'gunked', 0.1, { cat: 'hit' })) { d = at(sa, local, 0.8, 1.1, 'gunked', 0.1); if (d) { this.squelch(d, now, 1); this.squelch(d, now + 0.18, 0.6); } }
        if (mine) { const f = this.flat(0.7, 1); this.noise(f, now, true, 0.6, 0.25, 'lowpass', 500, 200, 2, 0.05); this.duck(0.55, 0.6); }
        this.crowd('laugh', 0.7 * this.heed(sa?.x, sa?.y, local), 0.1); this.crowd('groan', 0.4 * this.heed(sa?.x, sa?.y, local), 0.05);
        break;
      }
      case 'marbles': {
        const x = ev.x ?? sa?.x ?? this.lx, y = ev.y ?? sa?.y ?? this.ly;
        if (this.sb.has('marbles') && this.sx('marbles', x, y, mine, 1)) break;
        d = this.spot(x, y, mine, 0.9, 1); if (!d) break;
        for (let i = 0; i < 16; i++) { const tt = now + Math.random() * 0.55 * (i / 16 + 0.2), f = 2400 + Math.random() * 3200; this.tone(d, tt, 'sine', f, f * 0.96, 0.035, 0.1 * (1 - i / 22), 0.001); }
        this.noise(d, now + 0.05, false, 0.6, 0.07, 'bandpass', 3600, 2400, 4, 0.1);
        break;
      }
      case 'slip': {
        // a = victim
        const marbles = ev.k === 'marbles';
        d = at(sa, mine, 0.8, 1.1, 'slip', 0.08); if (!d) break;
        this.whistle(d, now, 1, 480, 1750, 0.3);
        const rec = smp('slip', sa, mine, 0.9, undefined, 0, { cat: 'hit' });
        if (marbles) { if (!rec) for (let i = 0; i < 8; i++) { const f = 2600 + Math.random() * 2600; this.tone(d, now + Math.random() * 0.3, 'sine', f, f, 0.03, 0.09, 0.001); } }
        else if (!smp('gunked', sa, mine, 0.55, undefined, 0, { delay: 0.02, cat: 'hit' })) this.squelch(d, now + 0.02, 0.6);
        this.crowd('laugh', 0.85 * this.heed(sa?.x, sa?.y, mine || onMe), 0.25);
        break;
      }
      case 'ram': {
        const n = (ev.n ?? 80) / 10, v = clamp(n / 11, 0.5, 1.2), local = mine || onMe;
        const x = ev.x ?? sb?.x ?? this.lx, y = ev.y ?? sb?.y ?? this.ly;
        if (this.sb.has('ram') && this.sx('ram', x, y, local, 1.15 * v, { cat: 'hit' })) {
          this.sx('knockdown', x, y, local, 0.8 * v, { cat: 'hit', delay: 0.03 });
          if (n >= 10) this.sx('honk', x, y, local, 0.9, { delay: 0.1 });
        } else {
          d = this.spot(x, y, local, 1.1, 1.25); if (!d) break;
          this.crash(d, now, v); this.thud(d, now + 0.02, v); this.tone(d, now, 'sine', 100, 34, 0.4, 0.6 * v, 0.002);
          if (n >= 10) this.honk(d, now + 0.1, 1);
        }
        const paid = this.payoff(-1, n >= 10);
        if (n >= 10) { if (!paid) this.crowd('ooh', this.heed(ev.x, ev.y, local)); this.crowd('groan', 0.5 * this.heed(ev.x, ev.y, local), 0.5); if (local) { this.duck(0.55, 0.45); big(); } }
        else if (!paid) this.crowd('ooh', 0.5 * this.heed(ev.x, ev.y, local));
        break;
      }
      case 'gadgetBreak': {
        // worn-out foam: the bat snaps with a boing, the noodle lets its air out
        d = at(sa, mine, 1.1, 1, 'gbrk', 0.2); if (!d) break;
        if (ev.k === 'noodle') {
          this.noise(d, now, false, 0.9, 0.3, 'bandpass', 2600, 500, 2.5, 0.01); this.whistle(d, now + 0.05, 0.85, 700, 150, 0.32);
          for (let i = 0; i < 4; i++) this.tone(d, now + 0.2 + i * 0.16, 'sawtooth', 150 - i * 22, 90 - i * 14, 0.11, 0.07, 0.01);
        } else if (!smp('gadgetBreak', sa, mine, 1, undefined, 0)) {
          this.clack(d, now, 1, 0.5); this.noise(d, now, false, 0.06, 0.5, 'highpass', 2200, 4200, 0.8, 0.001);
          this.tone(d, now + 0.03, 'sine', 260, 760, 0.1, 0.26, 0.004); this.tone(d, now + 0.13, 'sine', 760, 190, 0.34, 0.2, 0.004);
          this.tone(d, now + 0.13, 'triangle', 380, 95, 0.34, 0.12, 0.004);
        }
        this.crowd('laugh', 0.7 * this.heed(sa?.x, sa?.y, mine), 0.25);
        break;
      }
      case 'boost': {
        if (sa && DRESS[sa.id].parts & HORN) this.sx('honk', sa.x, sa.y, mine, 0.75, { delay: 0.04 }); // (what the horn is for)
        if (smp('boost', sa, mine, 0.95, 'boost', 0.1)) { smp('cartJump', sa, mine, 0.6, undefined, 0, { delay: 0.05 }); break; }
        d = at(sa, mine, 0.6, 0.95, 'boost', 0.1); if (!d) break;
        this.noise(d, now, true, 0.16, 0.4, 'bandpass', 900, 400, 1.4, 0.004); this.whoosh(d, now + 0.04, 1, 350, 1900, 0.34);
        this.rattle(d, now + 0.05, 0.9, 0.3); this.tone(d, now + 0.04, 'sawtooth', 110, 260, 0.3, 0.05, 0.03);
        break;
      }
      case 'pa': this.announce(ev.s ?? '', ev.k ?? 'host'); break;
      case 'phase': break;
    }
  }

  // ---------- PA voice ----------
  /** The store chime at `when` (audio clock), on the voice bus: a recorded one, else the synth bells. Returns when the
   *  voice comes in, once its last note has rung down (CHIME_VOICE per recording; the bells 0.6 s). */
  paChime(kind: string, when: number): number {
    const now = this.ctx.currentTime, t = Math.max(now, when);
    const rate = kind === 'closure' ? 0.94 : 1;
    let p = this.sb.pick('pa');
    // a match-end call has one of the short chimes: the call is over before the results come up (vo/director.ts)
    for (let i = 0; i < 3 && p && kind === 'end' && (CHIME_VOICE[p.ref] ?? 1) > 1.2; i++) p = this.sb.pick('pa');
    if (p) {
      const d = this.flat(t - now + p.clip.dur / rate, 0.9, this.voice, true);
      if (d) { this.sb.start(p, d, { cat: 'show', when: t, rate, level: this.lastLevel }); this.chimeOut = { g: d as GainNode, end: t + p.clip.dur / rate }; }
      return (this.chimeQuiet = t + (CHIME_VOICE[p.ref] ?? 1) / rate);
    }
    const f = this.flat(t - now + 0.9, 1, this.voice);
    const hi = kind === 'closure' ? 880 : 987.8, lo = kind === 'closure' ? 659.3 : 784;
    this.bell(f, t, hi, 0.35, 0.1); this.bell(f, t + 0.16, lo, 0.5, 0.1);
    this.chimeOut = { g: f as GainNode, end: t + 0.9 };
    return (this.chimeQuiet = t + 0.6);
  }
  /** Fade the last store chime out from `at` over `fade` if it still rings (a pause: the PA line it rang for chimes
   *  again after the pause). A chime scheduled to start after the fade never sounds. */
  paChimeStop(at: number, fade: number) {
    const c = this.chimeOut, s = Math.max(this.ctx.currentTime, at), f = Math.max(0.01, fade);
    if (!c || c.end <= s) return;
    this.chimeOut = null;
    try { c.g.gain.cancelScheduledValues(s); c.g.gain.setValueAtTime(c.g.gain.value, s); c.g.gain.linearRampToValueAtTime(0, s + f); } catch { /* gone */ }
    this.chimeQuiet = Math.min(this.chimeQuiet, s + f);
  }
  announce(text: string, kind: string) {
    // the recorded PA (vo/director.ts) takes the line, chime and all, once its index is in: it rings the chime when the
    // line comes up, never over another PA line. Browser speech only stands in without the recordings.
    if (this.s.announcer && text) { try { if (voHooks.pa?.(text, kind)) return; } catch { /* fall through to speech */ } }
    // captions only (or browser speech): one chime per announcement, never a second one over a chime still ringing
    // (lines closer together than the chime share it)
    const now = this.ctx.currentTime;
    if (now >= this.chimeQuiet - 0.05 && this.throttle('pa', 0.35)) this.paChime(kind, now);
    if (!this.s.announcer || !text) return;
    try {
      const synth = window.speechSynthesis;
      if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return;
      if (this.pending > 2) { synth.cancel(); this.pending = 0; while (this.speaking > 0) { this.speaking--; this.mx.voRelease(); } }
      if (!this.voicePick) {
        const vs = synth.getVoices().filter(v => /^en/i.test(v.lang));
        const pref = [/Google US English/i, /Samantha/i, /Aria/i, /Jenny/i, /Guy/i, /Google UK English Male/i, /Daniel/i, /Alex/i];
        for (const p of pref) { const v = vs.find(o => p.test(o.name)); if (v) { this.voicePick = v; break; } }
        if (!this.voicePick && vs.length) this.voicePick = vs.find(v => /en[-_]US/i.test(v.lang)) ?? vs[0];
      }
      const u = new SpeechSynthesisUtterance(text);
      if (this.voicePick) u.voice = this.voicePick;
      u.lang = 'en-US'; u.rate = 1.08; u.pitch = 1.05; u.volume = clamp(this.s.master * this.s.voice, 0, 1);
      if (u.volume <= 0.01) return;
      this.pending++;
      let started = false, fin = false;
      const finish = () => {
        if (fin) return; fin = true;
        this.pending = Math.max(0, this.pending - 1);
        if (started && this.speaking > 0) { this.speaking--; try { this.mx.voRelease(); } catch { /* closed */ } }
        const i = this.utter.indexOf(u); if (i >= 0) this.utter.splice(i, 1);
      };
      // browser speech can't be routed through Web Audio, but the music and crowd still duck under it
      u.onstart = () => { if (fin || started) return; started = true; this.speaking++; try { this.mx.voHold('pa'); } catch { /* closed */ } };
      u.onend = finish; u.onerror = finish;
      this.utter.push(u); if (this.utter.length > 6) this.utter.shift(); // keep a reference: some engines drop queued utterances
      synth.speak(u);
    } catch { /* speech unavailable */ }
  }
  /** The host and PA chains on the voice bus (see VoiceOut). */
  buildVoice() {
    const c = this.ctx;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 90; hp.Q.value = 0.7;
    const rs = [c.createBiquadFilter(), c.createBiquadFilter(), c.createBiquadFilter()];
    rs[0].type = 'lowpass'; rs[1].type = 'lowpass'; rs[2].type = 'peaking';
    rs[0].Q.value = HOST_RESAMPLE.q1; rs[1].Q.value = HOST_RESAMPLE.q2; rs[2].Q.value = HOST_RESAMPLE.pq;
    rs[0].frequency.value = rs[1].frequency.value = c.sampleRate / 2; rs[2].frequency.value = HOST_RESAMPLE.peak; rs[2].gain.value = 0;
    this.hostRs = rs;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = HOST_COMP.threshold; comp.knee.value = HOST_COMP.knee; comp.ratio.value = HOST_COMP.ratio; comp.attack.value = HOST_COMP.attack; comp.release.value = HOST_COMP.release;
    const trim = c.createGain(); trim.gain.value = HOST_GAIN / HOST_MAKEUP;
    const air = c.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = 5000; air.gain.value = 2;
    // a presence lift for the consonants: the host over a brawl's effects (which the host's duck leaves alone)
    const hpres = c.createBiquadFilter(); hpres.type = 'peaking'; hpres.frequency.value = HOST_PRES.f; hpres.Q.value = HOST_PRES.q; hpres.gain.value = HOST_PRES.db;
    hp.connect(rs[0]); rs[0].connect(rs[1]); rs[1].connect(rs[2]); rs[2].connect(comp);
    comp.connect(trim); trim.connect(hpres); hpres.connect(air); air.connect(this.voice);
    this.hostIn = hp;
    // the store PA: two high-passes, a low-pass, the horn's honk, a little drive (oversampled, then the horn's own
    // roll-off), a presence lift for the consonants (the direct sound only), two slap echoes off the ceiling
    const h1 = c.createBiquadFilter(); h1.type = 'highpass'; h1.frequency.value = 300;
    const h2 = c.createBiquadFilter(); h2.type = 'highpass'; h2.frequency.value = 300;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4200;
    const pk = c.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 1600; pk.Q.value = 1.2; pk.gain.value = 5;
    const sh = c.createWaveShaper(); const curve = new Float32Array(1025); const k = 1.5, norm = Math.tanh(k);
    for (let i = 0; i < 1025; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(k * x) / norm; }
    sh.curve = curve; sh.oversample = '4x';
    // the horn rolls off above about 6 kHz: the drive's harmonics stop there (no ticks up to Nyquist on plosives)
    const horn = c.createBiquadFilter(); horn.type = 'lowpass'; horn.frequency.value = 6000; horn.Q.value = 0.6;
    sh.connect(horn);
    const pres = c.createBiquadFilter(); pres.type = 'peaking'; pres.frequency.value = 2800; pres.Q.value = 1; pres.gain.value = 3;
    const dry = c.createGain(); dry.gain.value = 0.8;
    const paOut = c.createGain(); paOut.gain.value = PA_GAIN; paOut.connect(this.voice);
    h1.connect(h2); h2.connect(lp); lp.connect(pk); pk.connect(sh); horn.connect(pres); pres.connect(dry); dry.connect(paOut);
    for (const [ms, g, p] of [[0.031, 0.35, -0.4], [0.057, 0.22, 0.5]] as [number, number, number][]) {
      const dl = c.createDelay(0.2); dl.delayTime.value = ms; const dg = c.createGain(); dg.gain.value = g;
      horn.connect(dl); dl.connect(dg);
      if (typeof c.createStereoPanner === 'function') { const pn = c.createStereoPanner(); pn.pan.value = p; dg.connect(pn); pn.connect(paOut); } else dg.connect(paOut);
    }
    const hs = c.createGain(); hs.gain.value = 0.45; horn.connect(hs); hs.connect(this.revIn);
    this.paIn = h1;
  }
  voiceOut(): VoiceOut {
    return {
      ctx: this.ctx, host: this.hostIn, pa: this.paIn,
      play: (buf, kind, when, gain = 1, o = {}) => {
        try {
          const c = this.ctx, t = Math.max(c.currentTime, when ?? c.currentTime);
          const off = Math.min(Math.max(0, o.offset ?? 0), buf.duration);
          const dur = Math.max(0.005, Math.min(o.dur ?? Infinity, buf.duration - off));
          const src = c.createBufferSource(), g = c.createGain(); g.gain.value = gain;
          src.buffer = buf; src.connect(g); g.connect(kind === 'pa' ? this.paIn : this.hostIn);
          src.start(t, off, dur);
          const end = t + dur;
          // a short fade over the clip's last moments (a part cut close to its last sound ends without a click)
          const ef = Math.min(o.endFade ?? 0, dur * 0.25);
          // the clip's level envelope (a spliced part levelled at its joins), up to where the end fade takes over
          const env = o.env && o.env.length ? o.env : null;
          const lvl = (x: number) => { // gain at x seconds into the clip
            if (!env) return gain;
            let i = 1;
            while (i < env.length && env[i][0] < x) i++;
            if (i >= env.length) return gain * env[env.length - 1][1];
            const [t0, g0] = env[i - 1], [t1, g1] = env[i];
            return gain * (x <= t0 || t1 <= t0 ? g0 : g0 + (g1 - g0) * (x - t0) / (t1 - t0));
          };
          if (env) {
            g.gain.setValueAtTime(lvl(0), t);
            for (const [x] of env) if (x > 0 && x < dur - ef) g.gain.linearRampToValueAtTime(lvl(x), t + x);
            if (ef <= 0) g.gain.linearRampToValueAtTime(lvl(dur), end);
          }
          if (ef > 0) { if (env) g.gain.linearRampToValueAtTime(lvl(dur - ef), end - ef); else g.gain.setValueAtTime(gain, end - ef); g.gain.linearRampToValueAtTime(0, end); }
          if (o.duck !== false) this.mx.voDuck(kind, t, end);
          const v = { src, g };
          this.voSrc.push(v);
          src.onended = () => { try { src.disconnect(); g.disconnect(); } catch { /* gone */ } const i = this.voSrc.indexOf(v); if (i >= 0) this.voSrc.splice(i, 1); };
          const stop = (fade = 0.12, at?: number) => {
            try {
              const s = Math.max(c.currentTime, at ?? c.currentTime), f = Math.max(0.005, fade);
              if (s >= end) return;
              if (s <= t) { src.stop(Math.max(c.currentTime, Math.min(s, t))); return; } // not started by then: never plays
              g.gain.cancelScheduledValues(s); g.gain.setValueAtTime(lvl(s - t), s); g.gain.linearRampToValueAtTime(0, s + f);
              src.stop(s + f + 0.02);
            } catch { /* stopped */ }
          };
          return { start: t, end, stop };
        } catch { return null; }
      },
      duck: (kind, start, end, hold) => this.mx.voDuck(kind, start, end, hold),
      release: at => this.mx.voCut(at),
      busy: () => this.mx.voBusy(),
      stop: (fade = 0.15) => { this.voFade(fade); this.mx.voCut(this.ctx.currentTime + fade); },
      chime: (kind, when) => { try { return this.paChime(kind, when ?? this.ctx.currentTime); } catch { return (when ?? this.ctx.currentTime) + 0.6; } },
      chimeStop: (at, fade = 0.08) => this.paChimeStop(at, fade),
      decodedAt: rate => {
        const [a, b, p] = this.hostRs, on = rate > 0 && rate < this.ctx.sampleRate;
        if (!p) return;
        a.frequency.value = b.frequency.value = on ? HOST_RESAMPLE.lp : this.ctx.sampleRate / 2;
        p.gain.value = on ? HOST_RESAMPLE.pg : 0;
      },
    };
  }
  /** Fade the voice clips out, a linear ramp from wherever each one is, then stop it: a line cut mid-word
   *  does not click (the voice bus is not under the stopAll gate). */
  voFade(fade: number) {
    const t = this.ctx.currentTime, f = Math.max(0.01, fade);
    for (const { src, g } of this.voSrc) {
      try {
        g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + f);
        src.stop(t + f + 0.02);
      } catch { /* stopped */ }
    }
  }

  /** Somebody is about to hit the player. Two knocks: put a guard up. A rising chirp: get out of the way. */
  warn(answer: 'guard' | 'dodge' | 'none', pan: number) {
    const now = this.ctx.currentTime, f = this.flat(0.5, 1), p = this.ctx.createStereoPanner(); p.pan.value = Math.max(-0.85, Math.min(0.85, pan)); p.connect(f);
    const d: Dest = p;
    if (answer === 'dodge') { this.tone(d, now, 'square', 620, 1240, 0.11, 0.1, 0.002); this.tone(d, now + 0.09, 'square', 930, 1860, 0.12, 0.1, 0.002); }
    else if (answer === 'guard') { this.tone(d, now, 'triangle', 520, 500, 0.05, 0.26, 0.001); this.tone(d, now + 0.075, 'triangle', 520, 500, 0.06, 0.26, 0.001); }
    else this.tone(d, now, 'triangle', 740, 740, 0.08, 0.2, 0.001);
  }

  // ---------- menu sounds ----------
  ui(id: UiSound) {
    if (this.sx('ui.' + id, undefined, undefined, false, 1, { bus: this.uiBus, cat: 'ui', jitter: 0.01 })) return;
    const now = this.ctx.currentTime, f = this.flat(1.2, 1, this.uiBus); // menu sounds bypass the gameplay kill switch
    switch (id) {
      case 'hover': this.tone(f, now, 'sine', 1400, 1500, 0.03, 0.04, 0.002); break;
      case 'click': this.tone(f, now, 'triangle', 700, 940, 0.07, 0.14, 0.002); this.noise(f, now, false, 0.02, 0.1, 'highpass', 4000, 4000, 0.7, 0.001); break;
      case 'back': this.tone(f, now, 'triangle', 620, 400, 0.09, 0.12, 0.002); break;
      case 'toggle': this.tone(f, now, 'square', 900, 0, 0.03, 0.06, 0.001); this.tone(f, now + 0.05, 'square', 1200, 0, 0.03, 0.06, 0.001); break;
      case 'start':
        [64, 67, 71, 76].forEach((m, i) => { this.tone(f, now + i * 0.07, 'sawtooth', midi(m), midi(m), 0.22, 0.06, 0.005); this.tone(f, now + i * 0.07, 'triangle', midi(m + 12), midi(m + 12), 0.2, 0.06, 0.005); });
        this.tone(f, now, 'sine', 110, 55, 0.3, 0.35); this.noise(f, now + 0.28, false, 0.3, 0.1, 'highpass', 6000, 9000, 0.7, 0.01);
        break;
      case 'tick': this.tone(f, now, 'square', 1800, 0, 0.015, 0.05, 0.001); break;
      case 'stamp':
        this.tone(f, now, 'sine', 125, 42, 0.26, 0.75); this.noise(f, now, true, 0.12, 0.6, 'lowpass', 320, 140, 0.8, 0.002);
        this.noise(f, now, false, 0.03, 0.2, 'highpass', 2500, 2500, 0.7, 0.001); this.noise(f, now + 0.02, true, 0.2, 0.12, 'bandpass', 900, 500, 1, 0.01);
        break;
      case 'level': [64, 67, 71, 76, 79, 83].forEach((m, i) => this.bell(f, now + i * 0.075, midi(m + 12), 0.5, 0.09)); this.tone(f, now, 'sine', 82, 80, 0.6, 0.25, 0.01); break;
      case 'deny': this.tone(f, now, 'square', 180, 170, 0.09, 0.1, 0.002); this.tone(f, now + 0.12, 'square', 170, 160, 0.12, 0.1, 0.002); break;
    }
  }

  // ---------- generative band (the fallback for any cue that isn't decoded) ----------
  tick() {
    const c = this.ctx, now = c.currentTime;
    this.sweep(now);
    for (let i = this.fading.length - 1; i >= 0; i--) if (this.fading[i].end < now) { try { this.fading[i].out.disconnect(); } catch { /* gone */ } this.fading.splice(i, 1); }
    if (c.state === 'running') this.musicTick(now);
    const tr = this.track;
    if (!tr || c.state !== 'running') return;
    const six = 60 / tr.bpm / 4;
    if (tr.grid < now - 0.3) tr.grid = now + 0.05; // tab was asleep: resync instead of machine-gunning
    while (tr.grid < now + 0.12) {
      const t = tr.grid + (tr.step % 2 ? tr.swing * six : 0);
      this.stepMusic(tr, tr.step, t, six);
      tr.step++; tr.grid += six;
    }
  }
  kick(o: Dest, t: number, v: number) { this.tone(o, t, 'sine', 165, 42, 0.26, 0.85 * v, 0.002); this.noise(o, t, false, 0.012, 0.2 * v, 'highpass', 3000, 3000, 0.7, 0.001); }
  snare(o: Dest, t: number, v: number) { this.noise(o, t, false, 0.16, 0.42 * v, 'bandpass', 1900, 1500, 0.7, 0.001); this.tone(o, t, 'triangle', 215, 140, 0.1, 0.3 * v, 0.001); }
  clap(o: Dest, t: number, v: number) { for (let i = 0; i < 3; i++) this.noise(o, t + i * 0.011, false, i === 2 ? 0.13 : 0.02, 0.3 * v, 'bandpass', 1250, 1250, 1.4, 0.001); }
  hat(o: Dest, t: number, v: number, open = false) { this.noise(o, t, false, open ? 0.2 : 0.045, 0.16 * v, 'highpass', 8000, 8000, 0.7, 0.001); }
  bass(o: Dest, t: number, m: number, dur: number, v: number) {
    const c = this.ctx, f = midi(m), o1 = c.createOscillator(), o2 = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain();
    o1.type = 'sawtooth'; o2.type = 'square'; o1.frequency.value = f; o2.frequency.value = f * 0.5;
    lp.type = 'lowpass'; lp.Q.value = 5; lp.frequency.setValueAtTime(1300, t); lp.frequency.exponentialRampToValueAtTime(190, t + Math.min(dur, 0.22));
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.3 * v, t + 0.006); g.gain.setValueAtTime(0.3 * v, t + dur * 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(o);
    o1.start(t); o2.start(t); o1.stop(t + dur + 0.02); o2.stop(t + dur + 0.02);
    o1.onended = () => { o1.disconnect(); o2.disconnect(); lp.disconnect(); g.disconnect(); };
  }
  chord(o: Dest, t: number, tones: number[], dur: number, v: number, type: OscillatorType, cut: number, atk = 0.004, q = 1.5) {
    const c = this.ctx, lp = c.createBiquadFilter(), g = c.createGain();
    lp.type = 'lowpass'; lp.Q.value = q; lp.frequency.setValueAtTime(cut, t); if (atk < 0.05) lp.frequency.exponentialRampToValueAtTime(Math.max(200, cut * 0.35), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + atk); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let first: OscillatorNode | null = null;
    const oscs: OscillatorNode[] = [];
    for (let i = 0; i < tones.length; i++) { const os = c.createOscillator(); os.type = type; os.frequency.value = midi(tones[i]); os.detune.value = (i % 2 ? 6 : -6); os.connect(lp); os.start(t); os.stop(t + dur + 0.02); oscs.push(os); if (!first) first = os; }
    lp.connect(g); g.connect(o);
    if (first) first.onended = () => { for (const os of oscs) os.disconnect(); lp.disconnect(); g.disconnect(); };
  }
  brass(o: Dest, t: number, m: number, dur: number, v: number) {
    const c = this.ctx, f = midi(m), lp = c.createBiquadFilter(), g = c.createGain();
    lp.type = 'lowpass'; lp.Q.value = 2; lp.frequency.setValueAtTime(900, t); lp.frequency.linearRampToValueAtTime(3400, t + 0.04); lp.frequency.exponentialRampToValueAtTime(1500, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 0.018); g.gain.setValueAtTime(v * 0.8, t + dur * 0.75); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const os: OscillatorNode[] = [];
    for (const [ty, det, oct] of [['sawtooth', -7, 1], ['sawtooth', 7, 1], ['square', 0, 0.5]] as [OscillatorType, number, number][]) { const x = c.createOscillator(); x.type = ty; x.frequency.value = f * oct; x.detune.value = det; x.connect(lp); x.start(t); x.stop(t + dur + 0.02); os.push(x); }
    lp.connect(g); g.connect(o);
    os[0].onended = () => { for (const x of os) x.disconnect(); lp.disconnect(); g.disconnect(); };
  }
  stepMusic(tr: Track, step: number, t: number, six: number) {
    const o = tr.out, s16 = step % 16, bar = Math.floor(step / 16), sect = Math.floor(bar / 8);
    const sd = tr.seed * 31 + sect;
    const pick = (salt: number, n: number) => Math.floor(hash(sd * 7 + salt) * n);
    if (tr.name === 'menu') {
      // new-jack game-show vamp: swung sixteenths, slap bass, gated snare, sampler hits, and the theme on brass
      const ch = bar % 4 < 2 ? Em7 : A7;
      const bp = BASS[[0, 2, 3][pick(1, 3)]], sp = STAB[[0, 1, 3][pick(2, 3)]];
      if (s16 === 0 || s16 === 7 || s16 === 10) this.kick(o, t, 0.8);
      if (s16 === 4 || s16 === 12) { this.gated(o, t, 0.75); this.clap(o, t, 0.4); }
      if (s16 === 15 && bar % 4 === 3) this.snare(o, t, 0.35);
      this.hat(o, t, s16 % 4 === 2 ? 0.8 : s16 % 2 ? 0.3 : 0.55, s16 === 14 && bar % 2 === 1);
      if (bp[s16] >= 0) this.slap(o, t, ch.root + bp[s16], six * 1.6, 0.8, bp[s16] >= 12);
      if (sp[s16]) this.chord(o, t, ch.tones, 0.16, 0.075, 'square', 2400);
      if (bar % 8 >= 4 && (s16 === 6 || s16 === 14) && pick(3, 2)) this.tone(o, t, 'square', 800, 780, 0.06, 0.05, 0.001); // cowbell
      // the hook: four bars on, four bars of band
      if (bar % 8 < 4) { for (const [st, m, len] of THEME[bar % 4]) if (st === s16) this.brass(o, t, m, six * len * 0.95, 0.05); }
      else if (bar % 8 === 7 && s16 >= 12) this.tone(o, t, 'triangle', midi(76 + PENTA[s16 - 12]), midi(76 + PENTA[s16 - 12]), 0.12, 0.06, 0.003);
      if (bar % 8 === 0 && s16 === 0) this.orch(o, t, 52, 0.8, true);
      if (bar % 8 === 7 && (s16 === 8 || s16 === 11 || s16 === 14)) this.orch(o, t, s16 === 14 ? 57 : 52, 0.6, s16 !== 14);
      return;
    }
    if (tr.name === 'results') {
      if (bar < 2) {
        // fanfare
        const hits: [number, Chord][] = [[0, Gmaj], [3, Gmaj], [6, Gmaj], [8, Cmaj7], [12, Dmaj]];
        if (bar === 0) for (const [st, chd] of hits) if (st === s16) { this.chord(o, t, chd.tones.map(m => m), st >= 8 ? 0.42 : 0.26, 0.11, 'sawtooth', 3200, 0.012); this.bass(o, t, chd.root, 0.25, 0.8); }
        if (bar === 1 && s16 === 0) { this.orch(o, t, 55, 1); this.chord(o, t, [67, 71, 74, 79], 1.6, 0.13, 'sawtooth', 3600, 0.02); this.bass(o, t, 43, 1.2, 0.9); this.kick(o, t, 0.9); this.hat(o, t, 1, true); }
        if (bar === 0 && (s16 === 0 || s16 === 8 || s16 === 12)) this.kick(o, t, 0.8);
        if (bar === 0 && s16 >= 12) this.snare(o, t, 0.3 + (s16 - 12) * 0.12);
        return;
      }
      const ch = [Gmaj7, Cmaj7, Em7, Dmaj][(bar - 2) % 4];
      if (s16 === 0 || s16 === 6) { for (const m of ch.tones) { this.tone(o, t, 'sine', midi(m), midi(m), 1.1, 0.045, 0.006); this.tone(o, t, 'sine', midi(m) * 2, midi(m) * 2, 0.4, 0.012, 0.004); } }
      if (s16 === 0 || s16 === 10) this.bass(o, t, ch.root, six * 5, 0.6);
      if (s16 === 0 || s16 === 10) this.kick(o, t, 0.5);
      if (s16 === 4 || s16 === 12) this.noise(o, t, false, 0.14, 0.09, 'bandpass', 2600, 2000, 0.6, 0.02);
      if (s16 % 2 === 0) this.hat(o, t, s16 % 4 === 2 ? 0.45 : 0.25);
      if ((bar - 2) % 8 >= 4) { const r = RIFFS[pick(4, 4)]; for (const [st, dg] of r) if (st === s16 && (st % 4 === 0 || st % 4 === 2)) this.tone(o, t, 'triangle', midi(79 + [0, 2, 4, 7, 9, 12, 14][dg]), midi(79 + [0, 2, 4, 7, 9, 12, 14][dg]), 0.3, 0.035, 0.01); }
      return;
    }
    const fin = tr.name === 'final';
    const I = fin ? 1 : this.inten;
    const prog = fin ? [Em7, Em7, Cmaj7, Dmaj] : PROGS[SECTIONS[(sect + (tr.seed % 3)) % SECTIONS.length]];
    const ch = prog[bar % 4];
    const fill = bar % 8 === 7;
    // drums
    if (s16 % 4 === 0) this.kick(o, t, 0.85);
    if (fin && s16 % 4 === 2 && bar % 2 === 1) this.kick(o, t, 0.45);
    if (s16 === 4 || s16 === 12) { this.gated(o, t, 0.8); if (I > 0.3 || fin) this.clap(o, t, 0.55); }
    if (fin && (s16 === 0 || s16 === 8) && bar % 4 >= 2) this.snare(o, t, 0.4);
    if (fill && s16 >= 8) this.snare(o, t, 0.25 + (s16 - 8) * 0.07);
    const hp = fin ? 1 : pick(1, 3);
    if (hp === 0) { if (s16 % 2 === 0) this.hat(o, t, s16 % 4 === 2 ? 0.8 : 0.5, s16 === 14); }
    else if (hp === 1) this.hat(o, t, s16 % 4 === 2 ? 0.85 : s16 % 2 ? 0.3 : 0.5, s16 % 8 === 6 && fin);
    else if (s16 % 4 === 2) this.hat(o, t, 0.8, true); else if (I > 0.5 && s16 % 2 === 1) this.hat(o, t, 0.25);
    if ((I > 0.75 || fin) && s16 % 4 === 3) this.noise(o, t, false, 0.05, 0.05, 'bandpass', 5200, 5200, 4, 0.004); // shaker
    // bass
    if (fin) this.slap(o, t, ch.root + (s16 % 4 === 2 ? 12 : 0), six * 0.9, s16 % 2 ? 0.5 : 0.8, s16 % 4 === 2);
    else { const bp = BASS[pick(2, 4)]; if (bp[s16] >= 0) this.slap(o, t, ch.root + bp[s16], six * (bp[(s16 + 1) % 16] >= 0 ? 0.95 : 1.7), 0.85, bp[s16] >= 12); }
    // sampler hits: the top of every section, and a three-hit turnaround into the next one
    if (s16 === 0 && bar % 8 === 0 && (I > 0.15 || fin)) this.orch(o, t, ch.root + 12, 0.75, true);
    if (fill && (I > 0.4 || fin) && (s16 === 8 || s16 === 11 || s16 === 14)) this.orch(o, t, ch.root + (s16 === 14 ? 17 : 12), 0.5, s16 !== 14);
    // stabs
    if (I > 0.12 || fin) { const sp = STAB[fin ? 3 : pick(3, 4)]; if (sp[s16]) this.chord(o, t, ch.tones, 0.15, 0.07 + 0.02 * I, 'square', 1900 + 1400 * I); }
    // pad swell on the turnaround / all through the final minute
    if ((fin || I > 0.6) && s16 === 0 && (fin || bar % 4 === 3)) this.chord(o, t, ch.tones.map(m => m - 12), six * 16, fin ? 0.05 : 0.035, 'sawtooth', fin ? 700 + (bar % 8) * 220 : 900, six * 6, 0.8);
    // lead
    if ((I > 0.45 || fin) && sect % 2 === (fin ? sect % 2 : 1) && !fill) {
      const r = RIFFS[pick(4, 4)];
      for (const [st, dg] of r) if (st === s16) { const f = midi(76 + PENTA[dg]); this.tone(o, t, 'square', f, f, six * 1.8, 0.04, 0.005); this.tone(o, t, 'triangle', f * 2, f * 2, six * 1.2, 0.02, 0.005); }
    }
    // final-minute ostinato: a ticking clock in the top octave
    if (fin && s16 % 2 === 0) { const f = midi(s16 % 4 === 0 ? 88 : 83); this.tone(o, t, 'sine', f, f, 0.07, 0.035, 0.002); }
    if (fin && fill && s16 === 0) this.noise(o, t, false, six * 16, 0.07, 'bandpass', 500, 6000, 1.5, six * 15);
  }

  apply(s: Settings) {
    this.s = s;
    this.mx.apply(s);
    // the low-memory policy follows the quality setting for what decodes from now on (decoded banks stay as they are)
    const lean = leanAudio(s);
    if (lean !== this.lean) { this.lean = lean; this.sb.lean = lean; this.mus.lean = lean; }
    if (!s.announcer) { try { window.speechSynthesis?.cancel(); } catch { /* none */ } this.pending = 0; while (this.speaking > 0) { this.speaking--; this.mx.voRelease(); } }
  }
  stopAll() {
    const now = this.ctx.currentTime;
    this.sceneId++;
    this.rtOn = false; this.excite = 0; this.combo = 0; this.leadId = -1; this.leadAt = -99; this.antic = null; this.swell = 0; this.swellTo = 0; this.swellBase = 0;
    const gs = [this.gRoll, this.gRattle, this.gSkid, this.gMotor, this.gAmb, this.gCrowd, this.gTense];
    for (let i = 0; i < gs.length; i++) { gs[i].gain.cancelScheduledValues(now); gs[i].gain.setTargetAtTime(0, now, 0.05); this.cache[i] = 0; }
    for (const l of [this.roll, this.rattleL, this.skidL, this.bedStore, this.bedRoom, this.bedCalm, this.bedHot]) l.lv?.set(0, 0.05);
    for (const v of this.pool) { v.cart = -1; v.lv?.set(0, 0.05); }
    this.mx.gate(1.3); // long enough to swallow scheduled tails
    this.sb.silence(['player', 'hit', 'world', 'step', 'crowd', 'show']);
    this.mus.cutSting(now, 0.2);
    try { window.speechSynthesis?.cancel(); } catch { /* none */ }
    this.pending = 0; this.speaking = 0; this.chimeQuiet = 0; this.chimeOut = null;
    this.voFade(0.1);
    this.mx.resetDucks();
    try { voHooks.scene?.(); } catch { /* the voice is optional */ }
  }
  stats(): AudioStats {
    const mb = (n: number) => +(n / 1048576).toFixed(1);
    return {
      state: this.ctx.state, sampleRate: this.ctx.sampleRate, sfxMB: mb(this.sb.bytes()), musicMB: mb(this.mus.bytes()),
      banks: this.sb.loaded(), cues: this.mus.decoded(), stingers: (['show_intro', 'round_start', 'score', 'big_hit', 'knockout', 'last_minute', 'final_buzzer', 'winner', 'loser', 'restock', 'leader_change'] as Sting[]).filter(s => this.mus.hasSting(s)).length,
      voices: this.sb.count(), chains: this.chains.length, music: this.playing, produced: this.prod, layers: this.mus.layers(), sting: this.mus.stingName(),
      intensity: +this.inten.toFixed(3), reduction: this.mx.reduction(), ducks: this.mx.ducks(), anticipation: { started: this.anticN, paid: this.payN },
      lean: this.lean, lift: { ...this.lift }, shifts: { ...this.sb.shifts }, bedStart: this.mus.cur ? +this.mus.cur.start.toFixed(3) : null, pass: this.mus.passName(), voiceCats: this.sb.byCat(),
    };
  }
}

const HORN = 1 << PARTS.indexOf('horn');
export function createAudio(settings: Settings): AudioCtlEx {
  let eng: Engine | null = null;
  let dead = false;
  let s = settings;
  let want: TrackName = 'off';
  let lx = 42, ly = 42, lyaw = 0;
  const safe = (fn: (e: Engine) => void) => { if (!eng) return; try { fn(eng); } catch { /* audio must never break the frame */ } };
  // a hidden tab stops the frames (main.ts pauses the match): take off what was scheduled against the sim now,
  // not when the frames come back
  try {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) safe(e => { if (e.want === 'match' && !e.seq.ended && e.ctx.state === 'running') e.hold(e.ctx.currentTime); });
    });
  } catch { /* no document */ }
  const ctl: AudioCtlEx = {
    unlock() {
      if (dead) return;
      try {
        if (!eng) {
          const AC: typeof AudioContext | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (!AC) { dead = true; return; }
          // the device's own rate: the output runs without a resampler, and every decode targets the rate it needs
          // (audiobank.ts, music.ts)
          const ctx = new AC({ latencyHint: 'interactive' });
          eng = new Engine(ctx, s);
          eng.lx = lx; eng.ly = ly; eng.lyaw = lyaw;
          eng.want = want;
          if (want !== 'off') eng.startTrack(want);
          void eng.warm().catch(() => { /* every sound has its synth fallback */ });
          try { window.speechSynthesis?.getVoices(); } catch { /* none */ }
        }
        if (eng.ctx.state !== 'running') void eng.ctx.resume().catch(() => { /* stays suspended until the next gesture */ });
      } catch { dead = true; eng = null; }
    },
    apply(ns) { s = ns; safe(e => e.apply(ns)); },
    setListener(x, y, yaw) { lx = x; ly = y; lyaw = yaw; if (eng) { eng.lx = x; eng.ly = y; eng.lyaw = yaw; } },
    event(ev, w, me) { safe(e => { if (e.ctx.state === 'running') e.event(ev, w, me); }); },
    frame(w, me, dt, paused) { safe(e => { if (e.ctx.state === 'running') e.frame(w, me, dt, paused); }); },
    music(track) {
      const changed = track !== want;
      want = track;
      // 'match' is promoted to 'final' by frame() for the last minute: a repeated music('match') must not undo that,
      // unless stopAll() started a new scene in between (a restart)
      safe(e => { e.want = track; const fresh = e.trackScene !== e.sceneId; if (fresh || (e.playing !== track && !(track === 'match' && e.playing === 'final' && !changed))) e.startTrack(track); });
    },
    ui(id) { safe(e => { if (e.ctx.state === 'running') e.ui(id); }); },
    warn(answer, pan) { safe(e => { if (e.ctx.state === 'running') e.warn(answer, pan); }); },
    show(id) { safe(e => { if (e.ctx.state === 'running') e.showSound(id); }); },
    holdEnd(on) { safe(e => e.hold4show(on)); },
    stopAll() { safe(e => { e.holdEnd = false; e.stopAll(); }); },
    voice() { return eng ? eng.voiceOut() : null; },
    stats() { return eng ? eng.stats() : null; },
    __tap: () => (eng ? { ctx: eng.ctx, out: eng.out, voices: () => eng!.chains.length + eng!.sb.count(), stats: () => eng!.stats(), buses: { master: eng.mx.master, fx: eng.mx.fx, mus: eng.mx.mus, sfx: eng.mx.sfx, crowd: eng.mx.voCrowd, amb: eng.mx.amb, vox: eng.mx.vox }, mus: eng.mus } : null),
  };
  return ctl;
}

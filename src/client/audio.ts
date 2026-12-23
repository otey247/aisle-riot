// The whole soundtrack is synthesized at runtime: one-shots, loops, the generative game-show band and the PA voice.
// No assets, no network. Every public method is a safe no-op until unlock() has run inside a user gesture.
import type { World } from '../sim/world';
import type { SimEvent } from '../sim/state';
import type { Settings } from './settings';
import type { AudioCtl, UiSound } from './api';

type TrackName = 'menu' | 'match' | 'final' | 'results' | 'off';
type Dest = AudioNode;

const HEAR = 30; // metres: positional one-shots beyond this are dropped
const MAX_CHAINS = 30; // simultaneous positional voices
const midi = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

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

class Engine {
  ctx: AudioContext;
  out: AudioNode; // final node before the destination (for metering)
  master: GainNode; sfx: GainNode; sfxKill: GainNode; musicBus: GainNode; duckG: GainNode; voice: GainNode; rev: ConvolverNode; revIn: GainNode;
  white: AudioBuffer; pink: AudioBuffer;
  lx = 42; ly = 42; lyaw = 0;
  chains: Chain[] = [];
  last: Record<string, number> = {};
  s: Settings;
  // loops
  gRoll!: GainNode; gRattle!: GainNode; gSkid!: GainNode; gMotor!: GainNode; gAmb!: GainNode; gCrowd!: GainNode; gTense!: GainNode;
  fRoll!: BiquadFilterNode; fSkid!: BiquadFilterNode; oMotor!: OscillatorNode; fMotor!: BiquadFilterNode;
  cache = new Float32Array(16).fill(-1);
  // local state
  combo = 0; comboT = -9;
  stride = 0; foot = 0;
  beatT = 0; cheerT = -9; excite = 0;
  crowdT = -9; leadId = -1; leadPoll = 0; leadAt = -99; laughT = -9;
  rtOn = false; rtMine = false; rtBy = -1; rtStart = 0; rtDur = 2; rtNext = 0; rtN = 0;
  // music
  want: TrackName = 'off'; playing: TrackName = 'off'; track: Track | null = null; fading: { out: GainNode; end: number }[] = [];
  inten = 0; timer: ReturnType<typeof setInterval> | null = null; seedBase = (Math.random() * 1e6) | 0;
  // voice
  pending = 0; speaking = 0; voicePick: SpeechSynthesisVoice | null = null; utter: SpeechSynthesisUtterance[] = [];

  constructor(ctx: AudioContext, s: Settings) {
    this.ctx = ctx; this.s = s;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 9; comp.attack.value = 0.004; comp.release.value = 0.18;
    // the compressor adds its own make-up gain: trim it back, then a soft knee that can never exceed 0.87
    const trim = ctx.createGain(); trim.gain.value = 0.7;
    const clip = ctx.createWaveShaper();
    const curve = new Float32Array(2049);
    for (let i = 0; i < 2049; i++) { const x = i / 1024 - 1, m = Math.abs(x); curve[i] = Math.sign(x) * (m <= 0.5 ? m : 0.5 + 0.45 * Math.tanh((m - 0.5) / 0.45)); }
    clip.curve = curve;
    this.master = ctx.createGain(); this.master.gain.value = s.master;
    this.master.connect(comp); comp.connect(trim); trim.connect(clip); clip.connect(ctx.destination);
    this.out = clip;
    this.sfx = ctx.createGain(); this.sfx.gain.value = s.sfx;
    this.sfxKill = ctx.createGain(); this.sfxKill.connect(this.sfx); this.sfx.connect(this.master);
    this.musicBus = ctx.createGain(); this.musicBus.gain.value = s.music * 0.8;
    this.duckG = ctx.createGain(); this.duckG.connect(this.musicBus); this.musicBus.connect(this.master);
    this.voice = ctx.createGain(); this.voice.gain.value = s.voice; this.voice.connect(this.master);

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
    // big-box hall: a long, dull tail
    const rl = Math.floor(sr * 1.9), ir = ctx.createBuffer(2, rl, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch); let lp = 0;
      for (let i = 0; i < rl; i++) { const t = i / rl; lp += ((Math.random() * 2 - 1) - lp) * (0.5 - 0.38 * t); d[i] = lp * Math.pow(1 - t, 2.6) * (i < sr * 0.012 ? i / (sr * 0.012) : 1); }
    }
    this.rev = ctx.createConvolver(); this.rev.buffer = ir;
    this.revIn = ctx.createGain(); this.revIn.gain.value = 1;
    const revOut = ctx.createGain(); revOut.gain.value = 0.55;
    this.revIn.connect(this.rev); this.rev.connect(revOut); revOut.connect(this.sfx);
    this.buildLoops();
    this.timer = setInterval(() => { try { this.tick(); } catch { /* keep the clock alive */ } }, 25);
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
  spot(x: number, y: number, local: boolean, dur: number, vol = 1): Dest | null {
    const c = this.ctx, now = c.currentTime;
    if (local) {
      const g = c.createGain(); g.gain.value = vol;
      g.connect(this.sfxKill);
      const send = c.createGain(); send.gain.value = 0.1; g.connect(send); send.connect(this.revIn);
      this.chains.push({ a: g, b: send, c: null, d: null, end: now + dur + 0.4 });
      return g;
    }
    const dx = x - this.lx, dy = y - this.ly, d = Math.hypot(dx, dy);
    if (d > HEAR || this.chains.length >= MAX_CHAINS) return null;
    const fx = Math.cos(this.lyaw), fy = Math.sin(this.lyaw);
    const side = (dx * -fy + dy * fx) / Math.max(d, 2.5), front = (dx * fx + dy * fy) / Math.max(d, 0.001);
    const g = c.createGain(), lp = c.createBiquadFilter(), send = c.createGain();
    g.gain.value = (vol * 0.85) / (1 + (d / 7) * (d / 7));
    lp.type = 'lowpass'; lp.frequency.value = clamp(17000 * Math.exp(-d / 9) * (front < -0.2 ? 0.6 : 1), 700, 17000);
    send.gain.value = clamp(0.18 + d * 0.03, 0, 0.8);
    g.connect(lp);
    let pan: AudioNode | null = null;
    if (typeof c.createStereoPanner === 'function') { const p = c.createStereoPanner(); p.pan.value = clamp(side, -1, 1) * 0.85; lp.connect(p); p.connect(this.sfxKill); pan = p; }
    else lp.connect(this.sfxKill);
    lp.connect(send); send.connect(this.revIn);
    this.chains.push({ a: g, b: lp, c: send, d: pan, end: now + dur + 0.5 });
    return g;
  }
  flat(dur: number, vol = 1, bus?: AudioNode): Dest {
    const g = this.ctx.createGain(); g.gain.value = vol; g.connect(bus ?? this.sfxKill);
    this.chains.push({ a: g, b: null, c: null, d: null, end: this.ctx.currentTime + dur + 0.4 });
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
  duck(depth: number, hold: number) {
    const g = this.duckG.gain, now = this.ctx.currentTime;
    g.cancelScheduledValues(now); g.setTargetAtTime(depth, now, 0.03); g.setTargetAtTime(this.speaking > 0 ? 0.55 : 1, now + hold, 0.3);
  }
  cheer(vol: number) {
    const now = this.ctx.currentTime;
    if (now - this.cheerT < 2.2) return;
    this.cheerT = now; this.excite = Math.min(1, this.excite + 0.5);
    const d = this.flat(2.2, vol);
    const send = this.ctx.createGain(); send.gain.value = 0.5; d.connect(send); send.connect(this.revIn);
    this.chains[this.chains.length - 1].b = send;
    this.noise(d, now, true, 1.7, 0.5, 'bandpass', 900, 1500, 0.6, 0.3);
    this.noise(d, now + 0.05, false, 1.4, 0.12, 'bandpass', 2600, 3200, 0.8, 0.35);
    for (let i = 0; i < 3; i++) { const f = 480 + Math.random() * 300; this.tone(d, now + 0.1 + i * 0.13, 'sine', f, f * 1.7, 0.5, 0.035, 0.12); }
  }

  // ---------- studio audience ----------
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
  // One audience reaction. `kind` picks the shape, `vol` its size; reactions share a short global gap and a
  // per-kind cooldown so the room breathes instead of chattering.
  crowd(kind: 'cheer' | 'ooh' | 'laugh' | 'groan' | 'clap' | 'gasp' | 'chant' | 'roar', vol: number, delay = 0) {
    const c = this.ctx, now = c.currentTime;
    if (vol < 0.06) return;
    const gaps = { cheer: 1.8, ooh: 1.7, laugh: 1.6, groan: 1.8, clap: 2.4, gasp: 1.4, chant: 0.5, roar: 3 };
    const l = this.last['cr:' + kind];
    if (l !== undefined && now - l < gaps[kind]) return;
    if (kind !== 'chant' && kind !== 'roar' && now - this.crowdT < 0.3) return;
    this.last['cr:' + kind] = now; this.crowdT = now;
    this.excite = Math.min(1, this.excite + vol * 0.5);
    const dur = kind === 'roar' ? 3.6 : kind === 'clap' ? 2.4 : kind === 'chant' ? 0.5 : 1.8;
    const d = this.flat(dur + delay, Math.min(1, vol) * 0.9);
    const send = c.createGain(); send.gain.value = 0.55; d.connect(send); send.connect(this.revIn);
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
      case 'groan':
        this.vox(d, t, 1.3, 0.28, 300, 170, 520, 950, 6, 0.12);
        this.noise(d, t, true, 1, 0.12, 'bandpass', 600, 400, 0.8, 0.2);
        break;
      case 'clap':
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
    const mk = (v = 0) => { const g = c.createGain(); g.gain.value = v; g.connect(this.sfxKill); return g; };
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
    this.gAmb = mk(); const af = c.createBiquadFilter(); af.type = 'lowpass'; af.frequency.value = 420;
    this.loopSrc(true).connect(af); af.connect(this.gAmb);
    this.gCrowd = mk(); const cf = c.createBiquadFilter(); cf.type = 'bandpass'; cf.frequency.value = 950; cf.Q.value = 0.7;
    const sw = c.createGain(); sw.gain.value = 0.65; const sl = c.createOscillator(); sl.frequency.value = 0.13; const slg = c.createGain(); slg.gain.value = 0.35; sl.connect(slg); slg.connect(sw.gain); sl.start();
    this.loopSrc(true).connect(cf); cf.connect(sw); sw.connect(this.gCrowd);
    const cs = c.createGain(); cs.gain.value = 0.6; this.gCrowd.connect(cs); cs.connect(this.revIn);
    // low-composure tension: a beating minor second
    this.gTense = mk(); const tf = c.createBiquadFilter(); tf.type = 'lowpass'; tf.frequency.value = 700;
    for (const f of [233.1, 246.9, 116.5]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(tf); o.start(); }
    tf.connect(this.gTense);
  }
  setG(i: number, p: AudioParam, v: number, tc = 0.08) {
    if (Math.abs(this.cache[i] - v) < 0.003 && !(v === 0 && this.cache[i] !== 0)) return;
    this.cache[i] = v; p.setTargetAtTime(v, this.ctx.currentTime, tc);
  }

  frame(w: World, me: number, dt: number, paused: boolean) {
    const c = this.ctx, now = c.currentTime;
    this.sweep(now);
    const ms = w.ms;
    const live = !paused && (ms.phase === 'play' || ms.phase === 'countdown');
    const s = w.shoppers[me];
    let roll = 0, rat = 0, skid = 0, motor = 0, mf = 60, tense = 0, sp = 0;
    if (live && s) {
      if (s.state === 'cart' && s.cartId >= 0) {
        const cart = w.carts[s.cartId]; sp = cart.speed;
        const k = clamp(sp / 9, 0, 1);
        roll = cart.air ? 0 : 0.5 * Math.sqrt(k); rat = cart.air ? 0 : 0.03 * k + 0.2 * cart.rattle; skid = cart.air ? 0 : 0.13 * cart.skid * clamp(sp / 4, 0, 1);
        this.setG(8, this.fRoll.frequency, 110 + sp * 22, 0.1); this.setG(9, this.fSkid.frequency, 900 + sp * 55, 0.1);
      } else if (s.state === 'ride' && s.rideId >= 0) {
        const r = w.rides[s.rideId]; sp = r.speed; motor = 0.05 + 0.05 * clamp(sp / 12, 0, 1); mf = 55 + sp * 14; roll = 0.2 * clamp(sp / 12, 0, 1);
      }
      if (s.state !== 'ko' && s.state !== 'out' && s.comp < 30) tense = (1 - s.comp / 30) * 0.035;
    }
    this.setG(0, this.gRoll.gain, roll); this.setG(1, this.gRattle.gain, rat, 0.05); this.setG(2, this.gSkid.gain, skid, 0.05);
    this.setG(3, this.gMotor.gain, motor); if (motor > 0) { this.setG(10, this.oMotor.frequency, mf, 0.08); this.setG(11, this.fMotor.frequency, 320 + sp * 90, 0.1); }
    this.excite = Math.max(0, this.excite - dt * 0.25);
    this.setG(4, this.gAmb.gain, live ? 0.07 : 0, 0.4); this.setG(5, this.gCrowd.gain, live ? 0.04 + 0.07 * this.excite : 0, 0.4);
    this.setG(6, this.gTense.gain, tense, 0.3);

    if (live && s) {
      // footsteps on the polished floor
      if (s.state === 'foot' && s.vz === 0 && s.dodgeT <= 0 && s.speed > 0.6) {
        const sprint = s.speed > 6.2;
        this.stride += s.speed * dt;
        const len = s.brace ? 0.7 : sprint ? 1.45 : 1.15;
        if (this.stride >= len) {
          this.stride = 0; this.foot ^= 1;
          const d = this.flat(0.12, s.brace ? 0.5 : sprint ? 1 : 0.75), p = this.foot ? 1 : 0.9;
          if (s.brace) this.noise(d, now, true, 0.07, 0.2, 'bandpass', 800, 500, 1);
          else {
            this.noise(d, now, true, 0.05, 0.3, 'lowpass', 520 * p, 300, 0.9); this.tone(d, now, 'sine', 120 * p, 70, 0.05, 0.14);
            if (sprint && Math.random() < 0.16) this.tone(d, now + 0.01, 'sine', 1900, 2500, 0.05, 0.035, 0.01);
          }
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

    // lead change (Toy Run): a two-hit sting, with enough hysteresis that a see-saw is not a drum solo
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
            const f = this.flat(1.2, top === me ? 1 : 0.6, this.sfxKill);
            this.orch(f, now, 55, 0.8); this.orch(f, now + 0.2, 60, 0.9);
            if (top === me) { this.bell(f, now + 0.42, 1568, 0.5, 0.1); this.crowd('cheer', 0.6, 0.3); }
          }
        }
      }
    } else if (ms.phase !== 'play') { this.leadId = -1; this.leadAt = -99; }

    // music follows the clock
    if (ms.phase === 'play') this.inten = clamp(w.time / (w.mode === 'lss' ? 540 : Math.max(60, ms.duration)), 0, 1);
    let eff = this.want;
    if (eff === 'match' && ms.phase === 'play' && ((w.mode === 'toyrun' && ms.duration - w.time <= 60) || ms.carpetOn)) eff = 'final';
    if (eff !== this.playing) this.startTrack(eff);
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
      if (ev.x !== undefined && ev.y !== undefined && ev.type !== 'hurt') return this.spot(ev.x, ev.y, false, dur, vol);
      if (!who) return null;
      return this.spot(who.x, who.y, false, dur, vol);
    };
    const cartAt = (id: number, dur: number, vol = 1, key?: string, gap = 0.06): [Dest | null, boolean] => {
      const cart = id >= 0 ? w.carts[id] : undefined;
      const local = !!cart && cart.driver === me && me >= 0;
      if (!local && key && !this.throttle(key, gap)) return [null, false];
      const x = ev.x ?? cart?.x ?? this.lx, y = ev.y ?? cart?.y ?? this.ly;
      return [this.spot(x, y, local, dur, vol), local];
    };
    let d: Dest | null;
    switch (ev.type) {
      case 'grab': case 'pickup': {
        d = at(sa, mine, 0.25, 1, 'grab', 0.06); if (!d) break;
        this.thunk(d, now, mine ? 0.9 : 0.7, ev.type === 'pickup' ? 0.85 : 1);
        if (mine) {
          this.combo = now - this.comboT < 1.3 ? Math.min(this.combo + 1, 12) : 0; this.comboT = now;
          const f = midi(76 + PENTA[this.combo % 5] + 12 * Math.floor(this.combo / 5));
          this.tone(d, now + 0.02, 'triangle', f, f, 0.12, 0.13, 0.003); this.tone(d, now + 0.02, 'sine', f * 2, f * 2, 0.07, 0.05, 0.002);
        }
        break;
      }
      case 'load': case 'binLoad':
        d = at(sa, mine, 0.25, 1, 'load'); if (!d) break;
        this.thunk(d, now, 0.7, 0.72); this.noise(d, now + 0.02, false, 0.05, 0.1, 'bandpass', 3000, 2400, 3, 0.002);
        if (mine) this.tone(d, now + 0.03, 'triangle', ev.type === 'binLoad' ? 392 : 330, ev.type === 'binLoad' ? 392 : 330, 0.09, 0.07);
        break;
      case 'unload': case 'binTake': {
        const robbed = ev.type === 'binTake' && ev.k === meK && !mine;
        d = at(sa, mine || robbed, 0.3, 1, 'unload'); if (!d) break;
        this.thunk(d, now, 0.6, 1.2); this.tone(d, now + 0.02, 'triangle', 300, 430, 0.08, 0.06);
        if (robbed) { this.tone(d, now + 0.05, 'square', 740, 0, 0.09, 0.1); this.tone(d, now + 0.17, 'square', 587, 0, 0.12, 0.1); }
        break;
      }
      case 'dropItem': d = at(sa, mine, 0.2, 0.8, 'drop'); if (d) this.thunk(d, now + 0.12, 0.6, 0.8); break;
      case 'spill': {
        const [dd, local] = cartAt(a, 1.1, 1.1, 'spill', 0.2); if (!dd) break;
        const n = Math.min(8, ev.n ?? 3);
        this.crash(dd, now, local || (hasMe && S[me].cartId === a) ? 1 : 0.8);
        for (let i = 0; i < n; i++) this.thunk(dd, now + 0.08 + i * 0.07 + Math.random() * 0.05, 0.55, 0.7 + Math.random() * 0.6);
        if (hasMe && w.carts[a] && w.carts[a].owner === me && !local) { const f = this.flat(0.5); this.tone(f, now, 'square', 740, 0, 0.09, 0.1); this.tone(f, now + 0.12, 'square', 554, 0, 0.14, 0.1); }
        if (n >= 3) this.crowd('ooh', 0.5 * this.heed(ev.x, ev.y, local)); else this.excite = Math.min(1, this.excite + 0.3);
        break;
      }
      case 'shove': d = at(sa, mine, 0.2, 0.9, 'shove'); if (d) this.whoosh(d, now, 0.8, 500, 1500, 0.12); break;
      case 'shoveHit':
        d = at(sb, mine || onMe, 0.25, 1, 'shoveHit'); if (!d) break;
        this.tone(d, now, 'sine', 170, 70, 0.13, 0.5); this.noise(d, now, true, 0.08, 0.35, 'lowpass', 700, 300, 0.8);
        if ((ev.n ?? 1) >= 2) this.clack(d, now + 0.02, 0.8, 0.7);
        break;
      case 'swing':
        d = at(sa, mine, 0.4, 0.9, 'swing'); if (!d) break;
        if (ev.k === 'bat') this.whoosh(d, now + 0.18, 1, 300, 1300, 0.26);
        else if (ev.k === 'homer') { this.whoosh(d, now + 0.1, 1.2, 220, 1600, 0.34); this.tone(d, now + 0.1, 'sine', 160, 380, 0.3, 0.08, 0.05); }
        else if (ev.k === 'noodle') { this.noise(d, now + 0.04, false, 0.14, 0.26, 'bandpass', 420, 900, 3, 0.04); this.tone(d, now + 0.04, 'sine', 260, 340, 0.12, 0.05, 0.03); }
        else if (ev.k === 'gunk') { this.whoosh(d, now + 0.1, 0.7, 500, 1500, 0.2); this.tone(d, now + 0.1, 'sine', 300, 180, 0.12, 0.12, 0.01); }
        else if (ev.k === 'marbles') { this.rattle(d, now, 0.7, 0.2); this.whoosh(d, now + 0.05, 0.4, 900, 2000, 0.12); }
        else this.whoosh(d, now + 0.12, 0.7, 700, 1800, 0.2);
        break;
      case 'batHit':
        d = at(sb, mine || onMe, 0.35, 1.1, 'batHit'); if (!d) break;
        this.tone(d, now, 'sine', 430, 150, 0.17, 0.5); this.tone(d, now, 'triangle', 860, 300, 0.09, 0.2); this.noise(d, now, true, 0.07, 0.3, 'lowpass', 900, 400, 0.8);
        break;
      case 'dart':
        d = at(sa, mine, 0.15, 0.8, 'dart', 0.04); if (!d) break;
        this.tone(d, now, 'square', 950, 280, 0.05, 0.16, 0.001); this.noise(d, now, false, 0.04, 0.25, 'highpass', 2500, 5000, 0.7, 0.001);
        break;
      case 'dartHit':
        d = this.throttle('dartHit', 0.03) || mine || onMe ? this.spot(ev.x ?? this.lx, ev.y ?? this.ly, onMe, 0.15, 0.9) : null; if (!d) break;
        if (b < 0) this.tone(d, now, 'triangle', 600, 400, 0.04, 0.12, 0.001);
        else { this.tone(d, now, 'sine', 1450, 700, 0.06, 0.2, 0.001); this.noise(d, now, false, 0.03, 0.14, 'bandpass', 2000, 2000, 2, 0.001); }
        if (mine && b >= 0 && !onMe) { const f = this.flat(0.1); this.tone(f, now, 'sine', 1900, 1900, 0.04, 0.07, 0.001); }
        break;
      case 'reload':
        d = at(sa, mine, 0.5, 0.8, 'reload', 0.2); if (!d) break;
        this.clack(d, now, 0.8, 0.8); this.clack(d, now + 0.16, 0.7, 1.1); this.whoosh(d, now + 0.05, 0.3, 1500, 3000, 0.12);
        break;
      case 'reloaded':
        d = at(sa, mine, 0.3, 0.8, 'reloaded', 0.2); if (!d) break;
        this.clack(d, now, 1, 1.2); if (mine) this.tone(d, now + 0.03, 'triangle', 880, 1320, 0.09, 0.08);
        break;
      case 'throw': d = at(sa, mine, 0.3, 0.9, 'throw'); if (d) { this.whoosh(d, now, 0.8, 600, 2000, 0.16); this.tone(d, now, 'sine', 280, 520, 0.12, 0.1); } break;
      case 'ballHit':
        d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, onMe, 0.4, 1.1); if (!d) break;
        this.tone(d, now, 'sine', 310, 115, 0.26, 0.5); this.tone(d, now, 'triangle', 620, 230, 0.18, 0.16); this.noise(d, now, true, 0.05, 0.3, 'lowpass', 1200, 500, 0.8);
        if (mine && !onMe) { const f = this.flat(0.1); this.tone(f, now, 'sine', 1900, 1900, 0.04, 0.07, 0.001); }
        break;
      case 'ballBounce':
        if (!this.throttle('bounce', 0.05)) break;
        d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, false, 0.2, 0.8); if (d) this.tone(d, now, 'sine', 270, 170, 0.12, 0.3);
        break;
      case 'hurt':
        if (onMe) { const f = this.flat(0.3, 1); this.tone(f, now, 'sawtooth', 220, 130, 0.16, 0.12); this.noise(f, now, true, 0.12, 0.3, 'lowpass', 500, 200, 0.8); }
        else if (mine && sb) { const f = this.flat(0.1); this.tone(f, now, 'sine', 1700, 1700, 0.035, 0.06, 0.001); }
        break;
      case 'ko': {
        d = at(sb, onMe, 1.1, onMe ? 1.2 : 1, 'ko', 0.15); if (!d) break;
        this.tone(d, now, 'sine', 1250, 190, 0.6, onMe ? 0.26 : 0.2, 0.02);
        this.tone(d, now + 0.56, 'sine', 140, 48, 0.24, 0.6); this.noise(d, now + 0.56, true, 0.14, 0.4, 'lowpass', 500, 200, 0.8);
        if (mine && !onMe) { const f = this.flat(0.5); this.bell(f, now + 0.05, 1047, 0.35, 0.1); this.bell(f, now + 0.15, 1568, 0.4, 0.1); this.crowd('cheer', 0.8, 0.1); }
        else if (sb) this.crowd(onMe ? 'groan' : 'clap', (onMe ? 0.7 : 0.6) * this.heed(sb.x, sb.y, onMe), 0.1);
        // the gunk dump: a valve, a falling column, the splat
        { const g = at(sb, onMe, 1.6, onMe ? 1.2 : 1, 'kogunk', 0.3);
          if (g) { this.clack(g, now + 0.2, 0.8, 0.6); this.noise(g, now + 0.25, false, 0.5, 0.3, 'bandpass', 2200, 320, 1.2, 0.3); this.squelch(g, now + 0.72, 1.1, true); this.noise(g, now + 0.8, true, 0.7, 0.2, 'lowpass', 700, 200, 1, 0.05); } }
        break;
      }
      case 'respawn':
        d = at(sa, mine, 0.7, 0.9, 'respawn', 0.2); if (!d) break;
        [0, 4, 7, 12].forEach((k, i) => this.tone(d!, now + i * 0.06, 'triangle', midi(76 + k), midi(76 + k), 0.18, 0.09, 0.004));
        break;
      case 'grip': d = at(sa, mine, 0.3, 0.9, 'grip'); if (d) { this.clack(d, now, 1, 0.9); this.rattle(d, now + 0.02, 0.5, 0.12); } break;
      case 'release':
        d = at(sa, mine, 0.4, 0.9, 'release'); if (!d) break;
        this.clack(d, now, 0.8, 0.7); if (ev.n) { this.rattle(d, now + 0.02, 1, 0.3); this.tone(d, now, 'sine', 240, 110, 0.14, 0.3); }
        break;
      case 'retagStart':
        if (mine || (hasMe && ev.n === me)) { this.rtOn = true; this.rtMine = mine; this.rtBy = a; this.rtNext = 0; this.rtN = 0; }
        else { d = at(sa, false, 0.3, 0.6, 'retagStart', 0.3); if (d) this.clack(d, now, 0.6, 1.3); }
        break;
      case 'retagCancel':
        if (this.rtOn && this.rtBy === a) { this.rtOn = false; const f = this.flat(0.3); this.tone(f, now, 'triangle', this.rtMine ? 420 : 660, this.rtMine ? 250 : 880, 0.14, 0.09); }
        break;
      case 'retagDone': {
        if (this.rtBy === a) this.rtOn = false;
        const stolen = ev.k === meK && !mine; // k carries the previous owner id
        d = at(sa, mine || stolen, 0.9, 1, 'retagDone', 0.1); if (!d) break;
        this.clack(d, now, 1, 1); this.noise(d, now + 0.03, false, 0.04, 0.2, 'highpass', 5000, 5000, 0.7, 0.001);
        if ((ev.k ?? '-1') !== '-1' && (ev.n ?? 0) >= 2) this.crowd('gasp', (mine || stolen ? 0.7 : 0.4) * this.heed(sa?.x, sa?.y, mine || stolen));
        if (stolen) { for (let i = 0; i < 2; i++) { this.tone(d, now + 0.06 + i * 0.3, 'square', 880, 0, 0.13, 0.15, 0.002); this.tone(d, now + 0.2 + i * 0.3, 'square', 622, 0, 0.13, 0.15, 0.002); } this.duck(0.5, 0.7); }
        else { this.bell(d, now + 0.06, 1568, 0.5, mine ? 0.2 : 0.12); this.bell(d, now + 0.15, 2093, 0.7, mine ? 0.22 : 0.12); }
        break;
      }
      case 'snatch': {
        const robbed = ev.k === meK && !mine;
        d = at(sa, mine || robbed, 0.4, 1, 'snatch', 0.1); if (!d) break;
        this.tone(d, now, 'sawtooth', 380, 950, 0.1, 0.09, 0.005); this.thunk(d, now + 0.08, 0.7, 1.1);
        if (robbed) { this.tone(d, now + 0.1, 'square', 740, 0, 0.09, 0.11); this.tone(d, now + 0.22, 'square', 587, 0, 0.12, 0.11); }
        break;
      }
      case 'rackCart':
        d = at(sa, mine, 0.7, 1, 'rack', 0.2); if (!d) break;
        this.rattle(d, now, 1, 0.4); this.clack(d, now + 0.36, 1, 0.8); this.tone(d, now + 0.36, 'sine', 180, 90, 0.12, 0.3);
        break;
      case 'open':
        d = at(sa, mine, 0.5, 0.9, 'open', 0.15); if (!d) break;
        this.noise(d, now, false, 0.28, 0.3, 'highpass', 700, 4200, 0.9, 0.02); this.thunk(d, now + 0.26, 0.5, 1.3);
        break;
      case 'equip': {
        d = at(sa, mine, 0.4, 0.9, 'equip', 0.15); if (!d) break;
        this.clack(d, now, 0.9, 1);
        const f = ev.k === 'bat' ? 392 : ev.k === 'blaster' ? 587 : ev.k === 'noodle' ? 440 : ev.k === 'gunk' ? 330 : ev.k === 'marbles' ? 659 : 494;
        this.tone(d, now + 0.04, 'triangle', f, f * 1.5, 0.12, 0.1);
        break;
      }
      case 'buildStart':
        d = at(sa, mine, 0.9, 0.9, 'buildStart', 0.2); if (!d) break;
        this.noise(d, now, true, 0.5, 0.35, 'bandpass', 220, 950, 0.9, 0.08);
        for (let i = 0; i < 6; i++) this.noise(d, now + 0.08 + i * 0.07, false, 0.02, 0.1, 'highpass', 3500, 3500, 0.7, 0.001);
        break;
      case 'buildDone':
        d = at(sa, mine, 0.8, 1, 'buildDone', 0.15); if (!d) break;
        this.tone(d, now, 'sine', 130, 48, 0.2, 0.6); this.noise(d, now, true, 0.1, 0.4, 'lowpass', 600, 250, 0.8); this.clack(d, now + 0.01, 0.8, 0.8);
        if (mine) { this.bell(d, now + 0.06, 784, 0.3, 0.1); this.bell(d, now + 0.14, 1175, 0.45, 0.1); }
        break;
      case 'buildCancel': if (mine) { const f = this.flat(0.3); this.tone(f, now, 'triangle', 400, 240, 0.16, 0.09); } break;
      case 'pieceHit':
        if (!this.throttle('pieceHit', 0.05)) break;
        d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, false, 0.25, 1); if (!d) break;
        this.noise(d, now, true, 0.1, 0.45, 'lowpass', 450, 200, 0.9); this.tone(d, now, 'sine', 125, 75, 0.1, 0.35);
        break;
      case 'pieceBreak': {
        d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, false, 0.9, ev.s === 'dismantle' ? 0.7 : 1.2); if (!d) break;
        if (ev.s === 'dismantle') { this.noise(d, now, true, 0.35, 0.3, 'bandpass', 900, 250, 0.9, 0.03); this.thunk(d, now + 0.3, 0.6, 0.8); }
        else { this.noise(d, now, true, 0.4, 0.55, 'bandpass', 700, 180, 0.7, 0.005); for (let i = 0; i < 4; i++) this.thunk(d, now + 0.05 + i * 0.08, 0.6, 0.6 + Math.random() * 0.5); }
        if (mine && ev.s !== 'dismantle') { const f = this.flat(0.4); this.tone(f, now, 'square', 622, 0, 0.1, 0.09); this.tone(f, now + 0.13, 'square', 466, 0, 0.14, 0.09); }
        break;
      }
      case 'vault': d = at(sa, mine, 0.3, 0.8, 'vault'); if (d) { this.whoosh(d, now, 0.6, 450, 950, 0.18); this.thunk(d, now + 0.05, 0.3, 1.4); } break;
      case 'dodge': d = at(sa, mine, 0.25, 0.9, 'dodge'); if (d) this.whoosh(d, now, 0.9, 900, 2600, 0.15); break;
      case 'land': {
        d = at(sa, mine, 0.25, 1, 'land'); if (!d) break;
        const v = clamp((ev.n ?? 6) / 10, 0.4, 1.2);
        this.tone(d, now, 'sine', 120, 55, 0.12, 0.45 * v); this.noise(d, now, true, 0.07, 0.3 * v, 'lowpass', 500, 250, 0.8);
        break;
      }
      case 'cartCrash': {
        const [dd, local] = cartAt(a, 0.6, 1, 'crash', 0.07); if (!dd) break;
        const v = clamp((ev.n ?? 3) / 9, 0.25, 1.1) * (local ? 1 : 0.9);
        this.noise(dd, now, false, 0.14, 0.4 * v, 'bandpass', 2300, 1700, 1.8, 0.002);
        this.tone(dd, now, 'square', 520, 495, 0.08, 0.08 * v, 0.001); this.tone(dd, now, 'sine', 140, 70, 0.12, 0.4 * v);
        if (v > 0.5) this.rattle(dd, now + 0.03, v, 0.25);
        break;
      }
      case 'broadside': {
        const struck = w.carts[b];
        const local = hasMe && !!struck && (struck.driver === me || (a >= 0 && w.carts[a]?.driver === me));
        d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, local, 1.2, 1.3); if (!d) break;
        this.crash(d, now, 1.1); this.tone(d, now, 'sine', 95, 34, 0.45, 0.7); this.noise(d, now + 0.02, true, 0.4, 0.4, 'lowpass', 900, 150, 0.7);
        this.crowd('ooh', 0.7 * this.heed(ev.x, ev.y, local));
        if (local) this.duck(0.6, 0.4);
        break;
      }
      case 'impact':
        d = at(sb, mine || onMe, 0.5, 1.1, 'impact', 0.08); if (!d) break;
        this.tone(d, now, 'sine', 380, 120, 0.2, 0.45); this.noise(d, now, true, 0.1, 0.45, 'lowpass', 800, 250, 0.8); this.rattle(d, now + 0.02, 0.9, 0.25);
        break;
      case 'rideEnter':
        d = at(sa, mine, 0.6, 1, 'ride', 0.2); if (!d) break;
        this.clack(d, now, 0.8, 0.8); this.tone(d, now + 0.08, 'square', 659, 0, 0.09, 0.1, 0.004); this.tone(d, now + 0.22, 'square', 659, 0, 0.12, 0.1, 0.004);
        break;
      case 'rideExit': d = at(sa, mine, 0.3, 0.8, 'ride', 0.2); if (d) { this.clack(d, now, 0.8, 0.7); this.thunk(d, now + 0.08, 0.4, 1.2); } break;
      case 'eject': d = at(sa, mine, 0.5, 1, 'ride', 0.2); if (d) { this.tone(d, now, 'sine', 240, 720, 0.16, 0.25, 0.01); this.tone(d, now + 0.16, 'sine', 720, 300, 0.2, 0.2, 0.01); } break;
      case 'braceBlock':
        d = at(sb, mine || onMe, 0.2, 1, 'brace'); if (!d) break;
        this.tone(d, now, 'triangle', 310, 250, 0.07, 0.3, 0.001); this.noise(d, now, true, 0.05, 0.3, 'lowpass', 1100, 600, 0.8, 0.001);
        break;
      case 'restockWarn': { const f = this.flat(1.2, 1); [784, 988, 1175].forEach((fr, i) => this.bell(f, now + i * 0.16, fr, 0.6, 0.12)); break; }
      case 'restock': {
        const local = Math.hypot(this.lx - 42, this.ly - 42) < 14;
        d = this.spot(42, 42, local, 1.6, 1.2); if (!d) { const f = this.flat(1); this.bell(f, now, 1175, 0.5, 0.08); this.bell(f, now + 0.12, 1568, 0.6, 0.08); break; }
        this.rattle(d, now, 1, 0.5);
        for (let i = 0; i < 10; i++) this.thunk(d, now + 0.25 + i * 0.07 + Math.random() * 0.04, 0.6, 0.7 + Math.random() * 0.7);
        this.bell(d, now + 0.3, 1175, 0.5, 0.1); this.bell(d, now + 0.42, 1568, 0.6, 0.1); this.crowd('cheer', 0.7);
        { const f = this.flat(1, 0.7); this.orch(f, now, 55, 0.8); this.orch(f, now + 0.16, 59, 0.8); this.orch(f, now + 0.32, 62, 1); }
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
        const f = this.flat(2.4, 1), send = c.createGain(); send.gain.value = 0.5; f.connect(send); send.connect(this.revIn); this.chains[this.chains.length - 1].b = send;
        this.bell(f, now, 659.3, 1.3, 0.22); this.bell(f, now + 0.55, 523.3, 1.7, 0.22);
        this.duck(0.55, 1.4);
        break;
      }
      case 'close': {
        const f = this.flat(2, 1), send = c.createGain(); send.gain.value = 0.5; f.connect(send); send.connect(this.revIn); this.chains[this.chains.length - 1].b = send;
        this.noise(f, now, false, 0.5, 0.18, 'bandpass', 3000, 600, 2, 0.02); this.rattle(f, now + 0.1, 1, 0.4);
        this.tone(f, now + 0.5, 'sine', 90, 32, 0.5, 0.7); this.noise(f, now + 0.5, true, 0.3, 0.5, 'lowpass', 500, 120, 0.7);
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
      case 'leader': { { const r = this.flat(1.6, 0.8); this.noise(r, now, false, 0.9, 0.14, 'bandpass', 400, 5200, 1.4, 0.8); this.orch(r, now + 0.9, 52, 1, true); this.orch(r, now + 1.12, 52, 0.8, true); } this.crowd('cheer', 0.6, 0.9); const f = this.flat(1.2, 1); [[0, 67], [0.14, 71], [0.28, 74], [0.46, 79]].forEach(([t, m]) => { this.tone(f, now + t, 'sawtooth', midi(m), midi(m), 0.3, 0.07, 0.01); this.tone(f, now + t, 'square', midi(m - 12), midi(m - 12), 0.3, 0.05, 0.01); }); break; }
      case 'count': {
        const f = this.flat(0.4, 1), n = ev.n ?? 1;
        if (ev.k === 'start') { this.tone(f, now, 'square', 660, 0, 0.16, 0.14, 0.003); this.tone(f, now, 'sine', 330, 0, 0.16, 0.18, 0.003); }
        else { this.crowd('chant', 0.45 + (10 - n) * 0.05); const fr = 740 * Math.pow(2, (10 - n) / 24); this.tone(f, now, 'square', fr, 0, 0.1, 0.12, 0.002); this.tone(f, now, 'sine', fr * 2, 0, 0.08, 0.06, 0.002); if (n <= 3) this.tone(f, now + 0.5, 'square', fr, 0, 0.08, 0.08, 0.002); }
        break;
      }
      case 'horn': {
        const f = this.flat(1.6, 1), lp = c.createBiquadFilter(), g = c.createGain(); lp.type = 'lowpass'; lp.frequency.value = 2600; lp.Q.value = 1;
        g.gain.setValueAtTime(0.0001, now); g.gain.linearRampToValueAtTime(0.11, now + 0.03); g.gain.setValueAtTime(0.11, now + 0.95); g.gain.exponentialRampToValueAtTime(0.0001, now + 1.3);
        for (const fr of [233.1, 277.2, 349.2, 466.2, 234.6]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(fr, now); o.frequency.setValueAtTime(fr, now + 0.9); o.frequency.exponentialRampToValueAtTime(fr * 0.93, now + 1.3); o.connect(lp); o.start(now); o.stop(now + 1.35); o.onended = () => o.disconnect(); }
        lp.connect(g); g.connect(f); this.chains[this.chains.length - 1].b = lp; this.chains[this.chains.length - 1].c = g;
        this.duck(0.35, 1.1); this.crowd('roar', 0.8, 0.2);
        break;
      }
      case 'buzzer': {
        const f = this.flat(1.8, 1), g = c.createGain();
        g.gain.setValueAtTime(0.0001, now); g.gain.linearRampToValueAtTime(0.1, now + 0.015); g.gain.setValueAtTime(0.1, now + 1.15); g.gain.exponentialRampToValueAtTime(0.0001, now + 1.3);
        for (const [fr, ty] of [[110, 'square'], [116.5, 'square'], [220, 'sawtooth'], [55, 'square']] as [number, OscillatorType][]) { const o = c.createOscillator(); o.type = ty; o.frequency.value = fr; o.connect(g); o.start(now); o.stop(now + 1.35); o.onended = () => o.disconnect(); }
        g.connect(f); this.chains[this.chains.length - 1].b = g;
        this.duck(0.25, 1.4);
        break;
      }
      case 'eliminated':
        if (onMe) { const f = this.flat(1.6, 1); [[0, 64], [0.22, 60], [0.44, 57], [0.7, 52]].forEach(([t, m]) => this.tone(f, now + t, 'sawtooth', midi(m), midi(m) * 0.97, 0.5, 0.08, 0.01)); this.tone(f, now + 0.7, 'sine', 82, 40, 0.8, 0.4); this.duck(0.4, 1.2); }
        else if (this.throttle('elim', 0.4)) { const f = this.flat(0.6, 0.8); this.tone(f, now, 'triangle', 392, 0, 0.14, 0.07); this.tone(f, now + 0.16, 'triangle', 311, 0, 0.22, 0.07); this.excite = Math.min(1, this.excite + 0.3); this.crowd('groan', 0.5 * this.heed(sb?.x, sb?.y, false)); }
        break;
      case 'end': {
        const won = w.ms.winners.includes(me);
        if (w.mode === 'lss') { const f = this.flat(1.6, 1); [55, 59, 62, 67].forEach((m, i) => { this.tone(f, now + i * 0.09, 'sawtooth', midi(m + 12), midi(m + 12), 0.9, 0.06, 0.01); }); }
        this.crowd('roar', won ? 1 : 0.7, 0.15);
        // winner sting: da-da-da-DAA
        { const f = this.flat(2.2, won ? 1 : 0.7); [[0.25, 55], [0.45, 55], [0.65, 55], [0.9, 60]].forEach(([tt, m], i) => this.orch(f, now + tt, m, i === 3 ? 1.1 : 0.8)); if (won) [79, 83, 86, 91].forEach((m, i) => this.bell(f, now + 1.05 + i * 0.07, midi(m), 0.6, 0.07)); }
        break;
      }
      case 'cartJump': { const [dd] = cartAt(a, 0.4, 0.9, 'jump', 0.1); if (dd) { this.tone(dd, now, 'sine', 300, 760, 0.26, 0.14, 0.02); this.rattle(dd, now, 0.6, 0.15); } break; }
      case 'cartLand': {
        const [dd, local] = cartAt(a, 0.5, 1, 'cland', 0.1); if (!dd) break;
        this.tone(dd, now, 'sine', 130, 55, 0.14, local ? 0.5 : 0.35); this.rattle(dd, now, 1, 0.3); this.noise(dd, now, false, 0.08, 0.2, 'bandpass', 2200, 1500, 1.5, 0.002);
        break;
      }
      case 'tutorial': { const f = this.flat(0.6, 1); this.bell(f, now, 784, 0.3, 0.1); this.bell(f, now + 0.12, 1175, 0.45, 0.1); break; }
      case 'drain': if (onMe) { const f = this.flat(0.4, 1); this.tone(f, now, 'sine', 84, 48, 0.12, 0.45); this.tone(f, now + 0.13, 'sine', 74, 42, 0.14, 0.3); this.tone(f, now, 'square', 1480, 0, 0.04, 0.03, 0.002); } break;
      case 'score':
        if (mine && (ev.b ?? 0) >= 2) { this.excite = Math.min(1, this.excite + 0.25); if ((ev.b ?? 0) >= 4) this.cheer(0.4); }
        else if (mine && (ev.b ?? 0) <= -3) { const f = this.flat(0.4, 1); this.tone(f, now, 'triangle', 330, 196, 0.25, 0.08); }
        break;
      // ---------- brawling ----------
      case 'jab': {
        d = at(sa, mine, 0.25, 0.9, 'jab', 0.05); if (!d) break;
        const n = ev.n ?? 1;
        if (n >= 3) { this.whoosh(d, now, 1, 380, 1700, 0.2); this.tone(d, now, 'sine', 200, 420, 0.18, 0.08, 0.02); }
        else this.whoosh(d, now, 0.6, n === 2 ? 900 : 700, n === 2 ? 2400 : 1900, 0.09);
        break;
      }
      case 'jabHit': {
        const n = ev.n ?? 1;
        d = at(sb, mine || onMe, 0.45, 1.1, 'jabHit', 0.04); if (!d) break;
        if (n >= 3) { this.pow(d, now, 1); this.crowd('ooh', 0.75 * this.heed(sb?.x, sb?.y, mine || onMe)); if (mine || onMe) this.duck(0.7, 0.25); }
        else this.bap(d, now, 0.9, n === 2 ? 1.18 : 1);
        if (mine && !onMe) { const f = this.flat(0.1); this.tone(f, now, 'sine', n >= 3 ? 2200 : 1800, n >= 3 ? 2200 : 1800, 0.04, 0.07, 0.001); }
        break;
      }
      case 'chargeStart':
        d = at(sa, mine, 0.9, 0.8, 'charge', 0.2); if (!d) break;
        this.tone(d, now, 'sawtooth', 90, 300, 0.7, 0.06, 0.1); this.noise(d, now, false, 0.7, 0.12, 'bandpass', 500, 2200, 2, 0.5);
        for (let i = 0; i < 5; i++) this.clack(d, now + 0.1 + i * 0.11, 0.35, 0.7 + i * 0.12);
        break;
      case 'chargeHit':
        d = at(sb, mine || onMe, 0.5, 1.15, 'chargeHit', 0.06); if (!d) break;
        this.whoosh(d, now, 1, 300, 1400, 0.14); this.pow(d, now + 0.02, 0.9); this.thunk(d, now + 0.03, 1, 0.6);
        this.crowd('ooh', 0.55 * this.heed(sb?.x, sb?.y, mine || onMe));
        break;
      case 'guardBreak':
        d = at(sb, mine || onMe, 0.6, 1.1, 'gbreak', 0.08); if (!d) break;
        this.noise(d, now, false, 0.12, 0.5, 'highpass', 2400, 5200, 0.8, 0.001); this.tone(d, now, 'square', 880, 220, 0.22, 0.12, 0.001);
        this.clack(d, now, 1, 0.6); this.clack(d, now + 0.05, 0.8, 0.45); this.tone(d, now + 0.02, 'sine', 180, 60, 0.18, 0.5, 0.002);
        this.crowd('gasp', 0.6 * this.heed(sb?.x, sb?.y, mine || onMe));
        break;
      case 'tackle':
        d = at(sa, mine, 0.6, 0.95, 'tackle', 0.1); if (!d) break;
        this.whoosh(d, now, 1, 400, 2400, 0.3); this.whistle(d, now, 0.5, 380, 900, 0.3);
        break;
      case 'tackleHit':
        d = at(sb, mine || onMe, 0.7, 1.2, 'tackleHit', 0.08); if (!d) break;
        this.thud(d, now, 1); this.thud(d, now + 0.11, 0.7); this.tone(d, now + 0.02, 'sine', 620, 280, 0.16, 0.14, 0.004);
        this.crowd('ooh', 0.85 * this.heed(sb?.x, sb?.y, mine || onMe)); this.crowd('cheer', 0.4 * this.heed(sb?.x, sb?.y, mine), 0.35);
        if (mine || onMe) this.duck(0.65, 0.3);
        break;
      case 'tackleMiss':
        d = at(sa, mine, 1.1, 1, 'tackleMiss', 0.1); if (!d) break;
        this.thud(d, now, 0.8); this.noise(d, now + 0.06, true, 0.45, 0.3, 'bandpass', 1400, 500, 1.2, 0.02);
        // the sad trombone, two notes only
        for (const [tt, f0, f1] of [[0.34, 233, 220], [0.6, 208, 150]] as [number, number, number][]) { this.tone(d, now + tt, 'sawtooth', f0, f1, 0.26, 0.07, 0.03); this.tone(d, now + tt, 'square', f0 / 2, f1 / 2, 0.26, 0.04, 0.03); }
        this.crowd('laugh', 0.8 * this.heed(sa?.x, sa?.y, mine), 0.15);
        break;
      case 'knockdown': {
        // a = victim, b = attacker
        const local = mine || onMe;
        d = at(sa, local, 0.6, 1.1, 'kd', 0.06); if (!d) break;
        this.thud(d, now + 0.05, 1);
        const k = ev.k ?? '';
        if (k === 'homer' || k === 'bat') { this.tone(d, now, 'triangle', 1250, 420, 0.1, 0.3, 0.001); this.noise(d, now, false, 0.05, 0.4, 'highpass', 3000, 3000, 0.7, 0.001); this.bell(d, now + 0.04, 2093, 0.4, 0.08); }
        else if (k !== 'gunk' && k !== 'marbles') this.tone(d, now, 'sine', 520, 180, 0.14, 0.12, 0.003);
        if (k !== 'gunk' && k !== 'marbles' && k !== 'tackle' && k !== 'haymaker') this.crowd(k === 'homer' ? 'cheer' : 'ooh', (local ? 0.6 : 0.42) * this.heed(sa?.x, sa?.y, local), 0.05);
        if (mine) this.duck(0.6, 0.35);
        break;
      }
      case 'getUp':
        d = at(sa, mine, 0.3, 0.6, 'getUp', 0.1); if (!d) break;
        this.tone(d, now, 'sine', 300, 620, 0.1, 0.1, 0.01); this.thunk(d, now + 0.06, 0.4, 1.3);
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
        if (mine) { const f = this.flat(0.8, 1); [72, 76, 79, 84].forEach((m, i) => this.bell(f, now + i * 0.06, midi(m + 12), 0.4, 0.07)); this.crowd('clap', 0.5); }
        break;
      case 'noodleHit':
        d = at(sb, mine || onMe, 0.25, 1, 'noodleHit', 0.04); if (!d) break;
        this.noise(d, now, false, 0.05, 0.45, 'bandpass', 950, 700, 2.2, 0.001); this.tone(d, now, 'sine', 250, 195, 0.09, 0.4, 0.001); this.tone(d, now, 'triangle', 500, 390, 0.05, 0.12, 0.001);
        if (mine && !onMe) { const f = this.flat(0.1); this.tone(f, now, 'sine', 1800, 1800, 0.035, 0.06, 0.001); }
        break;
      case 'gunkSplat': {
        d = this.spot(ev.x ?? this.lx, ev.y ?? this.ly, false, 0.9, 1.2); if (!d) break;
        this.squelch(d, now, 1, true);
        break;
      }
      case 'gunked': {
        // a = victim, b = thrower
        const local = mine || onMe;
        d = at(sa, local, 0.8, 1.1, 'gunked', 0.1); if (!d) break;
        this.squelch(d, now, 1); this.squelch(d, now + 0.18, 0.6);
        if (mine) { const f = this.flat(0.7, 1); this.noise(f, now, true, 0.6, 0.25, 'lowpass', 500, 200, 2, 0.05); this.duck(0.55, 0.6); }
        this.crowd('laugh', 0.7 * this.heed(sa?.x, sa?.y, local), 0.1); this.crowd('groan', 0.4 * this.heed(sa?.x, sa?.y, local), 0.05);
        break;
      }
      case 'marbles': {
        d = this.spot(ev.x ?? sa?.x ?? this.lx, ev.y ?? sa?.y ?? this.ly, mine, 0.9, 1); if (!d) break;
        for (let i = 0; i < 16; i++) { const tt = now + Math.random() * 0.55 * (i / 16 + 0.2), f = 2400 + Math.random() * 3200; this.tone(d, tt, 'sine', f, f * 0.96, 0.035, 0.1 * (1 - i / 22), 0.001); }
        this.noise(d, now + 0.05, false, 0.6, 0.07, 'bandpass', 3600, 2400, 4, 0.1);
        break;
      }
      case 'slip': {
        // a = victim
        const marbles = ev.k === 'marbles';
        d = at(sa, mine, 0.8, 1.1, 'slip', 0.08); if (!d) break;
        this.whistle(d, now, 1, 480, 1750, 0.3);
        if (marbles) { for (let i = 0; i < 8; i++) { const f = 2600 + Math.random() * 2600; this.tone(d, now + Math.random() * 0.3, 'sine', f, f, 0.03, 0.09, 0.001); } }
        else this.squelch(d, now + 0.02, 0.6);
        this.crowd('laugh', 0.85 * this.heed(sa?.x, sa?.y, mine || onMe), 0.25);
        break;
      }
      case 'ram': {
        const n = (ev.n ?? 80) / 10, v = clamp(n / 11, 0.5, 1.2), local = mine || onMe;
        d = this.spot(ev.x ?? sb?.x ?? this.lx, ev.y ?? sb?.y ?? this.ly, local, 1.1, 1.25); if (!d) break;
        this.crash(d, now, v); this.thud(d, now + 0.02, v); this.tone(d, now, 'sine', 100, 34, 0.4, 0.6 * v, 0.002);
        if (n >= 10) { this.honk(d, now + 0.1, 1); this.crowd('ooh', this.heed(ev.x, ev.y, local)); this.crowd('groan', 0.5 * this.heed(ev.x, ev.y, local), 0.5); if (local) this.duck(0.55, 0.45); }
        else this.crowd('ooh', 0.5 * this.heed(ev.x, ev.y, local));
        break;
      }
      case 'gadgetBreak': {
        // worn-out foam: the bat snaps with a boing, the noodle lets its air out
        d = at(sa, mine, 1.1, 1, 'gbrk', 0.2); if (!d) break;
        if (ev.k === 'noodle') {
          this.noise(d, now, false, 0.9, 0.3, 'bandpass', 2600, 500, 2.5, 0.01); this.whistle(d, now + 0.05, 0.85, 700, 150, 0.32);
          for (let i = 0; i < 4; i++) this.tone(d, now + 0.2 + i * 0.16, 'sawtooth', 150 - i * 22, 90 - i * 14, 0.11, 0.07, 0.01);
        } else {
          this.clack(d, now, 1, 0.5); this.noise(d, now, false, 0.06, 0.5, 'highpass', 2200, 4200, 0.8, 0.001);
          this.tone(d, now + 0.03, 'sine', 260, 760, 0.1, 0.26, 0.004); this.tone(d, now + 0.13, 'sine', 760, 190, 0.34, 0.2, 0.004);
          this.tone(d, now + 0.13, 'triangle', 380, 95, 0.34, 0.12, 0.004);
        }
        this.crowd('laugh', 0.7 * this.heed(sa?.x, sa?.y, mine), 0.25);
        break;
      }
      case 'boost': {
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
  announce(text: string, kind: string) {
    const now = this.ctx.currentTime;
    if (this.throttle('pa', 0.35)) {
      const f = this.flat(0.9, 1, this.voice);
      const hi = kind === 'closure' ? 880 : 987.8, lo = kind === 'closure' ? 659.3 : 784;
      this.bell(f, now, hi, 0.35, 0.1); this.bell(f, now + 0.16, lo, 0.5, 0.1);
    }
    if (!this.s.announcer || !text) return;
    try {
      const synth = window.speechSynthesis;
      if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return;
      if (this.pending > 2) { synth.cancel(); this.pending = 0; this.speaking = 0; }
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
        if (started) this.speaking = Math.max(0, this.speaking - 1);
        const i = this.utter.indexOf(u); if (i >= 0) this.utter.splice(i, 1);
        if (this.speaking === 0) { try { this.duckG.gain.setTargetAtTime(1, this.ctx.currentTime, 0.3); } catch { /* closed */ } }
      };
      u.onstart = () => { if (fin || started) return; started = true; this.speaking++; try { this.duckG.gain.setTargetAtTime(0.55, this.ctx.currentTime, 0.08); } catch { /* closed */ } };
      u.onend = finish; u.onerror = finish;
      this.utter.push(u); if (this.utter.length > 6) this.utter.shift(); // keep a reference: some engines drop queued utterances
      synth.speak(u);
    } catch { /* speech unavailable */ }
  }

  // ---------- menu sounds ----------
  ui(id: UiSound) {
    const now = this.ctx.currentTime, f = this.flat(1.2, 1, this.sfx); // menu sounds bypass the gameplay kill switch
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

  // ---------- music ----------
  startTrack(name: TrackName) {
    const c = this.ctx, now = c.currentTime;
    this.playing = name;
    if (this.track) { const o = this.track.out; o.gain.cancelScheduledValues(now); o.gain.setTargetAtTime(0, now, 0.25); this.fading.push({ out: o, end: now + 1.4 }); this.track = null; }
    if (name === 'off') return;
    const out = c.createGain(); out.gain.value = 0; out.gain.setTargetAtTime(1, now, 0.25); out.connect(this.duckG);
    const bpm = name === 'menu' ? 104 : name === 'results' ? 96 : 128;
    this.track = { name, out, bpm, swing: name === 'menu' ? 0.2 : name === 'results' ? 0.12 : 0.06, step: 0, grid: now + 0.08, seed: this.seedBase++ };
  }
  tick() {
    const c = this.ctx, now = c.currentTime;
    this.sweep(now);
    for (let i = this.fading.length - 1; i >= 0; i--) if (this.fading[i].end < now) { try { this.fading[i].out.disconnect(); } catch { /* gone */ } this.fading.splice(i, 1); }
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
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(clamp(s.master, 0, 1), now, 0.05);
    this.sfx.gain.setTargetAtTime(clamp(s.sfx, 0, 1), now, 0.05);
    this.musicBus.gain.setTargetAtTime(clamp(s.music, 0, 1) * 0.8, now, 0.05);
    this.voice.gain.setTargetAtTime(clamp(s.voice, 0, 1), now, 0.05);
    if (!s.announcer) { try { window.speechSynthesis?.cancel(); } catch { /* none */ } this.pending = 0; this.speaking = 0; this.duckG.gain.setTargetAtTime(1, now, 0.2); }
  }
  stopAll() {
    const now = this.ctx.currentTime;
    this.rtOn = false; this.excite = 0; this.combo = 0; this.leadId = -1; this.leadAt = -99;
    const gs = [this.gRoll, this.gRattle, this.gSkid, this.gMotor, this.gAmb, this.gCrowd, this.gTense];
    for (let i = 0; i < gs.length; i++) { gs[i].gain.cancelScheduledValues(now); gs[i].gain.setTargetAtTime(0, now, 0.05); this.cache[i] = 0; }
    this.sfxKill.gain.cancelScheduledValues(now); this.sfxKill.gain.setTargetAtTime(0, now, 0.03); this.sfxKill.gain.setTargetAtTime(1, now + 1.3, 0.05); // long enough to swallow scheduled tails
    try { window.speechSynthesis?.cancel(); } catch { /* none */ }
    this.pending = 0; this.speaking = 0; this.duckG.gain.cancelScheduledValues(now); this.duckG.gain.setTargetAtTime(1, now, 0.2);
  }
}

export function createAudio(settings: Settings): AudioCtl {
  let eng: Engine | null = null;
  let dead = false;
  let s = settings;
  let want: TrackName = 'off';
  let lx = 42, ly = 42, lyaw = 0;
  const safe = (fn: (e: Engine) => void) => { if (!eng) return; try { fn(eng); } catch { /* audio must never break the frame */ } };
  const ctl: AudioCtl & { __tap?: () => { ctx: AudioContext; out: AudioNode; voices: () => number } | null } = {
    unlock() {
      if (dead) return;
      try {
        if (!eng) {
          const AC: typeof AudioContext | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (!AC) { dead = true; return; }
          const ctx = new AC({ latencyHint: 'interactive' });
          eng = new Engine(ctx, s);
          eng.lx = lx; eng.ly = ly; eng.lyaw = lyaw;
          eng.want = want;
          if (want !== 'off') eng.startTrack(want);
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
      // 'match' is promoted to 'final' by frame() for the last minute: a repeated music('match') must not undo that
      safe(e => { e.want = track; if (e.playing !== track && !(track === 'match' && e.playing === 'final' && !changed)) e.startTrack(track); });
    },
    ui(id) { safe(e => { if (e.ctx.state === 'running') e.ui(id); }); },
    stopAll() { safe(e => e.stopAll()); },
    __tap: () => (eng ? { ctx: eng.ctx, out: eng.out, voices: () => eng!.chains.length } : null),
  };
  return ctl;
}

// Mix and master. Every sound in the game ends in one of these buses; the bus levels below are the broadcast mix
// (about -17 LUFS integrated in a busy match, true peak under -1 dBTP), the player's sliders scale them.
//
//   sfx ───┐ voFx → voCarve (voice ducks)         gameplay one-shots, cart loops, footsteps
//   crowd ─┤ voCrowd (host/PA duck)               studio audience reactions and the crowd bed
//   amb ───┤ voFx → voCarve                       store ambience, air handling
//   hall ──┘→ kill (stopAll gate) → fx (EFFECTS slider) ─┐
//   ui ─────────────────────────────→ fx                 │
//   music → gameDuck → stingDuck → voMusic ─┐            │
//   sting ─────────────────────→ voSting ───┴→ mus (MUSIC slider) ─┤
//   voice (host clips, PA chain) → vox (HOST & STORE PA slider) ───┤
//                                                                  └→ master (MASTER) → subsonic HPF → glue → limiter → out
//
// Two dynamics stages, both DynamicsCompressorNodes: a gentle glue compressor that holds the mix together and a
// fast, hard-knee limiter whose ceiling sits at about -2 dBFS sample peak, so the true peak stays under -1 dBTP.
// The spec's compressor adds an automatic make-up gain (the compressed level of a full-scale input, to the power
// 0.6), so each stage is followed by a trim that cancels it: below threshold the chain is unity gain apart from
// DRIVE. The trims were measured in Chromium (tools/audio-qa.cjs prints them again); change a threshold, knee or
// ratio and re-measure.

/**
 * Bus levels at the default slider positions: the broadcast mix. Tune here, then measure with tools/audio-qa.cjs
 * (it prints each bus's loudness per scene). Measured in 90 s Toy Runs on autopilot, during play: gameplay effects
 * -17 to -18 LUFS, the audience -18 to -23 (it follows the match), the music bed about -23, store ambience about
 * -31.5; master -16 to -17.5 with DRIVE.
 */
export const MIX = {
  sfx: 1.0, // the EFFECTS fader stage (everything below except the music and the voice)
  game: 1.5, // gameplay one-shots, cart loops, footsteps (clips are normalised per family: -13 to -26 LUFS)
  crowd: 1.25, // audience reactions (-15.5 to -20 LUFS clips) and the crowd bed
  amb: 1.25, // store beds (-34 / -40 LUFS clips)
  ui: 0.75, // menu blips
  hall: 0.5, // shared reverb return
  music: 0.63, // produced beds are mastered at -19 LUFS: about -23 LUFS in the mix (menu and results sit higher, music.ts)
  sting: 0.75, // stingers at -17 LUFS: about -19.5 LUFS, over the action, with the bed ducked 6 dB under them
  voice: 1.0, // host and PA voice-over
};
/** Slider positions that mean "the mix as designed" (settings.ts defaults). */
const DEF = { master: 0.9, sfx: 0.9, music: 0.55, voice: 0.9 };
/** Perceptual slider taper: the default position is unity, zero is silence, the top is at most +6 dB. */
export const taper = (v: number, def: number) => (v <= 0.001 ? 0 : Math.min(2, Math.pow(v / def, 1.4)));

// dynamics (see the note above before changing these). With unity gain below threshold, the limiter's threshold
// is the output ceiling.
const GLUE = { threshold: -18, knee: 12, ratio: 2, attack: 0.012, release: 0.28 };
const LIMIT = { threshold: -2.5, knee: 0, ratio: 20, attack: 0.001, release: 0.1 };
// measured make-up gains of the two stages (linear, Chromium, 1 kHz at -50 dBFS); the trims after each stage
// divide them out. Static curve of the whole master (glue, limiter, both trims, DRIVE), sine peak in → peak out:
// -24 dBFS → -23.5, -12 → -12.2, 0 → -5.2, +6 → -2.5, +12 → -2.2 dBFS.
const GLUE_MAKEUP = 1.498, LIMIT_MAKEUP = 1.178;
// +0.5 dB into the limiter (the glue trim carries it): centres a typical match on -17 LUFS. Four 90 s captures
// measured -16.9 to -18.4 LUFS in play without it (the spread is the match: how many crowd moments it had).
const DRIVE = 1.06;
// Subsonic filter ahead of the dynamics: a 4th-order Butterworth high-pass at 25 Hz (-0.1 dB at 40 Hz, -8 dB at
// 20 Hz). Nothing below hearing drives the compressors or eats headroom; the synth fallback's looped noise put
// -26 dB of wander under 8 Hz into the master without it. Web Audio reads a highpass Q in dB: the two stages are
// Q 0.541 and 1.307.
const SUBSONIC = { hz: 25, qDb: [-5.33, 2.32] };
export const SYNTH_LIFT = { game: 1.33, crowd: 1.8 }; // see synthOnly(); audio.ts lifts a single failed bank's stand-ins by the same
const CEIL = 1; // output trim after the limiter: 1 leaves the limiter's threshold as the ceiling

export type VoiceKind = 'host' | 'pa';
/**
 * What a voice duck is for, and how deep it goes (gains on the music bed, the stingers, the crowd and the effects).
 * - host: a host line. Music -4 dB, crowd -3 dB (code-audio-show §16.3).
 * - pa: a PA line while it talks. Music -7 dB, crowd -4 dB; the gameplay effects and the store ambience keep their
 *   level.
 * - words: under the PA's words (each phrase of a PA line, vo/director.ts): as 'pa', and the effects and the store
 *   ambience -2 dB with their presence band carved out (-5 dB at 2.2 kHz, about -4 dB over 1.4-3.5 kHz): in a busy
 *   brawl they are what masks the PA (1-4 kHz, 9 frames in 10), and a dip there keeps the brawl's weight (the thumps,
 *   the carts) where a broadband duck pulled the whole brawl back under every call. Only under the words, so the
 *   brawl is not held down through the pauses, the chime and the hold after the call.
 * - hwords: under the host's words (each phrase of a host line): as 'host', and the effects' presence band carved
 *   -4 dB (their level stays): the host over a brawl's thumps and carts, without a duck that pumps the brawl.
 * - chime: the store chime ahead of a PA line. Only the music bed dips 2 dB: the horn, the buzzer, a stinger or the
 *   crowd that came with the line keep their level, and the full PA duck comes in with the voice.
 * - under: a match-end call still reading when the results come up. The host's depth on the bed and the crowd, and
 *   the results stinger at full level.
 */
export type DuckKind = VoiceKind | 'words' | 'hwords' | 'chime' | 'under';
// carve: the effects bus's presence band (CARVE), dB
const VO_DEPTH: Record<DuckKind, { music: number; sting: number; crowd: number; fx: number; carve: number }> = {
  host: { music: 0.63, sting: 0.63, crowd: 0.71, fx: 1, carve: 0 },
  pa: { music: 0.45, sting: 0.45, crowd: 0.63, fx: 1, carve: 0 },
  words: { music: 0.45, sting: 0.45, crowd: 0.63, fx: 0.79, carve: -5 },
  hwords: { music: 0.63, sting: 0.63, crowd: 0.71, fx: 1, carve: -4 },
  chime: { music: 0.8, sting: 1, crowd: 1, fx: 1, carve: 0 },
  under: { music: 0.63, sting: 1, crowd: 0.71, fx: 1, carve: 0 },
};
const CARVE = { hz: 2200, q: 0.9 };
// which voiced duck wins where two overlap: a PA line over a host line, and the results over everything
const VO_RANK: Record<DuckKind, number> = { chime: 1, host: 2, hwords: 3, pa: 4, words: 5, under: 6 };
const VO_ATTACK = 0.02, VO_RELEASE = 0.12; // setTargetAtTime constants: ~60 ms in, ~350 ms out
// the presence carve comes in slower than the level ducks: ~100 ms to nine tenths of its depth (the director starts
// it that long ahead of the words), so the brawl's tone is eased over, not switched, some 20 times a minute
const CARVE_ATTACK = 0.045;
const VO_DIP = 0.08; // the chime's dip on the bed: ~0.25 s, a fader ridden down, not a cut
const VO_SWITCH = 0.05; // into 'under': the results come up, the stingers are back at full level in ~0.15 s
const NO_DUCK = { music: 1, sting: 1, crowd: 1, fx: 1, carve: 0 };
/** One duck: the voice (or chime) from start to end, then `hold` seconds that bridge to the next line. */
interface DuckSeg { kind: DuckKind; start: number; end: number; hold: number; n: number }

export class Mixer {
  readonly ctx: AudioContext;
  // inputs
  readonly sfx: GainNode; readonly crowd: GainNode; readonly amb: GainNode; readonly ui: GainNode;
  readonly music: GainNode; readonly sting: GainNode; readonly voice: GainNode;
  readonly hallIn: GainNode;
  /** the last node before the destination (meter / record here) */
  readonly out: AudioNode;
  // stages
  readonly kill: GainNode; readonly fx: GainNode; readonly mus: GainNode; readonly vox: GainNode; readonly master: GainNode;
  readonly gameDuck: GainNode; readonly stingDuck: GainNode; readonly voMusic: GainNode; readonly voSting: GainNode; readonly voCrowd: GainNode; readonly voFx: GainNode;
  /** the voices' carve of the effects bus's presence band (a peak filter whose gain the word ducks ride) */
  readonly voCarve: BiquadFilterNode;
  readonly glue: DynamicsCompressorNode; readonly limiter: DynamicsCompressorNode;
  private segs: DuckSeg[] = []; private segN = 0;
  /** browser speech holding a duck open (voHold / voRelease), and its segment */
  private voHeld = 0; private heldSeg: DuckSeg | null = null;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    const g = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    // master section
    this.master = g(1);
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = GLUE.threshold; glue.knee.value = GLUE.knee; glue.ratio.value = GLUE.ratio; glue.attack.value = GLUE.attack; glue.release.value = GLUE.release;
    const glueTrim = g(DRIVE / GLUE_MAKEUP);
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = LIMIT.threshold; lim.knee.value = LIMIT.knee; lim.ratio.value = LIMIT.ratio; lim.attack.value = LIMIT.attack; lim.release.value = LIMIT.release;
    const ceil = g(CEIL / LIMIT_MAKEUP);
    let pre: AudioNode = this.master;
    for (const q of SUBSONIC.qDb) {
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = SUBSONIC.hz; hp.Q.value = q;
      pre.connect(hp); pre = hp;
    }
    pre.connect(glue); glue.connect(glueTrim); glueTrim.connect(lim); lim.connect(ceil); ceil.connect(ctx.destination);
    this.glue = glue; this.limiter = lim; this.out = ceil;
    // effects family
    this.fx = g(MIX.sfx); this.fx.connect(this.master);
    this.kill = g(1); this.kill.connect(this.fx);
    this.voFx = g(1);
    this.voCarve = ctx.createBiquadFilter(); this.voCarve.type = 'peaking'; this.voCarve.frequency.value = CARVE.hz; this.voCarve.Q.value = CARVE.q; this.voCarve.gain.value = 0;
    this.voFx.connect(this.voCarve); this.voCarve.connect(this.kill);
    this.sfx = g(MIX.game / MIX.sfx); this.sfx.connect(this.voFx);
    this.voCrowd = g(1); this.voCrowd.connect(this.kill);
    this.crowd = g(MIX.crowd / MIX.sfx); this.crowd.connect(this.voCrowd);
    this.amb = g(MIX.amb / MIX.sfx); this.amb.connect(this.voFx);
    this.hallIn = g(1);
    this.ui = g(MIX.ui / MIX.sfx); this.ui.connect(this.fx);
    // music family
    this.mus = g(MIX.music); this.mus.connect(this.master);
    this.voMusic = g(1); this.voMusic.connect(this.mus);
    this.stingDuck = g(1); this.stingDuck.connect(this.voMusic);
    this.gameDuck = g(1); this.gameDuck.connect(this.stingDuck);
    this.music = g(1); this.music.connect(this.gameDuck);
    this.voSting = g(1); this.voSting.connect(this.mus);
    this.sting = g(MIX.sting / MIX.music); this.sting.connect(this.voSting);
    // a silent source keeps the voice-duck gains running while nothing plays through them (after stopAll, between
    // tracks): Chrome stops processing a gain whose inputs have all ended, and its automation then picks up again
    // from the old value when the music returns (the next track would swell up from the duck depth)
    if (typeof ctx.createConstantSource === 'function') {
      const keep = ctx.createConstantSource(); keep.offset.value = 0;
      keep.connect(this.voMusic); keep.connect(this.voSting); keep.connect(this.voCrowd); keep.connect(this.voFx); keep.start();
    }
    // voice
    this.vox = g(MIX.voice); this.vox.connect(this.master);
    this.voice = g(1); this.voice.connect(this.vox);
  }

  /** Wire the hall reverb: sends go to hallIn, the wet return comes back through the stopAll gate. */
  hall(conv: ConvolverNode) {
    const ret = this.ctx.createGain(); ret.gain.value = MIX.hall;
    this.hallIn.connect(conv); conv.connect(ret); ret.connect(this.kill);
  }

  /**
   * A build without the sound banks: the synth recipes stand in for every sample. They were voiced for the old mix and
   * measure about 2.5 dB (effects) and 12 dB (crowd) under the sampled mix (tools/audio-qa.cjs), so lift them part way.
   */
  synthOnly() {
    this.sfx.gain.value = SYNTH_LIFT.game * MIX.game / MIX.sfx;
    this.crowd.gain.value = SYNTH_LIFT.crowd * MIX.crowd / MIX.sfx;
  }

  /** Player settings → bus gains (smoothed). */
  apply(s: { master: number; sfx: number; music: number; voice: number }) {
    const now = this.ctx.currentTime, k = 0.05;
    this.master.gain.setTargetAtTime(taper(s.master, DEF.master), now, k);
    this.fx.gain.setTargetAtTime(MIX.sfx * taper(s.sfx, DEF.sfx), now, k);
    this.mus.gain.setTargetAtTime(MIX.music * taper(s.music, DEF.music), now, k);
    this.vox.gain.setTargetAtTime(MIX.voice * taper(s.voice, DEF.voice), now, k);
  }

  /** Gameplay duck of the music bed (crowd roars, alarms): to `depth` for `hold` seconds. */
  duck(depth: number, hold: number) {
    const p = this.gameDuck.gain, now = this.ctx.currentTime;
    p.cancelScheduledValues(now); p.setTargetAtTime(depth, now, 0.03); p.setTargetAtTime(1, now + hold, 0.3);
  }

  /** Stinger duck: the bed sits ~6 dB under a stinger from its start to its tail. */
  stingerDuck(start: number, tail: number, depth = 0.5) {
    const p = this.stingDuck.gain;
    p.cancelScheduledValues(start); p.setTargetAtTime(depth, start, 0.015); p.setTargetAtTime(1, Math.max(start + 0.05, tail), 0.2);
  }

  /**
   * Voice-over ducking, sidechain style: the music, stingers and crowd dip while a line speaks (start..end,
   * AudioContext time; the effects only under its words: 'words', 'hwords'), then hold `hold` seconds so back-to-back
   * lines share one duck. Each moment gets the depth of what speaks then: where two lines overlap the higher VO_RANK
   * wins (a PA line over a host line), a line that starts inside another's hold has its own depth from its first word
   * (a host line after a PA call goes back to the host's), and a chime dip counts only where no line speaks or holds.
   */
  voDuck(kind: DuckKind, start: number, end: number, hold = 0) {
    const now = this.ctx.currentTime;
    start = Math.max(start, now);
    this.segs.push({ kind, start, end: Math.max(start, end), hold: Math.max(0, hold), n: ++this.segN });
    this.plan(start);
  }
  /** Open-ended duck for speech whose length isn't known (browser speech synthesis): call voRelease() when it ends. */
  voHold(kind: VoiceKind) {
    this.voHeld++;
    const now = this.ctx.currentTime;
    if (this.heldSeg) { if (kind === 'pa') this.heldSeg.kind = 'pa'; }
    else { this.heldSeg = { kind, start: now, end: Infinity, hold: 0, n: ++this.segN }; this.segs.push(this.heldSeg); }
    this.plan(now);
  }
  voRelease() {
    this.voHeld = Math.max(0, this.voHeld - 1);
    if (!this.voHeld && this.heldSeg) { const now = this.ctx.currentTime; this.heldSeg.end = now; this.heldSeg = null; this.plan(now); }
  }
  /** Seconds until the current voice duck releases (0 = no voice playing). */
  voBusy(): number {
    const now = this.ctx.currentTime;
    let until = now;
    for (const s of this.segs) until = Math.max(until, s.end + s.hold);
    return until - now;
  }
  /** The clips were cut: every voice duck lets go from `at` (holds included). No duck, no change; speech holds. */
  voCut(at: number) {
    const now = this.ctx.currentTime;
    at = Math.max(now, at);
    let hit = false;
    for (const s of this.segs) {
      if (s === this.heldSeg || s.end + s.hold <= at) continue;
      hit = true;
      if (s.start >= at) { s.end = s.start; s.hold = 0; } // never sounds
      else if (s.end > at) { s.end = at; s.hold = 0; }
      else s.hold = at - s.end;
    }
    if (!hit) return;
    this.segs = this.segs.filter(s => s.end > s.start || s.hold > 0);
    this.plan(at);
  }
  /** The duck in force at `t`: the highest-ranked line speaking; else the hold of the line that ended last; else a
   *  chime; null: none. */
  private kindAt(t: number): DuckKind | null {
    let v: DuckSeg | null = null, h: DuckSeg | null = null, c: DuckSeg | null = null;
    for (const s of this.segs) {
      if (s.start <= t && t < s.end) {
        if (s.kind === 'chime') c = s;
        else if (!v || VO_RANK[s.kind] > VO_RANK[v.kind] || (VO_RANK[s.kind] === VO_RANK[v.kind] && s.n > v.n)) v = s;
      } else if (s.end <= t && t < s.end + s.hold && (!h || s.end > h.end || (s.end === h.end && s.n > h.n))) h = s;
    }
    return (v ?? h ?? c)?.kind ?? null;
  }
  /** Re-plan the duck gains from `from` on: one setTargetAtTime per change of depth (in faster than out; the chime's
   *  dip in between; the switch to 'under' fast both ways). What was planned before `from` stands: nothing before it
   *  has changed. `from` is the caller's own reading of the clock, or later, and is used as it is: the clock steps
   *  inside a task, so a second reading here can be a render quantum on, and the depth "just before" that later time
   *  is already the new one: nothing would be scheduled, and the release that was cancelled would never come (the
   *  beds stayed down after a cut line; a duck starting now never came in). */
  private plan(from: number) {
    const now = this.ctx.currentTime;
    this.segs = this.segs.filter(s => s.end + s.hold > now - 0.05);
    const ts = [from];
    for (const s of this.segs) for (const x of [s.start, s.end, s.end + s.hold]) if (x > from && x < Infinity) ts.push(x);
    ts.sort((a, b) => a - b);
    const nodes: [GainNode, 'music' | 'sting' | 'crowd' | 'fx'][] = [[this.voMusic, 'music'], [this.voSting, 'sting'], [this.voCrowd, 'crowd'], [this.voFx, 'fx']];
    const depth = (k: DuckKind | null) => (k ? VO_DEPTH[k] : NO_DUCK);
    for (const [n] of nodes) n.gain.cancelScheduledValues(from);
    this.voCarve.gain.cancelScheduledValues(from);
    let prev = depth(this.kindAt(from - 1e-4));
    for (const t of ts) {
      const k = this.kindAt(t), d = depth(k);
      for (const [n, key] of nodes) {
        if (d[key] === prev[key]) continue;
        n.gain.setTargetAtTime(d[key], t, k === 'under' ? VO_SWITCH : d[key] > prev[key] ? VO_RELEASE : k === 'chime' ? VO_DIP : VO_ATTACK);
      }
      if (d.carve !== prev.carve) this.voCarve.gain.setTargetAtTime(d.carve, t, d.carve > prev.carve ? VO_RELEASE : CARVE_ATTACK);
      prev = d;
    }
  }
  /** Everything ducked by gameplay and voice back to unity (stopAll / scene change). */
  resetDucks() {
    const now = this.ctx.currentTime;
    this.voHeld = 0; this.heldSeg = null; this.segs = [];
    for (const n of [this.gameDuck, this.stingDuck, this.voMusic, this.voSting, this.voCrowd, this.voFx]) { n.gain.cancelScheduledValues(now); n.gain.setTargetAtTime(1, now, 0.15); }
    this.voCarve.gain.cancelScheduledValues(now); this.voCarve.gain.setTargetAtTime(0, now, 0.15);
  }
  /** Gate the gameplay families for `hold` seconds (swallows scheduled synth tails on a scene change). */
  gate(hold: number) {
    const p = this.kill.gain, now = this.ctx.currentTime;
    p.cancelScheduledValues(now); p.setTargetAtTime(0, now, 0.03); p.setTargetAtTime(1, now + hold, 0.05);
  }
  /** Current gain reduction of the two dynamics stages in dB (negative numbers). */
  reduction(): { glue: number; limiter: number } {
    return { glue: this.glue.reduction, limiter: this.limiter.reduction };
  }
  /** Current duck gains (1 = not ducked), for tests and the debug overlay. */
  ducks(): { game: number; sting: number; voMusic: number; voSting: number; voCrowd: number; voFx: number; voCarve: number } {
    return { game: this.gameDuck.gain.value, sting: this.stingDuck.gain.value, voMusic: this.voMusic.gain.value, voSting: this.voSting.gain.value, voCrowd: this.voCrowd.gain.value, voFx: this.voFx.gain.value, voCarve: this.voCarve.gain.value };
  }
}

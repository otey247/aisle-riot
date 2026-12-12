// Mix and master. Every sound in the game ends in one of these buses; the bus levels below are the broadcast mix
// (about -17 LUFS integrated in a busy match, true peak under -1 dBTP), the player's sliders scale them.
//
//   sfx ───┐ voFx (PA duck)                       gameplay one-shots, cart loops, footsteps
//   crowd ─┤ voCrowd (host/PA duck)               studio audience reactions and the crowd bed
//   amb ───┤ voFx                                 store ambience, air handling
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
// host lines: music -4 dB, crowd -3 dB; PA announcements: music -7 dB, crowd -4 dB (code-audio-show §16.3), and the
// gameplay effects and store ambience -4 dB: in a busy brawl they are what masks the PA (1-4 kHz, 9 frames in 10)
const VO_DEPTH: Record<VoiceKind, { music: number; crowd: number; fx: number }> = { host: { music: 0.63, crowd: 0.71, fx: 1 }, pa: { music: 0.45, crowd: 0.63, fx: 0.63 } };
const VO_ATTACK = 0.02, VO_RELEASE = 0.12; // setTargetAtTime constants: ~60 ms in, ~350 ms out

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
  readonly glue: DynamicsCompressorNode; readonly limiter: DynamicsCompressorNode;
  private voEnd = 0; private voHeld = 0; private voKind: VoiceKind = 'host';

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
    this.voFx = g(1); this.voFx.connect(this.kill);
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
   * Voice-over ducking, sidechain style: music and crowd dip while a line plays (start..end, AudioContext time), and
   * for the PA the gameplay effects and ambience too. Overlapping or back-to-back lines merge into one duck; the
   * deeper kind wins.
   */
  voDuck(kind: VoiceKind, start: number, end: number) {
    const now = this.ctx.currentTime;
    start = Math.max(start, now);
    if (start <= this.voEnd + 0.25 && this.voEnd > now) { if (kind === 'pa') this.voKind = 'pa'; }
    else this.voKind = kind;
    this.voEnd = Math.max(this.voEnd, end);
    this.schedule(start, this.voHeld > 0 ? Infinity : this.voEnd);
  }
  /** Open-ended duck for speech whose length isn't known (browser speech synthesis): call voRelease() when it ends. */
  voHold(kind: VoiceKind) { this.voHeld++; if (kind === 'pa') this.voKind = 'pa'; this.schedule(this.ctx.currentTime, Infinity); }
  voRelease() {
    this.voHeld = Math.max(0, this.voHeld - 1);
    if (!this.voHeld) { const now = this.ctx.currentTime; this.voEnd = Math.max(now, this.voEnd); this.schedule(now, this.voEnd); }
  }
  /** Seconds until the current voice duck releases (0 = no voice playing). */
  voBusy(): number { return this.voHeld > 0 ? Infinity : Math.max(0, this.voEnd - this.ctx.currentTime); }
  /** The clips were cut: release the duck from `at` instead of the old line end. No duck, no change; speech holds. */
  voCut(at: number) {
    const now = this.ctx.currentTime;
    if (this.voHeld > 0 || this.voEnd <= now) return;
    this.voEnd = Math.min(this.voEnd, Math.max(now, at));
    for (const node of [this.voMusic, this.voSting, this.voCrowd, this.voFx]) {
      node.gain.cancelScheduledValues(now); node.gain.setTargetAtTime(1, this.voEnd, VO_RELEASE);
    }
  }
  private schedule(start: number, end: number) {
    const d = VO_DEPTH[this.voKind];
    for (const [node, v] of [[this.voMusic, d.music], [this.voSting, d.music], [this.voCrowd, d.crowd], [this.voFx, d.fx]] as [GainNode, number][]) {
      const p = node.gain;
      p.cancelScheduledValues(start); p.setTargetAtTime(v, start, VO_ATTACK);
      if (end !== Infinity) p.setTargetAtTime(1, end, VO_RELEASE);
    }
  }
  /** Everything ducked by gameplay and voice back to unity (stopAll / scene change). */
  resetDucks() {
    const now = this.ctx.currentTime;
    this.voHeld = 0; this.voEnd = 0;
    for (const n of [this.gameDuck, this.stingDuck, this.voMusic, this.voSting, this.voCrowd, this.voFx]) { n.gain.cancelScheduledValues(now); n.gain.setTargetAtTime(1, now, 0.15); }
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
  ducks(): { game: number; sting: number; voMusic: number; voCrowd: number; voFx: number } {
    return { game: this.gameDuck.gain.value, sting: this.stingDuck.gain.value, voMusic: this.voMusic.gain.value, voCrowd: this.voCrowd.gain.value, voFx: this.voFx.gain.value };
  }
}

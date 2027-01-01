// The voice director: makes the show's host and the store PA speak, as a broadcast would.
// - Host lines come from commentary.ts (line id + slot values), PA lines from the sim's PA strings (reverse-matched
//   to recorded clips). Lines are composed by VoBank and played through the audio engine's host / PA chains.
// - One voice at a time. At most one host line waits; play-by-play that has waited ~1.5 s is dropped. Set pieces
//   (cold open, cast cards, KO calls, final minute, winner) wait longer and are resumed after a pause. The PA wins
//   over the host: a host line that would still be running when the PA chime ends stops at the end of its word.
// - The director rings the store chime for the PA lines it voices, when each line actually comes up: at once when
//   the PA is free, else when the PA line before it is done (never over a PA voice, never for a line it drops). The
//   chime only dips the music bed: the horn, the buzzer, a stinger or the crowd that came with the call keep their
//   level, and the PA duck comes in with the voice (a PA line that waited behind another keeps that one's duck
//   through its chime: no pump in between).
// - Never blocks a frame: clips decode asynchronously; a line whose clips are not decoded in time is shown as a
//   caption only.
// - The caption shown is exactly what is spoken (the clips' own caption text), revealed word by word.
// - The announcer setting switches the recorded voices on and off (off: captions only, as before); the HOST & STORE
//   PA slider is the voice bus. Without the index or the PA bank, the PA falls back to browser speech synthesis
//   (announce() in audio.ts), and only when the setting is on.
import { assets } from '../assets';
import type { World } from '../../sim/world';
import { VoBank, envAt, type Plan, type Slots, type VoIndex, type Word } from './bank';
import { voHooks, type VoEngine } from './hooks';
import { capBus } from './captions';
import { leanAudio, type VoicePlay } from '../audio';

export interface HostLine { id: string; slots: Slots; text: string; pri: number }
type Src = 'host' | 'pa';
interface Job {
  seq: number; src: Src; kind: string; plan: Plan; pri: number;
  /** live time it was offered, and how long it may wait to start */
  born: number; ttl: number;
  /** earliest audio-clock start (the PA starts after its chime) */
  at: number;
  /** PA: the chime has rung for this line (from chimeAt; the voice comes in at `at`) */
  chimed?: boolean; chimeAt?: number;
  /** audio-clock time it was offered */
  offered: number;
  /** audio-clock start / end once scheduled */
  start: number; end: number;
  /** waiting for decodes since (live time) */
  wait: number;
  capOnly?: boolean;
  /** composed while a bank it needs was still downloading (a set piece waits for it, up to BANK_WAIT) */
  waitBank?: boolean;
  /** offered after the buzzer: it is about the replay or the steps, not about play that is over */
  after?: boolean;
  /** resume point after a pause: part index and seconds into it */
  from?: { part: number; off: number };
  /** the clips playing, and the caption's id on the strip */
  h?: VoicePlay[]; capId?: number;
}
export interface VoLog {
  t: number; ev: string; line?: string; src?: Src; text?: string; start?: number; end?: number; pri?: number; note?: string;
  /** 'scheduled': each clip as played ([clip#take, audio-clock start, seconds]) and the word times on the audio clock */
  parts?: [string, number, number][]; words?: Word[];
}

const VOICE_PATH = 'voice/';
const INDEX = VOICE_PATH + 'vo-index.json';
// what the first seconds of a match say (cold opens, cast cards, the horn PA): a small bank in the title group, so
// a slow connection has them before the first match; packs before v3 kept them in the lines bank
const FIRST_BANKS = ['vo-open.mp3', 'vo-host-lines.mp3'];
const STALE = { pbp: 1.5, set: 5, pa: 8 };
const DECODE_WAIT = { pbp: 0.35, set: 0.9, paAfterChime: 0.4 };
const BANK_WAIT = 3.5; // a set piece whose bank is still downloading waits this long for it, then is shown, not spoken
const LEAD = 0.06; // scheduling lead on the audio clock
// every part of a line fades out over its last PART_FADE seconds: a part trimmed close to its last sound (a fragment
// cut on a hiss) ends without a click
const PART_FADE = 0.008;
// pinned name takes decoded per frame after a match starts (VoBank.pumpPins): no burst of decodes at the start.
// They start PIN_AFTER ms after the roster is set: the scene build's garbage is collected in the half second after a
// match starts, and a collection that lands on one of the pins' byte copies cost that frame 5-10 ms (the pins'
// whole work is 12-25 ms over 73 frames). A line that needs a name sooner decodes it itself.
const PIN_PER_FRAME = 2, PIN_AFTER = 1200;
// the word ducks (mixer 'words' for the PA, 'hwords' for the host): words closer than PHRASE_GAP share one dip (the
// pauses inside a line, at its joins and commas, do not let the effects back up for a third of a second), which holds
// WORDS_TAIL past the last and comes in WORDS_PRE ahead of the first word (the carve's slew, mixer CARVE_ATTACK)
const PHRASE_GAP = 0.6, WORDS_TAIL = 0.08, WORDS_PRE = 0.1;
const BUZZER_CUE = 1.0; // the Toy Run's buzzer call comes in this long after the buzzer (the buzzer clips run 0.65-1.19 s)
// a match-end call is over this long after the buzzer (main.ts brings the results up at 5.2 s): the chime before an
// end call is one of the short ones (its voice comes in by CHIME_END, audio.ts paChime 'end')
const END_BY = 5.0, CHIME_END = 1.14;
const RESULTS_UNDER = 5.5; // a match-end call still reading this long after the buzzer (its chime) reads on under the results
const DUCK_HOLD = 0.45; // the music stays down this long after a line, so back-to-back lines share one duck
const PA_PRE = 0.05; // the PA duck comes in this long ahead of the voice (the clips' first word starts ~0.04 s in)
const LOG_MAX = typeof DEV !== 'undefined' && DEV ? 8000 : 300; // the dev build keeps a whole session for the tools
const readTime = (text: string) => Math.min(6.5, Math.max(2.4, 1.6 + text.length * 0.055));

class Director {
  eng: VoEngine | null = null;
  bank: VoBank | null = null;
  private idxState: 'idle' | 'loading' | 'ready' | 'missing' = 'idle';
  private bankState = new Map<string, 'loading' | 'ready' | 'missing'>();
  /** bank bytes that arrived before the index */
  private early = new Map<string, ArrayBuffer>();
  private calibrated = false;
  private live = 0;
  private held = false;
  private closed = false;
  /** the buzzer has gone */
  private over = false;
  private cur: Job | null = null;
  private queue: Job[] = [];
  private paused: Job | null = null;
  private seq = 0;
  private capSeq = 0;
  private roster: string[] = [];
  private lastWant = '';
  /** the last chime rung (audio clock): from, and when its voice comes in */
  private chimeAt = -1; private chimeEnd = -1;
  /** the last PA line voiced (its end is where its duck's hold starts) */
  private lastPa: Job | null = null;
  /** timeline for tests: caption shown / clip scheduled / ended / dropped (ring, newest last) */
  log: VoLog[] = [];
  frameMs = 0; frames = 0; frameMsMax = 0;
  /** frames over 2 ms, and the main-thread time the pinned-name decodes took to start (pumpPins) */
  frameSlow = 0; pinMs = 0; pinMsMax = 0;
  /** the pinned names decode from here on (performance.now(); PIN_AFTER) */
  private pinFrom = 0;
  /** the end fade of every part (s), for the tools that render lines offline as they are played */
  readonly partFade = PART_FADE;

  constructor() {
    voHooks.attach = e => this.attach(e);
    voHooks.pa = (text, kind) => this.pa(text, kind);
    voHooks.frame = (w, me, dt, paused) => this.frame(w, me, dt, paused);
    voHooks.scene = () => this.scene();
    // the index and the open bank download from page load (once the boot group is in), ahead of the rest of the title
    // group: on a slow link a quick click from the title into a match still has the cold open's voice
    if (typeof document !== 'undefined') void assets.when('boot').then(() => {
      const first = [INDEX, VOICE_PATH + FIRST_BANKS[0]].filter(f => assets.has(f));
      if (first.length) void assets.prefetch(first, 'title');
    });
  }

  // ---------- loading ----------
  private attach(e: VoEngine) {
    this.eng = e;
    this.bank?.flush();
    this.budget();
    this.calibrated = false;
    this.load();
  }
  /** The decoded-clip budget, pinned names included: 24 MiB, a third of it under the low-memory policy (leanAudio). */
  private budget() {
    if (this.bank && this.eng) this.bank.budget = (leanAudio(this.eng.settings()) ? 8 : 24) * 1048576;
  }
  /** Fetch the index and the banks: the index and the open bank (title group) first, the rest at the lazy group's
   *  priority once the title group is in. A match starting does not pull them forward: on a slow link the match's own
   *  downloads (the scene, the sound banks, the music bed and its stingers) would wait behind 12 MB of voice, and the
   *  captions stand in for a line whose bank is not in yet. Each bank's bytes are copied out of the loader and
   *  released there, so they are held once. */
  load() {
    if (typeof document === 'undefined' || this.idxState !== 'idle') return;
    this.idxState = 'loading';
    void assets.init().then(() => {
      if (!assets.has(INDEX)) { this.idxState = 'missing'; this.note('index-missing'); return; }
      const idxP = assets.json<VoIndex>(INDEX);
      // the first bank downloads alongside the index (on a slow link it would otherwise only start after it)
      const first = FIRST_BANKS.find(b => assets.has(VOICE_PATH + b));
      if (first) this.fetchBank(first);
      return idxP.then(idx => {
        if (!VoBank.valid(idx)) { this.idxState = 'missing'; this.early.clear(); this.note('index-missing'); return; }
        this.bank = new VoBank(idx);
        this.budget();
        this.idxState = 'ready';
        this.note('index-ready');
        const names = this.bank.bankNames();
        this.fetchBank(FIRST_BANKS.find(b => names.includes(b)) ?? names[0]);
        this.addEarly();
        void assets.when('title').then(() => { if (this.bank) for (const b of this.bank.bankNames()) this.fetchBank(b, true); });
      });
    }).catch(() => { this.idxState = 'missing'; });
  }
  private fetchBank(name: string, background = false) {
    if (this.bankState.has(name)) return;
    const path = VOICE_PATH + name;
    if (!assets.has(path)) { this.bankState.set(name, 'missing'); this.note('bank-missing', name); return; }
    this.bankState.set(name, 'loading');
    const go = () => assets.buffer(path).then(buf => {
      assets.release(path); // the loader keeps its own copy of buffer() files: hold the bytes once, here
      if (!buf) { this.bankState.set(name, 'missing'); this.note('bank-missing', name); return; }
      this.early.set(name, buf);
      this.addEarly();
    });
    // background: the lazy group brings it (no demand-priority jump); the decode then takes the bytes it fetched
    if (background) void assets.prefetch(path, 'lazy').then(go); else void go();
  }
  /** Hand the banks that have arrived to the bank (once the index is in). */
  private addEarly() {
    if (!this.bank || this.idxState !== 'ready' || !this.early.size) return;
    for (const [name, buf] of this.early) {
      this.bank.addBank(name, buf);
      this.bankState.set(name, 'ready');
      this.note('bank-ready', name);
    }
    this.early.clear();
    this.afterBank();
  }
  /** Banks still downloading: a set piece may wait for them (BANK_WAIT). */
  private loading(): Set<string> {
    const s = new Set<string>();
    for (const [b, st] of this.bankState) if (st === 'loading') s.add(b);
    return s;
  }
  private afterBank() {
    const ctx = this.eng?.out.ctx;
    if (!ctx || !this.bank) return;
    if (!this.calibrated) {
      this.calibrated = true;
      this.eng!.out.decodedAt?.(this.bank.decodeRateFor(ctx));
      void this.bank.calibrate(ctx).then(() => this.note('calibrated', undefined, `prime ${this.bank?.prime.toFixed(5)} measured ${this.bank?.primeMeasured}`));
    }
    this.pinRoster();
    // lines that waited for these bytes decode now, and their decode wait starts now
    for (const j of this.queue) if (j.waitBank && j.plan.parts.every(p => this.bank!.hasBank(p.bank))) { j.waitBank = false; this.warm(j); j.wait = this.live; }
  }
  /** PA voice state: 'ready' (bank decoded-able), 'loading', or 'missing' (no index or no PA bank: speech may stand
   *  in). The horn calls are in the open bank and are voiced as soon as it is in, while the PA bank still loads. */
  paState(): 'ready' | 'loading' | 'missing' {
    if (this.idxState === 'missing') return 'missing';
    const s = this.bankState.get('vo-pa.mp3');
    if (s === 'missing') return 'missing';
    if (s === 'ready' && this.idxState === 'ready') return 'ready';
    return 'loading';
  }

  // ---------- match ----------
  /** A match is starting (commentary.reset): keep the contestants' names decoded. The banks keep their place in the
   *  download queue (load). */
  matchStart(w: World, me: number) {
    this.roster = w.shoppers.filter(s => s.id !== me).map(s => s.name.toLowerCase());
    this.load();
    this.pinRoster();
  }
  private pinRoster() {
    const ctx = this.eng?.out.ctx;
    if (!ctx || !this.bank || !this.roster.length) return;
    // the low-memory policy decodes the names when a line needs them, like every other clip
    if (leanAudio(this.eng!.settings())) { this.bank.pin(ctx, []); return; }
    const ids: string[] = [];
    for (const n of [...this.roster, 'somebody']) {
      for (const i of ['ex', 'st', 'q']) ids.push(`name.host.${n}.${i}`);
      for (const i of ['ex', 'st']) ids.push(`name.pa.${n}.${i}`);
    }
    this.bank.pin(ctx, ids.filter(id => this.bank!.idx.clips[id]));
    if (!this.pinFrom || performance.now() > this.pinFrom) this.pinFrom = performance.now() + PIN_AFTER;
  }

  private active(): boolean {
    return !!this.eng && !!this.bank && capBus.attached() && this.audible() && !this.closed;
  }
  /** The voices can be heard: VOICES is on and neither the HOST & STORE PA slider nor MASTER is at zero. Otherwise the
   *  director stands back as with VOICES off: captions only, no ducking. */
  private audible(): boolean {
    const s = this.eng!.settings();
    return s.announcer && s.master * s.voice > 0.01;
  }
  /** The recorded voices are in use (the commentary then drops stale play-by-play sooner). */
  on(): boolean { return this.active(); }
  /** Something is being said or waits to be: the host holds its next line. */
  busy(): boolean {
    if (!this.eng) return false;
    const now = this.eng.out.ctx.currentTime;
    return (!!this.cur && this.cur.end > now - 0.05) || this.queue.length > 0 || !!this.paused;
  }
  /** The store PA is still calling (or about to): the match-end winner call holds the results screen (main.ts), for
   *  RESULTS_UNDER seconds from the buzzer at most: a longer call (a tie, with its tag) reads on under the results. */
  paBusy(): boolean {
    if (!this.eng || this.closed) return false;
    const now = this.eng.out.ctx.currentTime, c = this.cur;
    if (c && c.src === 'pa' && c.plan.line.startsWith('pa.end.') && c.chimeAt !== undefined && now > c.chimeAt + RESULTS_UNDER) return false;
    return (!!c && c.src === 'pa' && c.end + 0.3 > now) || this.queue.some(j => j.src === 'pa');
  }
  /** The recorded voice is on its way: the index, or the bank with the start of a match, still downloading (the cold
   *  open waits a little for it, commentary.ts). */
  warming(): boolean {
    if (!this.eng || this.closed || !capBus.attached() || !this.audible()) return false;
    if (this.idxState === 'loading') return true;
    if (this.idxState !== 'ready' || !this.bank) return false;
    const names = this.bank.bankNames(), first = FIRST_BANKS.find(b => names.includes(b));
    return !!first && this.bankState.get(first) === 'loading';
  }
  /** Planned length of a line if it can be voiced now (cast-card fitting), else null. */
  lineDur(id: string, slots: Slots = {}): number | null {
    if (!this.active()) return null;
    const p = this.bank!.compose(id, slots, this.loading());
    return p ? p.dur : null;
  }

  // ---------- offers ----------
  /** A host line from the commentary. Returns its planned length when the director voices it (its caption then comes
   *  from here), 0 when it is dropped for a weightier line already waiting (nothing to show), or null: not voiced,
   *  the caller shows its own text. */
  host(l: HostLine): number | null {
    if (!this.active()) return null;
    const set = l.pri >= 3;
    // a set piece (cold open, cast card...) whose bank is still downloading waits for it, up to BANK_WAIT
    let plan = this.bank!.compose(l.id, l.slots), waitBank = false;
    if (!plan && set) { plan = this.bank!.compose(l.id, l.slots, this.loading()); waitBank = !!plan; }
    if (!plan) { this.note('unvoiced', l.id, l.text); return null; }
    const job = this.job('host', 'color', plan, l.pri, set ? STALE.set : STALE.pbp, 0);
    job.after = this.over;
    if (waitBank) { job.waitBank = true; this.note('bank-wait', plan.line); }
    const pend = this.queue.find(j => j.src === 'host');
    if (pend) {
      if (pend.pri > l.pri) { this.note('dropped-busy', plan.line); return 0; }
      this.queue.splice(this.queue.indexOf(pend), 1);
      this.note('replaced', pend.plan.line);
    }
    this.queue.push(job);
    this.warm(job);
    this.note('offered', plan.line, plan.caption, job);
    this.pump();
    return plan.dur;
  }
  /** A PA line from the sim (via announce()). true: handled here, its chime included (voiced, or shown as a plain
   *  caption while the index loads or when no recording matches); false: not voiced here (announce() rings the chime
   *  and speech synthesis may stand in). */
  pa(text: string, kind: string): boolean {
    if (!this.eng || !capBus.attached() || this.closed || !this.audible()) return false;
    const st = this.paState();
    if (st === 'missing') return false; // speech synthesis may stand in
    const now = this.eng.out.ctx.currentTime;
    const m = this.idxState === 'ready' && this.bank ? this.bank.matchPa(text) : null;
    let plan = m ? this.bank!.compose(m.line, m.slots) : null; // null too while a bank it needs is still loading
    for (const a of m?.alt ?? []) if (!plan) plan = this.bank!.compose(a, m!.slots);
    if (plan && m && plan.line.startsWith('pa.end.')) {
      // a match-end call is over by END_BY after the end, before the results come up: when the takes picked would
      // run on, the same words in the takes that fit (VoBank.pickFit: the score is part of the call), else its short
      // form (without the score or the tag, in takes that fit when any do). The voice comes in after the buzzer cue
      // (the Toy Run) or the chime, later when it has to wait for an older call to stop at the end of its word, or (not
      // the Toy Run: its buzzer stops a chime still ringing) for a chime still ringing to ring down
      const c = this.cur, older = !!c && c.src === 'pa' && c.end > now && !c.plan.line.startsWith('pa.end.') && c.start <= now;
      const t0 = older ? Math.min(wordEnd(c!, now + 0.12), now + 0.8) + 0.1 : now;
      const lead = t0 - now + (plan.line.startsWith('pa.end.toyrun') ? BUZZER_CUE : Math.max(CHIME_END, this.chimeEnd - t0));
      if (lead + plan.dur > END_BY) {
        const room = END_BY - lead;
        const whole = this.bank!.compose(plan.line, m.slots, undefined, false, room);
        const s = whole && whole.dur <= room ? whole : this.bank!.compose(plan.line, m.slots, undefined, true, room) ?? whole;
        if (s) { this.note(s.caption !== plan.caption ? 'end-short' : 'end-fit', plan.line, s.caption); plan = s; }
      }
    }
    if (!plan) { this.note(st === 'loading' ? 'pa-loading' : 'pa-unmatched', m?.line, text); this.ring(kind, now); return true; }
    capBus.claim(text);
    const job = this.job('pa', kind, plan, 4, STALE.pa, 0);
    // the buzzer call goes first: the PA lines still waiting are old news (a chime already ringing for one rings for
    // it instead), and one still talking gives way below
    const end = plan.line.startsWith('pa.end.'), toyEnd = plan.line.startsWith('pa.end.toyrun');
    if (end) for (let i = this.queue.length - 1; i >= 0; i--) if (this.queue[i].src === 'pa') {
      const [j] = this.queue.splice(i, 1);
      if (j.chimed && !job.chimed && !toyEnd) {
        job.chimed = true; job.chimeAt = j.chimeAt; job.at = j.at;
        // the buzzer and its stinger ring at full level: the chime's duck is the buzzer call's own from here (no bridge)
        if (!this.cur || this.cur.end <= now) { this.eng.out.release(now); this.chimeDuck(job, now); }
      }
      this.note('dropped-end', j.plan.line, undefined, j);
    }
    const pas = this.queue.filter(j => j.src === 'pa');
    if (pas.length >= 2) { const x = pas.find(j => !j.chimed) ?? pas[0]; this.queue.splice(this.queue.indexOf(x), 1); this.note('dropped-busy', x.plan.line); }
    // PA lines go ahead of a waiting host line
    const hi = this.queue.findIndex(j => j.src === 'host');
    if (hi >= 0) this.queue.splice(hi, 0, job); else this.queue.push(job);
    this.warm(job);
    this.note('offered', plan.line, plan.caption, job);
    const c = this.cur;
    const paTalking = !!c && c.src === 'pa' && c.end > now;
    if (!job.chimed && !this.held) {
      if (end && paTalking && !c!.plan.line.startsWith('pa.end.')) {
        if (c!.start > now) {
          // the older call's chime is still ringing: it rings for the buzzer call instead (the older one never starts)
          this.cut(now, 0.05, 'cut-by-end');
          this.chime(job, now);
        } else {
          // the buzzer call cuts in on an older call: that one stops at the end of its word, the chime rings after it
          const tc = Math.min(wordEnd(c!, now + 0.12), now + 0.8);
          this.cut(tc, 0.1, 'cut-by-end');
          this.chime(job, tc + 0.1);
        }
      } else if (!paTalking && !this.queue.some(j => j.src === 'pa' && j !== job)) this.chime(job, now);
      // else: it waits its turn behind the PA line before it, and chimes then (pump)
    }
    // the host gives way: a line that would still be talking when the chime ends stops at the end of the word it is on
    // (by the chime's end at the latest); one that has not started yet does not start
    if (job.chimed && c && c.src === 'host' && this.cur === c) {
      if (c.capOnly) { if (c.capId !== undefined) capBus.cancel(c.capId, Math.max(now, job.at)); c.end = Math.min(c.end, Math.max(now, job.at)); }
      else if (c.end > job.at + 0.4) {
        const tc = c.start > now ? now : Math.min(Math.max(now, job.at - 0.2), wordEnd(c, now + 0.12));
        this.cut(tc, 0.1, 'cut-by-pa');
        this.chimeDuck(job, tc + 0.1); // the cut let every duck go: the chime's dip again for the rest of the chime
      }
    }
    this.pump();
    return true;
  }
  /** The store chime for a PA line, at `t` on the audio clock: the voice comes in when its last note has rung down.
   *  A chime still ringing (for a line that is no longer coming) rings for this one: no second chime over it. The Toy
   *  Run's buzzer call has no chime: the buzzer has just gone with it, and the call comes in as the buzzer rings down. */
  private chime(j: Job, t: number) {
    const e = this.eng!;
    if (j.plan.line.startsWith('pa.end.toyrun')) {
      // a chime still ringing (for a call that is no longer coming) stops under the buzzer: the call keeps its cue
      if (this.chimeEnd > t) { e.out.chimeStop(t, 0.12); this.chimeEnd = Math.min(this.chimeEnd, t + 0.12); if (!this.cur || this.cur.end <= t) e.out.release(t); }
      j.chimed = true; j.chimeAt = t; j.at = t + BUZZER_CUE;
      // no duck before the voice: the buzzer and the final-buzzer stinger's hit ring at full level
      j.wait = this.live;
      this.note('cue-buzzer', j.plan.line, undefined, j, { start: +t.toFixed(3), end: +j.at.toFixed(3) });
      return;
    }
    // a line with a cue of its own is said while the thing happens ("Look up!", the gunk on its way down): no chime
    if (j.plan.cue !== undefined) {
      j.chimed = true; j.chimeAt = t; j.at = t + j.plan.cue; j.wait = this.live;
      this.note('cue-live', j.plan.line, undefined, j, { start: +t.toFixed(3), end: +j.at.toFixed(3) });
      return;
    }
    const shared = t >= this.chimeAt && t < this.chimeEnd - 0.1;
    if (!shared) { this.chimeAt = t; this.chimeEnd = e.out.chime(j.plan.line.startsWith('pa.end.') ? 'end' : j.kind, t); }
    j.chimed = true; j.chimeAt = this.chimeAt; j.at = this.chimeEnd;
    this.chimeDuck(j, t);
    j.wait = this.live;
    this.note(shared ? 'chime-shared' : 'chime', j.plan.line, undefined, j, { start: +this.chimeAt.toFixed(3), end: +j.at.toFixed(3) });
  }
  /** The duck while the chime rings, from `t` until the voice: only the music bed dips (the horn, the buzzer, a stinger
   *  or the crowd that came with the call keep their level); the PA duck comes in with the voice (play). A line that
   *  waited behind the PA line before it, whose duck still holds, keeps the PA duck through its chime instead: the
   *  effects do not swell up and duck again between two calls. Never for a match-end call: the buzzer and its stinger
   *  came with it (and the Toy Run's has no chime at all: nothing until the voice). */
  private chimeDuck(j: Job, t: number) {
    const until = j.at - PA_PRE, p = this.lastPa, end = j.plan.line.startsWith('pa.end.');
    if (until <= t || j.plan.line.startsWith('pa.end.toyrun')) return;
    const bridge = !!p && !end && j.offered < p.end && t < p.end + DUCK_HOLD;
    this.eng!.out.duck(bridge ? 'pa' : 'chime', t, until);
  }
  /** A PA line shown, not spoken: its chime rings now, unless a chime is ringing or a PA line talks or waits its turn. */
  private ring(kind: string, now: number) {
    if (this.held || now < this.chimeEnd || (this.cur && this.cur.src === 'pa' && this.cur.end > now) || this.queue.some(j => j.src === 'pa')) return;
    this.chimeAt = now; this.chimeEnd = this.eng!.out.chime(kind, now);
    this.note('chime', undefined, undefined, undefined, { start: +now.toFixed(3), end: +this.chimeEnd.toFixed(3) });
  }
  private job(src: Src, kind: string, plan: Plan, pri: number, ttl: number, at: number): Job {
    return { seq: ++this.seq, src, kind, plan, pri, born: this.live, ttl, at, start: 0, end: 0, wait: this.live, offered: this.eng?.out.ctx.currentTime ?? 0 };
  }
  private warm(j: Job) {
    const ctx = this.eng?.out.ctx;
    if (!ctx || !this.bank) return;
    for (const p of j.plan.parts) void this.bank.decode(ctx, p);
  }

  // ---------- scheduling ----------
  private pump() {
    const e = this.eng, b = this.bank;
    if (!e || !b) return;
    const ctx = e.out.ctx, now = ctx.currentTime;
    // the current line has finished
    if (this.cur && now >= this.cur.end) { this.note(this.cur.capOnly ? 'caption-ended' : 'ended', this.cur.plan.line, undefined, this.cur); this.cur = null; }
    if (this.held || this.closed) return;
    // stale lines go (a PA line whose chime has rung stays: the chime was for it)
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const j = this.queue[i];
      if (!j.chimed && this.live - j.born > j.ttl) { this.queue.splice(i, 1); this.note('dropped-stale', j.plan.line, undefined, j); }
    }
    if (this.cur && this.cur.end > now + 0.04) return;
    const j = this.queue[0];
    if (!j) return;
    // a PA line that waited behind another chimes now that its turn has come
    if (j.src === 'pa' && !j.chimed) { this.chime(j, Math.max(now, this.cur ? this.cur.end + 0.12 : now)); this.warm(j); }
    const bufs: AudioBuffer[] = [];
    for (const p of j.plan.parts) { const x = b.ready(p); if (!x) break; bufs.push(x); }
    if (bufs.length < j.plan.parts.length) {
      // the PA's clips decode during its chime: they may take until just after it
      const bankDue = !!j.waitBank && j.plan.parts.some(p => !b.hasBank(p.bank));
      const late = bankDue ? this.live - j.born > BANK_WAIT || j.plan.parts.some(p => this.bankState.get(p.bank) !== 'loading' && !b.hasBank(p.bank))
        : j.src === 'pa' ? now > j.at + DECODE_WAIT.paAfterChime : this.live - j.wait > (j.pri >= 3 ? DECODE_WAIT.set : DECODE_WAIT.pbp);
      if (late) { this.queue.shift(); this.captionOnly(j, now); }
      return;
    }
    this.queue.shift();
    const after = this.cur ? this.cur.end + 0.12 : 0;
    this.play(j, bufs, Math.max(now + LEAD, j.at, after));
  }
  private play(j: Job, bufs: AudioBuffer[], t0: number, from = j.from) {
    const e = this.eng!, prime = this.bank!.prime;
    const p0 = from?.part ?? 0, off0 = from?.off ?? 0;
    const base = t0 - (j.plan.parts[p0].at + off0); // line time 0 on the audio clock
    const h: VoicePlay[] = [];
    for (let i = p0; i < j.plan.parts.length; i++) {
      const p = j.plan.parts[i], off = i === p0 ? off0 : 0;
      // a part levelled at its joins (VoBank levelJoins) plays with its envelope, from where it is picked up
      const env = p.env ? (off > 0 ? ([[0, envAt(p.env, off)], ...p.env.filter(x => x[0] > off).map(x => [x[0] - off, x[1]])] as [number, number][]) : p.env) : undefined;
      const r = e.out.play(bufs[i], j.plan.voice, base + p.at + off, 1, { offset: prime + off, dur: Math.max(0.01, p.dur - off), duck: false, endFade: PART_FADE, env });
      if (!r) break;
      h.push(r);
    }
    if (h.length < j.plan.parts.length - p0) { for (const x of h) x.stop(0.03); this.captionOnly(j, e.out.ctx.currentTime); return; }
    j.h = h;
    j.start = t0; j.end = base + j.plan.dur; j.from = undefined;
    // each line ducks at its own depth while it speaks, then holds (a PA line from just before its first word). A
    // contestant card holds nothing: it is the cold open's last line and ends 0.4 s before the horn at the earliest
    // (commentary.ts), so the horn and the round-start stinger's hit come in with the duck let go
    const hold = j.plan.line.startsWith('host.cast.') ? 0 : DUCK_HOLD;
    e.out.duck(j.plan.voice, j.plan.voice === 'pa' ? t0 - PA_PRE : t0, j.end, hold);
    // the phrases: under the PA's words the effects and the store ambience dip (mixer 'words'), under the host's their
    // presence band is carved (mixer 'hwords')
    for (const [a, b] of phrases(j.plan.words)) {
      if (base + b <= t0) continue;
      e.out.duck(j.plan.voice === 'pa' ? 'words' : 'hwords', Math.max(t0 - LEAD, base + a - WORDS_PRE), base + b + WORDS_TAIL, 0);
    }
    this.cur = j;
    if (j.src === 'pa') this.lastPa = j;
    const words = this.post(j, base, t0);
    this.note('scheduled', j.plan.line, j.plan.caption, j);
    const r = this.log[this.log.length - 1];
    r.parts = j.plan.parts.slice(p0).map((p, i) => [`${p.id}#${p.k}`, +(base + p.at + (i === 0 ? off0 : 0)).toFixed(3), +(p.dur - (i === 0 ? off0 : 0)).toFixed(3)]);
    r.words = words;
  }
  /** Not decoded in time: the line is shown, not spoken, for its reading time (the voice keeps quiet meanwhile). */
  private captionOnly(j: Job, now: number) {
    j.capOnly = true; j.start = now; j.end = now + Math.min(readTime(j.plan.caption), Math.max(2.4, j.plan.dur + 0.3));
    this.cur = j;
    const id = ++this.capSeq;
    capBus.post({ id, kind: j.kind, text: j.plan.caption, words: null, start: j.start, end: j.end, clock: () => this.eng!.out.ctx.currentTime });
    j.capId = id;
    this.note('caption-only', j.plan.line, j.plan.caption, j);
  }
  private post(j: Job, base: number, t0: number): Word[] {
    const id = ++this.capSeq;
    j.capId = id;
    const words: Word[] = j.plan.words.map(([w, a, b]) => [w, +Math.max(t0 - 0.001, base + a).toFixed(3), +Math.max(t0, base + b).toFixed(3)]);
    capBus.post({ id, kind: j.kind, text: j.plan.caption, words, start: t0, end: j.end, clock: () => this.eng!.out.ctx.currentTime });
    this.note('caption', j.plan.line, j.plan.caption, j);
    return words;
  }
  /** Stop the current line at `at` (audio clock) with a fade, end its caption there and release the duck. */
  private cut(at: number, fade: number, why: string) {
    const c = this.cur, e = this.eng;
    if (!c || !e) return;
    const now = e.out.ctx.currentTime, t = Math.max(now, at);
    for (const h of c.h ?? []) h.stop(fade, t);
    if (!c.capOnly && c.end > t) e.out.release(t + fade);
    // a line stopped before its first clip starts never shows its caption (it would flash up with no words)
    if (c.capId !== undefined) capBus.cancel(c.capId, c.start > t ? c.start - 1 : t + fade);
    c.end = Math.min(c.end, t + fade);
    this.note(why, c.plan.line, undefined, c);
    if (t <= now + 0.01) this.cur = null; // else pump() lets it go when its (new) end passes
  }

  // ---------- frame ----------
  private frame(w: World, _me: number, dt: number, paused: boolean) {
    const t0 = performance.now();
    const e = this.eng;
    if (!e) return;
    const want = e.want();
    // the results show: the voice makes way for the results sting, except the match-end call the results came up under
    // (paBusy: RESULTS_UNDER), which reads on to its end with the sting under it until its duck lets go
    if (want !== this.lastWant) {
      this.lastWant = want;
      if (want === 'results' || want === 'menu' || want === 'off') {
        const now = e.out.ctx.currentTime, c = this.cur;
        if (want === 'results' && c && c.src === 'pa' && c.plan.line.startsWith('pa.end.') && !c.capOnly && c.end > now) {
          // the rest of the call: the host's depth on the bed and the crowd, the results stinger at full level
          e.out.duck('under', now, c.end, DUCK_HOLD);
          this.note('under-results', c.plan.line, undefined, c);
        } else if (c && c.end > now) this.cut(now, 0.3, 'cut-results');
        else e.out.release(now); // the duck's hold after the last line ends here: the results sting comes in at full level
        this.cur = null; this.queue.length = 0; this.paused = null; this.closed = true;
      }
    }
    // the match is over: the store PA has the winner call, the host's play-by-play is done
    this.over = w.ms.phase === 'ended';
    if (this.over && this.queue.some(j => j.src === 'host' && !j.after)) {
      for (const j of this.queue) if (j.src === 'host' && !j.after) this.note('dropped-end', j.plan.line, undefined, j);
      this.queue = this.queue.filter(j => j.src !== 'host' || j.after);
    }
    // a pause holds the show (not the match end, whose frames also come as "paused")
    const held = paused && w.ms.phase !== 'ended' && (want === 'match' || want === 'final');
    if (held && !this.held) this.hold();
    else if (!held && this.held) this.resume();
    this.held = held;
    if (!held) this.live += dt;
    if (!this.audible() && (this.cur || this.queue.length)) {
      if (this.cur) this.cut(e.out.ctx.currentTime, 0.15, 'cut-setting');
      this.cur = null; this.queue.length = 0; this.paused = null;
    }
    if (this.bank && this.bank.pinsWaiting() && performance.now() >= this.pinFrom) {
      const p0 = performance.now();
      this.bank.pumpPins(e.out.ctx, PIN_PER_FRAME);
      const pm = performance.now() - p0; this.pinMs += pm; if (pm > this.pinMsMax) this.pinMsMax = pm;
    }
    this.pump();
    const ms = performance.now() - t0;
    this.frameMs += ms; this.frames++; if (ms > this.frameMsMax) this.frameMsMax = ms; if (ms > 2) this.frameSlow++;
  }
  private hold() {
    const c = this.cur, e = this.eng!;
    const now = e.out.ctx.currentTime;
    // waiting play-by-play is stale once the match stops; set pieces and the PA wait for the resume (a PA line chimes
    // again when it comes up)
    this.queue = this.queue.filter(j => j.src === 'pa' || j.pri >= 3);
    for (const j of this.queue) if (j.src === 'pa') { j.chimed = false; j.at = 0; }
    // a chime still ringing stops with the show: the PA line it rang for chimes again after the pause
    e.out.chimeStop(now, 0.08);
    this.chimeEnd = -1;
    if (!c) return;
    if (c.capOnly) { if (c.capId !== undefined) capBus.cancel(c.capId); this.cur = null; return; }
    if (c.src === 'pa' && c.start > now - 0.1) {
      // a PA line paused in its chime (or on its first breath): it goes back to the head of the queue and comes up
      // with its chime again after the pause
      this.cut(now, 0.05, 'paused-chime');
      Object.assign(c, { chimed: false, at: 0, start: 0, end: 0, h: undefined, capId: undefined, from: undefined, born: this.live, wait: this.live });
      this.queue.unshift(c);
      this.cur = null;
      return;
    }
    const from = resumePoint(c.plan, Math.max(0, now - (c.end - c.plan.dur)));
    const keep = (c.src === 'pa' || c.pri >= 3) && c.end > now + 0.3 && !!from;
    if (keep) { this.paused = c; c.from = from!; }
    this.cut(now, 0.12, keep ? 'paused' : 'cut-pause');
    this.cur = null;
  }
  private resume() {
    const j = this.paused;
    this.paused = null;
    if (!j || !this.bank || !this.eng) return;
    const bufs: AudioBuffer[] = [];
    for (const p of j.plan.parts) { const x = this.bank.ready(p); if (!x) return; bufs.push(x); }
    this.note('resumed', j.plan.line, undefined, j);
    this.play(j, bufs, this.eng.out.ctx.currentTime + 0.3);
  }
  /** stopAll(): new match, restart, quit. Everything stops (the engine fades the clips); nothing carries over. */
  private scene() {
    this.cur = null; this.queue.length = 0; this.paused = null; this.held = false; this.closed = false; this.lastWant = '';
    this.chimeAt = this.chimeEnd = -1; this.lastPa = null;
    capBus.clear();
    this.note('scene');
  }

  private note(ev: string, line?: string, text?: string, j?: Job, extra?: Partial<VoLog>) {
    const t = this.eng ? +this.eng.out.ctx.currentTime.toFixed(3) : 0;
    const r: VoLog = { t, ev };
    if (line) r.line = line;
    if (text) r.text = text;
    if (j) { r.src = j.src; r.pri = j.pri; if (j.end) { r.start = +j.start.toFixed(3); r.end = +j.end.toFixed(3); } }
    if (extra) Object.assign(r, extra);
    this.log.push(r);
    if (this.log.length > LOG_MAX) this.log.splice(0, this.log.length - LOG_MAX);
  }
  stats() {
    const b = this.bank;
    return {
      index: this.idxState, banks: Object.fromEntries(this.bankState), pa: this.paState(), prime: b?.prime ?? null, primeMeasured: b?.primeMeasured ?? false,
      heldMB: b ? +(b.heldBytes() / 1048576).toFixed(2) : 0, decodedMB: b ? +(b.decodedBytes() / 1048576).toFixed(2) : 0, cached: b?.cached() ?? 0,
      decodes: b?.decodes ?? 0, decodeMsAvg: b && b.decodes ? +(b.decodeMs / b.decodes).toFixed(2) : 0, failures: b?.failures ?? 0,
      frameMsAvg: this.frames ? +(this.frameMs / this.frames).toFixed(4) : 0, frameMsMax: +this.frameMsMax.toFixed(3), frameSlow: this.frameSlow, pinMs: +this.pinMs.toFixed(2), pinMsMax: +this.pinMsMax.toFixed(3), decodeRate: b?.decodeRate ?? 0, pinsWaiting: b?.pinsWaiting() ?? 0, busy: this.busy(), queue: this.queue.length, cur: this.cur?.plan.line ?? null,
    };
  }
}

/** A line's phrases (line time): its words, run together where they are less than PHRASE_GAP apart. */
function phrases(words: Word[]): [number, number][] {
  const out: [number, number][] = [];
  for (const [, a, b] of words) {
    const l = out[out.length - 1];
    if (l && a - l[1] < PHRASE_GAP) l[1] = Math.max(l[1], b); else out.push([a, b]);
  }
  return out;
}

/** The end (audio clock) of the first word of a playing line that is still being spoken at `t`, plus a breath. */
function wordEnd(j: Job, t: number): number {
  const base = j.end - j.plan.dur; // line time 0
  for (const [, , b] of j.plan.words) if (base + b >= t) return base + b + 0.04;
  return j.end;
}

/** Where to pick a paused line up (part index, seconds into it): the start of the word that was being spoken, or the
 *  next word when most of it (60 %) had been heard. null: nothing left to say. */
function resumePoint(plan: Plan, t: number): { part: number; off: number } | null {
  for (let i = 0; i < plan.parts.length; i++) {
    const p = plan.parts[i];
    if (t < p.at) return { part: i, off: 0 };            // in the gap before this part
    if (t < p.at + p.dur) {
      const local = t - p.at;
      let k = -1;
      for (let n = 0; n < p.words.length; n++) { if (p.words[n][1] <= local + 0.02) k = n; else break; }
      if (k < 0) return { part: i, off: 0 };
      const [, a, b] = p.words[k];
      if (b > a && (local - a) / (b - a) <= 0.6) return { part: i, off: Math.max(0, a - 0.05) };
      // heard: go on from the next word (this part's, else the next part's start)
      if (k + 1 < p.words.length) return { part: i, off: Math.max(0, p.words[k + 1][1] - 0.05) };
      return i + 1 < plan.parts.length ? { part: i + 1, off: 0 } : null;
    }
  }
  return null;
}

export const voice = new Director();
declare const DEV: boolean;
if (typeof window !== 'undefined' && typeof DEV !== 'undefined' && DEV) (window as unknown as { __vo: Director }).__vo = voice;

// The recorded voices (host and store PA): the index (assets/voice/vo-index.json) and the compressed banks.
// A bank is a run of independently encoded MP3 streams, so any clip's byte range decodes on its own: only the
// compressed bytes stay in memory, and clips are decoded one at a time into a small LRU, at the banks' own 24 kHz
// (half the samples of the output's 48 kHz; the source node resamples as it plays); the names of the match's
// contestants stay decoded (pinned) while the match lasts, inside the same budget, decoded a few a frame. Composition follows the voice
// pipeline's integration spec:
// lines are whole clips or fragments with name / number / place slots spliced in.

export type VoVoice = 'host' | 'pa';
export type Word = [string, number, number];
interface Take {
  off: number; len: number; start: number; dur: number; words: Word[];
  /** pitch (Hz) at the take's start and end: the median over the first / last 150 ms of voiced speech */
  f0?: [number | null, number | null];
  /** active speech level (dBFS) over the first / last 400 ms */
  lv?: [number | null, number | null];
}
interface Clip extends Take { bank: string; text: string; voice: VoVoice; kind: string; spoken?: string; qa?: string; alt?: Take[] }
interface Part { clip?: string; slot?: string; infl?: string; gap?: number }
/** short: a match-end call's shorter form (its first `parts` parts, with this caption), for when the whole call would
 *  run on past the results (director.ts) */
// cue: an announcement that cannot wait for the store chime ("Look up!") comes in this many seconds after its call
interface Line { voice: VoVoice; caption: string; parts: Part[]; short?: { parts: number; caption: string }; cue?: number }
/** you: the line for the local player ("You"); for a `names` slot: pair / pairYou the lines for two names (b: the one
 *  that is not "You"), many + count the line for three or more */
interface PaPattern { re: string; line: string; slots: string[]; you?: string; pair?: string; pairYou?: string; many?: string }
export interface VoIndex {
  version: number; prime: number;
  calib: { off: number; len: number; t: number; threshold_db: number };
  banks: Record<string, { bytes: number; clips: number }>;
  missing?: string[];
  clips: Record<string, Clip>;
  lines: Record<string, Line>;
  pa: { exact: Record<string, string>; patterns: PaPattern[] };
}
export type Slots = Record<string, string | number | undefined>;

/** One clip of a planned line: which take, where it sits in the line (seconds from the line start). env: its level
 *  at the joins (levelJoins), as gain breakpoints [seconds into the part, gain]; none: unity throughout. */
export interface PlanPart { id: string; k: number; bank: string; off: number; len: number; dur: number; at: number; text: string; words: Word[]; env?: [number, number][] }
/** A composed line: the caption (exactly what is spoken), the parts, word times relative to the line start. */
export interface Plan { line: string; voice: VoVoice; caption: string; parts: PlanPart[]; dur: number; words: Word[]; cue?: number }

const MARK: Record<string, string> = { ex: '!', st: '.', q: '?' };
/** the closing mark of a name / number clip's text ("Gus." -> "Gus" where the caption holds the slot bare) */
const CLOSING = /[.!?,…]+$/;
const LRU_FLOOR = 4 * 1048576; // room for the lines on their way, however many names are pinned
const st = (a: number, b: number) => 12 * Math.log2(b / a);
// take choice (VoBank.pick): a join's cost is its pitch step in semitones plus LV_W per dB of level step past
// JOIN_LV_FREE; JOIN_UNKNOWN for a join without pitch data; REPEAT for last time's take; JITTER of noise per take
const JOIN_UNKNOWN = 3, LV_W = 0.3, JOIN_LV_FREE = 2, REPEAT = 1.0, JITTER = 0.6;
/** pickFit: the most take paths it walks */
const FIT_PATHS = 20000;
/** a line that has to fit a time (compose's fit) may close its pauses up by this share of their length */
const FIT_GAPS = 0.5;
// join levelling (levelJoins): a join whose level step (the takes' edge levels, `lv`) is wider than LV_STEP dB is
// closed to it, half from each side and at most LV_TRIM dB a side: the last LV_EDGE seconds of the part before and
// the first LV_EDGE of the part after are trimmed towards each other, each easing back to unity over LV_EASE. Inside
// its own unspliced takes the voice steps 3 dB (host) to 6 dB (PA) up at a sentence boundary, 6 to 10 dB at most
// (tools/voice-natural.py); a spliced join wider than that is the splice, not the voice
const LV_STEP = 6, LV_TRIM = 3, LV_EDGE = 0.4, LV_EASE = 0.3;
function joinCost(a: Take, b: Take): number {
  const fa = a.f0?.[1], fb = b.f0?.[0];
  let c = fa && fb ? Math.abs(st(fa, fb)) : JOIN_UNKNOWN;
  const la = a.lv?.[1], lb = b.lv?.[0];
  if (la != null && lb != null) c += LV_W * Math.max(0, Math.abs(lb - la) - JOIN_LV_FREE);
  return c;
}

const dbGain = (db: number) => Math.pow(10, db / 20);
/** The level of each part at the joins of a line: the gain breakpoints of every part that has a join to close
 *  (PlanPart.env), from the takes' edge levels. */
function levelJoins(takes: Take[], parts: PlanPart[]) {
  const n = takes.length, head = new Array<number>(n).fill(0), tail = new Array<number>(n).fill(0);
  for (let i = 0; i + 1 < n; i++) {
    const la = takes[i].lv?.[1], lb = takes[i + 1].lv?.[0];
    if (la == null || lb == null) continue;
    const step = lb - la, over = Math.abs(step) - LV_STEP;
    if (over <= 0) continue;
    const h = Math.sign(step) * Math.min(LV_TRIM, over / 2);
    tail[i] = h; head[i + 1] = -h;
  }
  for (let i = 0; i < n; i++) {
    if (!head[i] && !tail[i]) continue;
    const d = parts[i].dur, e = Math.min(LV_EDGE, d * 0.4), mid = d / 2, env: [number, number][] = [[0, dbGain(head[i])]];
    if (head[i]) env.push([e, dbGain(head[i])], [Math.min(e + LV_EASE, mid), 1]);
    if (tail[i]) env.push([Math.max(d - e - LV_EASE, mid), 1], [d - e, dbGain(tail[i])], [d, dbGain(tail[i])]);
    parts[i].env = env.map(([t, g]) => [+t.toFixed(3), +g.toFixed(4)]);
  }
}
/** The gain of a part's level envelope `t` seconds into the part (1 without one). */
export function envAt(env: [number, number][] | undefined, t: number): number {
  if (!env || !env.length) return 1;
  if (t <= env[0][0]) return env[0][1];
  for (let i = 1; i < env.length; i++) {
    const [t1, g1] = env[i], [t0, g0] = env[i - 1];
    if (t <= t1) return t1 > t0 ? g0 + (g1 - g0) * (t - t0) / (t1 - t0) : g1;
  }
  return env[env.length - 1][1];
}

export class VoBank {
  readonly idx: VoIndex;
  /** compressed bank bytes by bank file name ('vo-pa.mp3') */
  private bytes = new Map<string, ArrayBuffer>();
  /** decoder delay (s): measured on the calibration slice, else the index's */
  prime: number;
  primeMeasured = false;
  private last = new Map<string, number>();
  private lru = new Map<string, AudioBuffer>();
  private lruBytes = 0;
  private pinned = new Map<string, AudioBuffer>();
  private pinKeys = new Set<string>();
  private inflight = new Map<string, Promise<AudioBuffer | null>>();
  /** pinned takes still to decode (pumpPins decodes a few each frame) */
  private pinQueue: { id: string; k: number }[] = [];
  /** the context clips decode in: an OfflineAudioContext at the banks' rate (null: none could be made; the output's) */
  private dctx: BaseAudioContext | null | undefined;
  private rx = new Map<string, RegExp>();
  /** decoded-audio budget: the pinned names and the LRU together (the LRU keeps at least LRU_FLOOR) */
  budget = 24 * 1048576;
  decodes = 0; decodeMs = 0; failures = 0;
  /** the sample rate clips decode at (0 until the first decode) */
  decodeRate = 0;

  constructor(idx: VoIndex) {
    this.idx = idx;
    this.prime = +idx.prime || 0.046042;
  }

  static valid(x: unknown): x is VoIndex {
    const i = x as VoIndex;
    return !!i && typeof i === 'object' && !!i.clips && !!i.lines && !!i.banks && !!i.calib && !!i.pa;
  }

  addBank(name: string, data: ArrayBuffer) { this.bytes.set(name, data); }
  hasBank(name: string) { return this.bytes.has(name); }
  bankNames(): string[] { return Object.keys(this.idx.banks); }
  /** compressed bytes held */
  heldBytes(): number { let n = 0; for (const b of this.bytes.values()) n += b.byteLength; return n; }
  /** decoded PCM bytes held (LRU + pinned) */
  decodedBytes(): number { let n = this.lruBytes; for (const b of this.pinned.values()) n += pcmBytes(b); return n; }
  cached(): number { return this.lru.size + this.pinned.size; }

  /** The context to decode in: an OfflineAudioContext at the banks' sample rate, so the decoded PCM is the stream's own
   *  samples (no resampling at decode) and half the size of a decode at 48 kHz. The output context where none can be
   *  made (the clips then decode at its rate, as before). */
  private decoder(ctx: BaseAudioContext): BaseAudioContext {
    if (this.dctx === undefined) {
      const rate = (this.idx as VoIndex & { format?: { sr?: number } }).format?.sr ?? 24000;
      try { this.dctx = rate > 0 && rate < ctx.sampleRate ? new OfflineAudioContext(1, 1, rate) : null; } catch { this.dctx = null; }
    }
    const d = this.dctx ?? ctx;
    this.decodeRate = d.sampleRate;
    return d;
  }
  /** The sample rate the clips decode at for this context (the banks' own where an OfflineAudioContext can be made). */
  decodeRateFor(ctx: BaseAudioContext): number { return this.decoder(ctx).sampleRate; }
  /** Measure the decoder delay on the calibration slice (any bank), decoded as the clips are. Keeps idx.prime if that
   *  fails or looks wrong. */
  async calibrate(ctx: BaseAudioContext): Promise<void> {
    const name = [...this.bytes.keys()][0];
    if (!name) return;
    try {
      const c = this.idx.calib, src = this.bytes.get(name)!;
      const buf = await this.decoder(ctx).decodeAudioData(src.slice(c.off, c.off + c.len));
      const ch = buf.getChannelData(0), thr = Math.pow(10, c.threshold_db / 20);
      for (let i = 0; i < ch.length; i++) {
        if (Math.abs(ch[i]) > thr) {
          const p = i / buf.sampleRate - c.t;
          if (p >= 0 && p < 0.2) { this.prime = p; this.primeMeasured = true; }
          break;
        }
      }
    } catch { /* keep idx.prime */ }
  }

  // ---------- lines ----------
  /** The game's line id to the voiced one: lines whose {d} / {p} changes the wording are expanded
   *  (host.closeAfter.1 + d 'Games' -> host.closeAfter.1.games). null: no such line. */
  lineFor(id: string, slots: Slots = {}): string | null {
    if (this.idx.lines[id]) return id;
    const v = slots.d ?? slots.p;
    const x = v === undefined ? null : `${id}.${String(v).toLowerCase().replace(/\s+/g, '-')}`;
    return x && this.idx.lines[x] ? x : null;
  }
  has(id: string, slots: Slots = {}): boolean { return this.lineFor(id, slots) !== null; }

  /** Slot value -> clip id; null when this value has no clip (caption only). */
  slotClip(voice: VoVoice, slot: string, infl: string | undefined, value: string | number | undefined): string | null {
    if (value === undefined || value === null || value === '') return null;
    if (slot === 'n' || slot === 'score') { const n = +value; return Number.isInteger(n) && n >= 0 && n <= 99 ? this.clipOk(`num.${voice}.${n}`) : null; }
    // a distance, always to one decimal ("18.6", "20.0")
    if (slot === 'm') return this.clipOk(`met.${voice}.${(+value).toFixed(1)}`);
    if (slot === 'count') { const n = +value; return Number.isInteger(n) ? this.clipOk(`count.${voice}.${n}`) : null; }
    if (slot === 'p') return this.clipOk(`ord.host.${String(value).toLowerCase()}`);
    // 'co' is the name mid-sentence ("Ren and... Bram share first place!"): a name without such a take is said in
    // its full-stop take
    const name = String(value).toLowerCase(), tries = infl === 'co' ? ['co', 'st'] : [infl ?? 'st'];
    for (const i of tries) { const id = `name.${voice}.${name}.${i}`; if (this.clipOk(id)) return id; }
    return voice === 'host' ? this.clipOk(`name.host.somebody.${tries[tries.length - 1]}`) : null;
  }
  private clipOk(id: string): string | null {
    return this.idx.clips[id] && !(this.idx.missing ?? []).includes(id) ? id : null;
  }

  /** The caption of a line with raw slot values: what to show when the line can't be voiced. */
  rawCaption(lineId: string, slots: Slots): string | null {
    const lid = this.lineFor(lineId, slots);
    const line = lid ? this.idx.lines[lid] : null;
    if (!line) return null;
    let cap = line.caption;
    for (const p of line.parts) {
      if (!p.slot) continue;
      const v = slots[p.slot];
      let txt = v === undefined ? (p.slot === 'a' || p.slot === 'b' || p.slot === 'name' ? 'Somebody' : '') : String(v);
      if (p.slot === 'n' || p.slot === 'score') txt = `${txt} ${+txt === 1 ? 'box' : 'boxes'}`;
      if (p.slot === 'count') txt = `${txt} ${line.voice === 'host' ? 'contestants' : 'shoppers'}`;
      if (p.slot === 'm') txt = `${txt} metres`;
      if (p.slot === 'p') txt = `${txt} place`;
      const m = MARK[p.infl ?? 'st'] ?? '.';
      cap = cap.replace('{' + p.slot + m + '}', () => txt + m).replace('{' + p.slot + '}', () => txt);
    }
    return cap;
  }

  /** Every clip needed by a line (all takes), for warming the cache. */
  clipsOf(lineId: string, slots: Slots): string[] | null {
    const lid = this.lineFor(lineId, slots);
    const line = lid ? this.idx.lines[lid] : null;
    if (!line) return null;
    const out: string[] = [];
    for (const p of line.parts) {
      const id = p.clip ?? (p.slot ? this.slotClip(line.voice, p.slot, p.infl, slots[p.slot]) : null);
      if (!id) return null;
      out.push(id);
    }
    return out;
  }

  /**
   * Compose a line: pick the takes (pick: every part's take together, by the pitch and level at the joins), lay the
   * parts out with the index's gaps, close the level steps the takes still leave at the joins (levelJoins) and build
   * the caption and word times. null: the line can't be voiced (unknown
   * line, unresolvable slot, bank not loaded; the banks in `loading` count as loaded: their clips decode once their
   * bytes are in). fit (s): the call must be over within it (a match-end call): when the takes pick chose run longer,
   * the line's takes are chosen again among the ones that fit (pickFit), and when none do its pauses close up by
   * up to half (FIT_GAPS). The plan's dur says whether it fitted.
   */
  compose(lineId: string, slots: Slots = {}, loading?: ReadonlySet<string>, short = false, fit = 0): Plan | null {
    const lid = this.lineFor(lineId, slots);
    const whole = lid ? this.idx.lines[lid] : null;
    if (!lid || !whole || (short && !whole.short)) return null;
    const line = short ? { ...whole, parts: whole.parts.slice(0, whole.short!.parts), caption: whole.short!.caption } : whole;
    const ids: string[] = [];
    for (const p of line.parts) {
      const id = p.clip ?? (p.slot ? this.slotClip(line.voice, p.slot, p.infl, slots[p.slot]) : null);
      const c = id ? this.idx.clips[id] : null;
      if (!id || !c || !(this.bytes.has(c.bank) || loading?.has(c.bank))) return null;
      ids.push(id);
    }
    let ks = this.pick(ids), squeeze = 1;
    if (fit > 0) {
      const gaps = line.parts.slice(0, -1).reduce((a, p) => a + (p.gap ?? 0), 0);
      const speech = (k: number[]) => k.reduce((a, kk, i) => a + takeOf(this.idx.clips[ids[i]], kk).dur, 0);
      if (gaps + speech(ks) > fit) {
        ks = this.pickFit(ids, fit - gaps);
        // no takes fit with the line's pauses: the pauses close up, as far as it takes and by FIT_GAPS at most (the
        // takes chosen again for that room), before the caller gives the call up for its short form
        if (gaps > 0 && gaps + speech(ks) > fit) {
          ks = this.pickFit(ids, fit - gaps * (1 - FIT_GAPS));
          const over = gaps + speech(ks) - fit;
          if (over > 0) squeeze = Math.max(1 - FIT_GAPS, 1 - (over + 1e-4) / gaps);
        }
      }
    }
    let at = 0, cap = line.caption;
    const parts: PlanPart[] = [], words: Word[] = [], takes: Take[] = [];
    line.parts.forEach((p, i) => {
      const c = this.idx.clips[ids[i]], t = takeOf(c, ks[i]);
      takes.push(t);
      parts.push({ id: ids[i], k: ks[i], bank: c.bank, off: t.off, len: t.len, dur: t.dur, at, text: c.text, words: t.words });
      // {a!} takes the clip's text as it is ("Gus!"), {a} without its closing mark ("Gus and Dex share..."): in the
      // caption and in the word shown as it is spoken (the take's own last word is "Gus.")
      const bare = !!p.slot && cap.includes('{' + p.slot + '}');
      t.words.forEach(([w, a, b], n) => words.push([bare && n === t.words.length - 1 ? w.replace(CLOSING, '') : w, +(at + a).toFixed(3), +(at + b).toFixed(3)]));
      if (p.slot) cap = cap.replace('{' + p.slot + (MARK[p.infl ?? 'st'] ?? '.') + '}', () => c.text).replace('{' + p.slot + '}', () => c.text.replace(CLOSING, ''));
      at += t.dur + (i < line.parts.length - 1 ? (p.gap ?? 0) * squeeze : 0);
    });
    levelJoins(takes, parts);
    return { line: lid, voice: line.voice, caption: cap, parts, dur: at, words, cue: line.cue };
  }

  private takes(id: string): number { const c = this.idx.clips[id]; return c ? 1 + (c.alt?.length ?? 0) : 0; }
  /**
   * The takes of a whole line, chosen together: the path through every part's takes (fragments, names, numbers,
   * places, counts) with the least cost, where a join costs its pitch step (semitones, from the end pitch of the take
   * before it to the start pitch of the take after it) plus a share of its level step past JOIN_LV_FREE dB. A join
   * with no pitch data costs JOIN_UNKNOWN. A take heard last time for that clip costs REPEAT more, and every take a
   * little noise (JITTER), so near-equal choices vary and the same take is not heard twice running when there is
   * another (a one-part line: a random take other than last time's, as rotation did). Exact (a chain: dynamic
   * programming over the parts), a few hundred operations for the longest lines.
   */
  private pick(ids: string[]): number[] {
    const n = ids.length, T = ids.map(id => { const c = this.idx.clips[id]; return [c as Take, ...(c.alt ?? [])]; });
    const unary = (i: number, k: number) => (T[i].length > 1 ? (k === this.last.get(ids[i]) ? REPEAT : 0) + Math.random() * JITTER : 0);
    let cost = T[0].map((_, k) => unary(0, k));
    const back: number[][] = [];
    for (let i = 1; i < n; i++) {
      const nc: number[] = [], bk: number[] = [];
      for (let k = 0; k < T[i].length; k++) {
        let best = Infinity, bj = 0;
        for (let j = 0; j < T[i - 1].length; j++) {
          const v = cost[j] + joinCost(T[i - 1][j], T[i][k]);
          if (v < best) { best = v; bj = j; }
        }
        nc.push(best + unary(i, k)); bk.push(bj);
      }
      cost = nc; back.push(bk);
    }
    const ks = new Array<number>(n);
    let k = 0;
    for (let j = 1; j < cost.length; j++) if (cost[j] < cost[k]) k = j;
    ks[n - 1] = k;
    for (let i = n - 1; i > 0; i--) { k = back[i - 1][k]; ks[i - 1] = k; }
    ids.forEach((id, i) => { if (T[i].length > 1) this.last.set(id, ks[i]); });
    return ks;
  }

  /**
   * The takes of a line that has to be over within a time (a match-end call): the least join cost (as pick, without
   * the repeat and jitter terms) among the paths through the takes whose speech fits in `room` seconds; when none
   * fits, the shortest. Exhaustive: an end call has at most five parts of a few takes each (a few hundred paths); a
   * line with more paths than FIT_PATHS keeps pick's choice.
   */
  private pickFit(ids: string[], room: number): number[] {
    const T = ids.map(id => { const c = this.idx.clips[id]; return [c as Take, ...(c.alt ?? [])]; });
    const n = ids.length, ks = new Array<number>(n).fill(0);
    if (T.reduce((a, t) => a * t.length, 1) > FIT_PATHS) return this.pick(ids);
    const best = { ks: ks.slice(), c: Infinity, d: Infinity };
    const walk = (i: number, c: number, d: number) => {
      if (i === n) {
        const fits = d <= room, had = best.d <= room;
        if (fits ? !had || c < best.c : !had && d < best.d) { best.ks = ks.slice(); best.c = c; best.d = d; }
        return;
      }
      for (let k = 0; k < T[i].length; k++) { ks[i] = k; walk(i + 1, c + (i ? joinCost(T[i - 1][ks[i - 1]], T[i][k]) : 0), d + T[i][k].dur); }
    };
    walk(0, 0, 0);
    return best.ks;
  }

  // ---------- PA ----------
  /** The sim's PA text -> {line, slots}: the exact table first, then the patterns ("You" picks the .you line; two or
   *  more `names` the pattern's pair / pairYou / many line). alt: lines to try in turn when `line` can't be composed
   *  (a name without a clip). */
  matchPa(text: string): { line: string; slots: Slots; alt?: string[] } | null {
    const pa = this.idx.pa;
    const ex = pa.exact[text];
    if (ex) return { line: ex, slots: {} };
    for (const p of pa.patterns) {
      let r = this.rx.get(p.re);
      if (!r) { try { r = new RegExp(p.re); } catch { continue; } this.rx.set(p.re, r); }
      const m = r.exec(text);
      if (!m) continue;
      const g: Slots = { ...(m.groups ?? {}) };
      if (typeof g.names === 'string') {
        const ns = g.names.split(' and '), you = ns.indexOf('You');
        g.count = ns.length;
        if (ns.length === 2 && you >= 0 && p.pairYou) return { line: p.pairYou, slots: { ...g, b: ns[1 - you] }, alt: [p.line] };
        if (ns.length === 2 && you < 0 && p.pair) return { line: p.pair, slots: { ...g, a: ns[0], b: ns[1] }, alt: [p.line] };
        if (ns.length >= 3 && p.many && this.idx.lines[p.many + ns.length]) return { line: p.many + ns.length, slots: g, alt: [p.line] };
      }
      if (p.you && g.name === 'You') return { line: p.you, slots: g };
      return { line: p.line, slots: g };
    }
    return null;
  }

  // ---------- decoding ----------
  /** Decoded audio of one part, from the cache or decoding its byte range now. */
  decode(ctx: BaseAudioContext, p: { id: string; k: number; bank: string; off: number; len: number }): Promise<AudioBuffer | null> {
    const key = p.id + '#' + p.k;
    const hit = this.pinned.get(key) ?? this.lru.get(key);
    if (hit) { if (this.lru.has(key)) { this.lru.delete(key); this.lru.set(key, hit); } return Promise.resolve(hit); }
    const run = this.inflight.get(key);
    if (run) return run;
    const src = this.bytes.get(p.bank);
    if (!src) return Promise.resolve(null);
    const t0 = performance.now();
    const pr = this.decoder(ctx).decodeAudioData(src.slice(p.off, p.off + p.len)).then(buf => {
      this.inflight.delete(key);
      this.decodes++; this.decodeMs += performance.now() - t0;
      if (this.pinKeys.has(key)) this.pinned.set(key, buf);
      else { this.lru.set(key, buf); this.lruBytes += pcmBytes(buf); }
      this.trim();
      return buf;
    }, () => { this.inflight.delete(key); this.failures++; return null; });
    this.inflight.set(key, pr);
    return pr;
  }
  /** Decoded and ready right now (no waiting)? */
  ready(p: { id: string; k: number }): AudioBuffer | null {
    const key = p.id + '#' + p.k;
    return this.pinned.get(key) ?? this.lru.get(key) ?? null;
  }
  private trim() {
    let pin = 0;
    for (const b of this.pinned.values()) pin += pcmBytes(b);
    const cap = Math.max(Math.min(this.budget, LRU_FLOOR), this.budget - pin);
    while (this.lruBytes > cap && this.lru.size > 1) {
      const [k, b] = this.lru.entries().next().value as [string, AudioBuffer];
      this.lru.delete(k); this.lruBytes -= pcmBytes(b);
    }
  }
  /** Keep every take of these clips decoded (the match's contestant names); unpins the previous set. The decoding is
   *  spread out: pumpPins decodes a few each frame (a line that needs a name first decodes it at once, decode()).
   *  Where the clips decode at the output's rate (no decode context at the banks' own: twice the PCM), only the
   *  first take of each is pinned; the others decode when a line picks them, like any other clip. */
  pin(ctx: BaseAudioContext, ids: string[]) {
    const keys = new Set<string>(), all = this.decoder(ctx) !== ctx;
    for (const id of ids) { const n = all ? this.takes(id) : Math.min(1, this.takes(id)); for (let k = 0; k < n; k++) keys.add(id + '#' + k); }
    for (const [k, b] of this.pinned) if (!keys.has(k)) { this.pinned.delete(k); this.lru.set(k, b); this.lruBytes += pcmBytes(b); }
    this.pinKeys = keys;
    for (const key of keys) {
      const l = this.lru.get(key);
      if (l) { this.lru.delete(key); this.lruBytes -= pcmBytes(l); this.pinned.set(key, l); }
    }
    this.trim();
    this.pinQueue = [];
    for (const key of keys) {
      if (this.pinned.has(key)) continue;
      this.pinQueue.push({ id: key.slice(0, key.lastIndexOf('#')), k: +key.slice(key.lastIndexOf('#') + 1) });
    }
  }
  /** Decode up to `max` of the pinned takes still waiting (per frame, from the director); a take whose bank is not in
   *  yet waits for it. Returns how many decodes it started. */
  pumpPins(ctx: BaseAudioContext, max = 2): number {
    let n = 0;
    for (let i = 0; i < this.pinQueue.length && n < max;) {
      const { id, k } = this.pinQueue[i], key = id + '#' + k, c = this.idx.clips[id];
      if (!c || !this.pinKeys.has(key) || this.pinned.has(key)) { this.pinQueue.splice(i, 1); continue; }
      if (!this.bytes.has(c.bank)) { i++; continue; }
      this.pinQueue.splice(i, 1);
      if (this.inflight.has(key)) continue;
      const t = takeOf(c, k);
      void this.decode(ctx, { id, k, bank: c.bank, off: t.off, len: t.len });
      n++;
    }
    return n;
  }
  /** pinned takes not decoded yet */
  pinsWaiting(): number { return this.pinQueue.length; }
  /** Drop every decoded buffer (a new AudioContext, or memory pressure). */
  flush() {
    this.lru.clear(); this.lruBytes = 0;
    for (const k of this.pinned.keys()) { const i = k.lastIndexOf('#'); this.pinQueue.push({ id: k.slice(0, i), k: +k.slice(i + 1) }); }
    this.pinned.clear();
  }
}

function takeOf(c: Clip, k: number): Take { return k <= 0 || !c.alt || !c.alt[k - 1] ? c : c.alt[k - 1]; }
function pcmBytes(b: AudioBuffer): number { return b.length * b.numberOfChannels * 4; }

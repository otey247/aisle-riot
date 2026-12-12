// The recorded voices (host and store PA): the index (assets/voice/vo-index.json) and the compressed banks.
// A bank is a run of independently encoded MP3 streams, so any clip's byte range decodes on its own: only the
// compressed bytes stay in memory, and clips are decoded one at a time into a small LRU; the names of the match's
// contestants stay decoded (pinned) while the match lasts, inside the same budget. Composition follows the voice
// pipeline's integration spec:
// lines are whole clips or fragments with name / number / place slots spliced in.

export type VoVoice = 'host' | 'pa';
export type Word = [string, number, number];
interface Take { off: number; len: number; start: number; dur: number; words: Word[]; f0?: [number | null, number | null] }
interface Clip extends Take { bank: string; text: string; voice: VoVoice; kind: string; spoken?: string; qa?: string; alt?: Take[] }
interface Part { clip?: string; slot?: string; infl?: string; gap?: number }
interface Line { voice: VoVoice; caption: string; parts: Part[] }
interface PaPattern { re: string; line: string; slots: string[]; you?: string }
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

/** One clip of a planned line: which take, where it sits in the line (seconds from the line start). */
export interface PlanPart { id: string; k: number; bank: string; off: number; len: number; dur: number; at: number; text: string; words: Word[] }
/** A composed line: the caption (exactly what is spoken), the parts, word times relative to the line start. */
export interface Plan { line: string; voice: VoVoice; caption: string; parts: PlanPart[]; dur: number; words: Word[] }

const MARK: Record<string, string> = { ex: '!', st: '.', q: '?' };
const LRU_FLOOR = 4 * 1048576; // room for the lines on their way, however many names are pinned
const st = (a: number, b: number) => 12 * Math.log2(b / a);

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
  private rx = new Map<string, RegExp>();
  /** decoded-audio budget: the pinned names and the LRU together (the LRU keeps at least LRU_FLOOR) */
  budget = 24 * 1048576;
  decodes = 0; decodeMs = 0; failures = 0;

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

  /** Measure the decoder delay on the calibration slice (any bank). Keeps idx.prime if that fails or looks wrong. */
  async calibrate(ctx: BaseAudioContext): Promise<void> {
    const name = [...this.bytes.keys()][0];
    if (!name) return;
    try {
      const c = this.idx.calib, src = this.bytes.get(name)!;
      const buf = await ctx.decodeAudioData(src.slice(c.off, c.off + c.len));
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
    if (slot === 'count') { const n = +value; return Number.isInteger(n) ? this.clipOk(`count.pa.${n}`) : null; }
    if (slot === 'p') return this.clipOk(`ord.host.${String(value).toLowerCase()}`);
    const id = `name.${voice}.${String(value).toLowerCase()}.${infl ?? 'st'}`;
    if (this.clipOk(id)) return id;
    return voice === 'host' ? this.clipOk(`name.host.somebody.${infl ?? 'st'}`) : null;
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
      if (p.slot === 'count') txt = `${txt} shoppers`;
      if (p.slot === 'p') txt = `${txt} place`;
      const m = MARK[p.infl ?? 'st'] ?? '.';
      cap = cap.replace('{' + p.slot + m + '}', () => txt + m);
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
   * Compose a line: pick the takes (fixed clips rotate, never the same take twice running; name slots take the take
   * whose pitch at its joins best matches the neighbouring parts), lay the parts out with the index's gaps and build
   * the caption and word times. null: the line can't be voiced (unknown line, unresolvable slot, bank not loaded;
   * the banks in `loading` count as loaded: their clips decode once their bytes are in).
   */
  compose(lineId: string, slots: Slots = {}, loading?: ReadonlySet<string>): Plan | null {
    const lid = this.lineFor(lineId, slots);
    const line = lid ? this.idx.lines[lid] : null;
    if (!lid || !line) return null;
    const ids: string[] = [];
    for (const p of line.parts) {
      const id = p.clip ?? (p.slot ? this.slotClip(line.voice, p.slot, p.infl, slots[p.slot]) : null);
      const c = id ? this.idx.clips[id] : null;
      if (!id || !c || !(this.bytes.has(c.bank) || loading?.has(c.bank))) return null;
      ids.push(id);
    }
    // fixed clips first (rotation), then the slot fillers against their chosen neighbours
    const ks: number[] = new Array(ids.length).fill(-1);
    line.parts.forEach((p, i) => { if (!p.slot || !ids[i].startsWith('name.')) ks[i] = this.rotate(ids[i]); });
    line.parts.forEach((p, i) => { if (ks[i] < 0) ks[i] = this.byPitch(ids, ks, i); });
    let at = 0, cap = line.caption;
    const parts: PlanPart[] = [], words: Word[] = [];
    line.parts.forEach((p, i) => {
      const c = this.idx.clips[ids[i]], t = takeOf(c, ks[i]);
      parts.push({ id: ids[i], k: ks[i], bank: c.bank, off: t.off, len: t.len, dur: t.dur, at, text: c.text, words: t.words });
      for (const [w, a, b] of t.words) words.push([w, +(at + a).toFixed(3), +(at + b).toFixed(3)]);
      if (p.slot) cap = cap.replace('{' + p.slot + (MARK[p.infl ?? 'st'] ?? '.') + '}', () => c.text);
      at += t.dur + (i < line.parts.length - 1 ? (p.gap ?? 0) : 0);
    });
    return { line: lid, voice: line.voice, caption: cap, parts, dur: at, words };
  }

  private takes(id: string): number { const c = this.idx.clips[id]; return c ? 1 + (c.alt?.length ?? 0) : 0; }
  private rotate(id: string): number {
    const n = this.takes(id);
    let k = (Math.random() * n) | 0;
    if (n > 1 && k === this.last.get(id)) k = (k + 1) % n;
    this.last.set(id, k);
    return k;
  }
  /** Name slot: the take with the smallest summed |F0 step| into it and out of it (per-take start/end pitch from the
   *  index). A tie within 1 semitone of the best goes to a take other than last time's. No pitch data: rotation. */
  private byPitch(ids: string[], ks: number[], i: number): number {
    const id = ids[i], c = this.idx.clips[id], n = this.takes(id);
    if (n <= 1) { this.last.set(id, 0); return 0; }
    const f0 = (cid: string, k: number) => takeOf(this.idx.clips[cid], k).f0;
    const leftTail = i > 0 ? (ks[i - 1] >= 0 ? f0(ids[i - 1], ks[i - 1])?.[1] : meanF0(this.idx.clips[ids[i - 1]], 1)) : null;
    const rightHead = i < ids.length - 1 ? (ks[i + 1] >= 0 ? f0(ids[i + 1], ks[i + 1])?.[0] : meanF0(this.idx.clips[ids[i + 1]], 0)) : null;
    const cost: number[] = [];
    let known = false;
    for (let k = 0; k < n; k++) {
      const f = takeOf(c, k).f0;
      let s = 0;
      if (leftTail) { if (f?.[0]) { s += Math.abs(st(leftTail, f[0])); known = true; } else s += 3; }
      if (rightHead) { if (f?.[1]) { s += Math.abs(st(f[1], rightHead)); known = true; } else s += 3; }
      cost.push(s);
    }
    if (!known) return this.rotate(id);
    const order = cost.map((v, k) => [v, k]).sort((a, b) => a[0] - b[0]);
    let k = order[0][1];
    if (k === this.last.get(id) && order.length > 1 && order[1][0] - order[0][0] < 1) k = order[1][1];
    this.last.set(id, k);
    return k;
  }

  // ---------- PA ----------
  /** The sim's PA text -> {line, slots}: the exact table first, then the patterns ("You" picks the .you line). */
  matchPa(text: string): { line: string; slots: Slots } | null {
    const pa = this.idx.pa;
    const ex = pa.exact[text];
    if (ex) return { line: ex, slots: {} };
    for (const p of pa.patterns) {
      let r = this.rx.get(p.re);
      if (!r) { try { r = new RegExp(p.re); } catch { continue; } this.rx.set(p.re, r); }
      const m = r.exec(text);
      if (!m) continue;
      const g: Slots = { ...(m.groups ?? {}) };
      if (typeof g.names === 'string') g.count = g.names.split(' and ').length;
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
    const pr = ctx.decodeAudioData(src.slice(p.off, p.off + p.len)).then(buf => {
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
  /** Keep every take of these clips decoded (the match's contestant names); unpins the previous set. */
  pin(ctx: BaseAudioContext, ids: string[]) {
    const keys = new Set<string>();
    for (const id of ids) { const n = this.takes(id); for (let k = 0; k < n; k++) keys.add(id + '#' + k); }
    for (const [k, b] of this.pinned) if (!keys.has(k)) { this.pinned.delete(k); this.lru.set(k, b); this.lruBytes += pcmBytes(b); }
    this.pinKeys = keys;
    for (const key of keys) {
      const l = this.lru.get(key);
      if (l) { this.lru.delete(key); this.lruBytes -= pcmBytes(l); this.pinned.set(key, l); }
    }
    this.trim();
    for (const key of keys) {
      if (this.pinned.has(key)) continue;
      const [id, k] = [key.slice(0, key.lastIndexOf('#')), +key.slice(key.lastIndexOf('#') + 1)];
      const c = this.idx.clips[id];
      if (!c || !this.bytes.has(c.bank)) continue;
      const t = takeOf(c, k);
      void this.decode(ctx, { id, k, bank: c.bank, off: t.off, len: t.len });
    }
  }
  /** Drop every decoded buffer (a new AudioContext, or memory pressure). */
  flush() { this.lru.clear(); this.lruBytes = 0; this.pinned.clear(); }
}

function takeOf(c: Clip, k: number): Take { return k <= 0 || !c.alt || !c.alt[k - 1] ? c : c.alt[k - 1]; }
function meanF0(c: Clip | undefined, side: 0 | 1): number | null {
  if (!c) return null;
  const v: number[] = [];
  for (const t of [c, ...(c.alt ?? [])]) { const f = t.f0?.[side]; if (f) v.push(f); }
  return v.length ? Math.exp(v.reduce((s, x) => s + Math.log(x), 0) / v.length) : null;
}
function pcmBytes(b: AudioBuffer): number { return b.length * b.numberOfChannels * 4; }

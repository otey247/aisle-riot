// Writing a message in as few bits as it is worth, and reading it back. Every bit is coded with the odds of it so far: a
// field that hardly ever changes costs next to nothing to say so. Both ends learn the same odds from the same messages, so
// messages have to be read in the order they were written, all of them, which is what a WebSocket promises.
//
// What a message holds is written down once, as a function that takes a `Bits`. Given a Writer it writes the values it is
// handed; given a Reader it ignores them and hands back what was sent. So the two ends cannot disagree about the format.

/** How many numbers of odds one signed number needs (num), and one small whole number of n bits (pick). */
export const NUM = 96, pickSize = (bits: number) => 1 << bits;
const EVEN = 1 << 15, FAST = 4, SLOW = 7;

/** What the two ends have learnt from the messages so far. */
export class Memory {
  /** the odds of a 0, of 65536: one opinion that follows quickly and one that takes the long view */
  readonly fast: Uint16Array; readonly slow: Uint16Array;
  /** words that have been sent before go by number */
  readonly words: string[] = [];
  readonly known = new Map<string, number>();
  constructor(readonly size: number) { this.fast = new Uint16Array(size); this.slow = new Uint16Array(size); this.forget(); }
  /** start again, so that somebody who has just arrived can read along */
  forget() { this.fast.fill(EVEN); this.slow.fill(EVEN); this.words.length = 0; this.known.clear(); }
  learn(word: string) { if (this.words.length < MAX_WORDS) { this.known.set(word, this.words.length); this.words.push(word); } }
}
const MAX_WORDS = 1023;

export interface Bits {
  readonly writing: boolean;
  readonly mem: Memory;
  /** one yes or no, with its own odds */
  bit(ctx: number, v: boolean): boolean;
  /** `n` bits that are as likely one way as the other, at most 16 */
  raw(n: number, v: number): number;
}

const TOP = 2 ** 24, ALL = 2 ** 32;
/** the most noughts left off the end of a message, and so the furthest past the end of one that anybody reads */
const SPARED = 8;

export class Writer implements Bits {
  readonly writing = true;
  private buf = new Uint8Array(512);
  private len = 0; private low = 0; private range = ALL - 1; private held = 0; private run = 0; private first = true;
  constructor(readonly mem: Memory) {}

  bit(ctx: number, v: boolean): boolean {
    const f = this.mem.fast, s = this.mem.slow, a = f[ctx], b = s[ctx], split = (this.range >>> 13) * ((a + b) >>> 4);
    if (v) { this.low += split; this.range -= split; f[ctx] = a - (a >>> FAST); s[ctx] = b - (b >>> SLOW); }
    else { this.range = split; f[ctx] = a + ((65535 - a) >>> FAST); s[ctx] = b + ((65535 - b) >>> SLOW); }
    while (this.range < TOP) { this.range = (this.range * 256) >>> 0; this.shift(); }
    return v;
  }
  raw(n: number, v: number): number {
    if (!(v >= 0 && v < 2 ** n)) throw new Error(`${v} does not go into ${n} bits`);
    this.range = this.range >>> n; this.low += v * this.range;
    while (this.range < TOP) { this.range = (this.range * 256) >>> 0; this.shift(); }
    return v;
  }
  private shift() {
    if (this.low < 0xff000000 || this.low >= ALL) {
      const carry = this.low >= ALL ? 1 : 0;
      if (!this.first) this.put(this.held + carry);
      this.first = false;
      for (; this.run; this.run--) this.put(255 + carry);
      this.held = Math.floor(this.low / TOP) & 255;
    } else this.run++;
    this.low = (this.low % TOP) * 256;
  }
  private put(b: number) {
    if (this.len === this.buf.length) { const old = this.buf; this.buf = new Uint8Array(old.length * 2); this.buf.set(old); }
    this.buf[this.len++] = b & 255;
  }
  /** the message; the writer is ready for the next one */
  done(): Uint8Array {
    // any number inside what is left will do: the one that ends in the most noughts, which need not be sent
    const top = this.low + this.range - 1;
    for (let k = 32; k >= 0; k--) { const v = Math.floor(top / 2 ** k) * 2 ** k; if (v >= this.low) { this.low = v; break; } }
    for (let i = 0; i < 5; i++) this.shift();
    for (let k = 0; k < SPARED && this.len && !this.buf[this.len - 1]; k++) this.len--;
    const out = this.buf.slice(0, this.len);
    this.len = 0; this.low = 0; this.range = ALL - 1; this.held = 0; this.run = 0; this.first = true;
    return out;
  }
}

/** A message that is cut short, or was never one of ours. */
export class BadMessage extends Error {}

export class Reader implements Bits {
  readonly writing = false;
  private code = 0; private range = ALL - 1; private at = 0;
  private buf: Uint8Array = new Uint8Array(0);
  constructor(readonly mem: Memory) {}

  open(buf: Uint8Array): this {
    this.buf = buf; this.at = 0; this.range = ALL - 1; this.code = 0;
    for (let i = 0; i < 4; i++) this.code = this.code * 256 + this.next();
    return this;
  }
  private next(): number {
    // (noughts at the end are not sent, so what is read past it is those. Any further, and it is not one of ours)
    if (this.at >= this.buf.length + SPARED) throw new BadMessage('message cut short');
    return this.buf[this.at++] ?? 0;
  }
  bit(ctx: number, _?: boolean): boolean {
    const f = this.mem.fast, s = this.mem.slow, a = f[ctx], b = s[ctx], split = (this.range >>> 13) * ((a + b) >>> 4), v = this.code >= split;
    if (v) { this.code -= split; this.range -= split; f[ctx] = a - (a >>> FAST); s[ctx] = b - (b >>> SLOW); }
    else { this.range = split; f[ctx] = a + ((65535 - a) >>> FAST); s[ctx] = b + ((65535 - b) >>> SLOW); }
    while (this.range < TOP) { this.range = (this.range * 256) >>> 0; this.code = (this.code * 256 + this.next()) % ALL; }
    return v;
  }
  raw(n: number, _?: number): number {
    this.range = this.range >>> n;
    const v = Math.min((1 << n) - 1, Math.floor(this.code / this.range));
    this.code -= v * this.range;
    while (this.range < TOP) { this.range = (this.range * 256) >>> 0; this.code = (this.code * 256 + this.next()) % ALL; }
    return v;
  }
}

// ---------- what bits are put together into ----------
/** A whole number, either sign, up to 2^30: the nearer to nought the shorter. Takes NUM contexts. */
export const num = (b: Bits, ctx: number, v: number): number => (b.bit(ctx, v !== 0) ? some(b, ctx + 1, v) : 0);
/** The same, when it is known not to be nought. Takes NUM - 1 contexts. */
export function some(b: Bits, ctx: number, v: number): number {
  const less = b.bit(ctx, v < 0);
  return less ? -size(b, ctx + 1, -v) : size(b, ctx + 1, v);
}
/** From 1 to 2^30: how many bits it has, then the bits. Takes NUM - 2 contexts. */
function size(b: Bits, ctx: number, v: number): number {
  const bits = b.writing ? 32 - Math.clz32(v) : 31;
  let n = 1;
  while (n < 31 && b.bit(ctx + n - 1, bits > n)) n++;
  let out = 1, left = n - 1;
  // the first two bits below the top one are not quite as likely one way as the other
  if (left > 0) { left--; out = out * 2 + +b.bit(ctx + 31 + n, ((v >>> left) & 1) === 1); }
  if (left > 0) { left--; out = out * 2 + +b.bit(ctx + 62 + n, ((v >>> left) & 1) === 1); }
  while (left > 0) { const k = Math.min(16, left); left -= k; out = out * 2 ** k + b.raw(k, (v >>> left) & ((1 << k) - 1)); }
  return out;
}
/** One of 2^bits things. Takes pickSize(bits) contexts. */
export function pick(b: Bits, ctx: number, bits: number, v: number): number {
  if (b.writing && !(v >= 0 && v < 2 ** bits)) throw new Error(`${v} does not go into ${bits} bits`);
  let at = 1;
  for (let k = bits - 1; k >= 0; k--) at = at * 2 + +b.bit(ctx + at, ((v >>> k) & 1) === 1);
  return at - (1 << bits);
}

/** Text. A word that has been said before goes by its number. Takes TEXT contexts. */
export const TEXT = 1 + 256 + NUM * 2;
export function text(b: Bits, ctx: number, v: string): string {
  const m = b.mem, had = b.writing ? m.known.get(v) ?? -1 : -1;
  if (b.bit(ctx, had >= 0)) {
    // (the words said lately are said again soonest)
    const i = m.words.length - num(b, ctx + 257, m.words.length - had);
    if (!(i >= 0 && i < m.words.length)) throw new BadMessage('a word nobody has said');
    return m.words[i];
  }
  const bytes = b.writing ? new TextEncoder().encode(v) : EMPTY, n = num(b, ctx + 257 + NUM, bytes.length);
  if (n < 0 || n > 4096) throw new BadMessage('text too long');
  const got = new Uint8Array(n);
  for (let i = 0; i < n; i++) got[i] = pick(b, ctx + 1, 8, bytes[i]);
  const s = b.writing ? v : new TextDecoder().decode(got);
  m.learn(s);
  return s;
}
const EMPTY = new Uint8Array(0);

/** Anything made of lists, records, words and numbers, exactly. For what hardly ever changes. Takes PLAIN contexts. */
export type Plain = null | boolean | number | string | Plain[] | { [k: string]: Plain };
export const PLAIN = 8 + NUM * 2 + TEXT;
export function plain(b: Bits, ctx: number, v: Plain, deep = 0): Plain {
  if (deep > 8) throw new BadMessage('too deep');
  const kind = pick(b, ctx, 3, v === null ? 0 : v === false ? 1 : v === true ? 2 : typeof v === 'number' ? (Number.isInteger(v) && Math.abs(v) < 2 ** 30 ? 3 : 4) : typeof v === 'string' ? 5 : Array.isArray(v) ? 6 : 7);
  const int = ctx + 8, count = int + NUM, word = count + NUM;
  switch (kind) {
    case 0: return null;
    case 1: return false;
    case 2: return true;
    case 3: return num(b, int, v as number);
    case 4: { const d = new DataView(new ArrayBuffer(8)); if (b.writing) d.setFloat64(0, v as number); for (let i = 0; i < 8; i += 2) d.setUint16(i, b.raw(16, d.getUint16(i))); return d.getFloat64(0); }
    case 5: return text(b, word, v as string);
    case 6: { const from = v as Plain[], n = num(b, count, b.writing ? from.length : 0), out: Plain[] = []; for (let i = 0; i < n; i++) out.push(plain(b, ctx, b.writing ? from[i] : null, deep + 1)); return out; }
    default: {
      // (a field that is not there and one that is undefined are the same thing)
      const from = v as { [k: string]: Plain }, keys = b.writing ? Object.keys(from).filter(k => from[k] !== undefined) : [], n = num(b, count, keys.length), out: { [k: string]: Plain } = {};
      for (let i = 0; i < n; i++) { const k = text(b, word, keys[i]); out[k] = plain(b, ctx, b.writing ? from[k] : null, deep + 1); }
      return out;
    }
  }
}
export function same(a: Plain | undefined, b: Plain | undefined): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a)) { if (!Array.isArray(b) || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false; return true; }
  if (Array.isArray(b)) return false;
  let n = 0;
  for (const k in a) { if (a[k] === undefined) continue; n++; if (!same(a[k], b[k])) return false; }
  for (const k in b) if (b[k] !== undefined) n--;
  return n === 0;
}

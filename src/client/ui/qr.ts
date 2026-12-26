// A square code for a phone's camera to read (a QR code, ISO/IEC 18004): bytes only, up to a couple of hundred of them,
// with a tenth or so of the picture to spare for a bad angle (error correction level M). It is made here rather than
// asked for from somebody's website, because what is in it is the way into a private room.

/** level M, by version: how many bytes of correction each block has, and how many blocks there are */
const EC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26], BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
/** where the small squares go, by version */
const ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
/** the bytes in a version, words and correction together */
const total = (v: number) => { let n = (16 * v + 128) * v + 64; if (v >= 2) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v >= 7) n -= 36; } return n >> 3; };
const room = (v: number) => total(v) - EC[v] * BLOCKS[v];

// arithmetic in the field the correction is worked out in
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = (x << 1) ^ (x & 128 ? 0x11d : 0); }
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function correction(data: number[], n: number): number[] {
  let g = [1];
  for (let i = 0; i < n; i++) { const h = g.concat(0); for (let k = 0; k < g.length; k++) h[k + 1] ^= mul(g[k], EXP[i]); g = h; }
  const r: number[] = new Array(n).fill(0);
  for (const d of data) { const f = d ^ r.shift()!; r.push(0); for (let k = 0; k < n; k++) r[k] ^= mul(g[k + 1], f); }
  return r;
}

const MASK: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0, (_x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Rows of dark (true) and light, or null when it is too long to fit. */
export function qr(text: string): boolean[][] | null {
  const bytes = [...new TextEncoder().encode(text)];
  let v = 1; while (v <= 10 && bytes.length + (v < 10 ? 2 : 3) > room(v)) v++;
  if (v > 10) return null;

  // ---------- the words ----------
  const bits: number[] = [], put = (n: number, w: number) => { for (let i = w - 1; i >= 0; i--) bits.push((n >> i) & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16); for (const b of bytes) put(b, 8);
  const cap = room(v) * 8;
  put(0, Math.min(4, cap - bits.length)); while (bits.length % 8) bits.push(0);
  for (let p = 0xec; bits.length < cap; p ^= 0xec ^ 0x11) put(p, 8);
  const data: number[] = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  // in blocks (the last few a byte longer), and then a byte from each in turn
  const nb = BLOCKS[v], short = Math.floor(data.length / nb), long = data.length % nb, blocks: number[][] = []; let at = 0;
  for (let i = 0; i < nb; i++) { const n = short + (i >= nb - long ? 1 : 0); blocks.push(data.slice(at, at += n)); }
  const fix = blocks.map(b => correction(b, EC[v])), out: number[] = [];
  for (let i = 0; i <= short; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < EC[v]; i++) for (const f of fix) out.push(f[i]);

  // ---------- the picture ----------
  const n = v * 4 + 17, m = Array.from({ length: n }, () => new Array<boolean>(n).fill(false)), kept = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const set = (x: number, y: number, d: boolean) => { if (x < 0 || y < 0 || x >= n || y >= n) return; m[y][x] = d; kept[y][x] = true; };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
  const A = ALIGN[v], last = A[A.length - 1];
  for (const cx of A) for (const cy of A) if (!((cx === 6 && cy === 6) || (cx === 6 && cy === last) || (cx === last && cy === 6))) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  const format = (mask: number) => {
    let r = mask; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >> 9) * 0x537); // (level M is 00)
    const f = ((mask << 10) | r) ^ 0x5412, bit = (i: number) => ((f >> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
    set(8, n - 8, true);
  };
  format(0);
  if (v >= 7) { let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >> 11) * 0x1f25); const f = (v << 12) | r; for (let i = 0; i < 18; i++) { const d = ((f >> i) & 1) === 1, a = n - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, d); set(b, a, d); } }
  // up and down in pairs of columns from the right
  let k = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < n; i++) for (const x of [right, right - 1]) { const y = ((right + 1) & 2) === 0 ? n - 1 - i : i; if (!kept[y][x] && k < out.length * 8) { m[y][x] = ((out[k >> 3] >> (7 - (k & 7))) & 1) === 1; k++; } }
  }
  // whichever of the eight patterns over it leaves the fewest things that could be taken for something else
  let best = m, least = Infinity;
  for (let i = 0; i < 8; i++) {
    format(i);
    const t = m.map((r, y) => r.map((d, x) => (kept[y][x] ? d : d !== MASK[i](x, y)))), p = penalty(t);
    if (p < least) { least = p; best = t; }
  }
  return best;
}

function penalty(m: boolean[][]): number {
  const n = m.length; let p = 0, dark = 0;
  const line = (at: (i: number) => boolean) => {
    let run = 0, was = !at(0), row = '';
    for (let i = 0; i < n; i++) { const d = at(i); row += d ? '1' : '0'; if (d === was) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else { was = d; run = 1; } }
    for (const f of ['10111010000', '00001011101']) for (let i = row.indexOf(f); i >= 0; i = row.indexOf(f, i + 1)) p += 40;
  };
  for (let i = 0; i < n; i++) { line(x => m[i][x]); line(y => m[y][i]); }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { if (m[y][x]) dark++; if (x && y && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x] && m[y][x] === m[y - 1][x - 1]) p += 3; }
  return p + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

/** The outline of its dark squares, as an SVG path one unit to a square, and how many squares wide it is. */
export function qrPath(text: string): { d: string; n: number } | null {
  const m = qr(text); if (!m) return null;
  let d = '';
  m.forEach((r, y) => { for (let x = 0; x < r.length; x++) if (r[x]) { let w = 1; while (r[x + w]) w++; d += `M${x} ${y}h${w}v1h-${w}z`; x += w; } });
  return { d, n: m.length };
}

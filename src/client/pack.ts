// Plain things, written down as text and read back as they were: what refers to the same thing twice still does, and
// numbers that JSON has no word for come back as themselves. It is what a match that is put away (sim/keep.ts) is kept as
// in a browser, where storage takes text only. (The servers have the same from their platforms: src/server/shelf.ts)
const typed = (b: Uint8Array): string => {
  // (the walls of the store: nearly all of it nothing, in long runs)
  let s = '';
  for (let i = 0; i < b.length;) { let n = 1; while (i + n < b.length && b[i + n] === b[i]) n++; s += (s ? ' ' : '') + (n > 1 ? n + 'x' : '') + b[i]; i += n; }
  return b.length + ':' + s;
};
const untyped = (s: string): Uint8Array => {
  const [n, runs] = s.split(':'), b = new Uint8Array(+n); let i = 0;
  if (runs) for (const r of runs.split(' ')) { const [a, v] = r.includes('x') ? r.split('x') : ['1', r]; b.fill(+v, i, i += +a); }
  return b;
};

export function pack(v: unknown): string {
  const seen = new Map<object, number>(), twice = new Set<object>();
  const walk = (o: unknown): void => {
    if (typeof o !== 'object' || o === null || o instanceof Uint8Array) return;
    if (seen.has(o)) { twice.add(o); return; }
    seen.set(o, -1);
    const p = Object.getPrototypeOf(o);
    if (Array.isArray(o)) { for (const x of o) walk(x); return; }
    if (p !== Object.prototype && p !== null) throw new Error(`cannot be written down: ${(o as object).constructor?.name}`);
    for (const k in o) walk((o as Record<string, unknown>)[k]);
  };
  walk(v);
  let ids = 0;
  const put = (o: unknown): unknown => {
    if (typeof o === 'number') return Number.isFinite(o) && !Object.is(o, -0) ? o : { $: String(Object.is(o, -0) ? '-0' : o) };
    if (o === undefined) return { $: 'undefined' };
    if (typeof o === 'function' || typeof o === 'symbol' || typeof o === 'bigint') throw new Error(`cannot be written down: ${typeof o}`);
    if (typeof o !== 'object' || o === null) return o;
    if (o instanceof Uint8Array) return { $: 'bytes', v: typed(o) };
    let id = -1;
    if (twice.has(o)) { id = seen.get(o)!; if (id >= 0) return { $: 'same', v: id }; id = ids++; seen.set(o, id); }
    let r: unknown;
    if (Array.isArray(o)) r = o.map(put); else { const c: Record<string, unknown> = {}; for (const k in o) c[k] = put((o as Record<string, unknown>)[k]); r = c; }
    return id < 0 ? r : { $: 'shared', n: id, v: r };
  };
  return JSON.stringify(put(v));
}

export function unpack(s: string): unknown {
  const had: unknown[] = [];
  const take = (o: any, into?: (x: unknown) => void): unknown => {
    if (typeof o !== 'object' || o === null) return o;
    if (Array.isArray(o)) { const a: unknown[] = []; into?.(a); for (const x of o) a.push(take(x)); return a; }
    switch (o.$) {
      case undefined: { const r: Record<string, unknown> = {}; into?.(r); for (const k in o) r[k] = take(o[k]); return r; }
      case 'same': return had[o.v];
      // (known by its number before what is in it is read: it may well be in there itself)
      case 'shared': return take(o.v, x => { had[o.n] = x; });
      case 'bytes': return untyped(o.v);
      case 'undefined': return undefined;
      default: return Number(o.$);
    }
  };
  return take(JSON.parse(s));
}

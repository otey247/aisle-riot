// Who made what. The software and typefaces bundled into the page are listed here; third-party files under
// assets/ are listed in assets/credits.json, which tools/build.mjs checks and embeds in the page. The Credits
// sheet (title screen footer, and the CREDITS tab in Settings) shows both.
declare const DEV: boolean;

export interface Credit {
  title: string;
  author: string;
  /** SPDX id where there is one: CC0-1.0, CC-BY-4.0, MIT, Apache-2.0, OFL-1.1 */
  license: string;
  source_url?: string;
  /** the asset path this entry covers, or a folder ending in / */
  file?: string;
  /** what it is, for the bundled entries */
  note?: string;
}

export const BUNDLED: readonly Credit[] = [
  { title: 'three.js', note: '3D engine', author: 'three.js authors', license: 'MIT', source_url: 'https://threejs.org/' },
  { title: 'Anton', note: 'Typeface', author: 'The Anton Project Authors', license: 'OFL-1.1', source_url: 'https://github.com/googlefonts/AntonFont' },
  { title: 'Barlow Condensed', note: 'Typeface', author: 'The Barlow Project Authors', license: 'OFL-1.1', source_url: 'https://github.com/jpt/barlow' },
  { title: 'Inter Tight', note: 'Typeface', author: 'The Inter Project Authors', license: 'OFL-1.1', source_url: 'https://github.com/rsms/inter-tight' },
];

let cached: Credit[] | null = null;
/** assets/credits.json as embedded in the page. Entries without a title, author and license are left out. */
export function assetCredits(): readonly Credit[] {
  if (cached) return cached;
  let raw: unknown = [];
  try { raw = JSON.parse(document.getElementById('ar-credits')?.textContent || '[]'); } catch { raw = []; }
  const out: Credit[] = [];
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  if (Array.isArray(raw)) for (const c of raw as Record<string, unknown>[]) {
    const title = c && str(c.title), author = c && str(c.author), license = c && str(c.license);
    if (title && author && license) out.push({ title, author, license, source_url: str(c.source_url), file: str(c.file) });
    else if (typeof DEV !== 'undefined' && DEV) console.warn('[credits] entry without title, author and license left out', c);
  }
  return (cached = out);
}

export interface CreditGroup { label: string; items: Credit[] }
/** Asset credits by top-level folder (AUDIO, MODELS, TEXTURES...), one row per work: entries that differ only
 *  in `file` (a texture set's maps, a model and its textures) merge. Sorted by folder, then title. */
export function groupCredits(list: readonly Credit[]): CreditGroup[] {
  const groups = new Map<string, Map<string, Credit>>();
  for (const c of list) {
    const slash = c.file ? c.file.indexOf('/') : -1;
    const label = slash > 0 ? c.file!.slice(0, slash).replace(/[-_]+/g, ' ').toUpperCase() : 'OTHER';
    const key = [c.title, c.author, c.license, c.source_url ?? ''].join('\u0000').toLowerCase();
    let g = groups.get(label);
    if (!g) groups.set(label, (g = new Map()));
    if (!g.has(key)) g.set(key, c);
  }
  const order = (a: string, b: string) => (a === b ? 0 : a === 'OTHER' ? 1 : b === 'OTHER' ? -1 : a < b ? -1 : 1);
  return [...groups.keys()].sort(order).map(label => ({
    label, items: [...groups.get(label)!.values()].sort((a, b) => a.title.localeCompare(b.title)),
  }));
}

/** The link if it is http(s), else null: credits are data, so nothing else is ever opened from them. */
export function safeUrl(u?: string): string | null {
  if (!u) return null;
  try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null; } catch { return null; }
}
/** 'ambientcg.com/view?id=Wood049' style short form for display: no scheme, no www, at most 52 characters */
export function shortUrl(u: string): string {
  try {
    const x = new URL(u), s = x.host.replace(/^www\./, '') + x.pathname.replace(/\/$/, '') + x.search;
    return s.length > 52 ? s.slice(0, 51) + '…' : s;
  } catch { return u; }
}

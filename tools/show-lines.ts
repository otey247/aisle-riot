// Host copy check: counts the lines and flags any that will not fit the caption strip.
import { __LINES, Commentary } from '../src/client/commentary';
import { SPONSORS } from '../src/client/sponsors';
import { CAST, castLine } from '../src/client/cast';
import { CONTESTANTS } from '../src/sim/defs';
const fill = (s: string) => s.replace(/\{a\}/g, 'Odette').replace(/\{b\}/g, 'Odette').replace(/\{n\}/g, '16').replace(/\{m\}/g, '18.6').replace(/\{p\}/g, 'thirteenth').replace(/\{d\}/g, 'Checkouts');
let n = 0, long = 0; const seen = new Set<string>();
for (const k in __LINES) for (const l of __LINES[k]) { n++; const f = fill(l); if (f.length > 92) { long++; console.log('LONG', f.length, k, f); } if (seen.has(l)) console.log('DUP', k, l); seen.add(l); }
for (const s of SPONSORS) for (const l of s.read) { n++; if (l.length > 92) { long++; console.log('LONG', l.length, s.id, l); } }
CONTESTANTS.forEach((c, i) => { const l = castLine(c.name, i); if (l.length > 92) { long++; console.log('LONG', l.length, 'cast', l); } });
console.log('lines', n, 'reported', Commentary.lineCount, 'cast', CAST.length, 'too long', long);
for (const k in __LINES) if (__LINES[k].length < 3) console.log('THIN', k, __LINES[k].length);

// Does a player's browser get told everything the game's screen reads?
//   npm run fields
// A copy of the source, with every field of a match that is not in the table of messages (src/net/table.ts) taken out of
// the simulation's types, still has to compile: everything in src/client, and whatever of the simulation the client calls.
// A field somebody starts to read and nobody sends is an error here, with the place it is read.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';

const root = path.resolve(import.meta.dirname, '..'), out = path.join(root, 'out/net-fields'), rel = f => path.relative(out, f).split(path.sep).join('/');
fs.rmSync(out, { recursive: true, force: true }); fs.cpSync(path.join(root, 'src'), path.join(out, 'src'), { recursive: true });
fs.copyFileSync(path.join(root, 'tsconfig.json'), path.join(out, 'tsconfig.json'));

// ---------- what is sent ----------
esbuild.buildSync({ stdin: { contents: "export * from './src/net/table'; export { PARTS, OWN_PARTS } from './src/net/sheet';", resolveDir: root }, bundle: true, platform: 'node', format: 'cjs', outfile: path.join(out, 'told.cjs'), logLevel: 'error' });
const told = createRequire(import.meta.url)(path.join(out, 'told.cjs')), fields = {};
const add = (type, ...names) => { for (const n of names) (fields[type] ??= new Set()).add(n); };
// where a field of a field has a type of its own
const INNER = { 'Shopper.act': 'Act', 'Shopper.gadget': 'Gadget', 'Shopper.cmd': 'Cmd', 'Shopper.stat': 'Shopper.stat', 'Shopper.preview': 'Shopper.preview', 'ModeState.tut': 'ModeState.tut', 'Drop.g': 'Gadget' };
for (const t of Object.values(told)) if (t?.cols) for (const { path: [a, b] } of t.cols) { add(t.name, a); if (b !== undefined && INNER[`${t.name}.${a}`]) add(INNER[`${t.name}.${a}`], b); }
// told whole, or made by the mirror's own match out of what it is told (Sheet, show, World)
const names = new Set([...told.PARTS, ...told.OWN_PARTS].map(p => p.name)), whole = (part, type, ...f) => { if (!names.delete(part)) throw new Error(`${part} is no longer sent`); add(type, ...f); };
whole('winners', 'ModeState', 'winners'); whole('restocks', 'ModeState', 'restocks'); whole('closures', 'ModeState', 'closures'); whole('cause', 'Shopper', 'cause'); whole('flown', 'Shopper', 'flown');
whole('focus', 'Shopper', 'focus'); add('Focus', 'kind', 'id'); whole('verb', 'Shopper', 'verb'); add('Verb', 'tap', 'hold', 'dur', 'alt', 'label', 'name', 'blocked'); whole('press', 'Shopper', 'pressFocus'); whole('reason', 'Shopper.preview', 'reason');
whole('jump', 'Segment', 'jump'); add('BigJump', 'dir', 'piece', 'best', 'bx', 'by', 'mine', 'grid'); whole('bags', 'BigJump', 'bags'); add('BopBag', 'x', 'y', 't', 'ux', 'uy', 'n');
if (names.size) throw new Error(`tools/net-fields.mjs does not know what is in ${[...names]}`);
add('Shopper', 'id', 'name', 'tote', 'preview', 'stat', 'act', 'gadget', 'cmd'); add('Cart', 'id', 'items'); add('Ride', 'id'); add('Stand', 'id', 'x', 'y', 'dept'); add('ModeState', 'seg', 'tut'); add('Segment', 'tokens');
add('Proj', 'dead'); add('Hazard', 'dead'); add('Item', 'id', 'loc', 'ref'); add('Piece', 'items', 'x0', 'y0', 'x1', 'y1', 'top', 'dept', 'ox', 'oy', 'slope'); add('Drop', 'g'); add('Cmd', 'actions', 'mx', 'my', 'throttle', 'steer', 'aimYaw', 'aimX', 'aimY', 'buildX', 'buildY', 'interact', 'brace', 'dodge', 'release', 'dismantle', 'taunt', 'target');
// (a command is also what the controls fill in: only what is read back off a contestant matters, and that is checked in the browser)

// ---------- the copy, without the rest ----------
const HOME = { ModeState: 'modes.ts' }, gone = {};
/** the members of a type, comments apart */
function split(body) {
  const m = []; let deep = 0, cur = '';
  for (const ch of body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')) { if ('{[(<'.includes(ch)) deep++; if ('}])>'.includes(ch)) deep--; if (ch === ';' && !deep) { m.push(cur.trim()); cur = ''; } else cur += ch; }
  if (cur.trim()) m.push(cur.trim());
  return m.filter(Boolean);
}
const end = (s, a) => { let deep = 0; for (let i = a; ; i++) { if (s[i] === '{') deep++; if (s[i] === '}' && !--deep) return i; if (i > s.length) throw new Error('no end'); } };
const nameOf = m => m.match(/^(?:readonly )?(\w+)/)?.[1] ?? m;
const sim = f => path.join(out, 'src/sim', f), text = Object.fromEntries(fs.readdirSync(path.join(out, 'src/sim')).map(f => [f, fs.readFileSync(sim(f), 'utf8')]));
for (const type of Object.keys(fields)) {
  if (type === 'World') continue; // (its fields are lists of the rest, and its methods are followed below)
  const [name, inner] = type.split('.'), at = new RegExp(`export interface ${name}\\b[^{]*\\{`), file = HOME[name] ?? Object.keys(text).find(f => at.test(text[f]));
  if (!file) throw new Error(`no type ${name}`);
  let s = text[file], a = s.search(at); a = s.indexOf('{', a);
  if (inner) { const m = s.slice(a, end(s, a)).match(new RegExp(`[;{\\n]\\s*${inner}\\??: \\{`)); if (!m) throw new Error(`no ${type}`); a += m.index + m[0].length - 1; }
  const b = end(s, a), all = split(s.slice(a + 1, b)), has = new Set(all.map(nameOf));
  for (const f of fields[type]) if (!has.has(f)) throw new Error(`${type}.${f} is sent and does not exist`);
  gone[type] = all.map(nameOf).filter(n => !fields[type].has(n));
  text[file] = s.slice(0, a) + '{ ' + all.filter(m => fields[type].has(nameOf(m))).join('; ') + '\n'.repeat(s.slice(a, b).split('\n').length - 1) + ' }' + s.slice(b + 1);
}
for (const [f, s] of Object.entries(text)) fs.writeFileSync(sim(f), s);

// ---------- which of the simulation the client runs ----------
// (session.ts plays a match of its own, with a whole World. So does net/ahead.ts, for one contestant, and makes do with
// what it is told: tools/ahead-check.ts holds what comes of that against the match. The rest is the shell's test hooks)
const OWN = new Set(['session.ts', 'ahead.ts']), HOOKS = new Set(['initBot', 'knockout', 'emptyCmd']);
const units = []; // every function of the simulation, and where it is
for (const [f, s] of Object.entries(text)) {
  const lines = s.split('\n'); let world = false;
  lines.forEach((l, i) => {
    const m = l.match(/^(?:export )?(?:async )?function (\w+)/) ?? l.match(/^(?:export )?(?:const|let) (\w+)/); if (/^export class World\b/.test(l)) world = true; else if (/^}/.test(l)) world = false;
    const k = !m && world && l.match(/^ {2}(?:private |get |static )?(\w+)\(/);
    if (m || k || /^\S/.test(l)) units.push({ f, name: m?.[1] ?? k?.[1] ?? '', method: !!k, from: i + 1, body: [] });
    units.at(-1)?.body.push(l.replace(/\/\/.*/, ''));
  });
}
const unitAt = (f, line) => units.filter(u => u.f === f && u.from <= line).at(-1), walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const reach = {}; // what each file of it can name: its own functions, and those it imports
for (const [f, s] of Object.entries(text)) { reach[f] = new Set(); for (const [, list, file] of s.matchAll(/^import (?!type)\{([^}]*)\} from '\.\/(\w+)';/gm)) for (const n of list.split(',')) reach[f].add(`${file}.ts ${n.trim()}`); }
const used = new Set(), todo = [], use = u => { if (!used.has(u)) { used.add(u); todo.push(u); } };
const calls = (code, self, u) => (u.method ? new RegExp(`\\b(?:w|this)\\.${u.name}\\(`).test(code) : (u.f === self.f || reach[self.f].has(`${u.f} ${u.name}`)) && new RegExp(`(?<![.\\w])${u.name}\\b(?!\\s*:)`).test(code));
const follow = (code, self) => { for (const u of units) if (u.name && u !== self && !used.has(u) && calls(code, self, u)) use(u); };
for (const p of walk(path.join(out, 'src/client'))) {
  if (OWN.has(path.basename(p)) || !p.endsWith('.ts')) continue;
  const s = fs.readFileSync(p, 'utf8'), from = [...s.matchAll(/^import (?!type)\{([^}]*)\} from '[^']*\/sim\/(\w+)';/gm)];
  for (const [, list, file] of from) for (const n of list.split(',').map(n => n.trim().split(' as ')[0]).filter(n => n && !n.startsWith('type ') && !HOOKS.has(n))) { const u = units.find(u => u.f === file + '.ts' && u.name === n); if (u) use(u); }
  for (const [, n] of s.matchAll(/\bw(?:orld)?\.(\w+)\(/g)) { const u = units.find(u => u.method && u.name === n); if (u && n !== 'step') use(u); }
}
while (todo.length) { const u = todo.pop(); follow(u.body.join('\n'), u); }

// ---------- does it still compile ----------
const tsc = spawnSync(path.join(root, 'node_modules/.bin/tsc'), ['-p', out, '--pretty', 'false'], { encoding: 'utf8', maxBuffer: 1 << 28 });
let bad = 0, seen = 0;
for (const l of (tsc.stdout + tsc.stderr).split('\n')) {
  const m = l.match(/^(.*?)\((\d+),\d+\): error TS(\d+): (.*)$/); if (!m) continue;
  seen++;
  const f = rel(path.resolve(root, m[1])).replace(/^.*?src\//, 'src/'), u = f.startsWith('src/sim/') && unitAt(path.basename(f), +m[2]);
  if (OWN.has(path.basename(f)) || (u ? !used.has(u) : !f.startsWith('src/client/') || /^\s*autopilot\(/.test(fs.readFileSync(path.join(out, f), 'utf8').split('\n')[+m[2] - 1]))) continue;
  // (making one, or handing one on whole, is not reading it)
  bad++; console.log(`${f}:${m[2]} ${u ? `(${u.name}, which the client calls) ` : ''}${m[4]}`);
}
// a check that takes nothing out, or whose copy does not get as far as the types, would pass
const n = Object.values(gone).reduce((k, g) => k + g.length, 0);
if (n < 60 || seen < 200) { bad++; console.log(`only ${n} fields taken out, ${seen} errors in the rest: the check itself is broken`); }
console.log(bad ? `${bad} places read something a player's browser is not told` : `the screen reads nothing a player's browser is not told (${n} fields of a match stay on the server, ${[...used].filter(u => u.name).length} functions of the simulation followed)`);
// (for tools/net-match.cjs, which sets traps on them)
fs.writeFileSync(path.join(out, 'kept.json'), JSON.stringify({ kept: gone, own: [...told.OWN.cols.map(c => c.path[0]), ...told.OWN_PARTS.map(p => p.name)] }));
if (process.argv.includes('--list')) console.log(gone, [...used].map(u => u.name).join(' '));
process.exit(bad ? 1 : 0);

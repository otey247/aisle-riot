// Do two checkouts play the same matches? For a change that should leave the game exactly as it was.
//   node tools/parity.mjs <other checkout>     e.g. a `git worktree add` of main
// Exits 1 when any match differs. (Tuning changes are meant to differ: this is not one of the standing checks.)
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), other = process.argv[2];
if (!other) { console.error('usage: node tools/parity.mjs <other checkout>'); process.exit(2); }
const bundle = async (root, out) => {
  await build({
    entryPoints: [path.join(here, 'tools/parity.ts')], bundle: true, platform: 'node', outfile: out, logLevel: 'error',
    plugins: [{ name: 'sim-from', setup(b) { b.onResolve({ filter: /^\.\.\/src\/sim\// }, a => ({ path: path.resolve(root, a.path.slice(3) + '.ts') })); } }],
  });
  return out;
};
const run = (file, args) => new Promise((res, rej) => {
  const p = spawn(process.execPath, [file, ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  let s = ''; p.stdout.on('data', d => { s += d; }); p.on('close', c => (c ? rej(new Error(`${args.join(' ')} failed`)) : res(s.trim())));
});

const jobs = [];
for (const mode of ['toyrun', 'lss']) for (const seed of [11, 12, 13]) for (const who of ['player', 'bots']) jobs.push([mode, String(seed), who]);
jobs.push(['practice', '11', 'player']);
const files = [await bundle(path.resolve(other), path.join(here, 'out/parity-other.cjs')), await bundle(here, path.join(here, 'out/parity-here.cjs'))];
// (the other checkout's matches are played once and kept: it is this one that changes between runs)
const KEPT = path.join(here, 'out/parity-other.json'), key = createHash('sha1').update(readFileSync(files[0])).digest('hex');
const kept = existsSync(KEPT) ? JSON.parse(readFileSync(KEPT, 'utf8')) : {};
if (kept.key !== key) { kept.key = key; kept.lines = {}; }
const got = jobs.map(j => [kept.lines[j.join(' ')]]);
const todo = jobs.flatMap((j, i) => files.map((f, k) => async () => { got[i][k] ??= await run(f, j); }));
await Promise.all(Array.from({ length: Math.max(1, availableParallelism()) }, async () => { for (let t; (t = todo.shift());) await t(); }));
jobs.forEach((j, i) => { kept.lines[j.join(' ')] = got[i][0]; });
writeFileSync(KEPT, JSON.stringify(kept));
let bad = 0;
got.forEach(([a, b]) => { const same = a === b; if (!same) bad++; console.log(same ? `same       ${b}` : `DIFFERENT  other: ${a}\n           here:  ${b}`); });
console.log(bad ? `${bad} of ${jobs.length} matches differ` : `all ${jobs.length} matches are the same`);
process.exit(bad ? 1 : 0);

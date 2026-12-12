// The credits sheet's summary (creditsBlurb in src/client/ui/menus.ts) written from this branch's credit rows, and
// from the rows as they will stand after other branches merge (their assets/_meta/credits.*.json fragments, read
// with git show, never checked out). Each text is printed for reading; the checks fail on known-false claims.
// usage: npx esbuild tools/voice-blurb-check.ts --bundle --platform=node --outfile=out/voice-blurb-check.cjs && node out/voice-blurb-check.cjs [branch ...]
import { readdirSync, readFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { creditsBlurb, type RawCredit } from '../src/client/ui/menus';

const META = 'assets/_meta';
const own = (): Map<string, RawCredit[]> => {
  const m = new Map<string, RawCredit[]>();
  for (const f of readdirSync(META).filter(f => /^credits\..+\.json$/.test(f)).sort()) m.set(f, JSON.parse(readFileSync(`${META}/${f}`, 'utf8')));
  return m;
};
const branch = (b: string): Map<string, RawCredit[]> => {
  const m = new Map<string, RawCredit[]>();
  const ls = execFileSync('git', ['ls-tree', '--name-only', `${b}:${META}`]).toString().split(/\r?\n/).filter(f => /^credits\..+\.json$/.test(f));
  for (const f of ls) m.set(f, JSON.parse(execFileSync('git', ['show', `${b}:${META}/${f}`]).toString()));
  return m;
};
const rows = (m: Map<string, RawCredit[]>) => [...m.keys()].sort().flatMap(k => m.get(k)!);
const cases: [string, RawCredit[]][] = [['this branch', rows(own())]];
const merged = own();
for (const b of process.argv.slice(2)) {
  // a later branch's fragment wins for its file name (the merge takes the branch that changed it)
  for (const [f, r] of branch(b)) if (JSON.stringify(r) !== JSON.stringify(merged.get(f))) merged.set(f, r);
  cases.push([`+ ${b}`, rows(merged)]);
}
let bad = 0;
for (const [name, r] of cases) {
  const t = creditsBlurb(r);
  console.log(`\n== ${name} (${r.length} rows)\n${t}`);
  const music = r.filter(x => typeof x.file === 'string' && x.file.startsWith('audio/music/')).map(x => `${x.title} ${x.author} ${x.note ?? ''}`).join(' ');
  const fails: string[] = [];
  if (/synthesizes the rest/i.test(t)) fails.push('claims the game synthesizes the rest');
  if (/GeneralUser/i.test(t) !== /GeneralUser/i.test(music)) fails.push('GeneralUser GS mention does not match the music credits');
  if (r.some(x => typeof x.file === 'string' && x.file.startsWith('characters/')) && !/contestants/i.test(t)) fails.push('no clause for the characters');
  if (/chime|buzzer|bell|honk/i.test(r.filter(x => typeof x.file === 'string' && x.file.startsWith('audio/sfx/')).map(x => String(x.title)).join(' ')) && !/chimes|buzzers|honks/i.test(t)) fails.push('recorded chimes/buzzers/honks not named');
  for (const f of fails) console.log('FAIL', f);
  bad += fails.length;
}
process.exit(bad ? 1 : 0);

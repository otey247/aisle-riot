// Every tools/music-passes.cjs scenario, each in a match it can arm in, on both tiers: the whole pass check in one
// command with one exit code. (Run one at a time by hand, a scenario asked for in a match it cannot arm in used to
// run to the end and fail its own "triggered" check; music-passes.cjs now refuses such a pair up front, and this
// list is the pairs that work.)
//
//   Toy Run, 10 minutes   normal, pause-switch, quit-xf, pause-final, hidden-final
//   Toy Run, 5 minutes    restart-hold, quit-hold     (a 10-minute Toy Run never holds its final: see music-passes.cjs)
//   Last Shopper Standing pause-ask, pause-hold, hidden-hold
// each with the default settings ("full") and with {"quality":"low"} ("lean": the low-memory music path).
//
// Runs --parallel at a time (default 3), each on its own port from --port up, each job's output in
// <outDir>/<mode>-<scenario>-<tier>.log and its report and picture in <outDir>/<mode>-<scenario>-<tier>/.
// Prints one line per job (its exit code and how many checks passed) and writes <outDir>/summary.json.
// Exit code: 0 when every job exited 0, otherwise 1. About an hour at 4 in parallel; timings on a loaded machine are
// noisy, and the clock checks in music-passes.cjs are sample-exact, so a failed check is worth one re-run alone
// (--only toyrun-normal-full) before it is believed. A failed check is never re-run here. A job that ends without
// reaching its checks (its server or browser did not come up, or the run threw) is run once more: its first log is
// kept as <job>.attempt1.log, its line says "second attempt", and summary.json counts its attempts.
//
//   NODE_PATH=./node_modules node tools/music-passes-all.cjs [html=out/dev.html] [outDir=out/music-passes-all]
//       [--parallel 3] [--port 8863] [--tiers full,lean] [--only <job or scenario>,...]
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const argv = process.argv.slice(2);
const flag = (name, def) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : def; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !(argv[i - 1] ?? '').startsWith('--'));
const html = path.resolve(pos[0] ?? 'out/dev.html');
const outDir = path.resolve(pos[1] ?? 'out/music-passes-all');
const parallel = Math.max(1, +flag('parallel', 3)), port0 = +flag('port', 8863);
const tiers = flag('tiers', 'full,lean').split(','), only = flag('only', '').split(',').filter(Boolean);
const PAIRS = [ // longest first, so the short ones fill the gaps
  ['lss', 'hidden-hold', 0], ['lss', 'pause-hold', 0], ['lss', 'pause-ask', 0],
  ['toyrun', 'pause-final', 10], ['toyrun', 'hidden-final', 10], ['toyrun', 'normal', 10], ['toyrun', 'pause-switch', 10],
  ['toyrun', 'restart-hold', 5], ['toyrun', 'quit-hold', 5], ['toyrun', 'quit-xf', 10],
];
const jobs = [];
for (const [mode, scenario, minutes] of PAIRS) for (const tier of tiers) {
  if (!['full', 'lean'].includes(tier)) { console.error('bad --tiers'); process.exit(2); }
  const name = `${mode}-${scenario}-${tier}`;
  if (only.length && !only.includes(name) && !only.includes(scenario)) continue;
  jobs.push({ name, mode, scenario, minutes, tier });
}
if (!jobs.length) { console.error('no job matches --only'); process.exit(2); }
if (!fs.existsSync(html)) { console.error('no such file: ' + html); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });

const stamp = () => new Date().toTimeString().slice(0, 8);
const run = (job, port, attempt) => new Promise((resolve) => {
  const log = path.join(outDir, job.name + '.log');
  if (attempt > 1) fs.renameSync(log, path.join(outDir, `${job.name}.attempt${attempt - 1}.log`));
  const fd = fs.openSync(log, 'w'), t0 = Date.now();
  const args = [path.join(__dirname, 'music-passes.cjs'), html, path.join(outDir, job.name), '--mode', job.mode, '--scenario', job.scenario,
    '--port', String(port), '--label', job.name, '--settings', job.tier === 'lean' ? '{"quality":"low"}' : '{}'];
  if (job.mode === 'toyrun') args.push('--minutes', String(job.minutes));
  const p = spawn(process.execPath, args, { stdio: ['ignore', fd, fd] });
  const done = (code) => {
    fs.closeSync(fd);
    const text = fs.readFileSync(log, 'utf8'), m = text.match(/checks: (\d+) of (\d+) passed/);
    const failed = text.split(/\r?\n/).filter(l => /^\s*FAIL /.test(l)).map(l => l.trim().slice(0, 200));
    const r = { ...job, port, attempts: attempt, exit: code, passed: m ? +m[1] : null, checks: m ? +m[2] : null, failed, minutesTaken: +((Date.now() - t0) / 60000).toFixed(1), log };
    console.log(`${stamp()} ${job.name}${attempt > 1 ? ' (second attempt)' : ''}: exit ${code}, ${m ? `${m[1]} of ${m[2]} checks passed` : 'no check line (it did not finish)'}, ${r.minutesTaken} min${failed.length ? '\n    ' + failed.join('\n    ') : ''}`);
    resolve(r);
  };
  p.on('error', () => done(1));
  p.on('exit', (code) => done(code ?? 1));
});

(async () => {
  console.log(`${stamp()} ${jobs.length} runs of music-passes.cjs on ${path.basename(html)}, ${parallel} at a time, ports ${port0} to ${port0 + parallel - 1}`);
  const queue = jobs.slice(), results = [];
  await Promise.all(Array.from({ length: Math.min(parallel, queue.length) }, async (_, slot) => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      let r = await run(job, port0 + slot, 1);
      if (r.checks === null && r.exit !== 2) r = await run(job, port0 + slot, 2); // it never reached its checks
      results.push(r);
    }
  }));
  results.sort((a, b) => jobs.findIndex(j => j.name === a.name) - jobs.findIndex(j => j.name === b.name));
  const bad = results.filter(r => r.exit !== 0), again = results.filter(r => r.attempts > 1);
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify({ html: path.basename(html), jobs: results.length, failedJobs: bad.map(r => r.name), secondAttempts: again.map(r => r.name), results }, null, 1) + '\n');
  console.log(`${stamp()} ${results.length - bad.length} of ${results.length} runs passed${bad.length ? '; failed: ' + bad.map(r => r.name).join(', ') : ''}; checks ${results.reduce((s, r) => s + (r.passed ?? 0), 0)} of ${results.reduce((s, r) => s + (r.checks ?? 0), 0)}${again.length ? '; needed a second attempt: ' + again.map(r => r.name).join(', ') : ''}`);
  console.log('  wrote', path.join(outDir, 'summary.json'));
  process.exit(bad.length ? 1 : 0);
})();

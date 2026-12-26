// A match that is put away and taken out again goes on as if nothing had happened: whole matches, with half the contestants
// played by scripted people over a line, written down and read back every few seconds, step for step against the same match
// left alone. (`npm run keep`)
//   node out/keep-check.cjs                     both modes, two floors each
//   node out/keep-check.cjs toyrun 3 1.7        one match: the mode, the floor, and how often, in seconds
import { deserialize, serialize } from 'node:v8';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { World, type MatchOpts } from '../src/sim/world';
import { putAway, takeOut, type KeptMatch } from '../src/sim/keep';
import { giveCommand } from '../src/sim/commands';
import { comeBack, dropOut } from '../src/sim/leaving';
import { emptyCmd, type Cmd } from '../src/sim/state';
import type { Distant } from '../src/sim/distance';
import { Hands, dice } from './room-player';

/** everything there is about a match, but for the store as it was built and what is only used within a step */
const whole = (w: World) => { const k = putAway(w); return serialize({ ...k, opts: null, events: w.events, scratch: null }); };
/** where two things first differ */
function differs(a: any, b: any, at = ''): string {
  if (Object.is(a, b)) return '';
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return `${at}: ${String(a)} and ${String(b)}`;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = differs(a[k], b[k], `${at}.${k}`); if (d) return d; }
  return '';
}

function check(mode: 'toyrun' | 'lss', seed: number, every: number): boolean {
  const opts: MatchOpts = { mode, seed, duration: mode === 'toyrun' ? 300 : 600, shoppers: 16, humans: [0, 2, 3, 5, 8, 11, 13, 14], skill: 0.6 }, r = dice(seed);
  const left = new World(opts); let kept = new World(opts), saves = 0, size = 0, most = 0, writing = 0, reading = 0, t0 = performance.now();
  const hands = opts.humans.map(() => new Hands());
  // (they are played as if from a line: what they see is some steps old, and more has been asked for than has been used)
  const lines = opts.humans.map(() => ({ seen: 0, coming: [] as { c: Cmd; seen: number }[] }));
  const join = (w: World) => opts.humans.forEach((id, i) => { w.far[id] = lines[i] as Distant; }); join(left); join(kept);
  const minds = new Map<number, any>();
  for (let n = 1; ; n++) {
    opts.humans.forEach((id, i) => {
      const l = lines[i], s = left.shoppers[id];
      if (n % 3 === i % 3 && s.state !== 'out' && left.ms.phase !== 'ended') {
        // (the brain that plays them is kept out of the match, which has to be the same one with and without it)
        const before = { ...s }, loose = { ...left }, rng = (left.rng as any).s, jump = left.ms.seg?.jump, names = jump?.entered; s.brain = minds.get(id) ?? (hands[i].take(left, id), s.brain);
        const c = hands[i].think(left, id) ?? emptyCmd(); minds.set(id, s.brain);
        Object.assign(s, before); Object.assign(left, loose); (left.rng as any).s = rng; if (jump) jump.entered = names!;
        l.coming.push({ c: { ...c, target: null }, seen: Math.max(0, left.tick - 6 - i) });
      }
      const next = l.coming.length > 2 ? l.coming.shift()! : null; if (!next) return;
      l.seen = next.seen; for (const w of [left, kept]) giveCommand(w, id, { ...next.c, actions: next.c.actions.map(a => ({ ...a })) });
    });
    if (r() < 1 / 1200) { const id = opts.humans[(r() * 8) | 0]; for (const w of [left, kept]) (w.shoppers[id].away > 0 ? comeBack : dropOut)(w, id); }
    left.step(); kept.step();
    const over = left.ms.phase === 'ended' && left.ms.t > 5;
    if (n % 60 === 0 || over || n < 200) {
      const a = whole(left), b = whole(kept);
      if (!a.equals(b)) { const d = differs(deserialize(a), deserialize(b)); if (d) { console.log(`FAIL ${mode} seed ${seed}: ${(n / 60).toFixed(1)} s in, after being taken out ${saves} times, it is another match: ${d}`); return false; } }
    }
    if (over) break;
    if (n % Math.round(every * 60) === 0) {
      let t = performance.now(); const m = serialize(putAway(kept)); let d = performance.now() - t; writing += d; most = Math.max(most, d); size = Math.max(size, m.length);
      t = performance.now(); kept = takeOut(deserialize(m) as KeptMatch); reading += performance.now() - t; join(kept); saves++;
    }
  }
  console.log(`ok   ${mode} seed ${seed}, ${(left.tick / 60).toFixed(0)} s: put away and taken out ${saves} times, and the same to the last bit. ${(size / 1024).toFixed(0)} KB at the most, ${(writing / saves).toFixed(1)} ms to write (${most.toFixed(1)} once) and ${(reading / saves).toFixed(0)} to read [${((performance.now() - t0) / 1000).toFixed(0)} s]`);
  return true;
}

const [mode, seed, every] = process.argv.slice(2);
if (mode) process.exit(check(mode as 'lss', +seed, +(every ?? 5)) ? 0 : 1);
else {
  const jobs = [['toyrun', '1', '5'], ['lss', '4', '5'], ['toyrun', '2', '1.7'], ['lss', '6', '3.1']]; let bad = 0;
  const run = (a: string[]) => new Promise<number>(res => spawn(process.execPath, [process.argv[1], ...a], { stdio: 'inherit' }).on('close', c => res(c ? 1 : 0)));
  void Promise.all(Array.from({ length: Math.max(1, availableParallelism()) }, async () => { for (let j; (j = jobs.shift());) { const n = await run(j); bad += n; } })).then(() => { console.log(bad ? `${bad} failed` : 'a match can be put away'); process.exit(bad ? 1 : 0); });
}

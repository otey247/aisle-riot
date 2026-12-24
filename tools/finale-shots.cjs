// The staged ending, looked at: runs an autopiloted match ahead to its last second, then plays the ending through the real
// frame loop on a clock of its own (nothing is drawn but the frames that are photographed, so it is quick even in software).
//   node tools/finale-shots.cjs <url> <prefix> [mode=toyrun|lss] [quality=medium] [w=900] [h=506] [--place N] [--sim S] [--seed 0..1] [--at a,b,c] [--calm]
// --place N puts the player in that place. --at takes photos at those seconds after the buzzer instead of the usual ones.
// Prints what was replayed, when each part came, and any page error.
const lib = require('./ending-lib.cjs');
const [, , url, prefix, ...rest] = process.argv;
const opts = ['place', 'sim', 'at', 'seed'], flag = (n, d) => { const i = rest.indexOf('--' + n); return i < 0 ? d : rest[i + 1]; };
const pos = rest.filter((a, i) => !a.startsWith('--') && !(i && opts.includes(rest[i - 1].slice(2))));
const mode = pos[0] || 'toyrun', quality = pos[1] || 'medium', W = +(pos[2] || 900), H = +(pos[3] || 506), place = +flag('place', 0), seconds = +flag('sim', 30), at = flag('at', ''), calm = rest.includes('--calm'), touch = rest.includes('--touch');
(async () => {
  const b = await lib.launch(), errors = [], p = await lib.open(b, url, { w: W, h: H, touch, errors });
  const ran = await lib.run(p, { mode, quality, seconds, place, calm, seed: +flag('seed', 0.31) });
  console.log('ran', JSON.stringify(ran));
  await p.evaluate(() => { __pump(20, () => __game.w.ms.phase === 'ended'); window.__t = 0; });
  let n = 0, last = ''; const log = [], want = at ? at.split(',').map(Number) : null;
  const photo = async (name) => { await p.evaluate(() => { window.__draw = true; __pump(1 / 60, null, 1 / 60); window.__draw = false; window.__t += 1 / 60; }); await p.waitForTimeout(450); await p.screenshot({ path: `${prefix}-${String(n++).padStart(2, '0')}-${name}.png` }); };
  for (let i = 0; i < 1200; i++) {
    const s = await p.evaluate(() => { __pump(1 / 30); window.__t += 1 / 30; const f = window.__game.finale; return { t: window.__t, state: window.__game.state, part: f.part, shot: f.shot, pt: f.t, tape: f.tape ? f.tape.t : null, cutting: f.cutting, winAt: f.winAt }; });
    if (s.part !== last.split(' ')[0]) log.push([s.part, +s.t.toFixed(2)]);
    if (want) { last = s.part; if (!want.length) break; if (s.t >= want[0]) { want.shift(); await photo(s.t.toFixed(2)); } if (s.state === 'results' && s.t > want[0] + 9) break; continue; }
    const k = s.part + ' ' + (s.part === 'replay' ? s.shot + (s.tape < -0.35 ? 'a' : s.tape < 0.1 ? 'b' : s.tape < 0.45 ? 'c' : 'd') : s.part === 'podium' ? (s.pt < 1.3 ? (s.pt > 0.7 ? '0b' : '0') : s.pt < s.winAt ? '1' + (s.pt < 2.1 ? 'a' : s.pt < 3.1 ? 'b' : s.pt < 3.9 ? 'c' : 'd') : '2' + Math.floor((s.pt - s.winAt + 0.55) / 1.1)) : s.part === 'you' ? Math.floor(s.pt / 1.3) : '');
    if (s.state === 'results') { await photo('results'); break; }
    if (k !== last && s.part !== 'off' && !s.cutting) await photo(k.replace(/ /g, ''));
    last = k;
  }
  console.log('parts', JSON.stringify(log), 'info', JSON.stringify(await p.evaluate(() => window.__game.view.info())), 'errors', JSON.stringify(errors.slice(0, 5)));
  await b.close();
})();

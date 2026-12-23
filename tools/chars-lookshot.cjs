// Side-by-side look-dev parity stills: the art track's viewer (lookdev.html, its own kidmat.js / hair_rt.js) against
// the game's code path in the same scene (tools/chars-look.ts), same pack, view and light.
//   node tools/chars-lookshot.cjs <viewer lookdev.html url> <game look.html url> <out dir> <jobs file>
// jobs file: one "name query" per line (query as for lookdev.html: kids=..&view=..&light=..&face=..).
// Writes <name>.png (viewer left, game right), <name>.diff.png (difference x6) and parity.json with, per job, the
// mean absolute difference per channel (0-255) and the share of pixels that differ by more than 8/255 (ffmpeg needed).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const [VIEWER, GAME, OUT, JOBS] = process.argv.slice(2);
const jobs = fs.readFileSync(JOBS, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => { const i = l.indexOf(' '); return [l.slice(0, i), l.slice(i + 1).trim()]; });
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const out = {};
  for (const [name, q] of jobs) {
    const qs = new URLSearchParams(q);
    const w = +(qs.get('w') || (qs.get('view') === 'portrait' ? 800 : 1280)), h = +(qs.get('h') || (qs.get('view') === 'portrait' ? 1000 : 720));
    const files = {}, info = {};
    for (const [side, base] of [['viewer', VIEWER], ['game', GAME]]) {
      const p = await b.newPage({ viewport: { width: w, height: h } });
      const errs = [];
      p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text()); });
      p.on('pageerror', e => errs.push(String(e)));
      await p.goto(`${base}?${q}&hud=0`);
      try { await p.waitForFunction(() => window.__ready === true, null, { timeout: 90000 }); }
      catch (e) { console.log('TIMEOUT', name, side, errs.join(' | ')); await p.close(); continue; }
      await p.evaluate(() => window.__render());
      files[side] = path.join(OUT, `${name}.${side}.png`);
      await p.locator('canvas').screenshot({ path: files[side] });
      info[side] = await p.evaluate(() => window.__info);
      if (errs.length) info[side + 'Console'] = errs.slice(0, 6);
      await p.close();
    }
    if (!files.viewer || !files.game) continue;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', files.viewer, '-i', files.game, '-filter_complex', 'hstack', path.join(OUT, name + '.png')]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', files.viewer, '-i', files.game, '-filter_complex', "blend=all_mode=difference,format=rgb24,lutrgb=r='min(val*6,255)':g='min(val*6,255)':b='min(val*6,255)'", path.join(OUT, name + '.diff.png')]);
    const raw = (f) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
    const A = raw(files.viewer), B = raw(files.game);
    let sum = 0, big = 0, n = Math.min(A.length, B.length);
    for (let i = 0; i < n; i += 3) { const d = Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2])); sum += Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]); if (d > 8) big++; }
    out[name] = { query: q, meanAbs: +(sum / n).toFixed(3), over8: +(100 * big / (n / 3)).toFixed(2) + '%', viewer: { calls: info.viewer?.calls, tris: info.viewer?.triangles }, game: { calls: info.game?.calls, tris: info.game?.triangles, report: info.game?.report }, console: { viewer: info.viewerConsole, game: info.gameConsole } };
    console.log(name, 'meanAbs', out[name].meanAbs, 'over8', out[name].over8, info.gameConsole ? 'game console: ' + info.gameConsole.join(' | ') : '');
    fs.unlinkSync(files.viewer); fs.unlinkSync(files.game);
  }
  fs.writeFileSync(path.join(OUT, 'parity.json'), JSON.stringify(out, null, 1));
  await b.close();
})();

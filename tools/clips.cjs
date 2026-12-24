// Films a stretch of an autopilot match, frame by frame, on a clock that waits for each picture: a slow machine
// makes the same smooth clip as a fast one. The README's clips are made with this.
//   node tools/clips.cjs <url of dev.html> <outDir> <seed 0..1> <from s> <to s> [fps=30] [quality=high] [w=1280] [h=720]
// Writes <outDir>/f0001.jpg (the store) and h0001.png (the HUD to lay over it); join them with
//   ffmpeg -framerate 30 -i f%04d.jpg -framerate 30 -i h%04d.png -filter_complex overlay=format=auto -crf 21 -pix_fmt yuv420p clip.mp4
// the same seed is the same match every time in the same browser (another engine rounds
// its sines differently, and in a minute or two that is another match: look for moments in Chromium, not in Node).
const fs = require('fs'), path = require('path'), lib = require('./ending-lib.cjs');
const [, , url, dir, seed, from, to, fps = '30', quality = 'high', w = '1280', h = '720'] = process.argv;
const tips = fs.readFileSync(path.join(__dirname, '../src/client/ui/hud.ts'), 'utf8').split('MOVE_TIPS')[1].split('};')[0].match(/^\s+(\w+):/gm).map(s => s.trim().slice(0, -1));
(async () => {
  fs.mkdirSync(dir, { recursive: true }); for (const f of fs.readdirSync(dir)) if (/^[fh]\d+\.(jpg|png)$/.test(f)) fs.unlinkSync(path.join(dir, f));
  const b = await lib.launch(), errors = [], p = await lib.open(b, url, { w: +w, h: +h, errors }), t0 = Date.now();
  p.setDefaultTimeout(300000); // (a frame may take its time on a busy machine)
  await p.evaluate(async ([quality, seed, from, tips]) => {
    const g = __game; __free(); g.settings.quality = quality; g.settings.announcer = false; // (spoken lines run on the audio clock, which does not wait)
    Object.assign(g.host.profile, { matches: 30, practiceDone: true }); g.host.applySettings();
    // somebody who has played before: no lessons, no one-time tips
    const known = tips.map(t => 'mv-' + t); g.host.profile.seenHints = new Proxy(known, { get: (o, k) => k === 'includes' ? () => true : typeof o[k] === 'function' ? o[k].bind(o) : o[k] });
    const r = Math.random; Math.random = () => seed; g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); Math.random = r; g.autopilot(true);
    // the idle keyboard must not nudge the bot at the wheel: it gets its own last command back before every step, so
    // this is the match the simulation plays on its own from this seed
    { const w = g.w, c = w.shoppers[g.me].cmd, keep = () => { const o = { ...c }; o.actions = [...c.actions]; return o; }, step = w.step.bind(w); let own = keep(); g.hold = (cmd) => Object.assign(cmd, own); w.step = () => { step(); own = keep(); look(w); }; }
    // and somebody holds the camera stick: along the cart, at the piece being built, at whoever is in the fight
    let vy = 0; const look = (w) => {
      const s = w.shoppers[g.me], wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x)), wheels = s.state === 'cart' || s.state === 'ride', b = s.act && s.act.kind === 'build' ? s.act : s.preview;
      let to = Math.hypot(s.vx, s.vy) > 1 ? Math.atan2(s.vy, s.vx) : s.yaw, near = 4.5;
      if (wheels) to = s.yaw; else if (b) to = Math.atan2(b.y - s.y, b.x - s.x);
      else for (const o of w.shoppers) { const d = Math.hypot(o.x - s.x, o.y - s.y); if (o !== s && o.state !== 'ko' && o.state !== 'out' && d < near) { near = d; to = Math.atan2(o.y - s.y, o.x - s.x); } }
      const off = wrap(to - g.view.camYaw), want = Math.abs(off) < (wheels ? 0.04 : 0.3) ? 0 : Math.max(-3.4, Math.min(3.4, off * (wheels ? 3.6 : 2.4)));
      vy += (want - vy) * 0.12; g.view.camYaw += vy / 60;
    };
    for (let i = 0; i < 4 || g.view.busy; i++) await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
    __own(); __draw = false;
    while (g.w.time < from - 4) { g.view.interp.pre(g.w); g.w.step(); g.tape.tick(g.w); }
  }, [quality, +seed, +from, tips]);
  if (await lib.kids(p)) { console.error('some contestants are still stand-in figures: not filming them'); await b.close(); process.exit(1); }
  await p.waitForTimeout(300); // (the last real frame hands over to the page's own clock)
  await p.evaluate((from) => { const g = __game; __pump(12, () => g.w.ms.phase === 'play' && g.w.time >= from, 1 / 60); }, +from);
  console.log(await p.evaluate(() => { const s = __game.w.shoppers[__game.me]; return `at ${__game.w.time.toFixed(2)}: ${s.state} ${s.x.toFixed(2)},${s.y.toFixed(2)} score ${s.score}`; }));
  // The store and the HUD are taken separately (composing them in the page costs as much again as drawing them), and
  // every frame that is stepped is drawn: the ambient shading builds on the picture before it.
  await p.addStyleTag({ content: 'html, body { background: transparent !important } canvas.film { visibility: hidden !important }' });
  const n = Math.round((to - from) * fps), t1 = Date.now(), name = (k, i) => path.join(dir, `${k}${String(i).padStart(4, '0')}.${k === 'f' ? 'jpg' : 'png'}`);
  await p.evaluate((fps) => { __game.view.renderer.domElement.classList.add('film'); __draw = true; __pump(0.2, null, 1 / fps); }, +fps);
  for (let i = 1; i <= n; i++) {
    const jpg = await p.evaluate((fps) => { __pump(1 / fps, null, 1 / fps); return __game.view.renderer.domElement.toDataURL('image/jpeg', 0.95).split(',')[1]; }, +fps);
    fs.writeFileSync(name('f', i), Buffer.from(jpg, 'base64')); await p.screenshot({ path: name('h', i), omitBackground: true });
    if (i % 60 === 0) console.log(`${i}/${n} at ${((Date.now() - t1) / i / 1000).toFixed(2)} s a frame`);
  }
  console.log(`${n} frames, ${((t1 - t0) / 1000).toFixed(0)} s to set up, ${((Date.now() - t1) / n / 1000).toFixed(2)} s a frame, sim at ${await p.evaluate(() => __game.w.time.toFixed(2))}, page errors: ${JSON.stringify(errors)}`);
  await b.close(); process.exit(errors.length ? 1 : 0);
})();

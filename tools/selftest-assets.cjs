// End-to-end check of the asset pipeline and src/client/assets.ts in a real browser.
//   node tools/selftest-assets.cjs [workDir=out/selftest] [port=8861] [--shots <dir>]
// Generates fixtures (PNG/WebP, a .gltf with external, data-URI and bufferView images, WAV, an MP3 sprite
// bank with a calibration blip; MP3 needs ffmpeg), builds the dev page with them, serves it and checks every
// getter, the 404 and not-in-manifest paths, byte progress on the splash under a throttled server, and that a
// server that never answers does not hold the game on the splash.
const { chromium } = require('playwright');
const { spawn, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const argv = process.argv.slice(2);
const shotsAt = argv.indexOf('--shots');
const shots = shotsAt >= 0 ? path.resolve(argv[shotsAt + 1]) : null;
const pos = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--shots');
const root = path.resolve(__dirname, '..');
const work = path.resolve(root, pos[0] || 'out/selftest');
const port = +(pos[1] || 8861);
const fx = path.join(work, 'fixture'), site = path.join(work, 'site');
// no autoplay override: the AudioContext must stay suspended, as on a real first visit
const LAUNCH = { headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] };

let fails = 0;
const ok = (cond, what, extra = '') => { console.log((cond ? 'ok   ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); if (!cond) fails++; };
const write = (rel, data) => { const p = path.join(fx, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };

function wav(seconds, rate, fill) {
  const n = Math.round(seconds * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(fill(i / rate) * 32767))), 44 + i * 2);
  return b;
}
const tone = (t, a, b, hz, amp) => (t >= a && t < b ? amp * Math.sin(2 * Math.PI * hz * (t - a)) : 0);

function gltf(images) {
  // three unlit quads side by side, one per image, with glTF's top-left UV origin
  const pos = [], quads = [-1.5, 0, 1.5];
  for (const cx of quads) pos.push(cx - 0.5, -0.5, 0, cx + 0.5, -0.5, 0, cx + 0.5, 0.5, 0, cx - 0.5, 0.5, 0);
  const P = Buffer.from(new Float32Array(pos).buffer), UV = Buffer.from(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]).buffer);
  const IX = Buffer.concat([Buffer.from(new Uint16Array([0, 1, 2, 0, 2, 3]).buffer), Buffer.alloc(4)]);
  const parts = [P, UV, IX], views = [{ buffer: 0, byteOffset: 0, byteLength: 144, target: 34962 }, { buffer: 0, byteOffset: 144, byteLength: 32, target: 34962 }, { buffer: 0, byteOffset: 176, byteLength: 12, target: 34963 }];
  let off = 192;
  const json = { asset: { version: '2.0', generator: 'aisle-riot selftest' }, extensionsUsed: ['KHR_materials_unlit'], scene: 0, scenes: [{ nodes: [0, 1, 2] }], nodes: [], meshes: [], materials: [], textures: [], images: [], samplers: [{ magFilter: 9728, minFilter: 9728 }], accessors: [], bufferViews: views, buffers: [] };
  quads.forEach((cx, i) => json.accessors.push({ bufferView: 0, byteOffset: i * 48, componentType: 5126, count: 4, type: 'VEC3', min: [cx - 0.5, -0.5, 0], max: [cx + 0.5, 0.5, 0] }));
  json.accessors.push({ bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' }, { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' });
  images.forEach((img, i) => {
    if (img.bytes) { parts.push(img.bytes, Buffer.alloc((4 - (img.bytes.length % 4)) % 4)); json.bufferViews.push({ buffer: 0, byteOffset: off, byteLength: img.bytes.length }); json.images.push({ bufferView: json.bufferViews.length - 1, mimeType: 'image/png' }); off += img.bytes.length + ((4 - (img.bytes.length % 4)) % 4); }
    else json.images.push({ uri: img.uri });
    json.textures.push({ source: i, sampler: 0 });
    json.materials.push({ name: 'm' + i, pbrMetallicRoughness: { baseColorTexture: { index: i } }, extensions: { KHR_materials_unlit: {} } });
    json.meshes.push({ primitives: [{ attributes: { POSITION: i, TEXCOORD_0: 3 }, indices: 4, material: i }] });
    json.nodes.push({ mesh: i, name: 'quad' + i });
  });
  const bin = Buffer.concat(parts);
  json.buffers.push({ byteLength: bin.length, uri: 'data:application/octet-stream;base64,' + bin.toString('base64') });
  return JSON.stringify(json);
}

function serve(extra = []) {
  const p = spawn(process.execPath, [path.join(root, 'tools/serve.mjs'), site, String(port), ...extra], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res) => p.stdout.once('data', () => res(p)));
}

async function page(b, errs) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errs.push('console ' + m.text()); });
  return p;
}

(async () => {
  fs.rmSync(work, { recursive: true, force: true });
  const b = await chromium.launch(LAUNCH);
  // ---------- fixtures ----------
  const pics = await (await b.newPage()).evaluate(() => {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    const out = {};
    g.fillStyle = '#ff0000'; g.fillRect(0, 0, 64, 32); g.fillStyle = '#0000ff'; g.fillRect(0, 32, 64, 32);
    out.splitPng = c.toDataURL('image/png'); out.splitWebp = c.toDataURL('image/webp', 1);
    g.fillStyle = '#00ff00'; g.fillRect(0, 0, 64, 64); out.green = c.toDataURL('image/png');
    g.fillStyle = '#ffff00'; g.fillRect(0, 0, 64, 64); out.yellow = c.toDataURL('image/png');
    return out;
  });
  const bytes = (u) => Buffer.from(u.split(',')[1], 'base64');
  write('img/split.png', bytes(pics.splitPng));
  write('img/split.webp', bytes(pics.splitWebp));
  write('models/tex/split.webp', bytes(pics.splitWebp));
  write('models/quads.gltf', gltf([{ uri: 'tex/split.webp' }, { uri: pics.green }, { bytes: bytes(pics.yellow) }]));
  write('models/broken.gltf', gltf([{ uri: 'tex/nope.webp' }, { uri: pics.green }, { bytes: bytes(pics.yellow) }]));
  write('data/info.json', JSON.stringify({ hello: 'world', n: 3 }));
  write('data/gone.json', '{"deleted":"after the build"}');
  write('data/notes.txt', 'shelf talk\n');
  write('audio/tone.wav', wav(0.5, 22050, t => tone(t, 0, 0.5, 440, 0.5)));
  // sprite bank: blip at 0.05 s, clip a at 0.3 s, clip b at 0.8 s (150+ ms gaps)
  const bank = wav(1.3, 44100, t => tone(t, 0.05, 0.06, 1000, 0.8) + tone(t, 0.3, 0.5, 440, 0.5) + tone(t, 0.8, 1.0, 660, 0.5));
  write('audio/bank.wav', bank);
  const ff = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', path.join(fx, 'audio/bank.wav'), '-c:a', 'libmp3lame', '-b:a', '128k', path.join(fx, 'audio/bank.mp3')]);
  const haveMp3 = ff.status === 0;
  if (haveMp3) fs.rmSync(path.join(fx, 'audio/bank.wav'));
  write('audio/bank.json', JSON.stringify({ file: haveMp3 ? 'bank.mp3' : 'bank.wav', calib: 0.05, clips: { a: [0.3, 0.2], b: { v: [[0.8, 0.2], [0.3, 0.2]], gain: 0.8 } } }));
  // the same layout pushed 40 ms late, described as if it were not: what a delaying decoder does
  write('audio/shifted.wav', wav(1.3, 44100, t => tone(t, 0.09, 0.10, 1000, 0.8) + tone(t, 0.34, 0.54, 440, 0.5)));
  write('audio/shifted.json', JSON.stringify({ calib: 0.05, file: 'shifted.wav', clips: { a: [0.3, 0.2] } }));
  write('boot/blob.txt', 'x'.repeat(1500 * 1024));
  write('groups.json', JSON.stringify({ boot: ['boot/**', 'img/split.png'], title: ['audio/**'] }));
  write('credits.json', JSON.stringify([{ file: 'img/split.png', title: 'Split test card', author: 'Selftest', source_url: 'https://example.com/split', license: 'CC0-1.0' }], null, 2));
  write('README.md', 'not shipped');
  console.log('fixtures in', fx, haveMp3 ? '(MP3 sprite via ffmpeg)' : '(no ffmpeg: WAV sprite)');

  // ---------- build ----------
  const bres = spawnSync(process.execPath, [path.join(root, 'tools/build.mjs'), 'src/client/main.ts', path.join(site, 'dev.html'), '--dev', '--assets', fx], { cwd: root, encoding: 'utf8' });
  console.log(bres.stdout.trim());
  ok(bres.status === 0, 'build with fixtures');
  const man = JSON.parse(fs.readFileSync(path.join(site, 'assets/manifest.json'), 'utf8'));
  ok(man.files.length === 14 && man.total === man.files.reduce((s, f) => s + f.bytes, 0), 'manifest lists the 14 shipped files with byte sizes', `(${man.files.length})`);
  ok(!fs.existsSync(path.join(site, 'assets/README.md')) && !man.files.some(f => /groups\.json|credits\.json|README/.test(f.path)), 'build metadata and .md are not game files');
  ok(man.files.find(f => f.path === 'boot/blob.txt').group === 'boot' && man.files.find(f => f.path === 'audio/tone.wav').group === 'title' && man.files.find(f => f.path === 'data/info.json').group === 'lazy', 'groups.json rules applied');
  fs.rmSync(path.join(site, 'assets/data/gone.json')); // listed in the manifest, missing on the server

  // ---------- getters ----------
  let srv = await serve();
  let errs = [];
  let p = await page(b, errs);
  await p.goto(`http://localhost:${port}/dev.html`);
  await p.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 60000 });
  const r = await p.evaluate(async (haveMp3) => {
    const A = window.__game.assets, out = {};
    out.boot = A.stats().groups.boot;
    let sticky = null; A.on('ready:boot', (x) => { sticky = x; }); await Promise.resolve(); await new Promise(r => setTimeout(r, 0));
    out.sticky = sticky;
    out.json = await A.json('data/info.json');
    out.jsonSame = (await A.json('data/info.json')) === out.json;
    out.text = await A.text('data/notes.txt');
    const buf = await A.buffer('data/info.json'); out.bufLen = buf && buf.byteLength;
    const t0 = performance.now(); out.gone = await A.json('data/gone.json'); out.goneMs = performance.now() - t0;
    out.notListed = await A.texture('nope/nothing.webp');
    out.has = [A.has('img/split.webp'), A.has('nope.webp')];
    out.list = A.list('models/');
    // image orientation
    const px = (bmp) => { const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; const g = c.getContext('2d'); g.drawImage(bmp, 0, 0); return [...g.getImageData(32, 4, 1, 1).data.slice(0, 3)]; };
    const up = await A.image('img/split.png'), down = await A.image('img/split.png', { flipY: true });
    out.img = { w: up && up.width, top: up && px(up), flippedTop: down && px(down) };
    const tex = await A.texture('img/split.webp', { repeat: true, anisotropy: 8 });
    out.tex = tex && { cs: tex.colorSpace, wrap: tex.wrapS, aniso: tex.anisotropy, flipY: tex.flipY, isBitmap: tex.image instanceof ImageBitmap, same: (await A.texture('img/split.webp', { repeat: true, anisotropy: 8 })) === tex };
    const data = await A.texture('img/split.webp', { srgb: false });
    out.dataTex = data && { cs: data.colorSpace, distinct: data !== tex };
    // glTF: render the three quads into a render target and read each one back
    const g = await A.gltf('models/quads.gltf');
    out.gltf = !!g;
    if (g) {
      const v = window.__game.view, R = v.renderer;
      const rt = new v.mirror.rt.constructor(300, 100);
      const cam = v.camera.clone(); cam.fov = 50; cam.aspect = 3; cam.near = 0.1; cam.far = 50; cam.position.set(0, 0, 5); cam.quaternion.identity(); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
      const prevBg = g.scene.background; g.scene.updateMatrixWorld(true);
      R.setRenderTarget(rt); R.setClearColor(0x000000, 1); R.clear(); R.render(g.scene, cam); R.setRenderTarget(null);
      const V = cam.position.constructor;
      const read = (x, y) => { const s = new V(x, y, 0).project(cam); const px2 = Math.round((s.x * 0.5 + 0.5) * 300), py = Math.round((s.y * 0.5 + 0.5) * 100); const o = new Uint8Array(4); R.readRenderTargetPixels(rt, px2, py, 1, 1, o); return [...o.slice(0, 3)]; };
      out.quads = { extTop: read(-1.5, 0.3), extBottom: read(-1.5, -0.3), dataUri: read(0, 0), bufferView: read(1.5, 0) };
      out.mats = g.scene.children.map(c => c.material && c.material.type);
      const can = document.createElement('canvas'); can.width = 300; can.height = 100; const cg = can.getContext('2d'); const id = cg.createImageData(300, 100); const all = new Uint8Array(300 * 100 * 4); R.readRenderTargetPixels(rt, 0, 0, 300, 100, all);
      for (let y = 0; y < 100; y++) id.data.set(all.subarray((99 - y) * 1200, (100 - y) * 1200), y * 1200);
      cg.putImageData(id, 0, 0); out.gltfPng = can.toDataURL();
      rt.dispose();
    }
    out.broken = await A.gltf('models/broken.gltf');
    // audio on a context that was never resumed
    const ctx = new AudioContext();
    await ctx.suspend(); // headless Chromium may start it running; a first visit has it suspended
    out.ctxState = ctx.state;
    const tone = await A.audio('audio/tone.wav', ctx);
    out.tone = tone && { dur: +tone.duration.toFixed(3), rate: tone.sampleRate };
    const bank = await A.sprite('audio/bank.json', ctx);
    if (bank) {
      const ch = bank.buffer.getChannelData(0), sr = bank.buffer.sampleRate;
      const peak = (t0, t1) => { let m = 0; for (let i = Math.max(0, Math.floor(t0 * sr)); i < Math.min(ch.length, Math.floor(t1 * sr)); i++) m = Math.max(m, Math.abs(ch[i])); return m; };
      const a = bank.pick('a');
      const seq = []; for (let i = 0; i < 24; i++) seq.push(bank.pick('b').start.toFixed(3));
      out.bank = { ids: bank.ids(), offset: +bank.offset.toFixed(4), aStart: +a.start.toFixed(4), before: +peak(a.start - 0.04, a.start - 0.005).toFixed(3), inside: +peak(a.start + 0.005, a.start + 0.04).toFixed(3),
        uncorrectedInside: +peak(0.3 + 0.005, 0.3 + 0.04).toFixed(3), repeats: seq.some((s, i) => i && s === seq[i - 1]), variants: [...new Set(seq)].length, gain: bank.pick('b').gain, peek: +bank.peek('a').toFixed(3), missing: bank.pick('zzz') };
      out.play = !!bank.play('a', { when: ctx.currentTime + 10 });
    }
    // a decoder that delays everything by 40 ms: the blip shows where the clips really are
    const sh = await A.sprite('audio/shifted.json', ctx);
    if (sh) {
      const ch = sh.buffer.getChannelData(0), sr = sh.buffer.sampleRate;
      const peak = (t0, t1) => { let m = 0; for (let i = Math.max(0, Math.floor(t0 * sr)); i < Math.min(ch.length, Math.floor(t1 * sr)); i++) m = Math.max(m, Math.abs(ch[i])); return m; };
      const a = sh.pick('a');
      out.shifted = { offset: +sh.offset.toFixed(4), aStart: +a.start.toFixed(4), before: +peak(a.start - 0.03, a.start - 0.003).toFixed(3), inside: +peak(a.start + 0.003, a.start + 0.03).toFixed(3), uncorrected: +peak(0.3 + 0.003, 0.3 + 0.03).toFixed(3) };
    }
    out.ctxStateAfter = ctx.state;
    out.stats = A.stats();
    out.title = A.stats().groups.title;
    return out;
  }, haveMp3);
  ok(r.boot.done === r.boot.files && r.boot.loaded === r.boot.bytes, 'boot group complete before the title screen', JSON.stringify(r.boot));
  ok(r.sticky && r.sticky.group === 'boot', 'sticky ready:boot reaches a late subscriber');
  ok(r.json && r.json.hello === 'world' && r.jsonSame, 'json(): parsed and cached');
  ok(r.text === 'shelf talk\n' && r.bufLen === 23, 'text() and buffer()');
  ok(r.gone === null, 'listed but missing on the server: null', `(${r.goneMs.toFixed(0)} ms)`);
  ok(r.notListed === null && r.has[0] && !r.has[1], 'not in the manifest: null without a request; has()');
  ok(r.list.join() === 'models/broken.gltf,models/quads.gltf,models/tex/split.webp', 'list(prefix)', r.list.join());
  ok(r.img.w === 64 && r.img.top[0] > 200 && r.img.top[2] < 40 && r.img.flippedTop[2] > 200 && r.img.flippedTop[0] < 40, 'image(): exact colours, flipY flips', JSON.stringify(r.img));
  ok(r.tex && r.tex.cs === 'srgb' && r.tex.wrap === 1000 && r.tex.aniso === 8 && r.tex.flipY === false && r.tex.isBitmap && r.tex.same, 'texture(): sRGB, repeat, anisotropy, bitmap pre-flipped, cached', JSON.stringify(r.tex));
  ok(r.dataTex && r.dataTex.cs === '' && r.dataTex.distinct, 'texture({ srgb: false }): separate linear texture', JSON.stringify(r.dataTex));
  const near = (a, e) => a && a.every((v, i) => Math.abs(v - e[i]) < 40);
  ok(r.gltf && near(r.quads.extTop, [255, 0, 0]) && near(r.quads.extBottom, [0, 0, 255]), 'gltf(): external .webp image, upright', JSON.stringify(r.quads && [r.quads.extTop, r.quads.extBottom]));
  ok(r.gltf && near(r.quads.dataUri, [0, 255, 0]), 'gltf(): data-URI image', JSON.stringify(r.quads && r.quads.dataUri));
  ok(r.gltf && near(r.quads.bufferView, [255, 255, 0]), 'gltf(): bufferView image', JSON.stringify(r.quads && r.quads.bufferView));
  ok(r.broken === null, 'gltf() with a missing texture: null');
  ok(r.ctxState === 'suspended' && r.ctxStateAfter === 'suspended' && r.tone && r.tone.dur === 0.5, 'audio(): decodes on a suspended context', JSON.stringify(r.tone));
  ok(r.bank && r.bank.ids.join() === 'a,b' && r.bank.before < 0.06 && r.bank.inside > 0.2, `sprite(): clip lands on its sound after the calibration (offset ${r.bank && r.bank.offset}s)`, JSON.stringify(r.bank));
  ok(r.shifted && Math.abs(r.shifted.offset - 0.04) < 0.002 && r.shifted.before < 0.02 && r.shifted.inside > 0.2 && r.shifted.uncorrected < 0.02, 'sprite(): calibration blip corrects a 40 ms decoder delay', JSON.stringify(r.shifted));
  ok(r.bank && !r.bank.repeats && r.bank.variants === 2 && r.bank.gain === 0.8 && r.bank.peek === 0.2 && r.bank.missing === null && r.play, 'sprite(): variants never repeat back to back, gain, peek, play');
  ok(r.title.done === r.title.files, 'title group loaded after the title screen', JSON.stringify(r.title));
  ok(errs.length === 0, 'no page errors (the deliberate 404 aside)', errs.slice(0, 5).join(' | '));
  if (shots && r.gltfPng) { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, 'selftest-gltf-quads.png'), Buffer.from(r.gltfPng.split(',')[1], 'base64')); }
  // concurrency: everything again from a cold cache, many at once
  const conc = await p.evaluate(async () => {
    const A = new window.__game.assets.constructor();
    const paths = (await A.init()).files.map(f => f.path);
    let max = 0; const iv = setInterval(() => { max = Math.max(max, A.stats().active); }, 1);
    const all = Promise.all(paths.map(q => A.buffer(q)));
    await new Promise(r => setTimeout(r, 0));
    const snap = A.stats(); max = Math.max(max, snap.active);
    await all;
    clearInterval(iv);
    return { max, n: paths.length, queued: snap.queued };
  });
  ok(conc.max === 6 && conc.queued === conc.n - 6, `at most 6 downloads at once (saw ${conc.max} running, ${conc.queued} queued, ${conc.n} files)`);
  await p.close(); srv.kill();

  // ---------- splash progress under a slow server ----------
  srv = await serve(['--kbps', '600']);
  errs = [];
  p = await page(b, errs);
  const t0 = Date.now();
  await p.goto(`http://localhost:${port}/dev.html`);
  const seen = new Set();
  let shot = 0;
  while (Date.now() - t0 < 40000) {
    const s = await p.evaluate(() => { const n = document.getElementById('boot-s'); return { text: n ? n.textContent : '', title: !!(window.__game && window.__game.state === 'title') }; });
    if (s.text) seen.add(s.text);
    if (shots && !shot && /\d+%/.test(s.text) && +s.text.match(/(\d+)%/)[1] >= 30) { await p.screenshot({ path: path.join(shots, 'selftest-splash-progress.png') }); shot = 1; }
    if (s.title) break;
    await p.waitForTimeout(100);
  }
  const pcts = [...seen].map(t => (t.match(/(\d+)%/) || [])[1]).filter(Boolean).map(Number);
  ok(pcts.length >= 3 && pcts[0] < 50 && Math.max(...pcts) === 100, `splash shows byte progress (${pcts.join(' ')})`);
  ok(errs.length === 0, 'no page errors while throttled', errs.slice(0, 3).join(' | '));
  await p.close(); srv.kill();

  // ---------- a server that never answers in time ----------
  srv = await serve(['--latency', '14000']);
  errs = [];
  p = await page(b, errs);
  const t1 = Date.now();
  await p.goto(`http://localhost:${port}/dev.html`, { waitUntil: 'commit', timeout: 30000 }).catch(() => {});
  await p.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 40000 }).catch(() => {});
  const waited = (Date.now() - t1) / 1000;
  const late = await p.evaluate(() => window.__game && window.__game.state).catch(() => null);
  // (the page itself takes 14 s, the wait for files that do not come 8, and starting up some 6 here: held until they came, it would be 34)
  ok(late === 'title' && waited < 31, `a stalled boot group does not hold the splash (title after ${waited.toFixed(1)} s with 14 s per response)`);
  await p.waitForTimeout(16000);
  const after = await p.evaluate(() => window.__game.assets.stats().groups.boot).catch(() => null);
  ok(after && after.done === after.files, 'the stalled files still land afterwards', JSON.stringify(after));
  await p.close(); srv.kill();

  // ---------- no assets at all ----------
  fs.rmSync(path.join(site, 'assets'), { recursive: true, force: true });
  srv = await serve();
  errs = [];
  const errs404 = [];
  p = await page(b, errs);
  p.on('console', m => { if (/404/.test(m.text())) errs404.push(m.text()); });
  await p.goto(`http://localhost:${port}/dev.html`);
  await p.waitForFunction(() => window.__game && window.__game.state === 'title', null, { timeout: 60000 });
  const none = await p.evaluate(async () => ({ tex: await window.__game.assets.texture('img/split.webp'), boot: window.__game.assets.stats().groups.boot }));
  ok(none.tex === null && errs.length === 0, 'assets folder deleted: getters give null, boot still works', errs.slice(0, 3).join(' | '));
  ok(errs404.length >= 1, 'deleted folder: requests fail cleanly (404s logged by the browser, not by the game)', `(${errs404.length})`);
  await p.close(); srv.kill();

  await b.close();
  console.log(fails ? `${fails} FAILED` : 'all asset checks passed');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

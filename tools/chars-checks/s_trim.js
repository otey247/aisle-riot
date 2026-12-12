// Final fix round: the costume trims (tools/chars-trim.mjs). Lux and Faye without the ruffle skirt, Mika with the
// short tail: standing, sitting, face down, and for Mika knocked back, each from the front, the front quarter, the
// side and behind at 3 m, then Mika's fall from a camera on the floor in front (the view that showed the old tail).
//   node tools/chars-capture.cjs "http://localhost:8806/chars.html?q=high" <out> tools/chars-checks/s_trim.js
module.exports = async (h) => {
  h.log('warm', JSON.stringify(await h.ev(() => warm(120000))));
  const ids = await h.ev(() => {
    const gl = view.renderer.domElement, cv = document.createElement('canvas'); cv.width = 1600; cv.height = 900;
    Object.assign(cv.style, { position: 'fixed', left: '0', top: '0', width: '1600px', height: '900px', zIndex: 99999, display: 'none' });
    document.body.appendChild(cv); const cx = cv.getContext('2d');
    window.sheetOn = (on) => { cv.style.display = on ? 'block' : 'none'; };
    window.tile = (i, label) => { cx.drawImage(gl, (gl.width - gl.width / 4) / 2, 0, gl.width / 4, gl.height, i * 400, 0, 400, 900); cx.fillStyle = '#000a'; cx.fillRect(i * 400, 0, 400, 26); cx.fillStyle = '#fff'; cx.font = '15px sans-serif'; cx.fillText(label, i * 400 + 8, 18); };
    window.four = (id, label, set, d = 3, hh = 1.4, lz = 0.75, sides = [0, 0.8, Math.PI / 2, Math.PI]) => {
      stage([id], 0.8); frames(6);
      const s = world.shoppers[id], r = view.actors.rigs[id];
      for (let i = 0; i < 50; i++) { set(s, r, i); frames(1); }
      sides.forEach((side, i) => {
        const a = s.yaw + side; cam(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, hh, s.x, s.y, lz, 36);
        set(s, r, 50 + i); frames(1, 0);
        tile(i, label + ' | ' + r.kid.pack.name + ' | ' + (hh < 0.5 ? 'floor camera, ' : '') + Math.round(side * 180 / Math.PI) + ' deg');
      });
    };
    const out = {};
    view.actors.rigs.forEach((r, i) => { if (r.kid) out[r.kid.pack.name] = i; });
    return out;
  });
  h.log('ids', JSON.stringify(ids));
  const sheet = async (name, fn, arg) => { h.log(name, JSON.stringify(await h.ev(fn, arg))); await h.ev(() => sheetOn(true)); await h.shot(name); await h.ev(() => sheetOn(false)); };
  for (const k of ['lux', 'faye', 'mika']) {
    const id = ids[k];
    if (id === undefined) { h.log('missing', k); continue; }
    await sheet('trim_' + k + '_stand', (id) => { four(id, 'standing', () => {}); return 1; }, id);
    await sheet('trim_' + k + '_sit', (id) => { four(id, 'sitting', (s, r) => { r.kid.forceClip = { name: 'sitting-idle', t: 0.5 }; }, 3, 1.2, 0.45); return 1; }, id);
    await sheet('trim_' + k + '_prone', (id) => { four(id, 'face down', (s, r) => { r.kid.forceClip = null; r.prone = 0.9; r.downKind = 'face'; }, 3, 1.4, 0.3); view.actors.rigs[id].prone = 0; return 1; }, id);
    await sheet('trim_' + k + '_sprint', (id) => { four(id, 'sprint', (s, r) => { r.kid.forceClip = { name: 'sprint', t: 0.2 }; }); return 1; }, id);
    await h.ev((id) => { view.actors.rigs[id].kid.forceClip = null; }, id);
  }
  if (ids.mika !== undefined) {
    await sheet('trim_mika_fall', (id) => { four(id, 'knocked back', (s, r) => { r.kid.forceClip = { name: 'hit-knockback', t: 0.45 }; }, 2.2, 0.25, 0.6, [0, 0.5, -0.5, Math.PI]); return 1; }, ids.mika);
    await sheet('trim_mika_low', (id) => { four(id, 'jump', (s, r) => { r.kid.forceClip = { name: 'sprint', t: 0.05 }; }, 2.2, 0.2, 0.6, [0, 0.5, Math.PI / 2, Math.PI]); view.actors.rigs[id].kid.forceClip = null; return 1; }, ids.mika);
  }
};

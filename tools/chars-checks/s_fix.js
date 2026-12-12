// Final fix round: the poses the review asked to change, each at a 3 m camera (and the chase camera for the cart).
// Staged on the harness strip where the state can be set by hand (guard, charge, marbles, build, the scramble up
// from the floor, out cold), found in a bot match where it cannot (cart at speed, a shelf sweep).
//   node tools/chars-capture.cjs "http://localhost:8806/chars.html?q=high" <out> tools/chars-checks/s_fix.js
module.exports = async (h) => {
  h.log('warm', JSON.stringify(await h.ev(() => warm(120000))));
  await h.ev(() => {
    const gl = view.renderer.domElement, cv = document.createElement('canvas'); cv.width = 1600; cv.height = 900;
    Object.assign(cv.style, { position: 'fixed', left: '0', top: '0', width: '1600px', height: '900px', zIndex: 99999, display: 'none' });
    document.body.appendChild(cv); const cx = cv.getContext('2d');
    window.sheetOn = (on) => { cv.style.display = on ? 'block' : 'none'; };
    window.tile = (i, label) => { cx.drawImage(gl, (gl.width - gl.width / 4) / 2, 0, gl.width / 4, gl.height, i * 400, 0, 400, 900); cx.fillStyle = '#000a'; cx.fillRect(i * 400, 0, 400, 26); cx.fillStyle = '#fff'; cx.font = '15px sans-serif'; cx.fillText(label, i * 400 + 8, 18); };
    // one staged kid, state set by `set`, four views to one sheet: front, front quarter, side, behind (3 m, eye 1.4 m)
    window.four = (id, label, set, d = 3, hh = 1.4, lz = 0.75) => {
      stage([id], 0.8); frames(6);
      const s = world.shoppers[id], r = view.actors.rigs[id];
      for (let i = 0; i < 50; i++) { set(s, r, i); frames(1); }
      [0, 0.8, Math.PI / 2, Math.PI].forEach((side, i) => {
        const a = s.yaw + side; cam(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, hh, s.x, s.y, lz, 36);
        set(s, r, 50 + i); frames(1, 0);
        tile(i, label + ' | ' + r.kid.pack.name + ' | ' + ['front', 'front quarter', 'side', 'behind'][i]);
      });
    };
  });
  const sheet = async (name, fn, arg) => { h.log(name, JSON.stringify(await h.ev(fn, arg))); await h.ev(() => sheetOn(true)); await h.shot(name); await h.ev(() => sheetOn(false)); };
  await sheet('fix_guard', () => { four(5, 'guard', (s) => { s.brace = true; }); return { brace: world.shoppers[5].brace }; });
  await sheet('fix_guard_walk', () => { four(9, 'guard, walking', (s) => { s.brace = true; s.speed = 1.6; s.moveYaw = s.yaw; }); return 1; });
  await sheet('fix_charge', () => { four(2, 'charge held', (s) => { s.charge = 0.9; }); return { charge: world.shoppers[2].charge }; });
  await sheet('fix_build', () => { four(7, 'build', (s) => { s.act = s.act || { kind: 'build', t: 0, dur: 2, target: -1, x: s.x, y: s.y }; s.act.kind = 'build'; }); const k = world.shoppers[7].act && world.shoppers[7].act.kind; world.shoppers[7].act = null; return { act: k }; });
  await sheet('fix_sweep', () => { four(12, 'shelf sweep, mid grab', (s, r) => { s.act = s.act || { kind: 'sweep', t: 0, dur: 2, target: -1, x: s.x, y: s.y }; s.act.kind = 'sweep'; r.grabT = 0.15; }); world.shoppers[12].act = null; return 1; });
  await sheet('fix_marbles', () => { four(3, 'marbles, end of the wind-up', (s, r) => { r.anim = 'scatter'; r.animT = 0.2; r.side = 1; }); return { anim: view.actors.rigs[3].anim }; });
  await sheet('fix_getup', () => { four(10, 'up from face down (0.2 s left)', (s, r) => { r.prone = 0.2; r.downKind = 'face'; }, 3, 1.4, 0.5); view.actors.rigs[10].prone = 0; return 1; });
  await sheet('fix_prone', () => { four(6, 'face down', (s, r) => { r.prone = 0.9; r.downKind = 'face'; }, 3, 1.4, 0.3); view.actors.rigs[6].prone = 0; return 1; });
  await sheet('fix_ko', () => { four(14, 'out cold', (s) => { s.state = 'ko'; }, 3, 1.2, 0.3); world.shoppers[14].state = 'foot'; return 1; });
  // the cart at speed in a bot match: chase camera, then 3 m from the side
  await h.ev(() => {
    window.run = (pred, maxSecs, watch, mode, side = Math.PI / 2, d = 3) => {
      for (let i = 0; i < maxSecs * 60; i++) {
        view.interp.pre(world); world.step();
        const evs = world.events.slice();
        for (const e of evs) view.event(e, world, watch);
        view.interp.blend(world, 1);
        if (mode === 'chase') { view.setMode('chase'); const y = world.shoppers[watch].yaw; let dd = y - view.camYaw; dd = Math.atan2(Math.sin(dd), Math.cos(dd)); view.camYaw += dd * 0.08; view.camPitch = 0.25; }
        else { const p = view.interp.shoppers[watch], a = p.yaw + side; view.setMode('still'); Object.assign(view.still, { px: p.x + Math.cos(a) * d, py: p.y + Math.sin(a) * d, pz: p.z + 1.4, lx: p.x, ly: p.y, lz: p.z + 0.85, fov: 38 }); }
        view.render(world, watch, watch, 1 / 60, false);
        const r = pred(world, evs, i); if (r !== undefined && r !== null && r !== false) return r;
      }
      return null;
    };
  });
  await h.ev(() => { newMatch('toyrun', 21); });
  h.log('warm2', JSON.stringify(await h.ev(() => warm(120000))));
  const cart = await h.ev(() => {
    bots(true);
    let id = -1, n = 0;
    run((w) => { const s = w.shoppers.find(s => s.state === 'cart' && s.speed > 5); if (s) { id = s.id; return true; } return null; }, 150, 0, 'chase');
    if (id < 0) run((w) => { const s = w.shoppers.find(s => s.state === 'cart' && s.speed > 3.5); if (s) { id = s.id; return true; } return null; }, 60, 0, 'chase');
    if (id < 0) return null;
    run((w) => { const s = w.shoppers[id]; n = s.state === 'cart' && s.speed > 3.5 ? n + 1 : 0; return n > 40; }, 30, id, 'chase');
    const s = world.shoppers[id], k = view.actors.rigs[id].kid, V3 = view.camera.position.constructor;
    let head = null, hand = null; k.holder.traverse(o => { if (o.isBone && o.name === 'head') head = o; if (o.isBone && o.name === 'hand_r') hand = o; });
    return { id, pack: k.pack.name, speed: +s.speed.toFixed(1), headOverHandM: +(head.getWorldPosition(new V3()).y - hand.getWorldPosition(new V3()).y).toFixed(2) };
  });
  h.log('cart', JSON.stringify(cart));
  if (cart) {
    await h.shot('fix_cart_chase');
    for (const [name, side] of [['fix_cart_side', Math.PI / 2], ['fix_cart_quarter', 0.7]]) {
      h.log(name, JSON.stringify(await h.ev(({ id, side }) => { let n = 0; run((w) => { const s = w.shoppers[id]; n = s.state === 'cart' && s.speed > 3.5 ? n + 1 : 0; return n > 30; }, 30, id, 'side', side); const s = world.shoppers[id]; return { state: s.state, speed: +s.speed.toFixed(1) }; }, { id: cart.id, side })));
      await h.shot(name);
    }
    // a shelf sweep or a cart load as the match plays them
    const sw = await h.ev(() => { let id = -1; run((w) => { const s = w.shoppers.find(s => s.act && (s.act.kind === 'sweep' || s.act.kind === 'load') && s.state === 'foot' && view.actors.rigs[s.id].grabT > 0.1 && view.actors.rigs[s.id].grabT < 0.2); if (s) { id = s.id; return true; } return null; }, 120, 0, 'chase'); if (id < 0) return null; run(() => true, 1, id, 'side', 2.2, 3); const s = world.shoppers[id]; return { id, kind: s.act && s.act.kind, grabT: +view.actors.rigs[id].grabT.toFixed(2) }; });
    h.log('sweep', JSON.stringify(sw));
    if (sw) await h.shot('fix_sweep_match');
  }
};

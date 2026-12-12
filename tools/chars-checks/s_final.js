// the capture set at game cameras, 16-pack cast, bot match: chase camera on a watched kid, 3 m follow camera for fights
module.exports = async (h) => {
  h.log('warm', JSON.stringify(await h.ev(() => warm(90000))));
  await h.ev(() => {
    window.run = (pred, maxSecs, watch, cam) => {
      for (let i = 0; i < maxSecs * 60; i++) {
        view.interp.pre(world); world.step();
        const evs = world.events.slice();
        for (const e of evs) view.event(e, world, watch);
        view.interp.blend(world, 1);
        if (cam === 'chase') { view.setMode('chase'); const y = world.shoppers[watch].yaw; let d = y - view.camYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); view.camYaw += d * 0.08; view.camPitch = 0.25; }
        else { const f = follow, p = view.interp.shoppers[f.id], a = (f.rel ? p.yaw : f.yaw0) + f.side; view.setMode('still'); Object.assign(view.still, { px: p.x + Math.cos(a) * f.d, py: p.y + Math.sin(a) * f.d, pz: p.z + f.h, lx: p.x, ly: p.y, lz: p.z + f.lz, fov: f.fov }); }
        view.render(world, watch, watch, 1 / 60, false);
        const r = pred(world, evs, i); if (r !== undefined && r !== null && r !== false) return r;
      }
      return null;
    };
    window.camDist = (id) => { const V3 = view.camera.position.constructor; return +view.actors.headPos(id, new V3()).distanceTo(view.camera.position).toFixed(2); };
  });
  h.log('start', JSON.stringify(await h.ev(() => { newMatch('toyrun', 21); bots(true); chase(0); run(() => false, 0.5, 0, 'chase'); return { phase: world.ms.phase, cam: camDist(0) }; })));
  await h.shot('match_start');
  h.log('run', JSON.stringify(await h.ev(() => { let n = 0; const r = run((w, e, i) => { const s = w.shoppers[0]; n = s.state === 'foot' && s.speed > 3.5 ? n + 1 : 0; return n > 45 ? { t: +w.time.toFixed(1), speed: +s.speed.toFixed(1) } : null; }, 60, 0, 'chase'); return { r, cam: camDist(0) }; })));
  await h.shot('chase_run');
  // cart push: whoever takes a cart first
  h.log('cart', JSON.stringify(await h.ev(() => { let id = -1, n = 0; const r = run((w) => { if (id < 0) { const s = w.shoppers.find(s => s.state === 'cart' && s.speed > 2); if (s) id = s.id; return null; } return ++n > 1 ? id : null; }, 90, 0, 'chase'); if (r === null) return null; let m = 0; run((w) => { const s = w.shoppers[id]; m = s.state === 'cart' && s.speed > 2.5 ? m + 1 : 0; return m > 50; }, 30, id, 'chase'); return { id, state: world.shoppers[id].state, speed: +world.shoppers[id].speed.toFixed(1), cam: camDist(id) }; })));
  await h.shot('cart_push');
  // fights: the moment of a hit (follow camera 3.1 m from the one hit), then the knockback 14 frames on
  for (let k = 0; k < 4; k++) {
    const r = await h.ev(() => { const hitTypes = ['jabHit', 'batHit', 'tackleHit', 'chargeHit', 'ram', 'dartHit']; let ev = null; const r = run((w, evs) => { ev = evs.find(e => hitTypes.includes(e.type) && e.b !== undefined && e.b >= 0 && e.a !== undefined && e.a >= 0); if (!ev) return null; return true; }, 120, 0, 'chase'); if (!r) return null; const A = world.shoppers[ev.a], B = world.shoppers[ev.b]; Object.assign(follow, { id: ev.b, d: 3.1, side: 0, h: 1.5, lz: 0.9, fov: 40, rel: false, yaw0: Math.atan2(B.y - A.y, B.x - A.x) + Math.PI / 2 }); run(() => false, 3 / 60, ev.b, 'follow'); return { type: ev.type, a: ev.a, b: ev.b, t: +world.time.toFixed(1), cam: camDist(ev.b) }; });
    h.log('fight' + k, JSON.stringify(r));
    if (!r) break;
    await h.shot('fight_' + k);
    h.log('knock' + k, JSON.stringify(await h.ev((b) => { run(() => false, 14 / 60, b, 'follow'); const s = world.shoppers[b]; return { state: s.state, stun: +(s.stun || 0).toFixed(2), z: +s.z.toFixed(2), cam: camDist(b) }; }, r.b)));
    await h.shot('knockback_' + k);
  }
  // a knockout, then the gunk dump on the kid
  const ko = await h.ev(() => { let id = -1; const r = run((w) => { const s = w.shoppers.find(s => s.state === 'ko'); if (s) { id = s.id; return true; } return null; }, 240, 0, 'chase'); if (!r) return null; const s = world.shoppers[id]; Object.assign(follow, { id, d: 3.2, side: 0.6, h: 1.7, lz: 0.4, fov: 40, rel: true }); run(() => false, 0.9, id, 'follow'); return { id, t: +world.time.toFixed(1), state: s.state, cam: camDist(id) }; });
  h.log('ko', JSON.stringify(ko));
  if (ko) {
    await h.shot('ko');
    h.log('gunk', JSON.stringify(await h.ev((id) => { const s = spike(() => view.actors.coat(id, 8)); run(() => false, 1.2, id, 'follow'); return { spike: s, state: world.shoppers[id].state, cam: camDist(id) }; }, ko.id)));
    await h.shot('gunk');
  }
  // a 3 m look at eight different kids in play: each on foot and moving, follow camera 3 m off the front quarter;
  // four portrait crops (400 px of a 1600x900 frame, the kid in the middle) to a sheet
  await h.ev(() => {
    const gl = view.renderer.domElement, cv = document.createElement('canvas'); cv.width = 1600; cv.height = 900;
    Object.assign(cv.style, { position: 'fixed', left: '0', top: '0', width: '1600px', height: '900px', zIndex: 99999, display: 'none' });
    document.body.appendChild(cv); const cx = cv.getContext('2d');
    window.sheetOn = (on) => { cv.style.display = on ? 'block' : 'none'; };
    window.tile = (i, label) => { cx.drawImage(gl, (gl.width - gl.width / 4) / 2, 0, gl.width / 4, gl.height, i * 400, 0, 400, 900); cx.fillStyle = '#000a'; cx.fillRect(i * 400, 0, 400, 26); cx.fillStyle = '#fff'; cx.font = '16px sans-serif'; cx.fillText(label, i * 400 + 8, 18); };
  });
  const sets = [[3, 5, 7, 9], [10, 12, 14, 15]];
  for (let k = 0; k < 2; k++) {
    const r = await h.ev((ids) => ids.map((id, i) => {
      Object.assign(follow, { id, d: 3.0, side: 0.7, h: 1.35, lz: 0.8, fov: 40, rel: true });
      let n = 0; const ok = run((w) => { const s = w.shoppers[id]; n = (s.state === 'foot' || s.state === 'cart') && s.speed > 2.2 && !s.downT ? n + 1 : 0; return n > 24; }, 40, id, 'follow');
      const s = world.shoppers[id]; tile(i, view.actors.rigs[id].kid.pack.name + ' | ' + s.state + ' ' + s.speed.toFixed(1) + ' m/s | 3.0 m');
      return { id, pack: view.actors.rigs[id].kid.pack.name, ok: !!ok, state: s.state, speed: +s.speed.toFixed(1), cam: camDist(id), lod: view.actors.rigs[id].kid.lod };
    }), sets[k]);
    h.log('look3m_' + k, JSON.stringify(r));
    await h.ev(() => sheetOn(true)); await h.shot('look3m_' + k); await h.ev(() => sheetOn(false));
  }
};
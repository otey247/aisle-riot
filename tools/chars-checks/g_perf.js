// the real game, high, 16 skinned kids: frame pacing in three matches, the first gunk, renderer counts after each return to the title
module.exports = async (h) => {
  const p = h.page;
  const ready = () => p.waitForFunction("window.__game && window.__game.state === 'title'", null, { timeout: 120000 });
  const mem = () => h.ev(() => { const g = window.__game, R = g.view.renderer, m = R.info.memory; let objs = 0; g.view.scene.traverse(() => objs++); return { geometries: m.geometries, textures: m.textures, programs: R.info.programs.length, sceneObjects: objs, heapMiB: +(((performance.memory || {}).usedJSHeapSize || 0) / 1048576).toFixed(0), live: g.view.actors ? g.view.actors.rigs.map(r => r.kid ? (r.kid.live ? 'L' : 'c') : '-').join('') : '' }; });
  const pace = (n) => h.ev((n) => new Promise(res => { const g = []; let last = performance.now(); const f = () => { const now = performance.now(); g.push(now - last); last = now; if (g.length < n) requestAnimationFrame(f); else { g.shift(); const s = g.slice().sort((a, b) => a - b); const mean = g.reduce((a, b) => a + b, 0) / g.length; res({ frames: g.length, fps: +(1000 / mean).toFixed(1), p50: +s[s.length >> 1].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), p99: +s[Math.floor(s.length * 0.99)].toFixed(1), max: +s[s.length - 1].toFixed(1), over34: g.filter(x => x > 34).length }); } }; requestAnimationFrame(f); }), n);
  await p.waitForTimeout(6000);
  h.log('title0', JSON.stringify(await mem()));
  for (let m = 0; m < 3; m++) {
    await h.ev(() => window.__game.startMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 }));
    await p.waitForFunction("window.__game.w.ms.phase === 'play'", null, { timeout: 60000 });
    await h.ev(() => window.__game.autopilot(true));
    await p.waitForTimeout(12000);
    h.log('pace' + m + 'a', JSON.stringify(await pace(900)));
    if (m === 0) {
      // first gunk of the session on the three kids nearest the camera: frame gaps round it, program count
      h.log('gunk', JSON.stringify(await h.ev(() => new Promise(res => { const g = window.__game, A = g.view.actors, R = g.view.renderer, c = g.view.camera.position; const near = A.rigs.map(r => ({ id: r.id, d: Math.hypot(r.root.position.x - c.x, r.root.position.z - c.z) })).sort((a, b) => a.d - b.d).slice(0, 4); const gaps = []; let last = performance.now(), n = 0; const p0 = R.info.programs.length; const f = () => { const now = performance.now(); gaps.push(+(now - last).toFixed(1)); last = now; n++; if (n === 30) for (const k of near) A.coat(k.id, 6); if (n < 70) requestAnimationFrame(f); else res({ near: near.map(k => k.id + '@' + k.d.toFixed(1)), before: Math.max(...gaps.slice(5, 30)), gunkFrame: gaps[30], after: gaps.slice(30, 40), maxAfter: Math.max(...gaps.slice(30)), programsBefore: p0, programsAfter: R.info.programs.length }); }; requestAnimationFrame(f); }))));
      await p.waitForTimeout(800);
      await h.shot('game_gunk');
    }
    h.log('pace' + m + 'b', JSON.stringify(await pace(900)));
    await h.ev(() => { const g = window.__game; g.w.time = g.w.ms.duration - 0.3; });
    await p.waitForFunction("window.__game.state !== 'play' && window.__game.state !== 'ending'", null, { timeout: 60000 });
    await p.waitForTimeout(1200);
    await h.ev(() => window.__game.toTitle());
    await ready();
    await p.waitForTimeout(3000);
    h.log('title' + (m + 1), JSON.stringify(await mem()));
  }
};

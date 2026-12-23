// broadcast cameras: how close the title attract orbit and the results orbit come to their subject's head
module.exports = async (h) => {
  const p = h.page;
  await p.waitForTimeout(4000);
  const arm = () => h.ev(() => {
    const g = window.__game, V3 = g.view.camera.position.constructor, v = new V3();
    const S = window.__soak = { n: 0, minSubjHead: 99, minAnyHead: 99, subjUnder25: 0, anyUnder25: 0, anyUnder20: 0, lod1Subj: 0, faceOffSubj: 0, low: 9, high: 0, states: {} };
    const tick = () => {
      if (window.__soakStop) return;
      const cine = g.state === 'title' || g.state === 'ending';
      if (cine && g.view.mode === 'orbit') {
        const c = g.view.camera.position, ob = g.view.orbit, A = g.view.actors;
        let best = 99, subj = null, bd = 1e9;
        for (const r of A.rigs) {
          if (!r.root.visible) continue;
          const hp = A.headPos(r.id, v), d = hp.distanceTo(c);
          if (d < best) best = d;
          const dx = r.root.position.x - ob.x, dz = r.root.position.z - ob.y, q = dx * dx + dz * dz;
          if (q < bd) { bd = q; subj = r; }
        }
        if (subj && bd < 4) {
          const d = A.headPos(subj.id, v).distanceTo(c);
          S.minSubjHead = Math.min(S.minSubjHead, d); if (d < 2.45) S.subjUnder25++;
          if (subj.kid && subj.kid.live && subj.kid.lod !== 0 && d < 7.5) S.lod1Subj++;
        }
        S.n++; S.minAnyHead = Math.min(S.minAnyHead, best); if (best < 2.45) S.anyUnder25++; if (best < 2.0) S.anyUnder20++;
        S.low = Math.min(S.low, c.y); S.high = Math.max(S.high, c.y);
        S.states[g.state] = (S.states[g.state] || 0) + 1;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const fix = (s) => { for (const k in s) if (typeof s[k] === 'number') s[k] = +s[k].toFixed(2); return s; };
  await arm();
  for (let i = 0; i < 18; i++) { await p.waitForTimeout(5000); if (i % 3 === 2) await h.shot('frame_title_' + i); }
  h.log('title', JSON.stringify(fix(await h.ev(() => { window.__soakStop = true; return window.__soak; }))));
  // three endings: the winner shot and the results sheet
  for (let m = 0; m < 1; m++) {
    await h.ev(() => window.__game.startMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 }));
    await p.waitForFunction("window.__game.w.ms.phase === 'play'", null, { timeout: 60000 });
    await h.ev(() => { const g = window.__game; g.autopilot(true); });
    await p.waitForTimeout(6000 + m * 5000);
    await h.ev(() => { const g = window.__game; g.w.time = g.w.ms.duration - 0.3; window.__soakStop = false; });
    await arm();
    await p.waitForFunction("window.__game.state === 'ending'", null, { timeout: 30000 });
    for (let i = 0; i < 4; i++) { await p.waitForTimeout(i === 0 ? 2200 : 900); if (await h.ev(() => window.__game.state) !== 'ending') break; await h.shot('frame_end' + m + '_' + i);
      h.log('end' + m + '_' + i, JSON.stringify(await h.ev(() => { const g = window.__game, A = g.view.actors, win = g.w.ms.winners.length ? g.w.ms.winners[0] : g.me, k = A.rigs[win].kid; const V3 = g.view.camera.position.constructor; return { win, camToHead: +A.headPos(win, new V3()).distanceTo(g.view.camera.position).toFixed(2), lod: k ? k.lod : -1, face: k ? k.faceName || k.face || null : null, state: g.w.shoppers[win].state }; }))); }
    await p.waitForFunction("window.__game.state !== 'ending'", null, { timeout: 30000 });
    h.log('ending' + m, JSON.stringify(fix(await h.ev(() => { window.__soakStop = true; return window.__soak; }))));
    await p.waitForTimeout(1500);
    await h.shot('frame_results' + m);
    await h.ev(() => window.__game.toTitle());
    await p.waitForFunction("window.__game.state === 'title'", null, { timeout: 60000 });
    await p.waitForTimeout(1500);
  }
};

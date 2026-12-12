// GPU ms per frame (EXT_disjoint_timer_query_webgl2 round view.render), whole frame and the kids' share of it
// (kid bodies hidden on alternate frames). Two scenes: all sixteen staged inside 8 m and running (every kid in
// frame, nearest level of detail on high), and a bot match at the chase camera.
module.exports = async (h) => {
  h.log('warm', JSON.stringify(await h.ev(() => warm(90000))));
  await h.ev(() => {
    window.gpuRun = async (n, step) => {
      const gl = view.renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      if (!ext) return { err: 'no EXT_disjoint_timer_query_webgl2' };
      const A = view.actors, orig = A.update; let hide = false;
      A.update = function (...a) { orig.apply(A, a); if (hide) for (const r of A.rigs) { if (r.kid && r.kid.live) r.kid.holder.visible = false; else r.body.visible = false; } };
      const qs = [], cpu = [];
      for (let i = 0; i < n; i++) {
        await new Promise(r => requestAnimationFrame(r));
        step(i); hide = (i & 1) === 1;
        const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
        const t0 = performance.now(); view.render(world, 0, 0, 1 / 60, false); const t = performance.now() - t0;
        gl.endQuery(ext.TIME_ELAPSED_EXT); qs.push([q, hide, t]);
      }
      A.update = orig;
      for (let i = 0; i < 8; i++) await new Promise(r => requestAnimationFrame(r));
      const on = [], off = [], con = [], coff = []; let lost = 0;
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      qs.forEach(([q, hid, t], i) => { if (i >= 40 && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) { const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; (hid ? off : on).push(ms); (hid ? coff : con).push(t); } else if (i >= 40) lost++; gl.deleteQuery(q); });
      const st = (a) => { const s = a.slice().sort((x, y) => x - y); return { med: +s[s.length >> 1].toFixed(2), p95: +s[Math.floor(s.length * 0.95)].toFixed(2), mean: +(s.reduce((u, v) => u + v, 0) / s.length).toFixed(2) }; };
      const I = view.renderer.info.render;
      return { frames: on.length + off.length, lost, disjoint, gpuAll: st(on), gpuNoKids: st(off), gpuKids: +(st(on).med - st(off).med).toFixed(2), cpuAll: st(con), cpuNoKids: st(coff), calls: I.calls, tris: I.triangles, lod0: A.rigs.filter(r => r.kid && r.kid.live && r.kid.lod === 0).length };
    };
  });
  // A: sixteen staged, running on the spot, camera 7.5 m off, wide
  await h.ev(() => { const ids = [...Array(16).keys()]; stage(ids, 0.8); const s0 = world.shoppers[8]; cam(s0.x - 0.4, s0.y + 7.5, 2.2, s0.x - 0.4, s0.y, 0.8, 80); for (const sh of world.shoppers) { sh.speed = 5; sh.moveYaw = sh.yaw; } frames(60); });
  await h.shot('gpu_staged_' + (await h.ev(() => view.quality || (new URLSearchParams(location.search).get('q')))));
  const a = []; for (let i = 0; i < 3; i++) a.push(await h.ev(() => gpuRun(520, () => { view.interp.blend(world, 1); })));
  for (const r of a) h.log('staged16', JSON.stringify(r));
  // B: a bot match at the chase camera
  await h.ev(() => { newMatch('toyrun', 7); bots(true); skip(8); });
  await h.ev(() => warm(30000));
  const b = []; for (let i = 0; i < 3; i++) b.push(await h.ev(() => { view.setMode('chase'); return gpuRun(520, () => { view.interp.pre(world); world.step(); for (const e of world.events) view.event(e, world, 0); view.interp.blend(world, 1); view.camYaw = world.shoppers[0].yaw; view.camPitch = 0.28; }); }));
  for (const r of b) h.log('match', JSON.stringify(r));
};

// Where the triangles of a view go: node tools/tri-budget.cjs <url> [quality=medium]  — by top-level group of the scene, all of
// it and what the camera's frustum keeps, and once more for what casts shadows.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), p = await b.newPage({ viewport: { width: 480, height: 270 } });
  p.on('pageerror', e => console.log('err', e.message));
  await p.goto(process.argv[2]); await p.waitForFunction(() => window.__game && __game.state === 'title' && !__game.view.busy, null, { timeout: 60000 });
  const r = await p.evaluate(async (q) => {
    const g = __game, V = g.view; g.settings.quality = q; g.host.applySettings(); g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); g.autopilot(true);
    for (let i = 0; i < 8 || V.busy; i++) await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
    // the same three views every time: across a department, down the middle of the store, and the podium's wide shot
    const views = []; for (const [px, py, pz, lx, ly, lz, fov] of [[6, 24, 2.4, 20, 8, 1.2, 60], [70, 70, 2.4, 30, 30, 1.5, 60], [42, 51.6, 2.7, 42, 42, 1.75, 44]]) {
      Object.assign(V.still, { px, py, pz, lx, ly, lz, fov }); V.setMode('still', 0); let lo = null;
      for (let i = 0; i < 5; i++) { await new Promise(r => requestAnimationFrame(() => setTimeout(r))); Object.assign(V.still, { px, py, pz, lx, ly, lz, fov }); V.setMode('still', 0); const n = V.info(); if (!lo || n.tris < lo.tris) lo = n; } views.push(lo);
    }
    const box = V.store.group.children.find(c => c.name === 'toybox'), lods = box.children.filter(c => c.isLOD).map(l => Math.round(l.levels[1].distance)); 
    const cam = V.camera, M = cam.matrixWorldInverse.clone().premultiply(cam.projectionMatrix), out = {};
    const e = M.elements, planes = [[3, 0], [3, 0, -1], [3, 1], [3, 1, -1], [3, 2], [3, 2, -1]].map(([w, a, s]) => { const k = s ? -1 : 1, P = [e[w] + k * e[a], e[w + 4] + k * e[a + 4], e[w + 8] + k * e[a + 8], e[w + 12] + k * e[a + 12]], L = Math.hypot(P[0], P[1], P[2]); return P.map(x => x / L); });
    const walk = (o, top) => {
      if (!o.visible) return;
      if ((o.isMesh || o.isPoints) && o.geometry) {
        const G = o.geometry, n = (G.index ? G.index.count : G.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
        if (!G.boundingSphere) G.computeBoundingSphere();
        let seen = true;
        if (o.frustumCulled && !o.isInstancedMesh) { const c = G.boundingSphere.center.clone().applyMatrix4(o.matrixWorld), rad = G.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis(); seen = planes.every(P => P[0] * c.x + P[1] * c.y + P[2] * c.z + P[3] > -rad); }
        const t = out[top] ??= { all: 0, seen: 0, shadow: 0, meshes: 0 }; t.all += n; if (seen) t.seen += n; if (o.castShadow) t.shadow += n; if (seen) t.meshes++;
      }
      for (const c of o.children) walk(c, top);
    };
    V.scene.children.forEach((c, i) => { if (c.children.length && c === V.store.group) c.children.forEach((d, j) => walk(d, 'store/' + (d.name || d.type + j))); else walk(c, c.name || c.type + i); });
    const items = {}; for (const [k, m] of Object.entries(V.items.mesh)) items[k] = [m.count, m.geometry.index ? m.geometry.index.count / 3 : 0];
    return { views, lods: [...new Set(lods)], out: Object.entries(out).sort((a, b) => b[1].all - a[1].all).slice(0, 14).map(([k, v]) => k + ' ' + JSON.stringify(v)), items, info: V.info() };
  }, process.argv[3] || 'medium');
  console.log(r.out.join('\n')); console.log(JSON.stringify(r.items)); console.log(JSON.stringify(r.info), JSON.stringify(r.lods)); console.log('three fixed views', JSON.stringify(r.views));
  await b.close();
})();

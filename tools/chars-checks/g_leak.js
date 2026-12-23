// six short match cycles (title -> match -> results -> title): renderer counts at each title
module.exports = async (h) => {
  const p = h.page;
  const ready = () => p.waitForFunction("window.__game && window.__game.state === 'title'", null, { timeout: 120000 });
  const mem = () => h.ev(() => { const g = window.__game, R = g.view.renderer, m = R.info.memory; let objs = 0; g.view.scene.traverse(() => objs++); return [m.geometries, m.textures, R.info.programs.length, objs]; });
  await p.waitForTimeout(5000);
  const rows = [await mem()];
  for (let m = 0; m < 6; m++) {
    await h.ev(() => window.__game.startMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 }));
    await p.waitForFunction("window.__game.w.ms.phase === 'play'", null, { timeout: 60000 });
    await h.ev(() => window.__game.autopilot(true));
    await p.waitForTimeout(8000);
    await h.ev(() => { const g = window.__game; for (const id of [0, 3, 7]) g.view.actors.coat(id, 3); });
    await p.waitForTimeout(1500);
    await h.ev(() => { const g = window.__game; g.w.time = g.w.ms.duration - 0.3; });
    await p.waitForFunction("window.__game.state !== 'play' && window.__game.state !== 'ending'", null, { timeout: 60000 });
    await p.waitForTimeout(1000);
    await h.ev(() => window.__game.toTitle());
    await ready();
    await p.waitForTimeout(2500);
    rows.push(await mem());
  }
  h.log('geometries', rows.map(r => r[0]).join(', '));
  h.log('textures', rows.map(r => r[1]).join(', '));
  h.log('programs', rows.map(r => r[2]).join(', '));
  h.log('sceneObjects', rows.map(r => r[3]).join(', '));
};

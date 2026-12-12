// fallback: the character packs are not on the server
module.exports = async (h) => {
  const p = h.page;
  await p.waitForTimeout(6000);
  await h.shot('fb_title');
  h.log('title', JSON.stringify(await h.ev(() => { const g = window.__game; return { state: g.state, kids: g.view.actors.rigs.map(r => r.kid ? (r.kid.live ? 'L' : 'c') : '-').join('') }; })));
  await h.ev(() => window.__game.startMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 }));
  await p.waitForFunction("window.__game.w.ms.phase === 'play'", null, { timeout: 60000 });
  await h.ev(() => window.__game.autopilot(true));
  await p.waitForTimeout(6000);
  await h.shot('fb_match');
  h.log('match', JSON.stringify(await h.ev(() => { const g = window.__game; return { state: g.state, kids: g.view.actors.rigs.map(r => r.kid ? (r.kid.live ? 'L' : 'c') : '-').join(''), bodies: g.view.actors.rigs.filter(r => r.body.visible).length }; })));
};

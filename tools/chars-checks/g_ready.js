// how soon the sixteen are live: (a) from the title appearing, (b) when the match is started the moment the title shows
module.exports = async (h) => {
  const p = h.page;
  const live = () => h.ev(() => window.__game.view.actors.rigs.map(r => (r.kid ? (r.kid.live ? 'L' : 'c') : '-')).join(''));
  const t0 = Date.now();
  if (process.env.START_NOW) {
    await h.ev(() => window.__game.startMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 }));
    const rows = [];
    for (let i = 0; i < 80; i++) { const s = await h.ev(() => { const g = window.__game; return [g.w.ms.phase, +g.w.time.toFixed(1)]; }); const l = await live(); rows.push([((Date.now() - t0) / 1000).toFixed(1), s[0], (l.match(/L/g) || []).length]); if (s[0] === 'play' && s[1] > 1) break; await p.waitForTimeout(400); }
    h.log('start at once', rows.filter((r, i) => i === 0 || r[2] !== rows[i - 1][2] || r[1] !== rows[i - 1][1]).map(r => r.join('/')).join(' '));
    await h.shot('g_start_at_once');
  } else {
    const rows = [];
    for (let i = 0; i < 120; i++) { const l = await live(); const n = (l.match(/L/g) || []).length; rows.push([((Date.now() - t0) / 1000).toFixed(1), n]); if (n === 16) break; await p.waitForTimeout(250); }
    h.log('from title', rows.filter((r, i) => i === 0 || r[1] !== rows[i - 1][1]).map(r => r.join('s:')).join(' '));
  }
};

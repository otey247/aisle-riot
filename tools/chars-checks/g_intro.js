// the intro and countdown of a real match, frame by frame: camera mode, nearest head, level of detail
module.exports = async (h) => {
  const p = h.page;
  await p.waitForTimeout(6000);
  h.log('dom', JSON.stringify(await h.ev(() => [...document.querySelectorAll('*')].filter(e => e.children.length <= 3 && /^TOY RUN/.test(e.textContent.trim()) && e.getBoundingClientRect().width > 0).map(e => e.className + ' ' + Math.round(e.getBoundingClientRect().width)).slice(0, 8))));
  await h.ev(() => { const e = [...document.querySelectorAll('*')].find(e => /^TOY RUN/.test(e.textContent.trim()) && e.getBoundingClientRect().width > 300 && e.getBoundingClientRect().height < 90); e.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); e.click(); });
  await p.waitForTimeout(400);
  await h.ev(() => { const e = document.querySelector('.start'); e && e.click(); });
  await p.waitForTimeout(1200);
  await h.shot('g_lineup_sheet');
  h.log('sheet', JSON.stringify(await h.ev(() => { const s = document.querySelector('[data-sheet]'); return s ? { id: s.dataset.sheet, rect: (r => [r.x, r.y, r.width, r.height].map(Math.round))(s.getBoundingClientRect()) } : null; })));
  await h.ev(() => { const e = document.querySelector('.btn-roll'); e && e.click(); });
  const camInfo = () => h.ev(() => { const g = window.__game, c = g.view.camera.position, A = g.view.actors; let best = 99, who = -1; for (const r of A.rigs) { const hp = A.headPos(r.id, new c.constructor()); const d = hp.distanceTo(c); if (d < best) { best = d; who = r.id; } } return { state: g.state, phase: g.w.ms.phase, t: +g.w.ms.t.toFixed(2), mode: g.view.mode, nearestHeadM: +best.toFixed(2), who, lod: A.rigs[who].kid ? A.rigs[who].kid.lod : -1 }; });
  for (let i = 0; i < 9; i++) {
    await p.waitForTimeout(i === 0 ? 700 : 900);
    h.log('intro' + i, JSON.stringify(await camInfo()));
    await h.shot('g_intro_' + i);
  }
};

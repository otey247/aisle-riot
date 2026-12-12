// the real game page (dev build): title, locker sheet, line-up sheet
module.exports = async (h) => {
  const p = h.page;
  await p.waitForTimeout(9000);
  await h.shot('g_title');
  h.log('state', JSON.stringify(await h.ev(() => { const g = window.__game; const A = g.view.actors; return { state: g.state, live: A.rigs.map(r => (r.kid ? (r.kid.live ? 'L' : 'c') : '-')).join(''), packs: A.rigs.map(r => r.kid ? r.kid.pack.name : '-').join(',') }; })));
  h.log('buttons', JSON.stringify(await h.ev(() => [...document.querySelectorAll('.btn, .start')].map(b => b.textContent.trim().slice(0, 24)))));
  // locker
  await p.evaluate(() => { const b = [...document.querySelectorAll('.btn')].find(x => x.textContent.trim() === 'LOCKER'); b && b.click(); });
  await p.waitForTimeout(1500);
  await h.shot('g_locker');
  h.log('locker', JSON.stringify(await h.ev(() => { const s = document.querySelector('[data-sheet="locker"]'); if (!s) return null; const r = s.getBoundingClientRect(); return { rect: [r.x, r.y, r.width, r.height].map(Math.round), html: s.innerHTML.replace(/\s+/g, ' ').slice(0, 1800) }; })));
};
